/**
 * Tope de trabajo ANTES de leer el TXT (spec 044, H-044-1-1 y H-044-2-1): la importación por archivo rechaza un archivo con más
 * filas que su tope sin decodificarlo, partirlo en celdas ni mapearlo. Cuenta sobre los bytes, con el mismo criterio de línea que
 * `leerTxt` (`\n` o `\r\n`; las vacías no cuentan; la primera con contenido es el encabezado) y se detiene en cuanto pasa el tope.
 *
 * Contar saltos de línea no basta: una sola línea gigante (filas separadas solo por `\r`, o miles de `|`) es una línea para el
 * conteo y millones de celdas para `leerTxt`. Por eso acota también las celdas que `leerTxt` crearía (`|` + 1 por línea):
 *  - el encabezado tiene a lo sumo `MAX_COLUMNAS` celdas (el del SIRE tiene ~80);
 *  - todas las líneas juntas, a lo sumo `encabezado + tope × (encabezado + 1)`: lo que cabe en `tope` filas que `leerTxt`
 *    aceptaría (cada una con tantas celdas como el encabezado, o una más por el `|` final). Un archivo que lo pasa tiene más filas
 *    que el tope o alguna que `leerTxt` rechazaría igual, así que nunca rechaza un archivo válido dentro del tope.
 * Síncrona y pura. El lector de la descarga (041) no la usa.
 */
const BOM = [0xef, 0xbb, 0xbf] as const;
const LF = 0x0a;
const CR = 0x0d;
const BARRA = 0x7c;

/** Celdas del encabezado más ancho que se acepta leer (el del SIRE de compras tiene 80, el de ventas 40). */
export const MAX_COLUMNAS = 128;

/** `|` de la línea, contando a lo sumo hasta pasar `maximo` (no recorre más allá ni fuera de la línea). */
function barras(linea: Uint8Array, maximo: number): number {
  let n = 0;
  for (let i = linea.indexOf(BARRA); i >= 0; i = linea.indexOf(BARRA, i + 1)) {
    if (++n > maximo) return n;
  }
  return n;
}

export function superaFilasTxt(bytes: Uint8Array, tope: number): boolean {
  let desde = bytes.length >= 3 && bytes[0] === BOM[0] && bytes[1] === BOM[1] && bytes[2] === BOM[2] ? 3 : 0;
  // El encabezado cuenta como una línea más.
  let lineas = 0;
  // Celdas que aún caben (se fija al ver el encabezado).
  let presupuesto = MAX_COLUMNAS;
  while (desde <= bytes.length) {
    let hasta = bytes.indexOf(LF, desde);
    if (hasta < 0) hasta = bytes.length;
    const fin = hasta > desde && bytes[hasta - 1] === CR ? hasta - 1 : hasta;
    const inicio = desde;
    desde = hasta + 1;
    if (fin === inicio) continue;
    if (++lineas > tope + 1) return true;
    const celdas = barras(bytes.subarray(inicio, fin), presupuesto) + 1;
    if (celdas > presupuesto) return true;
    presupuesto = lineas === 1 ? tope * (celdas + 1) : presupuesto - celdas;
  }
  return false;
}
