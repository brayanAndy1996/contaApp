// De dónde salen los soles de una compra, según sus versiones (spec 058b, R-7 y P-11): el total de referencia con el tipo de cambio vigente y
// los soles de partida.
import type { DetalleCompraLeido, MontosCompra, VersionHistorialCompra } from "@contapp/db";
import { monedaDeMontos } from "@contapp/domain";

type Leida = Pick<DetalleCompraLeido, "compra" | "versiones">;

/** Copian una versión anterior: no fijan los soles, y lo que copian pudo estar corregido a mano. */
const COPIAS: ReadonlySet<string> = new Set(["deshacer", "rehacer"]);

const enSoles = (compra: Leida["compra"], v: VersionHistorialCompra): boolean =>
  monedaDeMontos({ origen: compra.origen, moneda: compra.moneda, tipoCambio: v.tipoCambio, monedaMontos: v.monedaMontos }) === "PEN";

const mismosMontos = (a: MontosCompra, b: MontosCompra): boolean =>
  (Object.keys(a) as (keyof MontosCompra)[]).every((k) => a[k] === b[k]);

/**
 * Si el total vigente es otro, los soles se corrigieron a mano y cambiar el TC obliga a elegir. Una versión fija los soles cuando con ella
 * la fila pasa a estar en soles con ese TC: la 1 del SIRE con TC (sin marca), el alta o la conversión de una agregada, o una corrección del TC.
 * Una agregada antigua en dólares no cuenta.
 *
 * Con un mismo TC puede haber varias, y basta coincidir con una: al volver al TC del SIRE, los soles recalculados pueden diferir en céntimos
 * de los que él redondeó (100.00 a 3.700 son US$ 27.03, que de vuelta dan 100.01) sin que nadie los haya editado; pasa si la fila se
 * reclasificó, porque entonces no hay `partidaDeSoles`. `null` si no hay ninguna.
 */
export function totalDeReferencia({ compra, versiones }: Leida): string | null {
  const enSolesConElVigente = (v: VersionHistorialCompra | undefined): boolean =>
    v !== undefined && v.tipoCambio === compra.tipoCambio && enSoles(compra, v);
  const totales = versiones
    .filter((v, i) => enSolesConElVigente(v) && !enSolesConElVigente(versiones[i - 1]) && !COPIAS.has(v.accion))
    .map((v) => v.montos.total);
  return totales.find((t) => t === compra.montos.total) ?? totales[0] ?? null;
}

/**
 * Los soles con que la fila empezó a estarlo y su TC: la versión 1 del SIRE con TC, el alta o la conversión de una agregada, o la primera
 * corrección de una del SIRE sin TC. `null` si después otra acción cambió los montos o los movió de casillero (editar, clasificar, una
 * sugerencia, el historial del proveedor). Excluir, restaurar o cambiar solo la fecha o los datos para SUNAT no cambian montos y la conservan;
 * deshacer y rehacer devuelven la que tenía la versión que copian (la más reciente con esos valores).
 */
export function partidaDeSoles({ compra, versiones }: Leida): { tipoCambio: string; montos: MontosCompra } | null {
  const partidas: ReturnType<typeof partidaDeSoles>[] = [];
  const conTc = (v: VersionHistorialCompra | undefined): boolean => v !== undefined && v.tipoCambio !== null && enSoles(compra, v);
  const partidaDe = (v: VersionHistorialCompra, i: number): ReturnType<typeof partidaDeSoles> => {
    const previa = versiones[i - 1];
    if (v.tipoCambio === null || !conTc(v)) return null;
    if (COPIAS.has(v.accion)) {
      const origen = versiones
        .slice(0, i)
        .map((x) => x.tipoCambio === v.tipoCambio && x.monedaMontos === v.monedaMontos && mismosMontos(x.montos, v.montos))
        .lastIndexOf(true);
      return partidas[origen] ?? null;
    }
    if (previa === undefined || !conTc(previa)) return { tipoCambio: v.tipoCambio, montos: v.montos };
    return v.accion === "corregir" || mismosMontos(v.montos, previa.montos) ? partidas[i - 1]! : null;
  };
  versiones.forEach((v, i) => partidas.push(partidaDe(v, i)));
  return partidas.at(-1) ?? null;
}
