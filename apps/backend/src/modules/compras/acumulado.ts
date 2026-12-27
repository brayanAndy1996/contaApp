// Acumuladores por casillero que comparten el resumen (014, D-8) y los totales al pie de la grilla (058, R-2): una sola suma, la de
// `resumirCompras`, para que las dos pantallas nunca den cifras distintas.
import type { CompraParaResumen } from "@contapp/db";
import {
  COLUMNAS_COMPRA,
  monedaDeMontos,
  MontosComprobante,
  Money,
  type Casilleros,
  type ColumnaCompra,
  type CompraResumen,
} from "@contapp/domain";
import type { ResumenComprasVista } from "@contapp/shared";

/** Compras por lote al leer el periodo (DU-20): acota la memoria sin tope de filas. */
export const TAMANO_LOTE = 2000;
const CASILLEROS: readonly (ColumnaCompra | "total")[] = [...COLUMNAS_COMPRA, "total"];

export type Acumulado = Record<ColumnaCompra | "total", Money>;
export const cero = (): Acumulado => Object.fromEntries(CASILLEROS.map((c) => [c, Money.cero("PEN")])) as Acumulado;
export const sumar = (a: Acumulado, b: Casilleros): Acumulado =>
  Object.fromEntries(CASILLEROS.map((c) => [c, a[c].sumar(b[c])])) as Acumulado;
export const restar = (a: Acumulado, b: Acumulado): Acumulado =>
  Object.fromEntries(CASILLEROS.map((c) => [c, a[c].restar(b[c])])) as Acumulado;
export const cadenas = (a: Acumulado): ResumenComprasVista["casilleros"]["original"] =>
  Object.fromEntries(CASILLEROS.map((c) => [c, a[c].toString()])) as ResumenComprasVista["casilleros"]["original"];

/**
 * 072 (R-1): cada versión va en la moneda en que ESTÁN sus montos. La marca leída es la de la vigente; la versión 1 solo suma en las filas
 * del SIRE, donde la moneda no depende de la marca (soles con tipo de cambio), así que se arma sin ella y con el tipo de cambio original
 * (058b): el corregido la daría por convertida a soles cuando sigue en dólares.
 */
export function aCompraResumen(c: CompraParaResumen): CompraResumen {
  return {
    id: c.id,
    origen: c.origen,
    excluida: c.excluida,
    descartada: false,
    original: MontosComprobante.desde(monedaDeMontos({ ...c, tipoCambio: c.tipoCambioOriginal, monedaMontos: null }), c.original),
    vigente: MontosComprobante.desde(monedaDeMontos(c), c.vigente),
  };
}

/**
 * Una compra que muestra la grilla, para los totales al pie (058, R-2): solo cuenta su versión vigente. El filtro ya separó las excluidas (en
 * su vista suman), y va como agregada porque `resumirCompras` no suma la versión 1 de esas: el pie no la usa y, si no cabía en
 * NUMERIC(14,2), daba 422 (H-058-4). El origen se cambia después de `aCompraResumen`: la moneda de los montos depende del verdadero.
 */
export const aCompraDelPie = (c: CompraParaResumen): CompraResumen => ({ ...aCompraResumen(c), origen: "agregada", excluida: false });

/**
 * Id → tipo de cambio de las compras que lo tienen, como lo pide `resumirCompras`. El original (058b): solo se usa con montos en dólares, y
 * una fila con el TC corregido tiene los vigentes en soles.
 */
export function tiposCambioDe(lote: readonly CompraParaResumen[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const c of lote) if (c.tipoCambioOriginal !== null) m.set(c.id, c.tipoCambioOriginal);
  return m;
}
