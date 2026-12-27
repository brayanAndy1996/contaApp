// De dónde salen los soles vigentes de una compra, según sus versiones (spec 058b, R-7 y P-11): si alguien los editó o los confirmó a mano, y
// cuáles son los de partida.
import type { DetalleCompraLeido, MontosCompra, VersionHistorialCompra } from "@contapp/db";
import { COLUMNAS_COMPRA, monedaDeMontos, type CompraCorregible } from "@contapp/domain";

/** Lo que pide `corregirCompra` sobre el origen de los soles. */
export type ProcedenciaDeSoles = Pick<CompraCorregible, "totalReferencia"> & {
  partida: { tipoCambio: string; montos: MontosCompra } | null;
};

interface Procedencia {
  /**
   * Suma de las columnas, en céntimos, cuando la última conversión fijó los soles; `null` si la fila no está en soles o si alguien afirmó
   * que esos soles son los correctos («Ya están en soles», «Dejar los soles como están»). Es la suma y no el total: mover un monto de
   * casillero o rehacer un total que no cuadraba no es corregir los soles.
   */
  readonly fijados: bigint | null;
  readonly partida: ProcedenciaDeSoles["partida"];
}
const NINGUNA: Procedencia = { fijados: null, partida: null };

const centimos = (m: MontosCompra): bigint => COLUMNAS_COMPRA.reduce((s, k) => s + BigInt(m[k].replace(".", "")), 0n);
const mismasColumnas = (a: MontosCompra, b: MontosCompra): boolean => COLUMNAS_COMPRA.every((k) => a[k] === b[k]);
const intactos = (p: Procedencia, m: MontosCompra): boolean => p.fijados !== null && p.fijados === centimos(m);

/**
 * Recorre las versiones y lleva la procedencia de cada una a partir de la anterior:
 *  - La que deja la fila en soles con su TC los fija: la 1 del SIRE con TC (sin marca), el alta o la conversión de una agregada, o la primera
 *    corrección de una del SIRE sin TC. Es también la partida. Si lo hace afirmando que ya lo estaban, quedan confirmados y sin partida.
 *  - Corregir el TC recalculando los vuelve a fijar, y conserva la partida solo si nadie los había tocado.
 *  - Cambiar columnas (editar, clasificar, una sugerencia) quita la partida; los soles cuentan como editados si además cambia su suma.
 *  - Excluir, restaurar o corregir solo la fecha o los datos para SUNAT no cambian nada.
 *  - Deshacer y rehacer copian una versión, con su procedencia (H-058b-1): por eso lo deshecho no cuenta y lo rehecho vuelve a contar.
 */
function procedencias(compra: DetalleCompraLeido["compra"], versiones: readonly VersionHistorialCompra[]): Procedencia[] {
  const conTc = (v: VersionHistorialCompra): v is VersionHistorialCompra & { tipoCambio: string } =>
    v.tipoCambio !== null &&
    monedaDeMontos({ origen: compra.origen, moneda: compra.moneda, tipoCambio: v.tipoCambio, monedaMontos: v.monedaMontos }) === "PEN";
  const ps: Procedencia[] = [];
  const siguiente = (v: VersionHistorialCompra, i: number): Procedencia => {
    if (v.accion === "deshacer" || v.accion === "rehacer") {
      const tratada = v.operacionTratadaId === null ? -1 : versiones.findIndex((x) => x.operacionId === v.operacionTratadaId);
      // Si faltara, sin procedencia: se pregunta en vez de suponer.
      return ps[v.accion === "deshacer" ? tratada - 1 : tratada] ?? NINGUNA;
    }
    if (!conTc(v)) return NINGUNA;
    const previa = versiones[i - 1];
    const fijan: Procedencia = { fijados: centimos(v.montos), partida: { tipoCambio: v.tipoCambio, montos: v.montos } };
    if (previa === undefined) return fijan;
    if (v.accion === "confirmar_soles") return NINGUNA;
    const antes = ps[i - 1]!;
    const siguenIguales = mismasColumnas(v.montos, previa.montos) && v.montos.total === previa.montos.total;
    if (!conTc(previa)) return v.accion === "corregir" && siguenIguales ? NINGUNA : fijan;
    if (v.tipoCambio !== previa.tipoCambio) {
      if (intactos(antes, previa.montos)) return { ...fijan, partida: antes.partida };
      // «Dejar los soles» no los cambia. «Recalcular» puede dar la misma cifra (montos muy pequeños): entonces se vuelve a preguntar.
      return siguenIguales ? NINGUNA : { ...fijan, partida: null };
    }
    return mismasColumnas(v.montos, previa.montos) ? antes : { ...antes, partida: null };
  };
  versiones.forEach((v, i) => ps.push(siguiente(v, i)));
  return ps;
}

/**
 * `totalReferencia` es el total vigente si los soles salen de una conversión y nadie los tocó; `null` si se editaron o confirmaron a mano, y
 * entonces corregir el TC obliga a elegir. `partida`, los soles que devuelve volver a su TC.
 */
export function procedenciaDeSoles({ compra, versiones }: Pick<DetalleCompraLeido, "compra" | "versiones">): ProcedenciaDeSoles {
  const p = procedencias(compra, versiones).at(-1) ?? NINGUNA;
  return { totalReferencia: intactos(p, compra.montos) ? compra.montos.total : null, partida: p.partida };
}
