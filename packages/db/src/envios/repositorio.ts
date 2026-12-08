// Acceso a BD del envío a SUNAT (spec 032) para backend y worker. Escribe SOLO por las funciones acotadas de 0102
// (`envio_sire_preparar` y `_confirmar` del backend con usuario; `envio_sire_transicionar` del worker; el interruptor del super-admin
// por `auth.estudio_escritura_sire_fijar`), que validan, bloquean y auditan (D-1). Lee con la RLS del estudio (`withTenant`).
// SQL estático con parámetros posicionales; filas en camelCase; errores solo con SQLSTATE y motivo (EnviosRepoError).
import type { ESTADOS_ENVIO_SIRE_BD, OPERACIONES_ENVIO_SIRE_BD } from "../schema/envios";
import {
  ARGUMENTO_INVALIDO,
  consultarEnvios,
  EnviosRepoError,
  esUuidEnvio,
  exigirUuid,
  type FilaEnvio,
  type TxEnvios,
} from "./errores";

export type LibroEnvioSire = "compras" | "ventas";
export type OperacionEnvioSire = (typeof OPERACIONES_ENVIO_SIRE_BD)[number];
export type EstadoEnvioSire = (typeof ESTADOS_ENVIO_SIRE_BD)[number];

/** Error de SUNAT de un envío (R-8): código, mensaje (≤ 500, ya saneado) y línea del archivo si la hay. */
export interface ErrorSunatEnvio {
  cod: string;
  mensaje: string;
  linea: number | null;
}

export interface EnvioSireFila {
  id: string;
  clienteId: string;
  periodo: string;
  libro: LibroEnvioSire;
  operacion: OperacionEnvioSire;
  archivoId: string | null;
  sha256Zip: Buffer | null;
  nomArchivo: string | null;
  estado: EstadoEnvioSire;
  numTicket: string | null;
  codEstadoSunat: string | null;
  proximaConsulta: Date | null;
  sinCoincidenciaEn: Date | null;
  creadoPor: string;
  creadoEn: Date;
  actualizadoEn: Date;
}

export interface ConfirmacionEnvioFila {
  id: string;
  clienteId: string;
  periodo: string;
  libro: LibroEnvioSire;
  operacion: OperacionEnvioSire;
  archivoId: string | null;
  sha256Zip: Buffer | null;
  usuarioId: string;
  creadaEn: Date;
  expiraEn: Date;
  usadaEn: Date | null;
  envioId: string | null;
}

/** Máximo de errores de SUNAT que se guardan y se muestran por envío (R-8). */
export const MAX_ERRORES_ENVIO_BD = 200;

const PERIODO = /^[0-9]{4}(0[1-9]|1[0-2])$/;
const LIBROS: readonly string[] = ["compras", "ventas"];
const NO_FINALES = `('pendiente', 'subiendo', 'en_proceso', 'incierto', 'sin_respuesta', 'estado_desconocido')`;
const COLUMNAS = `id, cliente_id, periodo::text as periodo, libro, operacion, archivo_id, sha256_zip, nom_archivo, estado, num_ticket,
  cod_estado_sunat, proxima_consulta, sin_coincidencia_en, creado_por, creado_en, actualizado_en`;

const SQL = {
  preparar: "select public.envio_sire_preparar($1::uuid, $2::char(6), $3::text, $4::text, $5::uuid) as id",
  confirmar: "select public.envio_sire_confirmar($1::uuid, $2::bytea, $3::char(6)) as id",
  transicionar:
    "select public.envio_sire_transicionar($1::uuid, $2::text, $3::text, $4::text, $5::timestamptz, $6::jsonb) as estado",
  bandera: "select auth.estudio_escritura_sire_fijar($1::bytea, $2::uuid, $3::boolean) as habilitada",
  encolarConsulta:
    "select id, nuevo, estado, creado_en from public.envio_sire_encolar_consulta($1::uuid, $2::timestamptz)",
  leer: `select ${COLUMNAS} from envio_sire where id = $1`,
  listar: `select ${COLUMNAS} from envio_sire where cliente_id = $1 and periodo = $2::bpchar and libro = $3
    order by creado_en desc, id desc limit $4`,
  enCurso: `select ${COLUMNAS} from envio_sire where cliente_id = $1 and periodo = $2::bpchar and libro = $3
    and estado in ${NO_FINALES} limit 1`,
  errores: `select cod, mensaje, linea from envio_sire_error where envio_id = $1 order by creado_en, id limit $2`,
  contarErrores: "select count(*)::int as n from envio_sire_error where envio_id = $1",
  confirmacion: `select id, cliente_id, periodo::text as periodo, libro, operacion, archivo_id, sha256_zip, usuario_id, creada_en,
    expira_en, usada_en, envio_id from envio_confirmacion where id = $1`,
  escritura: "select escritura_sire from tenant where id = nullif(current_setting('app.tenant_id', true), '')::uuid",
} as const;

const aEnvio = (f: FilaEnvio): EnvioSireFila => ({
  id: f.id,
  clienteId: f.cliente_id,
  periodo: f.periodo,
  libro: f.libro,
  operacion: f.operacion,
  archivoId: f.archivo_id ?? null,
  sha256Zip: f.sha256_zip ?? null,
  nomArchivo: f.nom_archivo ?? null,
  estado: f.estado,
  numTicket: f.num_ticket ?? null,
  codEstadoSunat: f.cod_estado_sunat ?? null,
  proximaConsulta: f.proxima_consulta ?? null,
  sinCoincidenciaEn: f.sin_coincidencia_en ?? null,
  creadoPor: f.creado_por,
  creadoEn: f.creado_en,
  actualizadoEn: f.actualizado_en,
});

const aConfirmacion = (f: FilaEnvio): ConfirmacionEnvioFila => ({
  id: f.id,
  clienteId: f.cliente_id,
  periodo: f.periodo,
  libro: f.libro,
  operacion: f.operacion,
  archivoId: f.archivo_id ?? null,
  sha256Zip: f.sha256_zip ?? null,
  usuarioId: f.usuario_id,
  creadaEn: f.creada_en,
  expiraEn: f.expira_en,
  usadaEn: f.usada_en ?? null,
  envioId: f.envio_id ?? null,
});

function exigirSerie(s: { clienteId: unknown; periodo: unknown; libro: unknown }): void {
  if (!esUuidEnvio(s.clienteId) || typeof s.periodo !== "string" || !PERIODO.test(s.periodo))
    throw new EnviosRepoError(ARGUMENTO_INVALIDO);
  if (typeof s.libro !== "string" || !LIBROS.includes(s.libro)) throw new EnviosRepoError(ARGUMENTO_INVALIDO);
}

const unId = (filas: FilaEnvio[]): string => {
  const id = filas[0]?.id;
  if (typeof id !== "string") throw new EnviosRepoError("desconocido");
  return id;
};

// ---- Escritura (funciones acotadas) ----------------------------------------------------------------------------------------------

/**
 * Backend (`withTenant` con usuario): crea la confirmación de un solo uso (5 min) ligada al usuario, a la versión y a su SHA-256 y
 * devuelve su id. `archivoId` solo cuenta para `reemplazar`. CA409 con motivo escritura_apagada | envio_en_curso | version_no_vigente |
 * formato_no_oficial | periodo_no_generado; P0002 cliente o versión ajenos; 55000 cliente archivado; 42501 sin usuario o membresía.
 */
export async function prepararEnvio(
  tx: TxEnvios,
  e: { clienteId: string; periodo: string; libro: LibroEnvioSire; operacion: OperacionEnvioSire; archivoId: string | null },
): Promise<string> {
  exigirSerie(e);
  if (e.archivoId !== null && !esUuidEnvio(e.archivoId)) throw new EnviosRepoError(ARGUMENTO_INVALIDO);
  return unId(await consultarEnvios(tx, SQL.preparar, [e.clienteId, e.periodo, e.libro, e.operacion, e.archivoId]));
}

/**
 * Backend: consume la confirmación (doble confirmación, R-5) y crea el envío `pendiente`; devuelve su id. Un reenvío desde un
 * `incierto` verificado sin coincidencia lo cancela en la misma transacción (D-4). CA409 confirmacion_ajena | _usada | _vencida |
 * escritura_apagada | version_no_vigente | periodo_no_generado | envio_en_curso; CA422 sha256_distinto | periodo_escrito_distinto.
 */
export async function confirmarEnvio(
  tx: TxEnvios,
  e: { confirmacionId: string; sha256: Buffer | null; periodoEscrito: string },
): Promise<string> {
  const id = exigirUuid(e.confirmacionId);
  if (e.sha256 !== null && (!Buffer.isBuffer(e.sha256) || e.sha256.length !== 32))
    throw new EnviosRepoError(ARGUMENTO_INVALIDO);
  if (typeof e.periodoEscrito !== "string" || e.periodoEscrito.length !== 6) throw new EnviosRepoError(ARGUMENTO_INVALIDO);
  return unId(await consultarEnvios(tx, SQL.confirmar, [id, e.sha256, e.periodoEscrito]));
}

/**
 * Worker (`withTenant` del estudio del trabajo): única vía de `estado` (plan D-3). Devuelve el estado resultante. CA409
 * transicion_invalida; 22023 destino, ticket o errores mal formados; P0002 envío ajeno o inexistente.
 */
export async function transicionarEnvio(
  tx: TxEnvios,
  e: {
    envioId: string;
    hacia: EstadoEnvioSire;
    cod?: string | null;
    ticket?: string | null;
    proxima?: Date | null;
    errores?: readonly ErrorSunatEnvio[] | null;
  },
): Promise<EstadoEnvioSire> {
  const id = exigirUuid(e.envioId);
  if (e.errores != null && (!Array.isArray(e.errores) || e.errores.length > MAX_ERRORES_ENVIO_BD))
    throw new EnviosRepoError(ARGUMENTO_INVALIDO);
  const errores =
    e.errores == null
      ? null
      : JSON.stringify(e.errores.map((x) => ({ cod: x.cod, mensaje: x.mensaje, linea: x.linea ?? null })));
  const [f] = await consultarEnvios(tx, SQL.transicionar, [
    id,
    e.hacia,
    e.cod ?? null,
    e.ticket ?? null,
    e.proxima ?? null,
    errores,
  ]);
  if (typeof f?.estado !== "string") throw new EnviosRepoError("desconocido");
  return f.estado as EstadoEnvioSire;
}

/** Trabajo `sire.ticket.consultar` que dejó (o que ya había) `encolarConsultaTicket`. */
export interface ConsultaTicketEncolada {
  trabajoId: string;
  /** `false`: ya había una consulta en cola del envío (o dos en curso) y se devolvió esa. */
  nuevo: boolean;
  estado: string;
  creadoEn: Date;
}

/**
 * Worker (`withTenant` del estudio del trabajo; plan D-22): encola la siguiente consulta del ticket del envío (`programado`, con su
 * `disponibleDesde`) con la función acotada de 0104, que fija el resto y no duplica la que ya esté en cola. CA409 transicion_invalida
 * si el envío ya es final; P0002 envío ajeno o inexistente; 22023 entrada inválida (sin ir a la BD); 42501 sin estudio.
 */
export async function encolarConsultaTicket(
  tx: TxEnvios,
  e: { envioId: string; disponibleDesde: Date },
): Promise<ConsultaTicketEncolada> {
  const id = exigirUuid(e.envioId);
  if (!(e.disponibleDesde instanceof Date) || Number.isNaN(e.disponibleDesde.getTime()))
    throw new EnviosRepoError(ARGUMENTO_INVALIDO);
  const [f] = await consultarEnvios(tx, SQL.encolarConsulta, [id, e.disponibleDesde]);
  if (typeof f?.id !== "string") throw new EnviosRepoError("desconocido");
  return { trabajoId: f.id, nuevo: f.nuevo === true, estado: String(f.estado), creadoEn: new Date(f.creado_en) };
}

/**
 * Super-admin (conexión del backend, sin estudio): enciende o apaga la escritura ante SUNAT de un estudio (P-6). 42501 sesión que no
 * es de plataforma vigente; P0002 estudio inexistente. Devuelve el valor nuevo.
 */
export async function fijarEscrituraSire(
  tx: TxEnvios,
  e: { tokenHash: Buffer; tenantId: string; habilitada: boolean },
): Promise<boolean> {
  if (!Buffer.isBuffer(e.tokenHash) || typeof e.habilitada !== "boolean") throw new EnviosRepoError(ARGUMENTO_INVALIDO);
  const [f] = await consultarEnvios(tx, SQL.bandera, [e.tokenHash, exigirUuid(e.tenantId), e.habilitada]);
  if (typeof f?.habilitada !== "boolean") throw new EnviosRepoError("desconocido");
  return f.habilitada;
}

// ---- Lectura (RLS del estudio) ---------------------------------------------------------------------------------------------------

/** El envío del estudio, o `null` (un id que no es uuid no existe: no va a la BD). */
export async function leerEnvio(tx: TxEnvios, envioId: string): Promise<EnvioSireFila | null> {
  if (!esUuidEnvio(envioId)) return null;
  const [f] = await consultarEnvios(tx, SQL.leer, [envioId]);
  return f ? aEnvio(f) : null;
}

/** Historial de envíos del (cliente, periodo, libro), del más reciente al más antiguo (hasta `limite`, 50 por defecto). */
export async function listarEnvios(
  tx: TxEnvios,
  s: { clienteId: string; periodo: string; libro: LibroEnvioSire },
  limite = 50,
): Promise<EnvioSireFila[]> {
  if (!esUuidEnvio(s.clienteId)) return [];
  exigirSerie(s);
  const n = Number.isSafeInteger(limite) && limite > 0 ? Math.min(limite, 200) : 50;
  return (await consultarEnvios(tx, SQL.listar, [s.clienteId, s.periodo, s.libro, n])).map(aEnvio);
}

/** El envío no final del (cliente, periodo, libro), si lo hay (R-2, R-7: para el 409 del backend). */
export async function envioEnCurso(
  tx: TxEnvios,
  s: { clienteId: string; periodo: string; libro: LibroEnvioSire },
): Promise<EnvioSireFila | null> {
  if (!esUuidEnvio(s.clienteId)) return null;
  exigirSerie(s);
  const [f] = await consultarEnvios(tx, SQL.enCurso, [s.clienteId, s.periodo, s.libro]);
  return f ? aEnvio(f) : null;
}

/** Errores de SUNAT del envío en el orden recibido (hasta 200) y el total guardado. */
export async function erroresDeEnvio(
  tx: TxEnvios,
  envioId: string,
  limite = MAX_ERRORES_ENVIO_BD,
): Promise<{ errores: ErrorSunatEnvio[]; total: number }> {
  if (!esUuidEnvio(envioId)) return { errores: [], total: 0 };
  const n = Number.isSafeInteger(limite) && limite > 0 ? Math.min(limite, MAX_ERRORES_ENVIO_BD) : MAX_ERRORES_ENVIO_BD;
  const filas = await consultarEnvios(tx, SQL.errores, [envioId, n]);
  const [t] = await consultarEnvios(tx, SQL.contarErrores, [envioId]);
  return {
    errores: filas.map((f) => ({ cod: f.cod, mensaje: f.mensaje, linea: f.linea ?? null })),
    total: Number(t?.n ?? 0),
  };
}

/** La confirmación del estudio, o `null`. */
export async function leerConfirmacionEnvio(tx: TxEnvios, id: string): Promise<ConfirmacionEnvioFila | null> {
  if (!esUuidEnvio(id)) return null;
  const [f] = await consultarEnvios(tx, SQL.confirmacion, [id]);
  return f ? aConfirmacion(f) : null;
}

/** Interruptor de escritura del estudio de `app.tenant_id` (P-6); `false` si no se ve el estudio. */
export async function escrituraSireHabilitada(tx: TxEnvios): Promise<boolean> {
  const [f] = await consultarEnvios(tx, SQL.escritura, []);
  return f?.escritura_sire === true;
}
