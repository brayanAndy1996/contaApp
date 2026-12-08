// Soporte de las pruebas del worker de la spec 032 (T4, rojo). No es código de producción ni una prueba. Solo datos sintéticos y
// canarios; nada sale a internet (el puerto es `MockSireEscritura` o un doble). Las usan los cuatro `*.int.spec.ts` de los
// procesadores de envío.
//
// CONTRATO DE LOS PROCESADORES QUE FIJAN ESTAS PRUEBAS (T10 los implementa en `apps/worker/src/trabajos/procesadores/`):
//  - Cuatro fábricas que devuelven un `Procesador` (como `generarArchivo`): `enviarReemplazo` (`sire.reemplazo.enviar`),
//    `consultarTicket` (`sire.ticket.consultar`, también «Verificar» y «Consultar de nuevo», plan D-7), `aceptarPropuesta`
//    (`sire.propuesta.aceptar`) y `registrarPreliminar` (`sire.preliminar.registrar`).
//  - Dependencias (`DepsEnvio`, las cuatro): `db` (rol worker, `withTenant`), `storage`, `sireEscritura: SireEscritura | undefined`
//    (`undefined` = `SIRE_ESCRITURA=off`: el worker no construye el adaptador, R-4), `encolar(e)` (re-encola
//    `sire.ticket.consultar` con `disponibleDesde`; en producción lo implementa la cola, aquí un espía), `ahora?: () => Date`,
//    `logger?`. Todo lo demás sale de la fila `envio_sire` (el payload es solo `{ envioId }`).
//  - El estado del envío cambia SOLO por `public.envio_sire_transicionar` (plan D-3; contrato de BD en
//    `tests/aislamiento/envios-soporte.ts`), que también audita (D-1): el worker no escribe auditoría por su cuenta.
//  - Rechazo de negocio (parámetros inválidos, envío inexistente, de otro estudio o de otro cliente, operación que no es la del
//    procesador, estado que el procesador no atiende) = `ErrorDatos`, sin llamar a SUNAT y sin tocar el envío.
//  - `resultado` = `{ envioId, estado, ... }` (≤ 4 KB, sin secretos). Las salidas «canceladas antes de subir» devuelven normal
//    `{ estado: "cancelado", motivo }` (el envío queda `cancelado`; el trabajo se completa). Un `incierto` lanza `ErrorEnvioIncierto`
//    después de dejar el envío `incierto` (el ejecutor no lo reintenta, plan D-3/«Decisiones»).
//  - Sin transacción abierta mientras corre el puerto (008 D6).
import { randomBytes, randomUUID, createHash } from "node:crypto";
import type { ContappDb } from "@contapp/db";
import type { StorageProvider } from "@contapp/storage";
import * as sunat from "@contapp/sunat";
import type {
  EstadoTicketSire,
  LibroSire,
  SireEscritura,
  SolicitudReemplazo,
  TicketSire,
  TokenSire,
} from "@contapp/sunat";
import type { ContextoProcesador } from "../src/trabajos/ejecutor.js";
import { fijarEstado } from "./archivos.js";
import { auditoriaDe } from "./notificaciones.js";
import { canario } from "./soporte.js";
import { mundoVentas, type MundoVentas } from "./ventas.js";
import type { Escenario } from "./trabajos.js";

export { auditoriaDe };
export const PERIODO = "202610";
export type Libro = LibroSire;
export type Operacion = "reemplazar" | "aceptar" | "preliminar";
export type EstadoEnvio =
  | "pendiente"
  | "subiendo"
  | "en_proceso"
  | "con_errores"
  | "sin_errores"
  | "rechazado"
  | "incierto"
  | "sin_respuesta"
  | "cancelado"
  | "requiere_no_domiciliados"
  | "estado_desconocido";

export const TIPO_ENVIAR = "sire.reemplazo.enviar";
export const TIPO_CONSULTAR = "sire.ticket.consultar";
export const TIPO_ACEPTAR = "sire.propuesta.aceptar";
export const TIPO_PRELIMINAR = "sire.preliminar.registrar";
export const RUC_ENVIO = "20700000002";

// Lo que `@contapp/sunat` entrega con la oleada 1 (T7); se lee por nombre para que la prueba compile y falle por «no existe».
const nombres = sunat as unknown as {
  MockSireEscritura: new () => MockEscritura;
  ErrorEnvioIncierto: new (causa?: unknown) => Error;
  ErrorEnvioRechazado: new (errores: ReadonlyArray<{ cod: string; mensaje: string }>) => Error;
};
export const crearMockEscritura = (): MockEscritura => new nombres.MockSireEscritura();
export const ErrorEnvioIncierto = nombres.ErrorEnvioIncierto;
export const ErrorEnvioRechazado = nombres.ErrorEnvioRechazado;

/** Lo que `MockSireEscritura` agrega al puerto (contrato fijado por `mock/sire-escritura.mock.spec.ts`, T1). */
export interface MockEscritura extends SireEscritura {
  fallar(modo: "401" | "timeout" | "5xx" | "datos" | "incierto" | "incierto_recibido" | null, o?: { veces?: number }): void;
  guionarTicket(numTicket: string, ...estados: EstadoTicketSire[]): void;
  guionarProximoTicket(...estados: EstadoTicketSire[]): void;
  marcarNoDomiciliados(ruc: string): void;
  registro(): Array<{ operacion: "reemplazar" | "aceptar" | "preliminar"; ruc: string; periodo: string; libro: Libro; nombreArchivo?: string; bytes?: number }>;
  readonly llamadas: number;
  llamadasDe(ruc: string): number;
}

// ---------------------------------------------------------------------------------------------------------------
// Puerto controlado: delega en el mock, anota lo recibido (token y bytes incluidos: solo en memoria de la prueba) y deja
// inyectar un rechazo 422, un error arbitrario o un gancho que corre justo antes de cada operación.
// ---------------------------------------------------------------------------------------------------------------

export interface LlamadaEscritura {
  operacion: "reemplazar" | "aceptar" | "preliminar" | "consultar" | "buscar" | "reporte";
  token: string;
  /** Transacciones del worker abiertas en el instante de la llamada (0 = ninguna, 008 D6). */
  txAbiertas: number;
  solicitud: Record<string, unknown>;
  zip?: Uint8Array;
}

export class EscrituraControlada implements SireEscritura {
  readonly llamadas: LlamadaEscritura[] = [];
  /** Cuántas transacciones del worker hay abiertas ahora (lo fija `dbContada`). */
  contarTx: () => number = () => 0;
  /** Corre justo antes de cada operación (p. ej. para leer el estado del envío en ese instante). */
  antes?: (l: LlamadaEscritura) => Promise<void>;
  /** Si se define, `reemplazarPropuesta` rechaza con esta lista (422 de SUNAT). */
  rechazo?: Array<{ cod: string; mensaje: string }>;
  /** Si se define, `reemplazarPropuesta` lanza esto (p. ej. un error crudo con texto de SUNAT). */
  lanzarEnReemplazo?: Error;
  /** Bytes que devolvió `descargarReporte` (para comparar con lo guardado). */
  readonly reportes: Uint8Array[] = [];

  constructor(readonly interno: MockEscritura = crearMockEscritura()) {}

  /** Llamadas de una operación. */
  de(operacion: LlamadaEscritura["operacion"]): LlamadaEscritura[] {
    return this.llamadas.filter((l) => l.operacion === operacion);
  }

  private async anotar(
    operacion: LlamadaEscritura["operacion"],
    token: TokenSire,
    solicitud: Record<string, unknown>,
    zip?: Uint8Array,
  ): Promise<void> {
    const l: LlamadaEscritura = {
      operacion,
      token: token.token,
      txAbiertas: this.contarTx(),
      solicitud: { ...solicitud },
      ...(zip === undefined ? {} : { zip: Uint8Array.from(zip) }),
    };
    delete l.solicitud.zip;
    this.llamadas.push(l);
    if (this.antes !== undefined) await this.antes(l);
  }

  async reemplazarPropuesta(token: TokenSire, s: SolicitudReemplazo): Promise<TicketSire> {
    await this.anotar("reemplazar", token, s as unknown as Record<string, unknown>, s.zip);
    if (this.lanzarEnReemplazo !== undefined) throw this.lanzarEnReemplazo;
    if (this.rechazo !== undefined) throw new ErrorEnvioRechazado(this.rechazo);
    return this.interno.reemplazarPropuesta(token, s);
  }
  async aceptarPropuesta(token: TokenSire, s: { ruc: string; periodo: string; libro: Libro }): Promise<TicketSire> {
    await this.anotar("aceptar", token, s);
    return this.interno.aceptarPropuesta(token, s);
  }
  async registrarPreliminar(
    token: TokenSire,
    s: { ruc: string; periodo: string; libro: Libro },
  ): Promise<TicketSire | { requiereNoDomiciliados: true }> {
    await this.anotar("preliminar", token, s);
    return this.interno.registrarPreliminar(token, s);
  }
  async consultarTicket(token: TokenSire, s: { periodo: string; numTicket: string }): Promise<EstadoTicketSire> {
    await this.anotar("consultar", token, s);
    return this.interno.consultarTicket(token, s);
  }
  async buscarTicketPorArchivo(
    token: TokenSire,
    s: { periodo: string; nomArchivoImportacion: string; excluirTickets?: readonly string[] },
  ): Promise<TicketSire | null> {
    await this.anotar("buscar", token, s);
    return this.interno.buscarTicketPorArchivo(token, s);
  }
  async descargarReporte(
    token: TokenSire,
    s: { periodo: string; numTicket: string; reporte: { nombre: string; codTipo: string | null } },
  ): Promise<Uint8Array> {
    await this.anotar("reporte", token, s);
    const b = await this.interno.descargarReporte(token, s as never);
    this.reportes.push(Uint8Array.from(b));
    return b;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Dobles de la base (transacciones abiertas) y de la cola (re-encolado diferido)
// ---------------------------------------------------------------------------------------------------------------

/** Envuelve `withTenant` y cuenta las transacciones abiertas en cada instante (008 D6: ninguna durante el puerto). */
export function dbContada(db: ContappDb): { db: Pick<ContappDb, "withTenant">; abiertas: () => number } {
  let abiertas = 0;
  return {
    db: {
      withTenant: async (ctx, fn) => {
        abiertas += 1;
        try {
          return await db.withTenant(ctx, fn);
        } finally {
          abiertas -= 1;
        }
      },
    },
    abiertas: () => abiertas,
  };
}

export interface EncoladoDiferido {
  tipo: string;
  tenantId: string;
  clienteId: string;
  parametros: { envioId: string };
  disponibleDesde: Date;
  creadoPor: string | null;
}

export class ColaEspia {
  readonly encolados: EncoladoDiferido[] = [];
  readonly encolar = async (e: EncoladoDiferido): Promise<void> => {
    this.encolados.push({ ...e, parametros: { ...e.parametros } });
  };
}

/** Storage en memoria que anota lecturas y escrituras y deja correr un gancho justo antes de cada lectura. */
export class AlmacenEnvio implements StorageProvider {
  readonly guardados = new Map<string, Uint8Array>();
  readonly lecturas: string[] = [];
  readonly escrituras: string[] = [];
  alLeer?: (ruta: string) => Promise<void>;
  fallarLectura = false;

  async guardar(ruta: string, bytes: Uint8Array): Promise<void> {
    this.escrituras.push(ruta);
    this.guardados.set(ruta, Uint8Array.from(bytes));
  }
  async leer(ruta: string): Promise<Uint8Array> {
    this.lecturas.push(ruta);
    if (this.alLeer !== undefined) await this.alLeer(ruta);
    if (this.fallarLectura) throw new Error("storage no disponible");
    const b = this.guardados.get(ruta);
    if (b === undefined) throw new Error("no existe");
    return Uint8Array.from(b);
  }
  async eliminar(ruta: string): Promise<void> {
    this.guardados.delete(ruta);
  }
  volcado(): string {
    return [...this.escrituras, ...[...this.guardados.values()].map((b) => Buffer.from(b).toString("latin1"))].join("\n");
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Siembra (rol administrativo: pasa por triggers y FK, no por RLS ni grants)
// ---------------------------------------------------------------------------------------------------------------

/** `LE{RUC}{AAAAMM}00{080400|140400}02{O}{I}{M}2.zip` (043): O=1, M=1, I=1 con filas y 0 sin operaciones. */
export function nombreOficial(ruc: string, periodo: string, libro: Libro, conFilas = true): string {
  return `LE${ruc}${periodo}00${libro === "compras" ? "080400" : "140400"}02${1}${conFilas ? 1 : 0}${1}2.zip`;
}

export const sha256 = (b: Uint8Array): Buffer => createHash("sha256").update(b).digest();

export interface VersionSembrada {
  id: string;
  zip: Buffer;
  sha256: Buffer;
  nombre: string;
  ruta: string;
}

/** Versión oficial vigente (`provisional = false`) con su ZIP real guardado en `storage` (sembrada saltando triggers). */
export async function sembrarVersionEnvio(
  admin: ContappDb,
  storage: StorageProvider,
  m: Pick<MundoVentas, "T" | "u" | "c">,
  o: { libro: Libro; periodo?: string; version?: number; cambios?: { modificadas?: number; excluidas?: number; agregadas?: number } } = { libro: "compras" },
): Promise<VersionSembrada> {
  const id = randomUUID();
  const periodo = o.periodo ?? PERIODO;
  const zip = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), randomBytes(600)]);
  const nombre = nombreOficial(m.c.ruc, periodo, o.libro);
  const ruta = `archivos/${m.T}/${m.c.id}/${id}.zip`;
  await storage.guardar(ruta, zip);
  const cx = await admin.pool.connect();
  try {
    await cx.query("BEGIN");
    await cx.query("SET LOCAL session_replication_role = replica");
    await cx.query(
      `insert into archivo_generado (id, tenant_id, cliente_id, periodo, libro, version, formato_id, formato_version,
         provisional, nombre_txt, nombre_zip, sha256_txt, sha256_zip, bytes_zip, lineas, huella, modificadas, excluidas,
         agregadas, impacto_igv_dg, impacto_igv_dgng, impacto_igv_dng, impacto_igv_total, avisos, ruta, trabajo_id,
         generado_por)
       values ($1, $2, $3, $4, $5, $6, $7, '1', false, $8, $9, $10, $11, $12, 1, repeat('c', 64), $13, $14, $15,
         $16, $16, $16, '0.00', '{}'::jsonb, $17, $18, $19)`,
      [
        id,
        m.T,
        m.c.id,
        periodo,
        o.libro,
        o.version ?? 1,
        o.libro === "compras" ? "RCE-ANEXO11" : "RVIE-ANEXO3",
        nombre.replace(/\.zip$/, ".TXT"),
        nombre,
        randomBytes(32),
        sha256(zip),
        zip.length,
        o.cambios?.modificadas ?? 0,
        o.cambios?.excluidas ?? 0,
        o.cambios?.agregadas ?? 0,
        o.libro === "compras" ? "0.00" : null,
        ruta,
        randomUUID(),
        m.u,
      ],
    );
    await cx.query("COMMIT");
  } catch (e) {
    await cx.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    cx.release();
  }
  return { id, zip, sha256: sha256(zip), nombre, ruta };
}

export interface OpcionesMundo {
  libro?: Libro;
  periodo?: string;
  operacion?: Operacion;
  estado?: EstadoEnvio;
  /** Bandera por estudio (P-6); encendida por defecto. */
  habilitada?: boolean;
  /** RUC del cliente (sintético, válido); por omisión `RUC_ENVIO`. Para los centinelas del mock (T20b, F-3). */
  ruc?: string;
  /** Ticket sembrado en el envío (p. ej. de un `en_proceso`). */
  numTicket?: string | null;
  /** Antigüedad del envío (`creado_en`), para el tope de 24 h de R-6. */
  antiguedadMs?: number;
  sinCoincidenciaEn?: Date | null;
  /** Versión del archivo (solo con operación `reemplazar` por defecto; las otras la usan si `conVersion`). */
  conVersion?: boolean;
  cambios?: { modificadas?: number; excluidas?: number; agregadas?: number };
}

export interface MundoEnvio {
  m: MundoVentas;
  libro: Libro;
  periodo: string;
  envioId: string;
  version?: VersionSembrada;
}

/**
 * Estudio, cliente (RUC sintético válido), usuario, periodo `generado`, versión (con su ZIP en `storage`) y un envío sembrado
 * con el estado pedido. La bandera de escritura del estudio queda encendida salvo que se pida lo contrario.
 */
export async function mundoEnvio(
  e: Escenario,
  backend: ContappDb,
  admin: ContappDb,
  storage: StorageProvider,
  o: OpcionesMundo = {},
): Promise<MundoEnvio> {
  const libro = o.libro ?? "compras";
  const periodo = o.periodo ?? PERIODO;
  const operacion = o.operacion ?? "reemplazar";
  const m = await mundoVentas(e, backend, { ruc: o.ruc ?? RUC_ENVIO });
  await fijarEstado(admin, libro, m, "generado", periodo);
  await fijarBandera(admin, m.T, o.habilitada ?? true);
  const version =
    operacion === "reemplazar" || o.conVersion === true
      ? await sembrarVersionEnvio(admin, storage, m, { libro, periodo, ...(o.cambios === undefined ? {} : { cambios: o.cambios }) })
      : undefined;
  const envioId = await sembrarEnvio(admin, m, {
    libro,
    periodo,
    operacion,
    estado: o.estado ?? "pendiente",
    ...(version !== undefined && operacion === "reemplazar" ? { archivoId: version.id, sha256: version.sha256, nomArchivo: version.nombre } : {}),
    ...(o.numTicket === undefined ? {} : { numTicket: o.numTicket }),
    ...(o.antiguedadMs === undefined ? {} : { creadoEn: new Date(Date.now() - o.antiguedadMs) }),
    ...(o.sinCoincidenciaEn === undefined ? {} : { sinCoincidenciaEn: o.sinCoincidenciaEn }),
  });
  return { m, libro, periodo, envioId, ...(version === undefined ? {} : { version }) };
}

export async function fijarBandera(admin: ContappDb, tenantId: string, valor: boolean): Promise<void> {
  await admin.pool.query("update tenant set escritura_sire = $2 where id = $1", [tenantId, valor]);
}

export async function sembrarEnvio(
  admin: ContappDb,
  m: Pick<MundoVentas, "T" | "u" | "c">,
  o: {
    libro: Libro;
    periodo: string;
    operacion: Operacion;
    estado: EstadoEnvio;
    archivoId?: string;
    sha256?: Buffer;
    nomArchivo?: string;
    numTicket?: string | null;
    creadoEn?: Date;
    sinCoincidenciaEn?: Date | null;
  },
): Promise<string> {
  const r = await admin.pool.query(
    `insert into envio_sire (tenant_id, cliente_id, periodo, libro, operacion, archivo_id, sha256_zip, nom_archivo, estado,
                             num_ticket, creado_por, creado_en, sin_coincidencia_en)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, coalesce($12::timestamptz, now()), $13) returning id`,
    [
      m.T,
      m.c.id,
      o.periodo,
      o.libro,
      o.operacion,
      o.archivoId ?? null,
      o.sha256 ?? null,
      o.nomArchivo ?? null,
      o.estado,
      o.numTicket ?? null,
      m.u,
      o.creadoEn ?? null,
      o.sinCoincidenciaEn ?? null,
    ],
  );
  return r.rows[0].id as string;
}

/** Siembra un envío `reemplazar` ya `sin_errores` del mismo (cliente, periodo, libro): la precondición del preliminar (CA-9). */
export async function sembrarReemplazoSinErrores(
  admin: ContappDb,
  storage: StorageProvider,
  w: MundoEnvio,
): Promise<string> {
  const v = await sembrarVersionEnvio(admin, storage, w.m, { libro: w.libro, periodo: w.periodo, version: 2 });
  return sembrarEnvio(admin, w.m, {
    libro: w.libro,
    periodo: w.periodo,
    operacion: "reemplazar",
    estado: "sin_errores",
    archivoId: v.id,
    sha256: v.sha256,
    nomArchivo: v.nombre,
    numTicket: "TK-PREVIO",
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Lecturas
// ---------------------------------------------------------------------------------------------------------------

export interface FilaEnvio {
  id: string;
  estado: EstadoEnvio;
  num_ticket: string | null;
  cod_estado_sunat: string | null;
  proxima_consulta: Date | null;
  sin_coincidencia_en: Date | null;
  [columna: string]: unknown;
}

export async function envioDe(admin: ContappDb, id: string): Promise<FilaEnvio> {
  const r = await admin.pool.query("select * from envio_sire where id = $1", [id]);
  return r.rows[0] as FilaEnvio;
}

export async function erroresDe(
  admin: ContappDb,
  envioId: string,
): Promise<Array<{ cod: string; mensaje: string; linea: number | null }>> {
  const r = await admin.pool.query(
    "select cod, mensaje, linea from envio_sire_error where envio_id = $1 order by creado_en, id",
    [envioId],
  );
  return r.rows;
}

export async function estadoPeriodo(admin: ContappDb, w: MundoEnvio): Promise<string | null> {
  const sql =
    w.libro === "compras"
      ? "select estado from compra_periodo where cliente_id = $1 and periodo = $2"
      : "select estado from venta_periodo where cliente_id = $1 and periodo = $2";
  const r = await admin.pool.query(sql, [w.m.c.id, w.periodo]);
  return r.rows[0]?.estado ?? null;
}

/** Texto de todo lo que queda en BD de los envíos y su auditoría (para buscar canarios). */
export async function volcarEnvios(admin: ContappDb, estudios: string[]): Promise<string> {
  const r = await admin.pool.query(
    `select to_jsonb(t)::text as t from envio_sire t where tenant_id = any($1::uuid[])
     union all select to_jsonb(t)::text from envio_sire_error t where tenant_id = any($1::uuid[])
     union all select to_jsonb(t)::text from auditoria t where tenant_id = any($1::uuid[])
     union all select to_jsonb(t)::text from notificacion t where tenant_id = any($1::uuid[])`,
    [estudios],
  );
  return (r.rows as Array<{ t: string }>).map((f) => f.t).join("\n");
}

export async function limpiarEnvios(admin: ContappDb, estudios: string[]): Promise<void> {
  const c = await admin.pool.connect();
  try {
    await c.query("SET session_replication_role = replica");
    for (const sql of [
      "delete from envio_sire_error where tenant_id = any($1::uuid[])",
      "delete from envio_confirmacion where tenant_id = any($1::uuid[])",
      "delete from envio_sire where tenant_id = any($1::uuid[])",
      "delete from archivo_generado where tenant_id = any($1::uuid[])",
      "delete from compra_periodo where tenant_id = any($1::uuid[])",
      "delete from venta_periodo where tenant_id = any($1::uuid[])",
    ])
      await c.query(sql, [estudios]).catch(() => undefined);
  } finally {
    c.release(true); // se destruye: no vuelve al pool con session_replication_role = replica
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Contexto del procesador (lo que le pasa el ejecutor de 008)
// ---------------------------------------------------------------------------------------------------------------

export const CANARIO_TOKEN = canario("token_sire");

export interface OpcionesCtx {
  parametros?: unknown;
  /** Si se da, `conToken` falla con esto sin llamar a `usar` (no hubo token). */
  falloToken?: Error;
  tenantId?: string;
  clienteId?: string;
  token?: string;
}

export function ctxEnvio(
  m: Pick<MundoVentas, "T" | "u" | "c">,
  envioId: string,
  tipo: string,
  o: OpcionesCtx = {},
): ContextoProcesador & { llamadasConToken: number } {
  const ctx = {
    trabajo: {
      id: randomUUID(),
      tenantId: o.tenantId ?? m.T,
      clienteId: o.clienteId ?? m.c.id,
      ruc: m.c.ruc,
      tipo,
      parametros: "parametros" in o ? o.parametros : { envioId },
      intentos: 0,
      creadoPor: m.u,
    },
    llamadasConToken: 0,
    conToken: async <T>(usar: (token: string) => Promise<T>): Promise<T> => {
      ctx.llamadasConToken += 1;
      if (o.falloToken !== undefined) throw o.falloToken;
      return usar(o.token ?? CANARIO_TOKEN);
    },
  };
  return ctx;
}

/** Corre el procesador y devuelve resultado o error (sin lanzar). */
export async function intentar<R = Record<string, unknown>>(
  procesador: (ctx: ContextoProcesador) => Promise<unknown>,
  ctx: ContextoProcesador,
): Promise<{ resultado?: R; error?: Error }> {
  try {
    return { resultado: (await procesador(ctx)) as R };
  } catch (error) {
    return { error: error as Error };
  }
}

/** Ticket ya existente en el mock (para sembrar un envío `en_proceso`/`sin_respuesta` cuyo ticket SUNAT conoce). */
export async function ticketEnMock(
  mock: MockEscritura,
  w: MundoEnvio,
  zip: Uint8Array,
): Promise<string> {
  const t = await mock.reemplazarPropuesta(
    { token: "token-de-siembra", expiraEn: new Date(Date.now() + 3_600_000) },
    { ruc: w.m.c.ruc, periodo: w.periodo, libro: w.libro, nombreArchivo: nombreOficial(w.m.c.ruc, w.periodo, w.libro), zip },
  );
  return t.numTicket;
}

export const dentroDe = (d: Date, desdeMs: number, hastaMs: number, minimo: number, maximo: number): boolean =>
  d.getTime() >= desdeMs + minimo && d.getTime() <= hastaMs + maximo;

// ---------------------------------------------------------------------------------------------------------------
// Armado común de las pruebas de los procesadores
// ---------------------------------------------------------------------------------------------------------------

/** Dependencias que reciben las cuatro fábricas (ver el contrato del encabezado). */
export interface DepsEnvio {
  db: Pick<ContappDb, "withTenant">;
  storage: StorageProvider;
  sireEscritura: SireEscritura | undefined;
  encolar: (e: EncoladoDiferido) => Promise<void>;
  ahora?: () => Date;
  logger?: unknown;
}
export type FabricaProcesador = (deps: DepsEnvio) => (ctx: ContextoProcesador) => Promise<unknown>;

export interface BaseBd {
  e: Escenario;
  backend: ContappDb;
  admin: ContappDb;
  dbWorker: ContappDb;
}

export interface Armado {
  w: MundoEnvio;
  almacen: AlmacenEnvio;
  puerto: EscrituraControlada;
  cola: ColaEspia;
  logs: { llamadas: unknown[] };
  proc: (ctx: ContextoProcesador) => Promise<unknown>;
  fabrica: FabricaProcesador;
  deps: DepsEnvio;
}

/** Mundo sembrado + procesador con puerto controlado (mock), cola espía y storage en memoria. `sinPuerto` = `SIRE_ESCRITURA=off`. */
export async function armar(
  bd: BaseBd,
  fabrica: FabricaProcesador,
  o: OpcionesMundo & { sinPuerto?: boolean; puerto?: EscrituraControlada } = {},
  loggerEspia?: () => { logger: unknown; llamadas: unknown[] },
): Promise<Armado> {
  const almacen = new AlmacenEnvio();
  const w = await mundoEnvio(bd.e, bd.backend, bd.admin, almacen, o);
  const puerto = o.puerto ?? new EscrituraControlada();
  const db = dbContada(bd.dbWorker);
  puerto.contarTx = db.abiertas;
  const cola = new ColaEspia();
  const log = loggerEspia?.() ?? { logger: undefined, llamadas: [] };
  const deps: DepsEnvio = {
    db: db.db,
    storage: almacen,
    sireEscritura: o.sinPuerto === true ? undefined : puerto,
    encolar: cola.encolar,
    ...(log.logger === undefined ? {} : { logger: log.logger }),
  };
  return { w, almacen, puerto, cola, logs: { llamadas: log.llamadas }, proc: fabrica(deps), fabrica, deps };
}
