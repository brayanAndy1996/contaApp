// Columnas opcionales que usa un periodo (spec 060, R-6): la grilla y el resumen solo muestran esas. Pura.
import { Money } from "../dinero/index";
import { COLUMNAS_OPCIONALES } from "./columnas";
import type { ColumnaVentaOpcional, MontosVenta } from "./columnas";

/**
 * Las opcionales con algún monto distinto de 0.00 en `filas`, que son todas las del periodo, excluidas incluidas. Mira fila por fila y no
 * la suma: +100.00 y −100.00 siguen en uso.
 */
export function columnasEnUso(filas: readonly Pick<MontosVenta, ColumnaVentaOpcional>[]): ColumnaVentaOpcional[] {
  // La moneda no decide si un monto es 0.00.
  return COLUMNAS_OPCIONALES.filter((c) => filas.some((f) => !Money.desde(f[c], "PEN").esCero()));
}
