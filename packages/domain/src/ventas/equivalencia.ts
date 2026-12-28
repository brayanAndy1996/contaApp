// Equivalencia de R-3 al volver a descargar (spec 060): una nota de crédito de un periodo anterior vale lo mismo con su base y su IGV
// en «base» o en «descuento», porque el archivo los suma en los campos 16 y 18. Pura.
import type { CamposComparables, EquivalenciaComplemento } from "../complemento/index";
import { Acumulado } from "../dinero/acumulado";
import { esNcDePeriodoAnterior } from "../formatos/condiciones";
import type { ComponenteVenta } from "./columnas";

/** Cada monto con su descuento. La base y el IGV se comparan por separado. */
const PARES: readonly (readonly ComponenteVenta[])[] = Object.freeze([
  ["baseGravada", "descuentoBase"],
  ["igv", "descuentoIgv"],
]);

/** Suma exacta del par, sin tope; un componente ausente es 0.00. */
const suma = (campos: CamposComparables, par: readonly ComponenteVenta[]): string =>
  par.reduce((s, c) => s.mas(Acumulado.desdeSuma(campos[c] ?? "0.00")), Acumulado.cero()).toString();

/**
 * Equivalencia para `planificarComplemento` en ventas del `periodo` (AAAAMM): de lo que difiere, descarta base y descuento si suman lo
 * mismo, y aparte IGV y su descuento. Solo en una nota de crédito de un periodo anterior: manda la fecha del modificado guardada y, si
 * falta, la recibida, que es la que se completará.
 */
export function notaEquivalente(periodo: string): EquivalenciaComplemento {
  return ({ clave, existente, recibida, difieren }) => {
    const tipo = clave.slice(0, clave.indexOf("|"));
    if (!esNcDePeriodoAnterior(tipo, existente.modFecha || recibida.modFecha || "", periodo)) return difieren;
    const iguales = new Set<string>(PARES.filter((par) => suma(existente.campos, par) === suma(recibida.campos, par)).flat());
    return difieren.filter((c) => !iguales.has(c));
  };
}
