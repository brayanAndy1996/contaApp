// Spec 072 · corte 2 · A5: con el XML convertido, una columna a un céntimo de lo que falta se mueve entera y la explicación la nombra; con el
// XML en la moneda de los montos, la diferencia es exacta. Cifras inventadas (TC 3.750).
import { describe, expect, it } from "vitest";
import { ctx, fila, montos, xml } from "../../tests/ayudas/filas-motor";
import { Money, aplicarSugerencia, evaluarReglas } from "../index";
import type { ValoresMontos } from "../../tests/ayudas/filas-motor";
import type { FilaEvaluable, Hallazgo, Moneda } from "../index";

const CERO = { gravado: "0.00", igv: "0.00", noGravado: "0.00", isc: "0.00", icbper: "0.00", total: "0.00" };
const con = (moneda: Moneda, m: ValoresMontos, t: Partial<typeof CERO>): FilaEvaluable =>
  fila({
    montos: montos("PEN", m),
    documento: { moneda, tipoCambio: moneda === "USD" ? "3.750" : null },
    xml: xml({ moneda, ...Object.fromEntries(Object.entries({ ...CERO, ...t }).map(([k, v]) => [k, Money.desde(v, moneda)])) }),
  });
const primero = (f: FilaEvaluable): Hallazgo => evaluarReglas([f], ctx()).hallazgos[0]!;

describe("columna a un céntimo", () => {
  it.each(["2887.49", "2887.51"])("ISC 2887.50 y base %s: se mueve la base entera", (bi) => {
    const f = con("USD", { biDg: bi, total: bi }, { isc: "770.00", total: "770.00" });
    const h = primero(f);
    expect(h.explicacion).toBe(
      `Base gravada con IGV 0: el XML indica ISC 2887.50, de US$ 770.00 con TC 3.750; se mueve todo lo de «Base DG» (${bi}): el céntimo es redondeo`,
    );
    const { montos: m } = aplicarSugerencia(f.montos, h, undefined, { filas: [f], contexto: ctx() });
    expect([m.obtener("biDg").toString(), m.obtener("isc").toString(), m.total.toString()]).toEqual(["0.00", bi, bi]);
  });

  it("ICBPER 1.88 y 1.87 en otros tributos: sale de ahí, no de no gravado", () => {
    const f = con("USD", { biDg: "375.00", igvDg: "67.50", noGravado: "150.00", otrosTributos: "1.87", total: "594.37" },
      { gravado: "100.00", igv: "18.00", noGravado: "40.00", icbper: "0.50", total: "158.50" });
    const h = primero(f);
    expect(h.explicacion.endsWith("; se mueve todo lo de «Otros tributos» (1.87): el céntimo es redondeo")).toBe(true);
    const { montos: m } = aplicarSugerencia(f.montos, h, undefined, { filas: [f], contexto: ctx() });
    expect([m.obtener("otrosTributos").toString(), m.obtener("icbper").toString(), m.obtener("noGravado").toString()]).toEqual(["0.00", "1.87", "150.00"]);
  });

  it("XML en soles: un céntimo menos no cabe y uno más queda en la base", () => {
    const isc = { isc: "2887.50", total: "2887.50" };
    expect(primero(con("PEN", { biDg: "2887.49", total: "2887.49" }, isc)).sugerencia).toBeNull();
    expect(primero(con("PEN", { biDg: "2887.51", total: "2887.51" }, isc)).sugerencia).toMatchObject({ monto: Money.desde("2887.50", "PEN") });
  });
});
