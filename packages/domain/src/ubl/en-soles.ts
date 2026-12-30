// Spec 072 (corte 2, R-11): las cifras de un XML en dólares, en soles, para compararlas con una fila en soles. Puro: sin IO.
import { montoEnSoles } from "../comprobante/convertir";
import { Acumulado } from "../dinero/acumulado";
import { DineroError, Money, TipoCambio } from "../dinero/index";
import type { Entero } from "../texto/index";
import type { DetalleXml, TotalesXml } from "./tipos";

const CIFRAS = ["gravado", "igv", "noGravado", "isc", "icbper", "otros"] as const;

/**
 * Los totales del XML en soles: cada cifra × TC redondeada; el total es la suma si el XML cuadra en dólares y, si no, total × TC.
 * `null` si no se puede convertir: XML en soles o con monedas mezcladas, TC inválido o una cifra fuera de NUMERIC(14,2).
 */
export function totalesEnSoles(d: DetalleXml, tc: string): TotalesXml | null {
  if (d.moneda !== "USD" || !d.monedaUnica) return null;
  try {
    const cambio = TipoCambio.desde(tc);
    const dolares = CIFRAS.map((k) => Money.desde(d.totales[k], "USD"));
    const total = Money.desde(d.totales.total, "USD");
    const soles = dolares.map((m) => montoEnSoles(m, cambio));
    const cuadra = Money.suma(dolares, "USD").igual(total);
    const [gravado, igv, noGravado, isc, icbper, otros] = soles.map(String) as [string, string, string, string, string, string];
    return {
      gravado,
      igv,
      noGravado,
      isc,
      icbper,
      otros,
      total: (cuadra ? Money.suma(soles, "PEN") : montoEnSoles(total, cambio)).toString(),
    };
  } catch (e) {
    if (e instanceof DineroError) return null;
    throw e;
  }
}

/** La cifra de la fila difiere de la del XML convertido: más de 0.01 por cada columna distinta de 0.00 que la forma (al menos 0.01). */
export function difiereDelXml(soles: Money, xml: Money, columnas: Entero): boolean {
  // `comparar` también rechaza dos monedas distintas; la resta va sin el tope de NUMERIC(14,2).
  if (soles.comparar(xml) === 0) return false;
  const diferencia = Acumulado.de(soles).mas(Acumulado.de(xml.negar())).acotado(soles.moneda);
  const centimo = Money.desde("0.01", soles.moneda);
  const tolerancia = Money.suma(Array.from({ length: columnas > 1 ? columnas : 1 }, () => centimo), soles.moneda);
  return diferencia.abs().comparar(tolerancia) > 0;
}
