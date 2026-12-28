// Spec 047: clase del fallo de un procesador para `decidirTrasError` (packages/queue).
// Un fallo al descifrar la credencial guardada no es de SUNAT: reintentar no cambia nada y antes salía como
// `sunat_no_responde` tras agotar los reintentos. Solo cuenta la clase y el código; el error se descarta (CA-9).
import { CryptoError } from "@contapp/crypto/descifrado";
import { clasificarError, ErrorDatos } from "@contapp/sunat";

/** Códigos de @contapp/crypto que dependen de la credencial guardada: se arregla volviendo a ingresarla. */
const CODIGOS_ILEGIBLE: ReadonlySet<string> = new Set([
  "kek_desconocida",
  "sobre_invalido",
  "contexto_invalido",
  "integridad",
]);

/** 060a (R-9): el rango, del lector del SIRE (`ErrorDatosSire`) o de la importación (`ErrorPropuesta`). Los dos llevan un `detalle` literal. */
const esRango = (e: unknown): boolean => e instanceof ErrorDatos && (e as { detalle?: unknown }).detalle === "rango_no_soportado";

/**
 * `rango` (→ `rango_no_soportado`) si la propuesta trae comprobantes agrupados por rango; `ilegible` (→ `credencial_ilegible`) si la
 * credencial guardada no se puede descifrar; `interno` (→ `error_interno`) para el resto de errores de @contapp/crypto (llave del worker
 * ausente o mal configurada); lo demás, como siempre.
 */
export function clasificarFallo(e: unknown): string {
  if (e instanceof CryptoError) return CODIGOS_ILEGIBLE.has(e.codigo) ? "ilegible" : "interno";
  if (esRango(e)) return "rango";
  return clasificarError(e).clase;
}
