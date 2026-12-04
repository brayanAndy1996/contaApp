/**
 * Detección del formato del archivo subido (spec 044, plan «Contratos»). Síncrona, pura y que nunca lanza: el rechazo del
 * archivo es de quien lo lee después. Solo mira la tabla de nombres del ZIP o el encabezado del texto (UTF-8 estricto; nunca
 * se adivina la codificación). `esSireEnOtraCodificacion` solo reconoce un encabezado del SIRE fuera de UTF-8 para rechazarlo.
 */
import { isUtf8 } from "node:buffer";
import { normalizarEncabezado } from "./txt/encabezados.js";

export type FormatoArchivoSire = "sire-ventas" | "sire-compras" | "zip-sire" | "xlsx" | "texto";

/** Tope de bytes que se inspeccionan para encontrar el salto de línea del encabezado. */
const MAX_ENCABEZADO = 64 * 1024;
/** Tope de entradas del directorio central que se recorren. */
const MAX_ENTRADAS = 64;
const FIRMA_FIN = 0x06054b50;
const FIRMA_CENTRAL = 0x02014b50;
const LARGO_FIN = 22;
const LARGO_CENTRAL = 46;
const MAX_COMENTARIO = 0xffff;

const decodificador = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });
const decodificadorNombres = new TextDecoder("utf-8", { fatal: false });

export function detectarFormato(bytes: Uint8Array): FormatoArchivoSire {
  try {
    if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b) {
      const nombres = nombresDelZip(bytes);
      if (nombres === undefined) return "texto";
      if (nombres.includes("[Content_Types].xml")) return "xlsx";
      if (nombres.some((n) => n.toLowerCase().endsWith(".txt"))) return "zip-sire";
      return "texto";
    }
    return detectarTexto(bytes);
  } catch {
    return "texto";
  }
}

/** Nombres del directorio central, o `undefined` si el ZIP no tiene uno legible. */
function nombresDelZip(bytes: Uint8Array): string[] | undefined {
  const vista = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minimo = Math.max(0, bytes.length - LARGO_FIN - MAX_COMENTARIO);
  let fin = -1;
  for (let i = bytes.length - LARGO_FIN; i >= minimo; i--) {
    if (vista.getUint32(i, true) === FIRMA_FIN) {
      fin = i;
      break;
    }
  }
  if (fin < 0) return undefined;
  const total = Math.min(vista.getUint16(fin + 10, true), MAX_ENTRADAS);
  let pos = vista.getUint32(fin + 16, true);
  const nombres: string[] = [];
  for (let n = 0; n < total; n++) {
    if (pos + LARGO_CENTRAL > bytes.length || vista.getUint32(pos, true) !== FIRMA_CENTRAL) return undefined;
    const largoNombre = vista.getUint16(pos + 28, true);
    const largoExtra = vista.getUint16(pos + 30, true);
    const largoComentario = vista.getUint16(pos + 32, true);
    const inicio = pos + LARGO_CENTRAL;
    if (inicio + largoNombre > bytes.length) return undefined;
    nombres.push(decodificadorNombres.decode(bytes.subarray(inicio, inicio + largoNombre)));
    pos = inicio + largoNombre + largoExtra + largoComentario;
  }
  return nombres;
}

/** BOM de UTF-8: el decodificador lo quita al inicio del texto; aquí se salta antes de buscar la primera línea con contenido. */
const esBom = (b: Uint8Array): boolean => b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf;

/**
 * Spec 044 (H-044-1-5, H-044-2-2): ¿es un TXT del SIRE en otra codificación? `true` si su encabezado es el de un TXT del SIRE
 * leído como UTF-16 (LE o BE, con o sin BOM: el «Unicode» del Bloc de notas; sin BOM puede ser UTF-8 válido, con NUL entre letras)
 * o, si NO es UTF-8 válido, leído como windows-1252 (latin1). Así quien recibe el archivo lo rechaza por su codificación
 * (`archivo_invalido`) en vez de tratarlo como otro formato. Nunca lanza; no cambia `detectarFormato`, que sigue diciendo `texto`.
 */
export function esSireEnOtraCodificacion(bytes: Uint8Array): boolean {
  if (esZipCrudo(bytes)) return false;
  if (decodificadoresUtf16.some((deco) => esSireUtf16(bytes, deco))) return true;
  // windows-1252 decodifica cualquier byte: no lanza.
  if (isUtf8(bytes)) return false;
  return detectarTexto(bytes, decodificadorLatin1) !== "texto";
}

const decodificadorLatin1 = new TextDecoder("latin1");
// Sin `fatal`: un par suelto sale como U+FFFD y no lanza; el BOM de su orden de bytes se quita.
const decodificadoresUtf16 = [new TextDecoder("utf-16le"), new TextDecoder("utf-16be")];

/** El encabezado (la primera línea con contenido, entera dentro de 2 × MAX_ENCABEZADO bytes) leído como UTF-16 es del SIRE. */
function esSireUtf16(bytes: Uint8Array, deco: TextDecoder): boolean {
  const largo = Math.min(bytes.length, 2 * MAX_ENCABEZADO) & ~1;
  const texto = deco.decode(bytes.subarray(0, largo));
  for (let desde = 0; ; ) {
    const salto = texto.indexOf("\n", desde);
    if (salto < 0 && largo < bytes.length) return false;
    const linea = texto.slice(desde, salto < 0 ? texto.length : salto).replace(/\r$/u, "");
    if (linea !== "") return detectarEncabezado(linea) !== "texto";
    if (salto < 0) return false;
    desde = salto + 1;
  }
}
const esZipCrudo = (b: Uint8Array): boolean => b.length >= 2 && b[0] === 0x50 && b[1] === 0x4b;

function detectarTexto(bytes: Uint8Array, deco: TextDecoder = decodificador): FormatoArchivoSire {
  // Como `leerTxt` (H-044-1-2): las líneas vacías (`\n` o `\r\n`) antes del encabezado no cuentan; el encabezado es la primera con
  // contenido y su salto de línea se busca en una ventana de MAX_ENCABEZADO bytes.
  let inicio = esBom(bytes) ? 3 : 0;
  for (;;) {
    const ventana = bytes.subarray(inicio, inicio + MAX_ENCABEZADO);
    const salto = ventana.indexOf(0x0a);
    if (salto < 0 && bytes.length - inicio > MAX_ENCABEZADO) return "texto";
    const crudo = salto < 0 ? ventana : ventana.subarray(0, salto);
    if (crudo.length === 0 || (crudo.length === 1 && crudo[0] === 0x0d)) {
      if (salto < 0) return "texto";
      inicio += salto + 1;
      continue;
    }
    return detectarEncabezado(deco.decode(crudo));
  }
}

function detectarEncabezado(linea: string): FormatoArchivoSire {
  const columnas = new Set(linea.split("|").map(normalizarEncabezado));
  if (columnas.size < 2 || !columnas.has("ruc") || !columnas.has("tipo cp/doc.")) return "texto";
  return columnas.has("bi gravado dg") ? "sire-compras" : "sire-ventas";
}
