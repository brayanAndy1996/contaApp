// Los montos de una venta y su columna en `venta` y `venta_version` (spec 060a: 12 componentes y el total). Es la única lista: insertar,
// agregar, corregir, volver y leer la recorren, así que ningún monto puede quedar fuera de uno de ellos ni caer en la columna de otro.
import type { MontosVentaDb } from "./tipos";

const COLUMNA_DE = {
  baseGravada: "base_gravada",
  igv: "igv",
  exonerada: "exonerada",
  inafecta: "inafecta",
  isc: "isc",
  icbper: "icbper",
  otros: "otros",
  descuentoBase: "descuento_base",
  descuentoIgv: "descuento_igv",
  exportacion: "exportacion",
  baseIvap: "base_ivap",
  ivap: "ivap",
  total: "total",
} as const satisfies Record<keyof MontosVentaDb, string>;

export type MontoVenta = (typeof COLUMNA_DE)[keyof typeof COLUMNA_DE];
const PARES = Object.entries(COLUMNA_DE) as [keyof MontosVentaDb, MontoVenta][];

/** Las 13 columnas de montos de `venta` y de `venta_version`. */
export const MONTOS_VENTA: readonly MontoVenta[] = PARES.map(([, columna]) => columna);

/** Los montos en el orden de `MONTOS_VENTA`, para los parámetros de un INSERT. */
export const valoresDeMontos = (m: MontosVentaDb): string[] => PARES.map(([campo]) => m[campo]);

/** Los montos con el nombre de su columna. */
export const columnasDeMontos = (m: MontosVentaDb): Record<MontoVenta, string> =>
  Object.fromEntries(PARES.map(([campo, columna]) => [columna, m[campo]])) as Record<MontoVenta, string>;

/** De una fila leída (montos como texto) a la forma de la aplicación. */
export const montosDeFila = (f: Readonly<Record<string, unknown>>): MontosVentaDb =>
  Object.fromEntries(PARES.map(([campo, columna]) => [campo, f[columna]])) as unknown as MontosVentaDb;

const CERO = "0.00";
export const MONTOS_EN_CERO = Object.fromEntries(PARES.map(([campo]) => [campo, CERO])) as unknown as MontosVentaDb;

/** Los que se agregaron en la 060a: casi ninguna venta los usa. */
export const MONTOS_OPCIONALES = ["descuentoBase", "descuentoIgv", "exportacion", "baseIvap", "ivap"] as const;
const OPCIONALES: ReadonlySet<string> = new Set(MONTOS_OPCIONALES);

/**
 * Los montos como se comparan con lo recibido (D16): uno de la 060a en 0.00 no se nombra, ausente vale 0.00. Así lo que no los usa se compara
 * y da el mismo `propuesta.hash` que antes (CA-7).
 */
export function montosComparables(m: MontosVentaDb): Record<string, string> {
  return Object.fromEntries(PARES.filter(([campo]) => !OPCIONALES.has(campo) || m[campo] !== CERO).map(([campo]) => [campo, m[campo]]));
}
