/**
 * Tope de filas ANTES de leer el TXT (spec 044, H-044-1-1): la importación por archivo rechaza un archivo con más filas que su tope
 * sin decodificarlo, partirlo en celdas ni mapearlo. Cuenta sobre los bytes, con el mismo criterio de línea que `leerTxt` (`\n` o
 * `\r\n`; las vacías no cuentan; la primera con contenido es el encabezado) y se detiene en cuanto pasa el tope. Síncrona y pura.
 * El lector de la descarga (041) no la usa.
 */
const BOM = [0xef, 0xbb, 0xbf] as const;

export function superaFilasTxt(bytes: Uint8Array, tope: number): boolean {
  let desde = bytes.length >= 3 && bytes[0] === BOM[0] && bytes[1] === BOM[1] && bytes[2] === BOM[2] ? 3 : 0;
  // El encabezado cuenta como una línea más.
  let lineas = 0;
  while (desde <= bytes.length) {
    let hasta = bytes.indexOf(0x0a, desde);
    if (hasta < 0) hasta = bytes.length;
    const largo = hasta > desde && bytes[hasta - 1] === 0x0d ? hasta - 1 - desde : hasta - desde;
    desde = hasta + 1;
    if (largo > 0 && ++lineas > tope + 1) return true;
  }
  return false;
}
