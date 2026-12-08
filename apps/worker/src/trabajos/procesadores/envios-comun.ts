// Apoyo común de los procesadores del envío a SUNAT (spec 032; plan D-3, D-18, D-19, D-20; R-3, R-4, R-6, R-8).
// El estado del envío cambia SOLO por `transicionarEnvio` (la función acotada `envio_sire_transicionar`, que valida y audita, D-1).
// Ninguna transacción queda abierta mientras corre el puerto (008 D6). Nada de lo que devuelve SUNAT (salvo los errores ya
// saneados de un rechazo o del reporte) ni el token llega a la BD, al resultado ni a los logs: solo códigos.
import {
  destinatariosNuevos,
  EnviosRepoError,
  ESTADOS_ENVIO_SIRE_FINALES_BD,
  leerEnvio,
  transicionarEnvio,
  type ContappDb,
  type EnvioSireFila,
  type ErrorSunatEnvio,
  type EstadoEnvioSire,
  type OperacionEnvioSire,
  type TxEnvios,
} from "@contapp/db";
import { extraerTxtDeZip } from "@contapp/sire-archivo";
import type { StorageProvider } from "@contapp/storage";
import { ErrorDatos, quitarControlesSunat, recortarTextoSunat, type SireEscritura, type TokenSire } from "@contapp/sunat";
import type { z } from "zod";
import { ErrorFinalInterno, type TrabajoEnCurso } from "../ejecutor.js";
import { registrar, type LoggerTrabajos, type Notificador } from "../registro.js";

export const TIPO_CONSULTAR_TICKET = "sire.ticket.consultar";

/**
 * Re-encolado diferido de `sire.ticket.consultar` (R-6): en producción, `crearEncoladoConsulta` (función acotada de 0104, D-22), que
 * lo deja sin creador (seguimiento del sistema); `creadoPor` solo lo leen los dobles de prueba.
 */
export interface EncoladoConsulta {
  tipo: typeof TIPO_CONSULTAR_TICKET;
  tenantId: string;
  clienteId: string;
  parametros: { envioId: string };
  disponibleDesde: Date;
  creadoPor: string | null;
}

/** Dependencias de los cuatro procesadores de envío. `sireEscritura` ausente = `SIRE_ESCRITURA=off` (R-4). */
export interface DepsEnvio {
  db: Pick<ContappDb, "withTenant">;
  storage: StorageProvider;
  sireEscritura: SireEscritura | undefined;
  encolar: (e: EncoladoConsulta) => Promise<void>;
  ahora?: () => Date;
  logger?: LoggerTrabajos;
  /** Aviso en vivo (017) de la notificación que deja `envio_sire_transicionar` al llegar a un final (D-23). */
  notificador?: Notificador;
}

export const SEG = 1_000;
export const MIN = 60 * SEG;
export const HORA = 60 * MIN;
/** R-6: tope del seguimiento automático desde `creado_en` (D-19). */
export const TOPE_SEGUIMIENTO_MS = 24 * HORA;
/** Primera consulta tras recibir el ticket (R-6). */
export const PRIMERA_CONSULTA_MS = 5 * SEG;

/**
 * Espera hasta la próxima consulta según la antigüedad del envío (R-6, D-19): consultas a los 5 s, 15 s, 30 s y 60 s y luego
 * cada 5 min. Sin contador: los cortes son las sumas acumuladas (5, 20, 50, 110 s).
 */
export function esperaPorAntiguedad(edadMs: number): number {
  if (edadMs < 5 * SEG) return 5 * SEG;
  if (edadMs < 20 * SEG) return 15 * SEG;
  if (edadMs < 50 * SEG) return 30 * SEG;
  if (edadMs < 110 * SEG) return 60 * SEG;
  return 5 * MIN;
}

export const ahoraDe = (d: DepsEnvio): Date => (d.ahora ?? (() => new Date()))();

/**
 * Contexto de BD: solo el estudio del trabajo. Sin `trabajoId`: `auditoria_registrar` exige entonces que el trabajo exista en
 * `job_registro` (actor `trabajo`) y las pruebas del contrato (T4) corren el procesador con ids de trabajo sintéticos; la
 * auditoría de D-1 queda con actor `sistema`.
 */
export const ctxBd = (t: TrabajoEnCurso): { tenantId: string } => ({ tenantId: t.tenantId });

/** `TokenSire` del puerto a partir del token que entrega la caché de 008 (la caducidad la maneja la caché). */
export const tokenDe = (token: string): TokenSire => ({ token, expiraEn: new Date(0) });

/** Parámetros `{envioId}` revalidados con el catálogo; si no, `ErrorDatos` fijo (no repite lo recibido). */
export function envioIdDe(esquema: z.ZodType<{ envioId: string }>, parametros: unknown): string {
  const p = esquema.safeParse(parametros);
  if (!p.success) throw new ErrorDatos();
  return p.data.envioId;
}

/** Lee el envío del estudio del trabajo; ajeno, de otro cliente, inexistente o de otra operación → `ErrorDatos`. */
export async function leerEnvioDelTrabajo(
  tx: TxEnvios,
  t: TrabajoEnCurso,
  envioId: string,
  operacion?: OperacionEnvioSire,
): Promise<EnvioSireFila> {
  const envio = await leerEnvio(tx, envioId);
  if (envio === null || envio.clienteId !== t.clienteId) throw new ErrorDatos();
  if (operacion !== undefined && envio.operacion !== operacion) throw new ErrorDatos();
  return envio;
}

/** CA409 `transicion_invalida`: otro trabajo cambió el envío antes (carrera); quien llega tarde no lo toca. */
export const esTransicionInvalida = (e: unknown): boolean =>
  e instanceof EnviosRepoError && e.codigo === "CA409" && e.motivo === "transicion_invalida";

const FINALES: readonly string[] = ESTADOS_ENVIO_SIRE_FINALES_BD;

/**
 * Transición dentro de una transacción ya abierta. Si llega a un final, `envio_sire_transicionar` deja en ella la notificación al
 * creador (D-23, CA-10); devuelve a quién avisar en vivo después del commit (vacío sin notificador).
 */
export async function transicionarEnTx(
  d: DepsEnvio,
  tx: TxEnvios,
  e: Parameters<typeof transicionarEnvio>[1],
): Promise<{ estado: EstadoEnvioSire; destinatarios: string[] }> {
  const estado = await transicionarEnvio(tx, e);
  const destinatarios = d.notificador !== undefined && FINALES.includes(estado) ? await destinatariosNuevos(tx) : [];
  return { estado, destinatarios };
}

/** Aviso en vivo tras el commit (017): sin contenido, solo a quién; su fallo no cambia nada. */
export async function avisar(d: DepsEnvio, t: TrabajoEnCurso, destinatarios: string[]): Promise<void> {
  if (d.notificador === undefined || destinatarios.length === 0) return;
  await d.notificador.avisar(t.tenantId, destinatarios).catch(() => undefined);
}

/** Transición en su propia transacción corta (y el aviso en vivo del final, tras el commit). */
export async function transicionar(
  d: DepsEnvio,
  t: TrabajoEnCurso,
  e: Parameters<typeof transicionarEnvio>[1],
): Promise<EstadoEnvioSire> {
  const r = await d.db.withTenant(ctxBd(t), (tx) => transicionarEnTx(d, tx, e));
  await avisar(d, t, r.destinatarios);
  return r.estado;
}

/** Estado actual del envío (tras perder una carrera). */
export async function estadoActual(d: DepsEnvio, t: TrabajoEnCurso, envioId: string): Promise<EstadoEnvioSire | null> {
  return d.db.withTenant(ctxBd(t), async (tx) => (await leerEnvio(tx, envioId))?.estado ?? null);
}

/**
 * Encola la próxima consulta. Su fallo no deshace lo ya confirmado, pero no se traga (D-26, H-032-2-4): se registra con un código
 * y el trabajo termina en `error {error_interno}` sin reintento (`ErrorFinalInterno`; una escritura nunca se repite por esto, R-3).
 * El trigger de 0106 deja entonces el envío `en_proceso`/`estado_desconocido` sin consulta viva en `sin_respuesta` («Consultar de
 * nuevo»).
 */
export async function encolarConsulta(
  d: DepsEnvio,
  t: TrabajoEnCurso,
  envio: Pick<EnvioSireFila, "id" | "clienteId" | "creadoPor">,
  disponibleDesde: Date,
): Promise<void> {
  try {
    await d.encolar({
      tipo: TIPO_CONSULTAR_TICKET,
      tenantId: t.tenantId,
      clienteId: envio.clienteId,
      parametros: { envioId: envio.id },
      disponibleDesde,
      creadoPor: envio.creadoPor,
    });
  } catch {
    log(d, "warn", t, { evento: "envio_consulta_no_encolada", codigo: "encolado_fallido" });
    throw new ErrorFinalInterno();
  }
}

export function log(
  d: DepsEnvio,
  nivel: "info" | "warn",
  t: TrabajoEnCurso,
  campos: { evento: string; codigo?: string; estado?: string },
): void {
  if (d.logger === undefined) return;
  registrar(d.logger, nivel, { ...campos, tenant_id: t.tenantId, job_id: t.id, tipo: t.tipo });
}

// ---- Reporte de errores (P-8) ---------------------------------------------------------------------------------------------------

/** R-8: tope de errores y de caracteres por mensaje. */
const MAX_ERRORES = 200;
const MAX_MENSAJE = 500;
/** Tope de lo que se descomprime del reporte (los límites de `zip-seguro`, más estrictos). */
const TOPE_REPORTE = 4 * 1024 * 1024;
/** `cod` como lo acepta `errorSunatEnvioSchema` de `shared` (1 a 20, D-29): uno más largo descarta la fila (no se recorta: un código
 * recortado podría parecer otro código de SUNAT; el reporte completo sigue descargable). */
const COD = /^[0-9A-Za-z]{1,20}$/;
const LINEA = /^[0-9]{1,9}$/;

/**
 * Texto saneado de SUNAT con el mismo saneado de un rechazo 422 (controles C0/C1, separadores de línea y marcas de dirección o de
 * ancho cero → espacio; D-29, H-032-2-8), espacios colapsados y como máximo 500 caracteres; vacío → `null`.
 */
export function sanearMensaje(m: unknown): string | null {
  if (typeof m !== "string") return null;
  const limpio = recortarTextoSunat(quitarControlesSunat(m).replace(/\s+/g, " ").trim(), MAX_MENSAJE).trim();
  return limpio === "" ? null : limpio;
}

/** Errores de un rechazo 422 (ya saneados por el adaptador) en la forma de la BD; mensaje vacío → texto fijo. */
export function erroresDeRechazo(errores: readonly { cod: string; mensaje: string }[]): ErrorSunatEnvio[] {
  const r: ErrorSunatEnvio[] = [];
  for (const e of errores) {
    if (r.length >= MAX_ERRORES) break;
    if (typeof e?.cod !== "string" || !COD.test(e.cod)) continue;
    r.push({ cod: e.cod, mensaje: sanearMensaje(e.mensaje) ?? "Sin mensaje de SUNAT", linea: null });
  }
  return r;
}

/**
 * Lee el reporte de errores de un ticket con errores (formato por confirmar en el piloto, P-8): un TXT dentro del ZIP con líneas
 * `linea|codigo|mensaje`. Cada fila cumple `errorSunatEnvioSchema` (D-29). Lo que no se pueda leer se omite (el archivo completo queda descargable); nunca lanza.
 */
export function leerReporteErrores(zip: Uint8Array): ErrorSunatEnvio[] {
  let txt: string;
  try {
    txt = new TextDecoder("utf-8", { fatal: false }).decode(extraerTxtDeZip(zip, TOPE_REPORTE));
  } catch {
    return [];
  }
  const r: ErrorSunatEnvio[] = [];
  for (const cruda of txt.split(/\r?\n/)) {
    if (r.length >= MAX_ERRORES) break;
    const campos = cruda.split("|");
    if (campos.length < 3) continue;
    const linea = campos[0]!.trim();
    const cod = campos[1]!.trim();
    const mensaje = sanearMensaje(campos.slice(2).join("|"));
    if (!LINEA.test(linea) || !COD.test(cod) || mensaje === null) continue;
    // `errorSunatEnvioSchema` exige línea ≥ 1: la 0 (o «000») queda sin línea (D-29, H-032-2-7).
    const n = Number(linea);
    r.push({ cod, mensaje, linea: n >= 1 ? n : null });
  }
  return r;
}
