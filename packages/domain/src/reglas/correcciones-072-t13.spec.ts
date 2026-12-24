// Spec 072 · T13 (H-072-2): el rango del gravado de R-MIX y la edición deciden con la misma tolerancia (R-5). Cifras inventadas.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { NUM_RUNS, SEMILLA, centavosAString } from "../../tests/ayudas/comprobante";
import { ctxBase, fila, montosDe, sug } from "../../tests/ayudas/filas";
import { Money, aplicarEdicion, evaluarReglas } from "../index";
import type { DocumentoMoneda } from "../dinero/index";

const pen = (s: string): Money => Money.desde(s, "PEN");
const SOLES: DocumentoMoneda = { moneda: "PEN", tipoCambio: null };

/** El rango que sugiere R-MIX para una fila en soles de un documento `d`; 2028: solo vale el 18 %. */
function rango(bi: string, igv: string, d: DocumentoMoneda) {
  const f = { ...fila({ biDg: bi, igvDg: igv }), fechaEmision: "2028-03-01", documento: d };
  const h = evaluarReglas([f], ctxBase()).hallazgos.find((x) => x.regla === "R-MIX");
  return h === undefined || h.sugerencia === null ? null : sug(h, "separar");
}
/** ¿La edición da por buena la celda del IGV con ese gravado? */
const edita = (gravado: Money, igv: string, d: DocumentoMoneda): boolean =>
  aplicarEdicion(montosDe("PEN", { igvDg: igv }), { biDg: gravado.toString() }, { tipo: "01", emision: "2028-03-01" }, d).cuadre.celdas.find(
    (c) => c.columna === "igvDg",
  )!.cuadra;

describe("H-072-2 · el rango de R-MIX en un documento en dólares", () => {
  it("propiedad: va del primer al último gravado que la edición acepta, con cualquier TC (también uno de miles) y en notas", () => {
    let vistos = 0;
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 50_000_000 }),
        fc.integer({ min: 1, max: 170 }),
        fc.oneof(fc.integer({ min: 1, max: 5_000 }), fc.integer({ min: 1, max: 9_999_999 })),
        fc.boolean(),
        (base, porMil, milesimas, nota) => {
          const d: DocumentoMoneda = {
            moneda: "USD",
            tipoCambio: `${Math.floor(milesimas / 1000)}.${String(milesimas % 1000).padStart(3, "0")}`,
          };
          const signo = nota ? -1 : 1;
          const igv = centavosAString(signo * Math.max(1, Math.floor((base * porMil) / 1000)));
          const r = rango(centavosAString(signo * base), igv, d);
          if (r === null) return;
          vistos += 1;
          const un = pen("0.01");
          for (const g of [r.min, r.estimado, r.max]) expect(edita(g, igv, d), `${g.toString()} / ${igv}`).toBe(true);
          expect(edita(r.min.restar(un), igv, d), `antes de ${r.min.toString()}`).toBe(false);
          expect(edita(r.max.sumar(un), igv, d), `después de ${r.max.toString()}`).toBe(false);
        },
      ),
      { seed: SEMILLA, numRuns: NUM_RUNS },
    );
    expect(vistos).toBeGreaterThan(NUM_RUNS / 3);
  });

  it("en soles el rango sigue siendo el del IGV exacto: 21.48 / 1.61 da 8.92 a 8.97, estimado 8.94", () => {
    const r = rango("21.48", "1.61", SOLES)!;
    expect([r.min, r.max, r.estimado].map(String)).toEqual(["8.92", "8.97", "8.94"]);
    const usd = rango("21.48", "1.61", { moneda: "USD", tipoCambio: "3.750" })!;
    expect([usd.min, usd.max, usd.estimado].map(String)).toEqual(["8.53", "9.36", "8.94"]);
  });
});
