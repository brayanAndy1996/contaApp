// Spec 058b · B5: volver al TC del que partieron los soles devuelve esos soles, y encadenar correcciones no acumula diferencia. Los soles de
// SUNAT pueden no salir de dólares exactos: 100.00 a 3.700 son US$ 27.03, que de vuelta serían 100.01.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { COLUMNAS_COMPRA, corregirCompra } from "../index";
import type { CambiosCorreccion, CompraCorregible, CompraCorregida } from "../index";
import { montosDe } from "../../tests/ayudas/filas";
import type { Columnas } from "../../tests/ayudas/filas";

type Montos = CompraCorregible["montos"];
const montos = (columnas: Columnas, total?: string): Montos => {
  const j = montosDe("PEN", columnas).toJSON();
  return { ...j.columnas, total: total ?? j.total };
};

/** Fila del SIRE recién llegada: sus soles son la partida. */
function llegada(m: Montos, tipoCambio: string, over: Partial<CompraCorregible> = {}): CompraCorregible {
  return {
    origen: "sire", periodo: "202610", tipoDoc: "01", fecha: "2026-10-05", moneda: "USD", tipoCambio, monedaMontos: null, montos: m,
    estadoMontos: "en_soles", totalReferencia: m.total, partida: { tipoCambio, montos: m }, ...over,
  };
}
function bien(c: CompraCorregible, cambios: CambiosCorreccion): CompraCorregida {
  const r = corregirCompra(c, cambios);
  if (!r.ok) throw new Error(`rechazada: ${r.rechazo}`);
  return r;
}
const cadenas = (r: CompraCorregida): Montos => ({ ...r.montos.toJSON().columnas, total: r.montos.total.toString() });
/** La fila tras corregir su TC una vez tras otra; la partida no cambia. */
const recorrer = (c: CompraCorregible, tcs: readonly string[]): CompraCorregible =>
  tcs.reduce((f, tipoCambio) => {
    if (tipoCambio === f.tipoCambio) return f;
    const m = cadenas(bien(f, { tipoCambio }));
    return { ...f, tipoCambio, monedaMontos: "PEN", montos: m, totalReferencia: m.total };
  }, c);

const S118 = montos({ biDg: "100.00", igvDg: "18.00" });

describe("volver al TC de partida", () => {
  it("3.700 → 3.750 → 3.700: 100.00 + 18.00 exactos, no 100.01 + 17.98; por valor, también con «3.7»", () => {
    const f = recorrer(llegada(S118, "3.700"), ["3.750"]);
    expect(f.montos).toEqual(montos({ biDg: "101.36", igvDg: "18.23" }));
    for (const tipoCambio of ["3.700", "3.7"]) {
      const r = bien(f, { tipoCambio });
      expect(cadenas(r)).toEqual(S118);
      expect(r).toMatchObject({ tipoCambio: "3.700", monedaMontos: "PEN" });
      expect(r.dolares?.total.toString()).toBe("31.89");
    }
    expect(cadenas(bien(f, { tipoCambio: "3.700", soles: "convertir" }))).toEqual(S118);
  });

  it("junto con la fecha, y con un total que no cuadraba: vuelve tal cual", () => {
    const m = montos({ biDg: "100.00", igvDg: "18.00" }, "118.01");
    const r = bien(recorrer(llegada(m, "3.700"), ["3.750"]), { tipoCambio: "3.700", fecha: "2026-10-06" });
    expect(cadenas(r)).toEqual(m);
    expect(r.fecha).toBe("2026-10-06");
  });

  it("sin partida (los montos cambiaron por otra acción) se calcula: 100.01 + 17.98", () => {
    const f = recorrer(llegada(S118, "3.700"), ["3.750"]);
    for (const partida of [undefined, null])
      expect(cadenas(bien({ ...f, partida }, { tipoCambio: "3.700" }))).toEqual(montos({ biDg: "100.01", igvDg: "17.98" }));
  });

  it("con los soles editados, la partida no salta la elección", () => {
    const f = { ...llegada(S118, "3.700"), tipoCambio: "3.750", monedaMontos: "PEN" as const, totalReferencia: "1.00" };
    expect(corregirCompra(f, { tipoCambio: "3.700" })).toMatchObject({ ok: false, motivo: "soles_editados" });
    expect(cadenas(bien(f, { tipoCambio: "3.700", soles: "mantener" }))).toEqual(S118);
  });
});

describe("el resultado depende del TC final, no del camino", () => {
  it("3.700 → 3.750 → 3.800 da lo mismo que 3.700 → 3.800", () => {
    const c = llegada(S118, "3.700");
    expect(recorrer(c, ["3.750", "3.800"]).montos).toEqual(recorrer(c, ["3.800"]).montos);
  });

  // Céntimos al azar en las 10 columnas (BI, IGV, no gravado, ISC, ICBPER y otros): no salen de multiplicar dólares.
  const enCentimos = fc.oneof(fc.integer({ min: 0, max: 999 }), fc.integer({ min: 0, max: 1_000_000_000 }), fc.constant(0));
  const fila = fc
    .record({ centimos: fc.array(enCentimos, { minLength: COLUMNAS_COMPRA.length, maxLength: COLUMNAS_COMPRA.length }), nota: fc.boolean() })
    .map(({ centimos, nota }) => ({
      nota,
      montos: montos(
        Object.fromEntries(COLUMNAS_COMPRA.map((k, i) => [k, `${nota && centimos[i] !== 0 ? "-" : ""}${(centimos[i]! / 100).toFixed(2)}`])),
      ),
    }));
  const tc = fc.oneof(fc.integer({ min: 3200, max: 4200 }), fc.integer({ min: 1000, max: 9999 })).map((n) => (n / 1000).toFixed(3));

  it("propiedad: por cualquier camino se llega a lo mismo que directo, y al TC de partida, a los soles de partida", () => {
    let distintos = 0;
    fc.assert(
      fc.property(fila, tc, fc.array(tc, { minLength: 1, maxLength: 5 }), tc, ({ montos: m, nota }, t0, camino, final) => {
        const c = llegada(m, t0, { tipoDoc: nota ? "07" : "01" });
        const f = recorrer(c, camino);
        // Pasar por el de partida a mitad de camino tampoco cambia nada.
        for (const g of [f, recorrer(f, [t0])]) {
          expect(recorrer(g, [final]).montos).toEqual(recorrer(c, [final]).montos);
          expect(recorrer(g, [t0]).montos).toEqual(m);
        }
        const calculados = recorrer({ ...f, partida: null }, [t0]).montos;
        if (JSON.stringify(calculados) !== JSON.stringify(m)) distintos++;
      }),
      { numRuns: 500 },
    );
    // Sin esto, la propiedad no ejercitaría el borde.
    expect(distintos).toBeGreaterThan(300);
  });
});
