// Error de los repositorios del envío a SUNAT (spec 032). De todo error de `pg` solo se conserva el SQLSTATE (42501, P0002, 55000,
// 22023, CA409, CA422...) o "desconocido" y, para CA409/CA422, el MOTIVO fijo de las funciones de 0102 (`envio_sire: <motivo>`,
// p. ej. `escritura_apagada`, `envio_en_curso`, `sha256_distinto`), que el backend traduce a su 409/422. Nunca el mensaje original,
// el detalle ni la tabla (pueden traer RUC, SHA-256 o el nombre del ZIP). El mensaje es fijo.
import type { Tx } from "../with-tenant";

const SQLSTATE = /^[0-9A-Z]{5}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MOTIVO = /^envio_sire: ([a-z0-9_]{1,40})$/;
/** 22023 = invalid_parameter_value: la entrada mal formada no llega a la BD. */
export const ARGUMENTO_INVALIDO = "22023";

export type TxEnvios = Pick<Tx, "query">;

/** Motivos de conflicto (CA409) y de dato distinto (CA422) que devuelven las funciones de 0102. */
export const MOTIVOS_ENVIO_SIRE = [
  "escritura_apagada",
  "envio_en_curso",
  "version_no_vigente",
  "formato_no_oficial",
  "periodo_no_generado",
  "hay_cambios_pendientes",
  "sin_ticket_sin_errores",
  "confirmacion_ajena",
  "confirmacion_usada",
  "confirmacion_vencida",
  "transicion_invalida",
  "sha256_distinto",
  "periodo_escrito_distinto",
] as const;
export type MotivoEnvioSire = (typeof MOTIVOS_ENVIO_SIRE)[number];

const esMotivo = (m: string): m is MotivoEnvioSire => (MOTIVOS_ENVIO_SIRE as readonly string[]).includes(m);

export class EnviosRepoError extends Error {
  /** SQLSTATE de PostgreSQL o "desconocido". */
  readonly codigo: string;
  /** Solo en CA409/CA422: el motivo fijo de la función (lista cerrada); `null` en el resto. */
  readonly motivo: MotivoEnvioSire | null;

  constructor(codigo: string, motivo: MotivoEnvioSire | null = null) {
    super(`Error de base de datos en envios (SQLSTATE ${codigo}${motivo ? `, ${motivo}` : ""})`);
    this.name = "EnviosRepoError";
    this.codigo = codigo;
    this.motivo = motivo;
  }

  /** Reduce cualquier error lanzado por `pg` a su SQLSTATE y, si es CA409/CA422, a su motivo de la lista cerrada. */
  static desde(error: unknown): EnviosRepoError {
    const e = Object(error) as { code?: unknown; message?: unknown };
    const codigo = typeof e.code === "string" && SQLSTATE.test(e.code) ? e.code : "desconocido";
    let motivo: MotivoEnvioSire | null = null;
    if ((codigo === "CA409" || codigo === "CA422") && typeof e.message === "string") {
      const m = MOTIVO.exec(e.message)?.[1];
      if (m !== undefined && esMotivo(m)) motivo = m;
    }
    return new EnviosRepoError(codigo, motivo);
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type FilaEnvio = Record<string, any>;

/** Consulta parametrizada (texto estático) en la tx; todo error sale como EnviosRepoError. */
export async function consultarEnvios(tx: TxEnvios, texto: string, valores: unknown[]): Promise<FilaEnvio[]> {
  try {
    const r = await tx.query(texto, valores);
    return r.rows as FilaEnvio[];
  } catch (e) {
    throw EnviosRepoError.desde(e);
  }
}

export const esUuidEnvio = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

export function exigirUuid(v: unknown): string {
  if (!esUuidEnvio(v)) throw new EnviosRepoError(ARGUMENTO_INVALIDO);
  return v;
}
