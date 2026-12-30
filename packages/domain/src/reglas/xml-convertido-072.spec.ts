// Spec 072 · corte 2 · A2 (R-11): evaluar y aplicar con el XML en dólares convertido con el TC de la fila (3.750). La explicación dice los
// soles, los dólares y el TC; la conversión va en la sugerencia y cambiarla la deja obsoleta. Cifras inventadas.
import { describe, expect, it } from "vitest";
import { PROVEEDOR, ctx, fila, montos, xml } from "../../tests/ayudas/filas-motor";
import { EntradaReglasInvalidaError, Money, SugerenciaObsoletaError, aplicarSugerencia, evaluarReglas } from "../index";
import type { ValoresMontos } from "../../tests/ayudas/filas-motor";
import type { ContextoReglas, FilaEvaluable, Hallazgo, ResumenXml } from "../index";

const usd = (v: string): Money => Money.desde(v, "USD");
const CERO = { gravado: "0.00", igv: "0.00", noGravado: "0.00", isc: "0.00", icbper: "0.00", total: "0.00" };
const xmlUsd = (t: Partial<typeof CERO>): ResumenXml =>
  xml({ moneda: "USD", ...Object.fromEntries(Object.entries({ ...CERO, ...t }).map(([k, v]) => [k, usd(v)])) });
const filaUsd = (m: ValoresMontos, t: Partial<typeof CERO>, tipoCambio = "3.750"): FilaEvaluable =>
  fila({ montos: montos("PEN", m), documento: { moneda: "USD", tipoCambio }, xml: xmlUsd(t) });
const marcado = (): ContextoReglas => ctx({ proveedoresIsc: [PROVEEDOR] });
const hallazgo = (f: FilaEvaluable, c: ContextoReglas = ctx()): Hallazgo => evaluarReglas([f], c).hallazgos[0]!;

const MIXTA = { biDg: "80.55", igvDg: "6.04", total: "86.59" };

describe("explicaciones con la cifra convertida", () => {
  it.each([
    ["ISC exacto", { biDg: "1000.00", total: "1000.00" }, { gravado: "216.67", isc: "50.00", total: "266.67" },
      "Base gravada con IGV 0: el XML indica ISC 187.50, de US$ 50.00 con TC 3.750"],
    ["ISC que no cabe", { biDg: "100.00", total: "100.00" }, { gravado: "216.67", isc: "50.00", total: "266.67" },
      "Base gravada 100.00 con IGV 0: el ISC del XML (187.50, de US$ 50.00 con TC 3.750) no cabe en un solo destino: revisar"],
    ["ICBPER", { biDg: "375.00", igvDg: "67.50", noGravado: "4.99", total: "447.49" }, { gravado: "100.00", igv: "18.00", noGravado: "0.83", icbper: "0.50", total: "119.33" },
      "El XML indica ICBPER 1.88, de US$ 0.50 con TC 3.750: 1.88 no está en su columna"],
    ["mixta con gravado exacto", MIXTA, { gravado: "8.97", igv: "1.61", noGravado: "12.51", total: "23.09" },
      "; el XML indica gravado 33.64, de US$ 8.97 con TC 3.750"],
    ["mixta con base en dos destinos", { ...MIXTA, biDng: "10.00", igvDng: "1.80", total: "98.39" }, { gravado: "8.97", igv: "1.61", noGravado: "12.51", total: "23.09" },
      "; el XML (gravado 33.64, de US$ 8.97 con TC 3.750) no separa por destino: confirma el monto"],
  ])("%s", (_n, m, t, explicacion) => {
    expect(hallazgo(filaUsd(m, t))).toMatchObject({ explicacion: expect.stringContaining(explicacion) as string, requiereConfirmacion: true });
  });

  it("ISC de un proveedor marcado", () => {
    const f = filaUsd({ biDg: "1000.00", igvDg: "180.00", total: "1180.00" }, { gravado: "216.67", igv: "48.00", isc: "50.00", total: "314.67" });
    expect(hallazgo(f, marcado()).explicacion).toBe("Proveedor emisor de ISC: el XML indica ISC 187.50, de US$ 50.00 con TC 3.750");
  });
});

describe("aplicar compara la conversión con la re-evaluada", () => {
  // Dólares y TC distintos que dan los mismos soles: 0.10 × 3.750 = 0.38 y 0.10 × 3.800 = 0.38.
  const M = { biDg: "0.75", total: "0.75" };
  const T = { gravado: "0.10", isc: "0.10", total: "0.20" };
  const aplicar = (h: Hallazgo, f: FilaEvaluable) => aplicarSugerencia(f.montos, h, undefined, { filas: [f], contexto: ctx() });

  it("con el mismo XML y TC se aplica", () => {
    const f = filaUsd(M, T);
    expect(aplicar(hallazgo(f), f).montos.obtener("isc").toString()).toBe("0.38");
  });

  it("con otro TC es obsoleta aunque los soles coincidan", () => {
    expect(() => aplicar(hallazgo(filaUsd(M, T)), filaUsd(M, T, "3.800"))).toThrow(SugerenciaObsoletaError);
  });

  it("una conversión mal formada es una entrada inválida", () => {
    const f = filaUsd(M, T);
    const h = hallazgo(f);
    const roto = { ...h, sugerencia: { ...h.sugerencia, conversion: { cifra: "total", dolares: usd("0.10"), tipoCambio: "3.750" } } } as unknown as Hallazgo;
    expect(() => aplicar(roto, f)).toThrow(EntradaReglasInvalidaError);
  });
});
