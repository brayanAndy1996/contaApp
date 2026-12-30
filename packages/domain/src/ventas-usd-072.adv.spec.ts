// Spec 072 · corte 2 · B9 (adversarial de dominio): ventas en dólares. Redondeos que se acumulan (notas de un periodo anterior con base y
// descuento), las mismas cifras en resumen, impacto y prorrata, y tipos de cambio extremos. Cifras inventadas; RUC de fixtures/rucs-prueba.json.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { NUM_RUNS, SEMILLA, centavosAString } from "../tests/ayudas/comprobante";
import { CABECERA_VENTAS, ventaLeida } from "../tests/ayudas/filas-venta";
import { MontoFueraDeRangoError, igvVentaCuadra, prepararArchivo, resolverMes, resumirVentas, ventaAFila, ventaEnSoles } from "./index";
import type { MontosVenta, VentaLeidaPlana } from "./index";

const OPC = { numRuns: NUM_RUNS, seed: SEMILLA };
const COMPONENTES = [
  "baseGravada", "descuentoBase", "igv", "descuentoIgv", "exportacion", "exonerada", "inafecta", "isc", "baseIvap", "ivap", "icbper", "otros",
] as const;
/** TC en milésimas → «3.750». */
const tcDe = (m: number): string => `${Math.floor(m / 1000)}.${String(m % 1000).padStart(3, "0")}`;
/** Los trece montos desde céntimos; el total es la suma. */
function trece(c: Partial<Record<(typeof COMPONENTES)[number], number>>): MontosVenta {
  const m = Object.fromEntries(COMPONENTES.map((k) => [k, centavosAString(c[k] ?? 0)]));
  return { ...m, total: centavosAString(COMPONENTES.reduce((s, k) => s + (c[k] ?? 0), 0)) } as unknown as MontosVenta;
}
/** Redondeo medio céntimo hacia afuera, en enteros: `centimos × milésimas / 1000`. */
const porMil = (centimos: number, mil: number): number => {
  const p = Math.abs(centimos) * mil;
  return Math.sign(centimos) * Math.floor((2 * p + 1000) / 2000);
};
const preparar = (vigente: VentaLeidaPlana[]) =>
  prepararArchivo({
    libro: "ventas",
    cabecera: CABECERA_VENTAS,
    original: vigente.filter((v) => v.origen === "sire").map((v) => ventaAFila({ ...v, excluida: false })),
    vigente: vigente.map(ventaAFila),
    permitirProvisional: true,
  });

describe("B9 · R-5: lo que cuadra a ±0.01 en dólares también cuadra en soles", () => {
  it.each([["18 %", 180], ["10.5 %", 105]])("nota de un periodo anterior con base, descuento y sus dos IGV (%s): cuatro redondeos", (_n, tasa) => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 5_000_000 }),
        fc.integer({ min: -5_000_000, max: 5_000_000 }),
        fc.integer({ min: 1000, max: 9_999_999 }),
        fc.constantFrom(-1, 0, 1),
        fc.integer({ min: -500_000, max: 500_000 }),
        (base, descuento, tc, desvio, descuentoIgv) => {
          fc.pre(base + descuento > 0);
          const neto = porMil(base + descuento, tasa) + desvio;
          fc.pre(neto > 0);
          // En una nota de crédito todo va en negativo.
          const usd = trece({ baseGravada: -base, descuentoBase: -descuento, igv: -(neto - descuentoIgv), descuentoIgv: -descuentoIgv });
          const doc = {
            tipo: "07", fecha: "2026-10-05", moneda: "USD" as const, tipoCambio: tcDe(tc), origen: "manual" as const,
            datosOficiales: { modificado: { fecha: "2026-08-10" } },
          };
          expect(igvVentaCuadra({ ...doc, ...usd, monedaMontos: null }, "202610")).toBe(true);
          const soles = ventaEnSoles(usd, doc);
          expect(igvVentaCuadra({ ...doc, ...soles, monedaMontos: "PEN" }, "202610"), JSON.stringify({ usd, soles, tc })).toBe(true);
        },
      ),
      OPC,
    );
  });
});

describe("B9 · una por confirmar vale lo mismo en resumen, impacto y prorrata que ya convertida", () => {
  it("con los doce componentes de cualquier signo y cualquier tipo de cambio", () => {
    const monto = fc.integer({ min: -9_999_999, max: 9_999_999 });
    fc.assert(
      fc.property(fc.record(Object.fromEntries(COMPONENTES.map((c) => [c, monto]))), fc.integer({ min: 1, max: 9_999_999 }), (c, tc) => {
        const usd = trece(c);
        const antes = ventaLeida({ origen: "manual", moneda: "USD", tipoCambio: tcDe(tc), ...usd });
        const despues = ventaLeida({ ...antes, ...ventaEnSoles(usd, antes), monedaMontos: "PEN" });
        const totales = [antes, despues].map((v) => resumirVentas([{ ...v, clave: "x" }]).total);
        expect(totales[0]).toEqual(totales[1]);
        expect(preparar([antes]).resumen.impactoIgv.total.toString()).toBe(preparar([despues]).resumen.impactoIgv.total.toString());
        const meses = [antes, despues].map((v) => {
          const pen = { baseGravada: "0.00", descuentoBase: "0.00", exonerada: "0.00", inafecta: "0.00" };
          const m = resolverMes({ periodo: "202610", declaraciones: [], manual: null, sire: { pen, usd: [v] } });
          return [m.gravadas.toString(), m.noGravadas.toString()];
        });
        expect(meses[0]).toEqual(meses[1]);
      }),
      { ...OPC, numRuns: Math.min(NUM_RUNS, 200) },
    );
  });
});

describe("B9 · tipos de cambio extremos y desborde", () => {
  it("por confirmar cuyos soles no caben: el previo no lanza, sigue bloqueando y la deja sin convertir; el resumen lanza el error de rango", () => {
    const v = ventaLeida({
      id: "grande", origen: "manual", moneda: "USD", tipoCambio: "9999.999", ...trece({ baseGravada: 90_000_000_000, igv: 16_200_000_000 }),
    });
    const p = preparar([v]);
    expect(p.generable).toBe(false);
    expect(p.resultado.errores.map((e) => e.codigo)).toContain("MONTOS_POR_CONFIRMAR");
    expect(p.resumen.filasSinConvertir).toEqual(["grande"]);
    expect(() => resumirVentas([{ ...v, clave: "x" }])).toThrow(MontoFueraDeRangoError);
  });
});
