// Columnas de montos de una venta (spec 013, D14b; 060, R-1): los doce componentes y el total, todas NUMERIC(14,2).
// El total no es componente: lo suman las otras doce.
export type ColumnaVenta =
  | "baseGravada"
  | "descuentoBase"
  | "igv"
  | "descuentoIgv"
  | "exportacion"
  | "exonerada"
  | "inafecta"
  | "isc"
  | "baseIvap"
  | "ivap"
  | "icbper"
  | "otros"
  | "total";
export type ComponenteVenta = Exclude<ColumnaVenta, "total">;

/** 060 (R-6): las cinco que un periodo puede no usar. */
export type ColumnaVentaOpcional = "exportacion" | "descuentoBase" | "descuentoIgv" | "baseIvap" | "ivap";

/** Las doce columnas que componen el total, en el orden del cuadre. */
export const COMPONENTES_VENTA: readonly ComponenteVenta[] = Object.freeze([
  "baseGravada",
  "descuentoBase",
  "igv",
  "descuentoIgv",
  "exportacion",
  "exonerada",
  "inafecta",
  "isc",
  "baseIvap",
  "ivap",
  "icbper",
  "otros",
] as const);

/** Las trece columnas de monto. */
export const COLUMNAS_VENTA: readonly ColumnaVenta[] = Object.freeze([...COMPONENTES_VENTA, "total"] as const);

/** Las cinco opcionales, en el orden de `COLUMNAS_VENTA_OPCIONALES` de `shared`. */
export const COLUMNAS_OPCIONALES: readonly ColumnaVentaOpcional[] = Object.freeze([
  "exportacion",
  "descuentoBase",
  "descuentoIgv",
  "baseIvap",
  "ivap",
] as const);

export type MontosVenta = Readonly<Record<ColumnaVenta, string>>;
