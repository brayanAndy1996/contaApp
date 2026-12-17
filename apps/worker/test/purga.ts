// Soporte de las pruebas del procesador `cliente.purgar` (spec 037, T4). No es código de producción ni una prueba.
//
// CONTRATO del worker que fijan estas pruebas (T10 lo implementa), en `procesadores/purgar-clientes.ts`:
//   `purgarClientes({ db, storage, notificador?, logger?, reloj? }): Promise<ResultadoPurgarClientes>`
//   - `db`: `Pick<ContappDb, "withTenant" | "withSistema">` del rol contapp_worker. `storage`: `StoragePurga` (`eliminarPrefijo`).
//   - Estudios: `withSistema(estudiosIds)`. Por estudio, cada paso en SU PROPIO `withTenant({ tenantId })` (sin `trabajoId`: es trabajo de
//     sistema, sin fila en job_registro; nunca anidados):
//       1) descubre con `select cliente_id from cliente_eliminacion where cancelada_en is null and (…vencida… or …archivos pendientes…)`
//          con el corte en SQL (`now()`), sin parámetros de fecha;
//       2) por cliente: `select cliente_eliminacion_purgar($1::uuid)` con `[clienteId]` → `{ estado, conteos }`; si hay `notificador`, en la MISMA
//          transacción lee `destinatariosNuevos(tx)` (solo cuando `estado = 'purgada'`);
//       3) TRAS EL COMMIT, si `estado` es `purgada` o `ya_purgada`: `storage.eliminarPrefijo` sobre los 5 prefijos `archivos|xml|buzon|importaciones|envios/{t}/{c}/`
//          (sin transacción abierta) y solo si los 4 terminan bien, en un `withTenant` nuevo `select cliente_eliminacion_archivos_purgados($1::uuid)`;
//          con `esperando`, `cancelada` o `no_vencida` no toca el storage ni marca nada;
//       4) tras el commit del paso 2 avisa `notificador.avisar(tenantId, destinatarios)` sin esperarlo y sin que su fallo o su cuelgue cambien nada;
//       5) al final del estudio, `select auditoria_retencion_purgar()` → `{ auditoria, descifrado }` en su propio `withTenant`.
//   - Un fallo de un cliente (BD o storage) no detiene a los demás ni a la retención; la siguiente corrida diaria lo reintenta.
//   - Logs y resultado: solo ids y conteos. Nunca el mensaje de un error, un RUC, una razón social ni una ruta/prefijo. Eventos (valores
//     escalares): `cliente_purgado {tenant_id, cliente_id, filas}` (filas = suma de los valores NUMÉRICOS de `conteos`),
//     `cliente_purga_esperando {tenant_id, cliente_id}`, `cliente_purga_fallo {tenant_id, cliente_id, codigo}` (SQLSTATE o `desconocido`),
//     `cliente_archivos_purgados {tenant_id, cliente_id, objetos}`, `cliente_archivos_pendientes {tenant_id, cliente_id, codigo: "storage_fallo"}`,
//     `auditoria_retencion_fallo {tenant_id, codigo}` y, al final, `purgar_clientes_terminado` con el `ResultadoPurgarClientes`.
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ContappDb } from "@contapp/db";

/** Forma del puerto `StoragePurga` (plan 037, Contratos: Storage); estructural para no depender de T7. */
export interface StoragePurgaProbada {
  eliminarPrefijo(prefijo: string): Promise<number>;
}

export type EstadoPurga =
  | "purgada"
  | "esperando"
  | "ya_purgada"
  | "cancelada"
  | "no_vencida";

/** Resultado que fija el contrato: solo conteos. */
export interface ResultadoPurgarClientes {
  /** Clientes cuya BD se purgó en esta corrida (`estado = purgada`). */
  purgados: number;
  /** Clientes con un trabajo en vuelo: no se tocó nada. */
  esperando: number;
  /** Clientes cuyo storage quedó borrado y marcado en esta corrida. */
  archivos: number;
  /** Objetos borrados del storage (suma de lo que devolvió `eliminarPrefijo`). */
  objetos: number;
  /** Clientes cuyo storage falló: quedan sin marcar para la siguiente corrida. */
  pendientes: number;
  /** Clientes cuya llamada a la BD falló. */
  fallos: number;
  /** Filas de `auditoria` y de `auditoria_descifrado` con más de 5 años que se borraron. */
  auditoria: number;
  descifrado: number;
  /** Barrido de 30 días (D-9, CA-13): clientes cuyos 5 prefijos se volvieron a borrar sin fallos. */
  barridos: number;
  /** Barrido de 30 días (D-9, CA-13): objetos que reaparecieron bajo un cliente purgado y se borraron. */
  reaparecidos: number;
}

export interface OpcionesPurgarClientes {
  db: Pick<ContappDb, "withTenant" | "withSistema">;
  storage: StoragePurgaProbada;
  notificador?: { avisar(tenantId: string, usuarioIds: string[]): Promise<void> };
  logger?: unknown;
  reloj?: unknown;
}

export type PurgarClientes = (
  o: OpcionesPurgarClientes,
) => Promise<ResultadoPurgarClientes>;

/** El módulo aún no existe (lo crea T10): se pide por nombre para que las pruebas compilen y fallen por ausencia. */
export async function cargarPurgarClientes(): Promise<PurgarClientes> {
  const archivo = fileURLToPath(
    new URL("../src/trabajos/procesadores/purgar-clientes.ts", import.meta.url),
  );
  if (!existsSync(archivo))
    throw new Error(
      "procesadores/purgar-clientes.ts aún no existe (lo crea T10): rojo por ausencia",
    );
  const ruta = archivo.replace(/\.ts$/, ".js");
  const m = (await import(/* @vite-ignore */ ruta)) as Record<string, unknown>;
  if (typeof m.purgarClientes !== "function")
    throw new Error("purgar-clientes.ts no exporta `purgarClientes`");
  return m.purgarClientes as PurgarClientes;
}

// ---------------------------------------------------------------------------------------------------------------
// Doble de StoragePurga
// ---------------------------------------------------------------------------------------------------------------

export const CARPETAS = ["archivos", "xml", "buzon", "importaciones", "envios"] as const; // importaciones: spec 044; envios: 032 (D-10)
const FORMA_PREFIJO =
  /^(archivos|xml|buzon|importaciones|envios)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/$/;

/** Los 5 prefijos `archivos|xml|buzon|importaciones|envios/{t}/{c}/` de un cliente (como `prefijosCliente` de @contapp/storage). */
export const prefijosDe = (tenantId: string, clienteId: string): string[] =>
  CARPETAS.map((c) => `${c}/${tenantId}/${clienteId}/`);

/** Texto que el doble mete en el error: si aparece en un log o en un resultado, el worker filtra mal. */
export const CANARIO_STORAGE = "CANARIO-storage-ruta-con-secreto";

/**
 * Doble en memoria de `StoragePurga` con fallo programable. Como el real: solo acepta `^(archivos|xml|buzon|importaciones|envios)/<uuid>/<uuid>/$`
 * (si no, lanza sin borrar), borra los objetos que cuelgan del prefijo y devuelve cuántos (0 si no hay: idempotente).
 */
export class StoragePurgaDoble implements StoragePurgaProbada {
  /** Cada prefijo recibido, en orden (aunque falle). */
  readonly llamadas: string[] = [];
  readonly objetos = new Set<string>();
  /** Se ejecuta al recibir una llamada, antes de borrar o fallar (p. ej. para leer la BD en ese instante). */
  alLlamar?: (prefijo: string) => void | Promise<void>;
  private readonly fallos = new Map<string, number>();

  /** Siembra `n` objetos bajo cada uno de los 5 prefijos del cliente; devuelve sus rutas. */
  sembrar(tenantId: string, clienteId: string, n = 2): string[] {
    const rutas: string[] = [];
    for (const p of prefijosDe(tenantId, clienteId))
      for (let i = 0; i < n; i++) {
        const r = `${p}${randomUUID()}`;
        this.objetos.add(r);
        rutas.push(r);
      }
    return rutas;
  }

  /** Las próximas `veces` llamadas con ese prefijo exacto fallan (`Infinity`: siempre). */
  fallarEn(prefijo: string, veces = 1): void {
    this.fallos.set(prefijo, veces);
  }

  /** Objetos que quedan bajo el prefijo. */
  quedan(prefijo: string): string[] {
    return [...this.objetos].filter((r) => r.startsWith(prefijo)).sort();
  }

  /** Objetos que quedan de un cliente (los 5 prefijos). */
  quedanDe(tenantId: string, clienteId: string): string[] {
    return prefijosDe(tenantId, clienteId).flatMap((p) => this.quedan(p));
  }

  /** Llamadas que corresponden a un estudio (la BD de pruebas puede traer clientes ajenos pendientes). */
  llamadasDe(tenantId: string): string[] {
    return this.llamadas.filter((p) => p.split("/")[1] === tenantId);
  }

  async eliminarPrefijo(prefijo: string): Promise<number> {
    this.llamadas.push(prefijo);
    await this.alLlamar?.(prefijo);
    if (!FORMA_PREFIJO.test(prefijo))
      throw new Error("prefijo con forma inválida");
    const restantes = this.fallos.get(prefijo) ?? 0;
    if (restantes > 0) {
      this.fallos.set(prefijo, restantes - 1);
      throw new Error(`${CANARIO_STORAGE} ${prefijo}`);
    }
    const borrados = this.quedan(prefijo);
    for (const r of borrados) this.objetos.delete(r);
    return borrados.length;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Siembra de integración (con el rol administrativo)
// ---------------------------------------------------------------------------------------------------------------

export type EstadoSolicitud = "vencida" | "en_plazo" | "cancelada";

/**
 * Archiva el cliente y le crea su `cliente_eliminacion`: `vencida` (solicitada hace 8 días, purga hace 1), `en_plazo` (solicitada hace 1 día,
 * purga en 6) o `cancelada` (vencida pero cancelada hace 2 días). Siempre `purga_en = solicitada_en + 7 días`. Con superusuario: las
 * funciones de solicitud son de T9.
 */
export async function sembrarEliminacion(
  admin: ContappDb,
  tenantId: string,
  clienteId: string,
  solicitadaPor: string,
  estado: EstadoSolicitud = "vencida",
): Promise<void> {
  await admin.pool.query(
    "update cliente set archivado_at = now() - interval '8 days' where id = $1",
    [clienteId],
  );
  await admin.pool.query(
    `insert into cliente_eliminacion (tenant_id, cliente_id, solicitada_en, solicitada_por, purga_en, cancelada_en, cancelada_por)
     values ($1, $2,
             case when $4 = 'en_plazo' then now() - interval '1 day' else now() - interval '8 days' end,
             $3,
             case when $4 = 'en_plazo' then now() + interval '6 days' else now() - interval '1 day' end,
             case when $4 = 'cancelada' then now() - interval '2 days' else null end,
             case when $4 = 'cancelada' then $3::uuid else null end)`,
    [tenantId, clienteId, solicitadaPor, estado],
  );
}

export interface FilaEliminacion {
  purgada_en: Date | null;
  archivos_purgados_en: Date | null;
  cancelada_en: Date | null;
}

export async function filaEliminacion(
  admin: ContappDb,
  clienteId: string,
): Promise<FilaEliminacion | undefined> {
  const r = await admin.pool.query(
    "select purgada_en, archivos_purgados_en, cancelada_en from cliente_eliminacion where cliente_id = $1 order by solicitada_en desc limit 1",
    [clienteId],
  );
  return r.rows[0] as FilaEliminacion | undefined;
}

const SQL_CONTAR = {
  cliente: "select count(*)::int as n from cliente where id = $1",
  credencial: "select count(*)::int as n from credencial where cliente_id = $1",
  asignacion: "select count(*)::int as n from asignacion where cliente_id = $1",
  job_registro: "select count(*)::int as n from job_registro where cliente_id = $1",
  auditoria_descifrado:
    "select count(*)::int as n from auditoria_descifrado where cliente_id = $1",
} as const;

export async function contar(
  admin: ContappDb,
  tabla: keyof typeof SQL_CONTAR,
  clienteId: string,
): Promise<number> {
  const r = await admin.pool.query(SQL_CONTAR[tabla], [clienteId]);
  return r.rows[0].n as number;
}

/** Trabajo del cliente en `ejecutando` (un trabajo en vuelo: la purga debe esperar). Devuelve su id. */
export async function trabajoEjecutando(
  admin: ContappDb,
  tenantId: string,
  clienteId: string,
  ruc: string,
): Promise<string> {
  const r = await admin.pool.query(
    `insert into job_registro (tenant_id, cliente_id, ruc, tipo, cola, canal, prioridad, estado, parametros, clave_dedupe, intentos, max_intentos, iniciado_en)
     values ($1, $2, $3, 'prueba.eco', 'sire', 'sire', 'interactivo', 'ejecutando', '{"n":1}',
             decode(md5(random()::text) || md5(random()::text), 'hex'), 0, 4, now()) returning id`,
    [tenantId, clienteId, ruc],
  );
  return r.rows[0].id as string;
}

/** Termina el trabajo (UPDATE: nunca DELETE) para que la purga ya no tenga que esperar. */
export async function terminarTrabajo(
  admin: ContappDb,
  trabajoId: string,
): Promise<void> {
  await admin.pool.query(
    "update job_registro set estado = 'completado', terminado_en = now(), actualizado_en = now() where id = $1",
    [trabajoId],
  );
}

/** Borra `cliente_eliminacion` de los estudios (sin triggers, conexión descartable). Llamar antes de `Escenario.limpiar`. */
export async function limpiarEliminaciones(
  admin: ContappDb,
  estudios: string[],
): Promise<void> {
  if (estudios.length === 0) return;
  const c = await admin.pool.connect();
  try {
    await c.query("SET session_replication_role = replica");
    await c
      .query("delete from cliente_eliminacion where tenant_id = any($1::uuid[])", [estudios])
      .catch(() => undefined);
  } catch {
    // limpieza de mejor esfuerzo
  } finally {
    c.release(true);
  }
}

/** Fila de `auditoria` con fecha propia (superusuario; el INSERT no pasa por el trigger de inmutabilidad). Devuelve su id. */
export async function auditoriaAntigua(
  admin: ContappDb,
  tenantId: string,
  antiguedad: string,
  marca: string,
): Promise<string> {
  const id = randomUUID();
  await admin.pool.query(
    `insert into auditoria (id, tenant_id, ocurrida_en, actor_tipo, accion, cliente_id, entidad, datos)
     values ($1, $2, date_trunc('milliseconds', now() - $3::interval), 'sistema', 'cliente.creado', null, 'cliente', jsonb_build_object('marca', $4::text))`,
    [id, tenantId, antiguedad, marca],
  );
  return id;
}

/** Fila de `auditoria_descifrado` con fecha propia. Devuelve su id. */
export async function descifradoAntiguo(
  admin: ContappDb,
  tenantId: string,
  antiguedad: string,
): Promise<string> {
  const id = randomUUID();
  await admin.pool.query(
    `insert into auditoria_descifrado (id, tenant_id, credencial_id, cliente_id, tipo, motivo, resultado, created_at)
     values ($1, $2, gen_random_uuid(), null, 'sol', 'verificar', 'ok', date_trunc('milliseconds', now() - $3::interval))`,
    [id, tenantId, antiguedad],
  );
  return id;
}

const SQL_VIVOS = {
  auditoria: "select id from auditoria where id = any($1::uuid[]) order by id",
  auditoria_descifrado:
    "select id from auditoria_descifrado where id = any($1::uuid[]) order by id",
} as const;

export async function idsVivos(
  admin: ContappDb,
  tabla: keyof typeof SQL_VIVOS,
  ids: string[],
): Promise<string[]> {
  const r = await admin.pool.query(SQL_VIVOS[tabla], [ids]);
  return (r.rows as Array<{ id: string }>).map((f) => f.id);
}
