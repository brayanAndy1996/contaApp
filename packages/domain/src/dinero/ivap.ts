import { asegurarMismaMoneda } from "./moneda";
import { decimalDeMoney, type Money } from "./money";
import { centimosDeExacto } from "./monto-exacto";
import { Factor } from "./factor";
import { type Tolerancia, dentroDeTolerancia } from "./tolerancia";

/** 060 (P-5): tasa por confirmar con el contador; por eso solo avisa. */
const TASA_IVAP = Factor.desde("0.04");

/**
 * 060 (R-4, P-5): ¿el IVAP es el 4 % de su base, a ±`tol` (la de `toleranciaIgv`: 072, R-5)? También con uno de los dos en 0.00. No tiene que ver con el IGV. Uso interno de
 * packages/domain (no se exporta en dinero/index).
 */
export function ivapCuadra(base: Money, ivap: Money, tol: Tolerancia): boolean {
  asegurarMismaMoneda(base.moneda, ivap.moneda);
  return dentroDeTolerancia(decimalDeMoney(ivap).minus(centimosDeExacto(base.por(TASA_IVAP))), tol);
}
