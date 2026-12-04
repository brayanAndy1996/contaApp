/**
 * Lectura del archivo que el contador sube en «Importar propuesta» (spec 044, R-1 y R-3 de la revisión final). Una sola
 * decisión para el backend (vista previa y confirmación) y para el worker (el trabajo): detectar el formato, sacar el TXT del
 * ZIP, rechazar otra codificación, acotar filas y celdas sobre los bytes, leer, mapear y validar cada fila.
 *
 * El tope descomprimido es el de la importación (16 MiB, R-1); la descarga de 041 sigue con el suyo (`TOPE_ZIP_DESCOMPRIMIDO`).
 * Nunca lleva el contenido del archivo en un error: los errores son los del lector, con un `detalle` literal.
 */
import { detectarFormato, esSireEnOtraCodificacion } from "./detectar.js";
import { ErrorPortalSire } from "./errores.js";
import { validarFilaCompraSire } from "./fila-compras.js";
import type { FilaPropuestaSire } from "./filas.js";
import { superaFilasTxt } from "./txt/contar-filas.js";
import { leerTxt } from "./txt/leer-txt.js";
import { mapearCompras } from "./txt/mapeo-compras.js";
import { type EsperadoTxt } from "./txt/valores.js";
import { extraerTxtDeZip } from "./zip-seguro.js";

/** Tope de bytes descomprimidos de un ZIP que se importa (R-1: ~1 KB por fila real de 20.000; la descarga de 041 sigue con 64 MiB). */
export const TOPE_IMPORTACION_DESCOMPRIMIDO = 16 * 1024 * 1024;
/** Tope de filas de un archivo que se importa: el mismo de la descarga (013 P-9). */
export const TOPE_FILAS_IMPORTACION = 20_000;

/** El archivo tiene más filas (o celdas) que el tope de la importación. */
export class ErrorArchivoDemasiadoGrande extends Error {
  constructor() {
    super("El archivo supera el tope de filas de la importación");
    this.name = "ErrorArchivoDemasiadoGrande";
  }
}

/**
 * Los bytes del TXT del SIRE que se van a leer: el archivo mismo o el TXT de dentro del ZIP (≤ 16 MiB descomprimidos), ya sin otra
 * codificación (latin1, UTF-16) y dentro del tope de filas y celdas. Lanza `ErrorPortalSire` (`zip_invalido`, `codificacion`) o
 * `ErrorArchivoDemasiadoGrande`. No decide de qué libro es: eso es de quien llama.
 */
export function txtParaImportar(bytes: Uint8Array, topeFilas: number = TOPE_FILAS_IMPORTACION): Uint8Array {
  const txt = esZipCrudo(bytes) ? extraerTxtDeZip(bytes, TOPE_IMPORTACION_DESCOMPRIMIDO) : bytes;
  // H-044-2-2: el TXT en UTF-16 (sin BOM es UTF-8 válido) o latin1 se rechaza por su codificación, no como otro formato.
  if (esSireEnOtraCodificacion(txt)) throw new ErrorPortalSire("codificacion");
  // H-044-1-1, H-044-2-1: el tope (filas y celdas) se mira sobre los bytes, antes de decodificar, partir en celdas y mapear.
  if (superaFilasTxt(txt, topeFilas)) throw new ErrorArchivoDemasiadoGrande();
  return txt;
}

const esZipCrudo = (b: Uint8Array): boolean => b.length >= 2 && b[0] === 0x50 && b[1] === 0x4b;

/** El archivo (o el TXT de dentro del ZIP) debe ser un TXT del SIRE; el libro lo decide `mapearCompras` por sus columnas. */
const esTxtSire = (b: Uint8Array): boolean => {
  const f = detectarFormato(b);
  return f === "sire-compras" || f === "sire-ventas";
};

/** Una fila leída con el resultado de la validación del persistidor de compras; `n` es la línea del archivo (la primera de datos es la 2). */
export interface FilaCompraLeida {
  n: number;
  fila: FilaPropuestaSire;
  valida: boolean;
}

/**
 * TXT del SIRE de COMPRAS, o ese TXT dentro de un ZIP, mapeado con el RUC del cliente y el periodo de la ruta (A4: una fila de otro
 * RUC u otro periodo rechaza el archivo entero) y con cada fila validada con `validarFilaCompraSire`, la del persistidor del worker.
 * Cualquier otro formato (xlsx, CSV, vacío, un ZIP sin TXT del SIRE) lanza `ErrorPortalSire("respuesta_inesperada")`; el TXT de
 * ventas lo rechaza `mapearCompras` (`encabezado`). Lanza también lo de `txtParaImportar`, `ErrorDatosSire` y `ErrorPortalSire` del lector.
 */
export function leerArchivoCompras(bytes: Uint8Array, esperado: EsperadoTxt): FilaCompraLeida[] {
  const formato = detectarFormato(bytes);
  if (formato !== "zip-sire" && formato !== "sire-compras" && formato !== "sire-ventas") throw new ErrorPortalSire("respuesta_inesperada");
  const txt = txtParaImportar(bytes);
  // La detección del TXT de dentro del ZIP es la misma que la del archivo suelto: backend y worker no pueden decidir distinto (R-3).
  if (formato === "zip-sire" && !esTxtSire(txt)) throw new ErrorPortalSire("respuesta_inesperada");
  return mapearCompras(leerTxt(txt), esperado).map((fila, i) => ({ n: i + 2, fila, valida: validarFilaCompraSire(fila) !== null }));
}
