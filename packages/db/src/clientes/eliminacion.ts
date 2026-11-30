// Eliminación definitiva de un cliente archivado (spec 037, CA-1, CA-2), rol contapp_backend con la `tx` de withTenant: el
// estudio es app.tenant_id y el actor app.user_id. Solo llama a las funciones acotadas de 0095 (que validan Dueño, archivado,
// RUC y plazo) y traduce su resultado y sus errores. Texto SQL estático; los valores viajan como parámetros.
import type { EliminacionClienteDto } from "@contapp/shared";
import { AccesoRepoError, type TxConsulta } from "../acceso/errores";

export type MotivoEliminacion =
  | "cliente_no_archivado"
  | "eliminacion_vencida"
  | "eliminacion_inexistente"
  | "cliente_en_eliminacion"
  | "ruc_no_coincide";

const MOTIVOS_P0001: ReadonlySet<string> = new Set([
  "cliente_no_archivado",
  "eliminacion_vencida",
  "eliminacion_inexistente",
  "cliente_en_eliminacion",
]);

/** Regla de la eliminación rechazada por la BD. Solo `motivo`: sin RUC, ids ni texto de `pg`. */
export class EliminacionError extends Error {
  readonly motivo: MotivoEliminacion;

  constructor(motivo: MotivoEliminacion) {
    super(`Eliminacion de cliente rechazada: ${motivo}`);
    this.motivo = motivo;
  }
}

// En el prototipo (no como propiedad propia): la única clave propia es `motivo`.
Object.defineProperty(EliminacionError.prototype, "name", {
  value: "EliminacionError",
  enumerable: false,
  configurable: true,
  writable: true,
});

/** P0001 del contrato -> su motivo; 22023 -> ruc_no_coincide; lo demás -> AccesoRepoError con solo el SQLSTATE. */
function traducir(e: unknown): Error {
  const err = typeof e === "object" && e !== null ? (e as { code?: unknown; message?: unknown }) : {};
  if (err.code === "22023") return new EliminacionError("ruc_no_coincide");
  if (err.code === "P0001" && typeof err.message === "string" && MOTIVOS_P0001.has(err.message)) {
    return new EliminacionError(err.message as MotivoEliminacion);
  }
  return AccesoRepoError.desde(e);
}

/** timestamptz de `pg` (Date o texto) a ISO 8601 UTC. */
export function aIso(v: unknown): string {
  if (v instanceof Date) return v.toISOString();
  let s = String(v).trim().replace(" ", "T");
  if (/[+-]\d{2}$/.test(s)) s = `${s}:00`;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) throw new AccesoRepoError("desconocido");
  return d.toISOString();
}

const SQL_SOLICITAR =
  "select solicitada_en, purga_en from cliente_eliminacion_solicitar($1::uuid, $2::text)";
const SQL_CANCELAR = "select cliente_eliminacion_cancelar($1::uuid)";

/** Pide la eliminación (o devuelve la pendiente, con las mismas fechas). */
export async function solicitarEliminacion(
  tx: TxConsulta,
  clienteId: string,
  ruc: string,
): Promise<EliminacionClienteDto> {
  let filas: Array<Record<string, unknown>>;
  try {
    filas = (await tx.query(SQL_SOLICITAR, [clienteId, ruc])).rows as Array<Record<string, unknown>>;
  } catch (e) {
    throw traducir(e);
  }
  const f = filas[0];
  if (f === undefined) throw new AccesoRepoError("desconocido");
  return { solicitadaEn: aIso(f.solicitada_en), purgaEn: aIso(f.purga_en) };
}

/** Cancela la eliminación pendiente dentro del plazo. */
export async function cancelarEliminacion(tx: TxConsulta, clienteId: string): Promise<void> {
  try {
    await tx.query(SQL_CANCELAR, [clienteId]);
  } catch (e) {
    throw traducir(e);
  }
}
