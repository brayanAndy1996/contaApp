// Trabajo de sistema `cliente.purgar` (spec 037, D-3, D-4, D-8; CA-5, CA-8, CA-9, CA-11): purga diaria de los clientes cuya
// eliminación venció y retención de auditoría. Es de sistema: sin fila en job_registro y sin `trabajoId`. Por estudio, cada paso va en
// SU PROPIO `withTenant({ tenantId })` (nunca anidados):
//   1) descubre las eliminaciones vencidas o con el storage pendiente (el corte va en SQL, `now()`);
//   2) por cliente llama `cliente_eliminacion_purgar` (BD) y, si hay notificador, lee los destinatarios en la MISMA transacción;
//   3) tras el commit avisa por campana sin esperarlo y, si quedó `purgada` o `ya_purgada`, borra los 3 prefijos del storage SIN
//      transacción abierta y solo si los 3 terminan marca el storage como purgado en un `withTenant` nuevo;
//   4) barrido de seguridad (D-9, CA-13): en un `withTenant` propio lee los purgados hace menos de 30 días con el storage ya marcado y,
//      SIN transacción abierta, vuelve a borrar sus 3 prefijos (los ya procesados en esta corrida se saltan). No escribe en la BD;
//   5) al final del estudio corre la retención de auditoría de más de 5 años.
// Un fallo de un cliente (BD o storage) no detiene a los demás ni a la retención: la corrida diaria siguiente lo reintenta.
// Los logs y el resultado llevan solo ids y conteos: nunca el mensaje de un error, un RUC, una razón social ni un prefijo.
//
// Storage: el worker purga sobre el MISMO almacenamiento con el que escribe (`iniciarTrabajos`, T15 H-4); con `STORAGE=mock`,
// `crearStorage(env)` y `crearStoragePurga(env)` comparten el mock del mismo `env`. En producción se usa `STORAGE=local`.
import {
  ESTADOS_PURGA,
  barridosPendientes,
  destinatariosNuevos,
  eliminacionesPendientes,
  estudiosIds,
  marcarArchivosPurgados,
  type ContappDb,
  type EstadoPurga,
} from "@contapp/db";
import { prefijosCliente, type StoragePurga } from "@contapp/storage";
import { loggerConsola, registrar, type EventoLog, type LoggerTrabajos, type Notificador } from "../registro.js";

export interface OpcionesPurgarClientes {
  /** Rol contapp_worker (withTenant y withSistema). */
  db: Pick<ContappDb, "withTenant" | "withSistema">;
  storage: StoragePurga;
  /** Aviso en vivo de la campana (017): se llama tras el commit y sin esperarlo. */
  notificador?: Notificador;
  logger?: LoggerTrabajos;
}

export interface ResultadoPurgarClientes {
  /** Clientes cuya BD se purgó en esta corrida. */
  purgados: number;
  /** Clientes con un trabajo en vuelo: no se tocó nada. */
  esperando: number;
  /** Clientes cuyo storage quedó borrado y marcado en esta corrida. */
  archivos: number;
  /** Objetos borrados del storage. */
  objetos: number;
  /** Clientes cuyo storage falló: quedan sin marcar para la siguiente corrida. */
  pendientes: number;
  /** Clientes cuya llamada a la BD falló. */
  fallos: number;
  /** Filas de `auditoria` y de `auditoria_descifrado` con más de 5 años que se borraron. */
  auditoria: number;
  descifrado: number;
  /** Barrido de 30 días (D-9): clientes cuyos 3 prefijos se volvieron a borrar sin fallos. */
  barridos: number;
  /** Barrido de 30 días (D-9): objetos que reaparecieron bajo un cliente purgado y se borraron. */
  reaparecidos: number;
}

type Tx = Parameters<Parameters<ContappDb["withTenant"]>[1]>[0];

const SQL_PURGAR = "select cliente_eliminacion_purgar($1::uuid)";
const SQL_RETENCION = "select auditoria_retencion_purgar()";
const CODIGO_VALIDO = /^[0-9A-Za-z_]{1,40}$/;

/** Solo el código del error (SQLSTATE o `codigo` propio): nunca su mensaje. */
function codigoDe(e: unknown): string {
  const c = e as { codigo?: unknown; code?: unknown } | null;
  for (const v of [c?.codigo, c?.code]) if (typeof v === "string" && CODIGO_VALIDO.test(v)) return v;
  return "desconocido";
}

/** Primera columna de la primera fila (el nombre de la columna es el de la función). */
async function primera(tx: Tx, texto: string, valores: unknown[]): Promise<unknown> {
  const fila = (await tx.query(texto, valores)).rows[0] as Record<string, unknown> | undefined;
  return fila === undefined ? undefined : Object.values(fila)[0];
}

interface Purga {
  estado: EstadoPurga;
  filas: number;
}

async function purgar(tx: Tx, clienteId: string): Promise<Purga> {
  const r = (await primera(tx, SQL_PURGAR, [clienteId])) as { estado?: unknown; conteos?: unknown } | null | undefined;
  if (r === null || typeof r !== "object" || !(ESTADOS_PURGA as readonly unknown[]).includes(r.estado)) {
    throw Object.assign(new Error("respuesta fuera del contrato"), { codigo: "respuesta_invalida" });
  }
  let filas = 0;
  if (r.conteos !== null && typeof r.conteos === "object") {
    for (const v of Object.values(r.conteos as Record<string, unknown>)) {
      if (typeof v === "number" && Number.isFinite(v)) filas += v;
    }
  }
  return { estado: r.estado as EstadoPurga, filas };
}

async function retener(tx: Tx): Promise<{ auditoria: number; descifrado: number }> {
  const r = (await primera(tx, SQL_RETENCION, [])) as { auditoria?: unknown; descifrado?: unknown } | null | undefined;
  const n = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0);
  return { auditoria: n(r?.auditoria), descifrado: n(r?.descifrado) };
}

export async function purgarClientes(o: OpcionesPurgarClientes): Promise<ResultadoPurgarClientes> {
  const logger = o.logger ?? loggerConsola;
  const log = (nivel: "info" | "warn" | "error", e: EventoLog): void => registrar(logger, nivel, e);
  const r: ResultadoPurgarClientes = {
    purgados: 0,
    esperando: 0,
    archivos: 0,
    objetos: 0,
    pendientes: 0,
    fallos: 0,
    auditoria: 0,
    descifrado: 0,
    barridos: 0,
    reaparecidos: 0,
  };

  let estudios: string[];
  try {
    estudios = await o.db.withSistema((tx) => estudiosIds(tx));
  } catch {
    throw Object.assign(new Error("no se pudo listar los estudios"), { codigo: "estudios_no_disponibles" });
  }

  /** Aviso en vivo tras el commit: sin esperarlo y sin que su fallo o su cuelgue cambien nada. */
  const avisar = (tenantId: string, destinatarios: string[]): void => {
    if (o.notificador === undefined || destinatarios.length === 0) return;
    try {
      Promise.resolve(o.notificador.avisar(tenantId, destinatarios)).catch(() => undefined);
    } catch {
      // el aviso es de mejor esfuerzo
    }
  };

  /** Borra los 3 prefijos del cliente sin transacción abierta; un prefijo que falla no impide intentar los demás. */
  const borrarPrefijos = async (tenantId: string, clienteId: string): Promise<{ objetos: number; completo: boolean }> => {
    let objetos = 0;
    let completo = true;
    try {
      for (const prefijo of prefijosCliente(tenantId, clienteId)) {
        try {
          objetos += await o.storage.eliminarPrefijo(prefijo);
        } catch {
          completo = false;
        }
      }
    } catch {
      completo = false;
    }
    return { objetos, completo };
  };

  /** Borra los 3 prefijos (sin transacción abierta) y, solo si todos terminan, marca el storage como purgado. */
  const purgarStorage = async (tenantId: string, clienteId: string): Promise<void> => {
    const { objetos, completo } = await borrarPrefijos(tenantId, clienteId);
    r.objetos += objetos;
    if (!completo) {
      r.pendientes += 1;
      log("warn", { evento: "cliente_archivos_pendientes", tenant_id: tenantId, cliente_id: clienteId, codigo: "storage_fallo" });
      return;
    }
    try {
      await o.db.withTenant({ tenantId }, (tx) => marcarArchivosPurgados(tx, clienteId));
    } catch (e) {
      r.fallos += 1;
      log("error", { evento: "cliente_purga_fallo", tenant_id: tenantId, cliente_id: clienteId, codigo: codigoDe(e) });
      return;
    }
    r.archivos += 1;
    log("info", { evento: "cliente_archivos_purgados", tenant_id: tenantId, cliente_id: clienteId, objetos });
  };

  /** Barrido de seguridad (D-9): lee en su propio withTenant y borra fuera de él; no marca ni escribe en la BD. */
  const barrer = async (tenantId: string, vistos: ReadonlySet<string>): Promise<void> => {
    let clientes: Array<{ clienteId: string }>;
    try {
      clientes = await o.db.withTenant({ tenantId }, (tx) => barridosPendientes(tx));
    } catch (e) {
      log("error", { evento: "cliente_barrido_descubrir_fallo", tenant_id: tenantId, codigo: codigoDe(e) });
      return;
    }
    for (const { clienteId } of clientes) {
      if (vistos.has(clienteId)) continue;
      const { objetos, completo } = await borrarPrefijos(tenantId, clienteId);
      r.reaparecidos += objetos;
      if (!completo) {
        log("warn", { evento: "cliente_barrido_pendiente", tenant_id: tenantId, cliente_id: clienteId, codigo: "storage_fallo" });
        continue;
      }
      r.barridos += 1;
      log(objetos > 0 ? "warn" : "info", { evento: "cliente_barrido", tenant_id: tenantId, cliente_id: clienteId, objetos });
    }
  };

  for (const tenantId of estudios) {
    let pendientes: Array<{ clienteId: string }> = [];
    try {
      pendientes = await o.db.withTenant({ tenantId }, (tx) => eliminacionesPendientes(tx));
    } catch (e) {
      r.fallos += 1;
      log("error", { evento: "cliente_purga_descubrir_fallo", tenant_id: tenantId, codigo: codigoDe(e) });
    }

    // Los clientes que esta corrida ya procesó (purga y storage) no se barren aparte: un pendiente aún no estaba purgado y marcado al
    // descubrirlo, así que o su storage se borró aquí mismo o lo completa otra corrida y el barrido del día siguiente lo recoge.
    const vistos = new Set(pendientes.map((p) => p.clienteId));
    for (const { clienteId } of pendientes) {
      let destinatarios: string[] = [];
      let purga: Purga;
      try {
        purga = await o.db.withTenant({ tenantId }, async (tx) => {
          const p = await purgar(tx, clienteId);
          if (o.notificador !== undefined && p.estado === "purgada") destinatarios = await destinatariosNuevos(tx);
          return p;
        });
      } catch (e) {
        r.fallos += 1;
        log("error", { evento: "cliente_purga_fallo", tenant_id: tenantId, cliente_id: clienteId, codigo: codigoDe(e) });
        continue;
      }

      if (purga.estado === "esperando") {
        r.esperando += 1;
        log("info", { evento: "cliente_purga_esperando", tenant_id: tenantId, cliente_id: clienteId });
        continue;
      }
      if (purga.estado === "purgada") {
        r.purgados += 1;
        log("info", { evento: "cliente_purgado", tenant_id: tenantId, cliente_id: clienteId, filas: purga.filas });
        avisar(tenantId, destinatarios);
      }
      if (purga.estado === "purgada" || purga.estado === "ya_purgada") {
        await purgarStorage(tenantId, clienteId);
      }
    }

    await barrer(tenantId, vistos);

    try {
      const ret = await o.db.withTenant({ tenantId }, (tx) => retener(tx));
      r.auditoria += ret.auditoria;
      r.descifrado += ret.descifrado;
    } catch (e) {
      log("error", { evento: "auditoria_retencion_fallo", tenant_id: tenantId, codigo: codigoDe(e) });
    }
  }

  log("info", { evento: "purgar_clientes_terminado", ...r });
  return r;
}
