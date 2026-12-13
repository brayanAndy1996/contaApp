/**
 * JSON de un cuerpo de SUNAT en una codificación tolerante (spec 032, T22c, plan D-34). El piloto mostró un 422
 * `application/json` que no era UTF-8 válido: SUNAT puede responder en ISO-8859-1/windows-1252 (tildes, «ñ»), con BOM o con
 * `charset` en la cabecera. Puro: recibe los bytes ya leídos (con tope) y el `content-type`.
 *
 * Orden: se quita el BOM UTF-8; UTF-8 estricto; si falla o no es JSON, el `charset` de la cabecera si es conocido; si no (o
 * tampoco es JSON), windows-1252 (que nunca falla: los C1 sin asignar quedan como controles y los quita el saneado).
 */

/** `charset` (en minúsculas) → etiqueta de `TextDecoder`. Solo los que tiene sentido esperar de SUNAT. */
const CHARSETS: Readonly<Record<string, string>> = {
  "iso-8859-1": "windows-1252",
  "iso8859-1": "windows-1252",
  iso_8859_1: "windows-1252",
  "iso_8859-1": "windows-1252",
  latin1: "windows-1252",
  l1: "windows-1252",
  "windows-1252": "windows-1252",
  cp1252: "windows-1252",
  "us-ascii": "windows-1252",
  ascii: "windows-1252",
  "iso-8859-15": "iso-8859-15",
  latin9: "iso-8859-15",
  "utf-16": "utf-16le",
  "utf-16le": "utf-16le",
  "utf-16be": "utf-16be",
};
const MAX_CHARSET = 40;
const RESPALDO = "windows-1252";

/** Valor JSON del cuerpo, o `undefined` si está vacío o no es JSON en ninguna de las codificaciones probadas. */
export function jsonDeBytes(bytes: Uint8Array | null, contentType: string | null): unknown {
  if (bytes === null || bytes.byteLength === 0) return undefined;
  const sinBom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? bytes.subarray(3) : bytes;
  const etiquetas = ["utf-8"];
  const declarada = charsetDe(contentType);
  if (declarada !== null) etiquetas.push(declarada);
  if (!etiquetas.includes(RESPALDO)) etiquetas.push(RESPALDO);
  for (const etiqueta of etiquetas) {
    try {
      return JSON.parse(new TextDecoder(etiqueta, { fatal: true, ignoreBOM: false }).decode(sinBom)) as unknown;
    } catch {
      // siguiente codificación
    }
  }
  return undefined;
}

/** Etiqueta conocida del `charset` de `Content-Type`, o `null` (ausente, desconocido o UTF-8, que ya se probó). */
function charsetDe(contentType: string | null): string | null {
  if (contentType === null) return null;
  for (const parametro of contentType.split(";").slice(1)) {
    const igual = parametro.indexOf("=");
    if (igual < 0 || parametro.slice(0, igual).trim().toLowerCase() !== "charset") continue;
    const valor = parametro.slice(igual + 1).trim().replace(/^"(.*)"$/, "$1").trim().toLowerCase();
    if (valor.length === 0 || valor.length > MAX_CHARSET) return null;
    return Object.hasOwn(CHARSETS, valor) ? (CHARSETS[valor] ?? null) : null;
  }
  return null;
}
