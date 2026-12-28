// El IGV de una venta (spec 060, R-4, P-6 y P-7): qué base se compara con qué IGV y cuándo falta el descuento de IGV. Pura; la usan
// `prevalidar`, `igvVentaCuadra`, el previo y `corregirVenta`.
import { Acumulado } from "../dinero/acumulado";
import type { Money } from "../dinero/index";
import { esNcDePeriodoAnterior } from "../formatos/condiciones";
import type { ColumnaVenta } from "./columnas";

type MontosIgv = Readonly<Record<Extract<ColumnaVenta, "baseGravada" | "igv" | "descuentoBase" | "descuentoIgv">, Money>>;

/** Una base con el IGV que le toca. Sin el tope de NUMERIC(14,2): la suma de dos montos puede pasarlo. */
export interface ParIgv {
  readonly campo: "igv" | "descuentoIgv";
  readonly base: Acumulado;
  readonly igv: Acumulado;
}

const suma = (a: Money, b: Money): Acumulado => Acumulado.de(a).mas(Acumulado.de(b));

/** ¿Es una nota de crédito de un periodo anterior a `periodo` (AAAAMM)? Sin periodo no se sabe: no. */
export const esNotaAnterior = (tipo: string, fechaModificado: string | undefined, periodo: string | undefined): boolean =>
  periodo !== undefined && esNcDePeriodoAnterior(tipo, fechaModificado ?? "", periodo);

/**
 * La base con su IGV y el descuento con el suyo; en una nota de crédito de un periodo anterior, solo la suma, que es lo que lleva el
 * archivo (P-6). Su error va en `igv`, o en `descuentoIgv` si la nota no tiene base ni IGV propios.
 */
export function paresIgv(m: MontosIgv, notaAnterior: boolean): readonly ParIgv[] {
  if (!notaAnterior) {
    return [
      { campo: "igv", base: Acumulado.de(m.baseGravada), igv: Acumulado.de(m.igv) },
      { campo: "descuentoIgv", base: Acumulado.de(m.descuentoBase), igv: Acumulado.de(m.descuentoIgv) },
    ];
  }
  const soloDescuento = m.baseGravada.esCero() && m.igv.esCero();
  return [{ campo: soloDescuento ? "descuentoIgv" : "igv", base: suma(m.baseGravada, m.descuentoBase), igv: suma(m.igv, m.descuentoIgv) }];
}

/** P-7: hay descuento de base y no de IGV; en una nota de crédito de un periodo anterior, si el IGV y su descuento suman 0.00. Solo avisa. */
export function descuentoSinIgv(m: MontosIgv, notaAnterior: boolean): boolean {
  if (m.descuentoBase.esCero()) return false;
  return notaAnterior ? suma(m.igv, m.descuentoIgv).esCero() : m.descuentoIgv.esCero();
}
