// Total de referencia de una compra (spec 058b, R-7 y P-11): con qué total quedaron sus soles cuando se fijaron con el tipo de cambio vigente.
import type { DetalleCompraLeido, VersionHistorialCompra } from "@contapp/db";
import { monedaDeMontos } from "@contapp/domain";

/** Copian una versión anterior: no fijan los soles, y lo que copian pudo estar corregido a mano. */
const COPIAS: ReadonlySet<string> = new Set(["deshacer", "rehacer"]);

/**
 * Si el total vigente es otro, los soles se corrigieron a mano y cambiar el TC obliga a elegir. Una versión fija los soles cuando con ella
 * la fila pasa a estar en soles con ese TC: la 1 del SIRE con TC (sin marca), el alta o la conversión de una agregada, o una corrección del TC.
 * Una agregada antigua en dólares no cuenta.
 *
 * Con un mismo TC puede haber varias, y basta coincidir con una: al volver al TC del SIRE, los soles recalculados pueden diferir en céntimos
 * de los que él redondeó (100.00 a 3.700 son US$ 27.03, que de vuelta dan 100.01) sin que nadie los haya editado. `null` si no hay ninguna.
 */
export function totalDeReferencia({ compra, versiones }: Pick<DetalleCompraLeido, "compra" | "versiones">): string | null {
  const enSolesConElVigente = (v: VersionHistorialCompra | undefined): boolean =>
    v !== undefined &&
    v.tipoCambio === compra.tipoCambio &&
    monedaDeMontos({ origen: compra.origen, moneda: compra.moneda, tipoCambio: v.tipoCambio, monedaMontos: v.monedaMontos }) === "PEN";
  const totales = versiones
    .filter((v, i) => enSolesConElVigente(v) && !enSolesConElVigente(versiones[i - 1]) && !COPIAS.has(v.accion))
    .map((v) => v.montos.total);
  return totales.find((t) => t === compra.montos.total) ?? totales[0] ?? null;
}
