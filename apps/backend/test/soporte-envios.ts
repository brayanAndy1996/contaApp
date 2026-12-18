/* eslint-disable @typescript-eslint/no-explicit-any -- filas de BD y cuerpos JSON dinámicos en pruebas */
// Soporte de las pruebas HTTP de la spec 032 (T5, rojo): preparar/confirmar/verificar el envío a SUNAT, historial, reporte y R-7.
// Encima de `soporte-compras.ts` y `soporte-archivos.ts` (012b). No es una prueba ni código de producción. Datos sintéticos.
//
// CONTRATO DE BD QUE ASUME LA SIEMBRA (plan 032 «Tabla envio_sire», D-1 a D-5; el mismo de `tests/aislamiento/envios-soporte.ts`, T2):
//  - `envio_sire(id, tenant_id, cliente_id, periodo, libro, operacion, archivo_id, sha256_zip, nom_archivo, estado, num_ticket,
//    cod_estado_sunat, proxima_consulta, sin_coincidencia_en, creado_por, creado_en, actualizado_en)`; único parcial «un no final por
//    (tenant, cliente, periodo, libro)». Se siembra con la conexión de migraciones (sin pasar por las funciones acotadas).
//  - `envio_sire_error(tenant_id, envio_id, cod, mensaje, linea)`; `envio_confirmacion(...)`; `tenant.escritura_sire boolean`.
//  - `archivo_generado` OFICIAL (`provisional = false`, `RCE-ANEXO11`/`RVIE-ANEXO3` versión «1», nombre `LE{RUC}{AAAAMM}00{libro}02{O}{I}{M}2.zip`).
//  - El reporte de errores (P-8, plan D-10) va al storage en `envios/{tenant}/{cliente}/{envioId}.zip`, armada por `rutaReporteEnvio` de
//    `@contapp/storage` (aquí la misma gramática, única fuente de las pruebas; T11 debe usar la de `storage`).
// Las tablas y la columna de 032 no existen todavía (T8): toda siembra de envíos y la bandera fallan hasta entonces (rojo).
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createDb } from "@contapp/db";
import { abrirArchivos, prepararStorage, type Libro, type SoporteArchivos, type StoragePrueba } from "./soporte-archivos.js";
import { abrirBancoCompras, PERIODO, type Actor, type BancoCompras, type Estudio } from "./soporte-compras.js";
import type { Resp } from "./soporte.js";
import type { RespBin } from "./soporte-credenciales.js";

export { PERIODO };
export type { Actor, BancoCompras, Estudio, Libro, RespBin };
export { cumple, HEX64, rutaArchivos, sha256 } from "./soporte-archivos.js";

export type OperacionEnvio = "reemplazar" | "aceptar" | "preliminar";

/** P-11: los 6 estados no finales (ocupan el único parcial y activan R-7) y los 5 finales. */
export const ESTADOS_NO_FINALES = ["pendiente", "subiendo", "en_proceso", "incierto", "sin_respuesta", "estado_desconocido"] as const;
export const ESTADOS_FINALES = ["sin_errores", "con_errores", "rechazado", "cancelado", "requiere_no_domiciliados"] as const;
export type EstadoEnvio = (typeof ESTADOS_NO_FINALES)[number] | (typeof ESTADOS_FINALES)[number];

/** Tipo de trabajo que encola `confirmar` según la operación (plan: catálogo de la cola; params estrictos `{ envioId }`). */
export const TIPO_TRABAJO: Record<OperacionEnvio, string> = {
  reemplazar: "sire.reemplazo.enviar",
  aceptar: "sire.propuesta.aceptar",
  preliminar: "sire.preliminar.registrar",
};

export const rutaEnvios = (clienteId: string, periodo: string, libro: Libro): string =>
  `/clientes/${clienteId}/periodos/${periodo}/${libro}/envios`;

/** `LE{RUC}{AAAAMM}00{080400|140400}02{O}{I}{M}2.zip` (043): O = 1, M = 1, I = 1 con filas y 0 sin operaciones. */
export const nombreOficial = (ruc: string, periodo: string, libro: Libro, conFilas = true): string =>
  `LE${ruc}${periodo}00${libro === "compras" ? "080400" : "140400"}02${1}${conFilas ? 1 : 0}${1}2.zip`;

/** Clave del reporte de errores de un envío (plan D-10: `envios/{tenant}/{cliente}/{envioId}.zip`, sin columna nueva). */
export const rutaReporteEnvio = (tenantId: string, clienteId: string, envioId: string): string =>
  `envios/${tenantId}/${clienteId}/${envioId}.zip`;

const sha = (b: Uint8Array): Buffer => createHash("sha256").update(b).digest();

export interface VersionOficial {
  id: string;
  version: number;
  ruta: string;
  nombreZip: string;
  zip: Buffer;
  sha256Zip: string;
  lineas: number;
  modificadas: number;
  excluidas: number;
  agregadas: number;
  impactoTotal: string;
}

/** Cliente con una versión oficial vigente y el periodo del libro en el estado pedido (por omisión `generado`). */
export interface Listo {
  c: { id: string; ruc: string };
  libro: Libro;
  periodo: string;
  version: VersionOficial;
  usuario: string;
}

export interface OpcionesListo {
  libro?: Libro;
  periodo?: string;
  /** Usuario que figura como `generado_por` y `marcado_por`. */
  usuario?: string;
  provisional?: boolean;
  lineas?: number;
  modificadas?: number;
  excluidas?: number;
  agregadas?: number;
  impactoTotal?: string;
  /** Estado del periodo del libro; por omisión `generado`. */
  estadoPeriodo?: "abierto" | "revisado" | "generado" | "enviado";
  /** Bandera por estudio (P-6); por omisión encendida. */
  bandera?: boolean;
  /** `false`: el ZIP no queda en storage. */
  enStorage?: boolean;
  /** Pisa la semilla del cliente (asignaciones, credenciales, archivado…). */
  cliente?: Parameters<BancoCompras["cliente"]>[1];
  /** Cliente ya creado (otra versión u otro libro del mismo cliente). */
  existente?: { id: string; ruc: string };
}

export interface OpcionesEnvio {
  estado?: EstadoEnvio;
  operacion?: OperacionEnvio;
  numTicket?: string | null;
  codEstadoSunat?: string | null;
  /** `true`: el `incierto` ya se verificó sin coincidencia (D-4: se puede «Reenviar»). */
  sinCoincidencia?: boolean;
  creadoPor?: string;
  /** Versión del envío (por omisión la de `l`). `null`: sin archivo. */
  archivoId?: string | null;
  periodo?: string;
  libro?: Libro;
}

export interface SoporteEnvios {
  sql<T = any>(texto: string, valores?: unknown[]): Promise<T[]>;
  /** Enciende o apaga la bandera de escritura del estudio (superusuario). */
  bandera(tenantId: string, valor: boolean): Promise<void>;
  listo(E: Estudio, o?: OpcionesListo): Promise<Listo>;
  /** Otra versión oficial (la siguiente) del mismo cliente, periodo y libro; deja el ZIP en storage. */
  otraVersion(E: Estudio, l: Listo, o?: Partial<OpcionesListo>): Promise<VersionOficial>;
  estadoPeriodo(l: Pick<Listo, "c" | "libro" | "periodo">): Promise<string | null>;
  fijarPeriodo(E: Estudio, l: Pick<Listo, "c" | "libro" | "periodo" | "usuario">, estado: "abierto" | "revisado" | "generado" | "enviado"): Promise<void>;
  /** Envío sembrado con el superusuario. Devuelve su id. */
  envio(E: Estudio, l: Listo, o?: OpcionesEnvio): Promise<string>;
  filaEnvio(id: string): Promise<Record<string, any> | undefined>;
  enviosDe(clienteId: string): Promise<any[]>;
  confirmaciones(clienteId: string): Promise<any[]>;
  confirmacion(id: string): Promise<Record<string, any> | undefined>;
  /** Confirmación sembrada ya vencida, con los datos de `l`. */
  confirmacionVencida(E: Estudio, l: Listo, usuario?: string): Promise<string>;
  sembrarErrores(E: Estudio, envioId: string, n: number): Promise<void>;
  /** Deja un reporte de errores en el storage del envío (clave D-10: pide el cliente dueño del envío). */
  sembrarReporte(E: Estudio, clienteId: string, envioId: string, bytes: Uint8Array): void;
  /** Trabajos del cliente de un tipo (por SQL). */
  trabajos(clienteId: string, tipo?: string): Promise<any[]>;
  /** Filas de `auditoria` del estudio con esa acción (más reciente primero). */
  auditoria(tenantId: string, accion: string, clienteId?: string): Promise<any[]>;
  cerrar(): Promise<void>;
}

const URL_ADMIN = (): string => {
  const url = process.env.MIGRATIONS_DATABASE_URL;
  if (!url) throw new Error("falta MIGRATIONS_DATABASE_URL para las pruebas de envíos");
  return url;
};

export function abrirEnvios(v: BancoCompras, st: StoragePrueba): SoporteEnvios {
  const sql = v.b.sql;
  const admin = createDb({ rolApp: "contapp_backend", url: URL_ADMIN(), poolMax: 2 });
  const tenants = new Set<string>();

  const sembrarVersion = async (
    E: Estudio,
    c: { id: string; ruc: string },
    usuario: string,
    libro: Libro,
    periodo: string,
    o: OpcionesListo,
    version?: number,
  ): Promise<VersionOficial> => {
    const id = randomUUID();
    const ruta = `archivos/${E.tenantId}/${c.id}/${id}.zip`;
    const siguiente =
      version ??
      Number(
        (
          await sql(
            "select coalesce(max(version), 0)::int + 1 as n from archivo_generado where cliente_id = $1 and periodo = $2 and libro = $3",
            [c.id, periodo, libro],
          )
        )[0].n,
      );
    const lineas = o.lineas ?? 3;
    const nombreZip = nombreOficial(c.ruc, periodo, libro, lineas > 0);
    const nombreTxt = nombreZip.replace(/\.zip$/, ".txt");
    const zip = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), randomBytes(300)]);
    const modificadas = o.modificadas ?? (libro === "compras" ? 2 : 0);
    const excluidas = o.excluidas ?? 0;
    const agregadas = o.agregadas ?? 0;
    const impactoTotal = o.impactoTotal ?? "10.00";
    const compras = libro === "compras";
    const huella = sha(randomBytes(16)).toString("hex");

    const t = await sql(
      `insert into job_registro (tenant_id, cliente_id, ruc, tipo, cola, canal, prioridad, estado, parametros, clave_dedupe,
                                 creado_por, max_intentos, iniciado_en, terminado_en)
       values ($1, $2, $3, 'archivo.generar', 'archivos', 'ninguno', 'interactivo', 'completado', $4::jsonb,
               sha256(convert_to(gen_random_uuid()::text, 'UTF8')), $5, 3, now(), now()) returning id`,
      [E.tenantId, c.id, c.ruc, JSON.stringify({ periodo, libro, estadoVisto: "abierto", huella }), usuario],
    );
    const cx = await admin.pool.connect();
    try {
      await cx.query("BEGIN");
      await cx.query("SET LOCAL session_replication_role = replica");
      await cx.query(
        `insert into archivo_generado (id, tenant_id, cliente_id, periodo, libro, version, formato_id, formato_version, provisional,
           nombre_txt, nombre_zip, sha256_txt, sha256_zip, bytes_zip, lineas, huella, modificadas, excluidas, agregadas,
           impacto_igv_dg, impacto_igv_dgng, impacto_igv_dng, impacto_igv_total, avisos, ruta, trabajo_id, generado_por)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19,
                 $20, $21, $22, $23, $24::jsonb, $25, $26, $27)`,
        [
          id,
          E.tenantId,
          c.id,
          periodo,
          libro,
          siguiente,
          o.provisional === true ? (compras ? "RCE-REEMPLAZO" : "RVIE-REEMPLAZO") : compras ? "RCE-ANEXO11" : "RVIE-ANEXO3",
          o.provisional === true ? "0-provisional" : "1",
          o.provisional ?? false,
          nombreTxt,
          nombreZip,
          sha(randomBytes(32)),
          sha(zip),
          zip.length,
          lineas,
          huella,
          modificadas,
          excluidas,
          agregadas,
          compras ? impactoTotal : null,
          compras ? "0.00" : null,
          compras ? "0.00" : null,
          impactoTotal,
          JSON.stringify({ "R-ISC": 1 }),
          ruta,
          t[0].id,
          usuario,
        ],
      );
      await cx.query("COMMIT");
    } catch (e) {
      await cx.query("ROLLBACK").catch(() => undefined);
      throw e;
    } finally {
      cx.release(true); // se destruye: no vuelve al pool con session_replication_role = replica
    }
    if (o.enStorage !== false) {
      const destino = join(st.dir, ruta);
      mkdirSync(dirname(destino), { recursive: true });
      writeFileSync(destino, zip);
    }
    return { id, version: siguiente, ruta, nombreZip, zip, sha256Zip: sha(zip).toString("hex"), lineas, modificadas, excluidas, agregadas, impactoTotal };
  };

  const tablaPeriodo = (libro: Libro): string => (libro === "compras" ? "compra_periodo" : "venta_periodo");

  const fijarPeriodo: SoporteEnvios["fijarPeriodo"] = async (E, l, estado) => {
    await sql(
      `insert into ${tablaPeriodo(l.libro)} (tenant_id, cliente_id, periodo, estado, marcado_por, marcado_en)
       values ($1, $2, $3, $4, $5, case when $5::uuid is null then null else now() end)
       on conflict (tenant_id, cliente_id, periodo) do update set estado = excluded.estado,
         marcado_por = excluded.marcado_por, marcado_en = excluded.marcado_en`,
      [E.tenantId, l.c.id, l.periodo, estado, l.usuario],
    );
  };

  return {
    sql,
    bandera: async (tenantId, valor) => {
      tenants.add(tenantId);
      await sql("update tenant set escritura_sire = $2 where id = $1", [tenantId, valor]);
    },
    listo: async (E, o = {}) => {
      tenants.add(E.tenantId);
      const libro = o.libro ?? "compras";
      const periodo = o.periodo ?? PERIODO;
      const usuario = o.usuario ?? E.titular.id;
      const c = o.existente ?? (await v.cliente(E, o.cliente ?? {}));
      const version = await sembrarVersion(E, c, usuario, libro, periodo, o);
      const l: Listo = { c, libro, periodo, version, usuario };
      await fijarPeriodo(E, l, o.estadoPeriodo ?? "generado");
      await sql("update tenant set escritura_sire = $2 where id = $1", [E.tenantId, o.bandera ?? true]);
      return l;
    },
    otraVersion: async (E, l, o = {}) => sembrarVersion(E, l.c, l.usuario, l.libro, l.periodo, o),
    estadoPeriodo: async (l) => {
      const r = await sql(`select estado from ${tablaPeriodo(l.libro)} where cliente_id = $1 and periodo = $2`, [l.c.id, l.periodo]);
      return (r[0]?.estado as string | undefined) ?? null;
    },
    fijarPeriodo,
    envio: async (E, l, o = {}) => {
      tenants.add(E.tenantId);
      const operacion = o.operacion ?? "reemplazar";
      const reemplazar = operacion === "reemplazar";
      const archivoId = o.archivoId === undefined ? (reemplazar ? l.version.id : null) : o.archivoId;
      const r = await sql(
        `insert into envio_sire (tenant_id, cliente_id, periodo, libro, operacion, archivo_id, sha256_zip, nom_archivo, estado,
                                 num_ticket, cod_estado_sunat, sin_coincidencia_en, creado_por)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, case when $12::boolean then now() else null end, $13) returning id`,
        [
          E.tenantId,
          l.c.id,
          o.periodo ?? l.periodo,
          o.libro ?? l.libro,
          operacion,
          archivoId,
          archivoId === null ? null : Buffer.from(l.version.sha256Zip, "hex"),
          archivoId === null ? null : l.version.nombreZip,
          o.estado ?? "pendiente",
          o.numTicket === undefined ? null : o.numTicket,
          o.codEstadoSunat === undefined ? null : o.codEstadoSunat,
          o.sinCoincidencia ?? false,
          o.creadoPor ?? l.usuario,
        ],
      );
      return r[0].id as string;
    },
    filaEnvio: async (id) => (await sql("select * from envio_sire where id = $1", [id]))[0],
    enviosDe: (clienteId) => sql("select * from envio_sire where cliente_id = $1 order by creado_en, id", [clienteId]),
    confirmaciones: (clienteId) => sql("select * from envio_confirmacion where cliente_id = $1 order by creada_en, id", [clienteId]),
    confirmacion: async (id) => (await sql("select * from envio_confirmacion where id = $1", [id]))[0],
    confirmacionVencida: async (E, l, usuario) => {
      const r = await sql(
        `insert into envio_confirmacion (tenant_id, cliente_id, periodo, libro, operacion, archivo_id, sha256_zip, usuario_id,
                                         creada_en, expira_en)
         values ($1, $2, $3, $4, 'reemplazar', $5, $6, $7, now() - interval '10 minutes', now() - interval '5 minutes')
         returning id`,
        [E.tenantId, l.c.id, l.periodo, l.libro, l.version.id, Buffer.from(l.version.sha256Zip, "hex"), usuario ?? l.usuario],
      );
      return r[0].id as string;
    },
    sembrarErrores: async (E, envioId, n) => {
      await sql(
        `insert into envio_sire_error (tenant_id, envio_id, cod, mensaje, linea)
         select $1, $2, '10' || (g % 90 + 10)::text, 'Error sintetico ' || g::text, g from generate_series(1, $3::int) g`,
        [E.tenantId, envioId, n],
      );
    },
    sembrarReporte: (E, clienteId, envioId, bytes) => {
      const destino = join(st.dir, rutaReporteEnvio(E.tenantId, clienteId, envioId));
      mkdirSync(dirname(destino), { recursive: true });
      writeFileSync(destino, bytes);
    },
    trabajos: (clienteId, tipo) =>
      sql(
        `select * from job_registro where cliente_id = $1 and ($2::text is null or tipo = $2)
            and tipo in ('sire.reemplazo.enviar', 'sire.ticket.consultar', 'sire.propuesta.aceptar', 'sire.preliminar.registrar')
          order by creado_en, id`,
        [clienteId, tipo ?? null],
      ),
    auditoria: (tenantId, accion, clienteId) =>
      sql(
        `select * from auditoria where tenant_id = $1 and accion = $2 and ($3::uuid is null or cliente_id = $3) order by ocurrida_en desc, id desc`,
        [tenantId, accion, clienteId ?? null],
      ),
    cerrar: async () => {
      if (tenants.size > 0) {
        const cx = await admin.pool.connect();
        try {
          await cx.query("SET session_replication_role = replica");
          // Un DELETE estático por tabla, de la hija a la madre.
          const borrar = [
            "delete from envio_sire_error where tenant_id = any($1::uuid[])",
            "delete from envio_confirmacion where tenant_id = any($1::uuid[])",
            "delete from envio_sire where tenant_id = any($1::uuid[])",
          ];
          for (const texto of borrar) await cx.query(texto, [[...tenants]]).catch(() => undefined);
        } finally {
          cx.release(true);
        }
      }
      await admin.close();
    },
  };
}

// --- Escenario común de los archivos de prueba ------------------------------------------------------------------------------------

export interface EscenarioEnvios {
  st: StoragePrueba;
  v: BancoCompras;
  A: SoporteArchivos;
  X: SoporteEnvios;
  /** Estudio E: Dueño (`E.titular`), Administrador, Contador, Asistente, Lectura y un Asistente sin clientes asignados. */
  E: Estudio;
  /** Estudio F, ajeno a E. */
  F: Estudio;
  dueno: Actor;
  admin: Actor;
  contador: Actor;
  asistente: Actor;
  lectura: Actor;
  asistenteAjeno: Actor;
  /** Cliente de E con su versión oficial vigente, el periodo `generado` y la bandera encendida. */
  listo(o?: OpcionesListo): Promise<Listo>;
  /** Lo mismo para un cliente del estudio F. */
  listoF(o?: OpcionesListo): Promise<Listo>;
  preparar(a: Actor, l: Pick<Listo, "c" | "libro" | "periodo">, cuerpo?: unknown): Promise<Resp>;
  confirmar(a: Actor, l: Pick<Listo, "c" | "libro" | "periodo">, cuerpo?: unknown): Promise<Resp>;
  verificar(a: Actor, l: Pick<Listo, "c" | "libro" | "periodo">, envioId: string): Promise<Resp>;
  listar(a: Actor, l: Pick<Listo, "c" | "libro" | "periodo">): Promise<Resp>;
  detalle(a: Actor, l: Pick<Listo, "c" | "libro" | "periodo">, envioId: string): Promise<Resp>;
  reporte(a: Actor, l: Pick<Listo, "c" | "libro" | "periodo">, envioId: string): Promise<RespBin>;
  /** `preparar` con la versión de `l` (y la operación) esperando 200; devuelve el cuerpo. */
  prepararOk(a: Actor, l: Listo, operacion?: OperacionEnvio): Promise<{ confirmacionId: string; expiraEn: string; resumen: any }>;
  /** Cuerpo de `confirmar` con lo que el usuario debe confirmar: id, SHA-256 completo y periodo escrito. */
  cuerpoConfirmar(prep: { confirmacionId: string }, l: Listo, o?: Partial<{ confirmacionId: string; sha256Zip: string; periodoEscrito: string }>): Record<string, unknown>;
  /** `confirmar` completo (`preparar` + `confirmar`) esperando 202; devuelve `{ envioId, jobId }`. */
  enviarOk(a: Actor, l: Listo): Promise<{ envioId: string; jobId: string }>;
  /** Cierra en orden: envíos, archivos, banco y storage. */
  cerrar(): Promise<void>;
}

export async function abrirEscenarioEnvios(): Promise<EscenarioEnvios> {
  const st = prepararStorage();
  const v = await abrirBancoCompras();
  const A = await abrirArchivos(v);
  const X = abrirEnvios(v, st);
  const p = v.b.c.p.b;
  const E = await v.estudio();
  const F = await v.estudio();
  const dueno = E.titular;
  const admin = await p.miembro(E.tenantId, "admin");
  const contador = await p.miembro(E.tenantId, "contador");
  const asistente = await p.miembro(E.tenantId, "asistente");
  const lectura = await p.miembro(E.tenantId, "lectura");
  const asistenteAjeno = await p.miembro(E.tenantId, "asistente");

  const nuevo = (est: Estudio, o: OpcionesListo, responsable: string, colaboradores: string[]): Promise<Listo> =>
    X.listo(est, { ...o, ...(o.existente === undefined ? { cliente: { responsable, colaboradores, ...o.cliente } } : {}) });
  const ruta = (l: Pick<Listo, "c" | "libro" | "periodo">): string => rutaEnvios(l.c.id, l.periodo, l.libro);

  const S: EscenarioEnvios = {
    st,
    v,
    A,
    X,
    E,
    F,
    dueno,
    admin,
    contador,
    asistente,
    lectura,
    asistenteAjeno,
    listo: (o = {}) => nuevo(E, o, contador.id, [asistente.id, lectura.id]),
    listoF: (o = {}) => nuevo(F, { ...o, usuario: F.titular.id }, F.titular.id, []),
    preparar: (a, l, cuerpo) => v.llamar(a, "POST", `${ruta(l)}/preparar`, cuerpo),
    confirmar: (a, l, cuerpo) => v.llamar(a, "POST", `${ruta(l)}/confirmar`, cuerpo),
    verificar: (a, l, envioId) => v.llamar(a, "POST", `${ruta(l)}/${envioId}/verificar`, {}),
    listar: (a, l) => v.llamar(a, "GET", ruta(l)),
    detalle: (a, l, envioId) => v.llamar(a, "GET", `${ruta(l)}/${envioId}`),
    reporte: (a, l, envioId) => v.bin(a, "GET", `${ruta(l)}/${envioId}/reporte`),
    prepararOk: async (a, l, operacion = "reemplazar") => {
      const r = await S.preparar(a, l, { versionId: l.version.id, operacion });
      if (r.status !== 200) throw new Error(`preparar esperaba 200 y respondió ${r.status}: ${r.text.slice(0, 300)}`);
      return r.body;
    },
    cuerpoConfirmar: (prep, l, o = {}) => ({
      confirmacionId: prep.confirmacionId,
      sha256Zip: l.version.sha256Zip,
      periodoEscrito: l.periodo,
      ...o,
    }),
    enviarOk: async (a, l) => {
      const prep = await S.prepararOk(a, l);
      const r = await S.confirmar(a, l, S.cuerpoConfirmar(prep, l));
      if (r.status !== 202) throw new Error(`confirmar esperaba 202 y respondió ${r.status}: ${r.text.slice(0, 300)}`);
      return r.body;
    },
    cerrar: async () => {
      try {
        await X.cerrar();
      } finally {
        try {
          await A.cerrar();
        } finally {
          try {
            await v.cerrar();
          } finally {
            st.restaurar();
          }
        }
      }
    },
  };
  return S;
}
