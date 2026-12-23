import fc from "fast-check";
import { describe, expect, it } from "vitest";
import * as api from "../index";
import { MonedaDistintaError, Money, igvEsperado } from "../index";
import {
  TABLA_TASAS_IGV,
  igvCuadraConAlguna,
  tasasIgvDe,
  type FechasTasa,
  type VigenciaTasa,
} from "./tasas-igv";

// Spec 053: R-1 (tabla), R-2 (fecha de emisión), R-3 (notas), CA-3, CA-4 y CA-5.

const pen = (s: string): Money => Money.desde(s, "PEN");
const textos = (f: FechasTasa): string[] => tasasIgvDe(f).map((v) => v.texto);
const ordenados = (xs: string[]): string[] => [...xs].sort();
const factura = (emision: string): FechasTasa => ({ tipo: "01", emision });
const cuadra = (f: FechasTasa, bi: string, igv: string): boolean =>
  igvCuadraConAlguna(pen(bi), pen(igv), tasasIgvDe(f));

const NOTAS = ["07", "08", "87", "88"];

describe("053 · API pública", () => {
  it("el paquete exporta las tasas nuevas, la función de tasas y la de cuadre", () => {
    const publica: Record<string, unknown> = api;
    expect(publica["tasasIgvDe"]).toBeTypeOf("function");
    expect(publica["igvCuadraConAlguna"]).toBeTypeOf("function");
    expect(publica["TASA_IGV_10_5"]).toBeDefined();
    expect(publica["TASA_IGV_15"]).toBeDefined();
  });
});

describe("053 R-1 · tabla", () => {
  it("contiene las cuatro tasas con sus vigencias, y cada texto corresponde a su tasa", () => {
    const filas = TABLA_TASAS_IGV.map((v) => [
      v.texto,
      v.desde,
      v.hasta,
      igvEsperado(pen("1000.00"), v.tasa).toString(),
    ]);
    expect(filas).toEqual([
      ["18 %", null, null, "180.00"],
      ["10 %", "2022-09-01", "2025-12-31", "100.00"],
      ["10.5 %", "2026-01-01", "2026-12-31", "105.00"],
      ["15 %", "2027-01-01", "2027-12-31", "150.00"],
    ]);
  });

  it("las tasas especiales van ordenadas, sin huecos ni solapes", () => {
    const especiales = TABLA_TASAS_IGV.filter((v) => v.desde !== null);
    expect(especiales.length).toBeGreaterThanOrEqual(3);
    const diaSiguiente = (f: string): string => {
      const d = new Date(`${f}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + 1);
      return d.toISOString().slice(0, 10);
    };
    especiales.slice(1).forEach((v, i) => {
      expect(v.desde).toBe(diaSiguiente(especiales[i]?.hasta ?? ""));
    });
  });

  it("usa la tabla recibida como dato (P-1)", () => {
    const sola18 = TABLA_TASAS_IGV.slice(0, 1);
    expect(sola18).toHaveLength(1);
    expect(
      tasasIgvDe(factura("2026-10-15"), sola18).map((v) => v.texto),
    ).toEqual(["18 %"]);
  });
});

describe("053 CA-3 · tasas por fecha de emisión", () => {
  it.each([
    ["2022-08-31", ["18 %"]],
    ["2022-09-01", ["18 %", "10 %"]],
    ["2025-12-31", ["18 %", "10 %"]],
    ["2026-01-01", ["18 %", "10.5 %"]],
    ["2026-12-31", ["18 %", "10.5 %"]],
    ["2027-01-01", ["18 %", "15 %"]],
    ["2027-12-31", ["18 %", "15 %"]],
    ["2028-01-01", ["18 %"]],
  ])("factura del %s: %j, con 18 % primero", (emision, esperadas) => {
    expect(textos(factura(emision))).toEqual(esperadas);
  });

  it.each([
    // emisión, IGV sobre base 100.00, cuadra
    ["2025-12-31", "10.00", true],
    ["2026-01-01", "10.00", false],
    ["2026-12-31", "10.00", false],
    ["2027-01-01", "10.00", false],
    ["2025-12-31", "10.50", false],
    ["2026-01-01", "10.50", true],
    ["2026-12-31", "10.50", true],
    ["2027-01-01", "10.50", false],
    ["2025-12-31", "15.00", false],
    ["2026-01-01", "15.00", false],
    ["2026-12-31", "15.00", false],
    ["2027-01-01", "15.00", true],
    ["2025-12-31", "18.00", true],
    ["2026-01-01", "18.00", true],
    ["2026-12-31", "18.00", true],
    ["2027-01-01", "18.00", true],
  ])("%s: base 100.00 con IGV %s cuadra = %s", (emision, igv, esperado) => {
    expect(cuadra(factura(emision), "100.00", igv)).toBe(esperado);
  });
});

describe("053 CA-4 (R-2) · manda la fecha de emisión, no el periodo", () => {
  it("factura del 2026-12-20 a 10.5 % (registrada en 202702) cuadra", () => {
    // El periodo no forma parte de FechasTasa: no puede influir.
    expect(cuadra(factura("2026-12-20"), "100.00", "10.50")).toBe(true);
    expect(cuadra(factura("2026-12-20"), "100.00", "15.00")).toBe(false);
  });
});

describe("053 CA-5 (R-3) · notas", () => {
  it.each(NOTAS)(
    "nota %s del 2027-01-10 que modifica una factura del 2026-12-20: 18, 10.5 y 15",
    (tipo) => {
      const f = { tipo, emision: "2027-01-10", modificado: "2026-12-20" };
      expect(textos(f)[0]).toBe("18 %");
      expect(ordenados(textos(f))).toEqual(
        ordenados(["18 %", "10.5 %", "15 %"]),
      );
    },
  );

  it.each(NOTAS)(
    "nota %s sin documento modificado: todas las tasas iniciadas hasta su fecha",
    (tipo) => {
      const de = (emision: string): string[] =>
        ordenados(textos({ tipo, emision }));
      expect(de("2027-01-10")).toEqual(
        ordenados(["18 %", "10 %", "10.5 %", "15 %"]),
      );
      expect(de("2026-06-01")).toEqual(ordenados(["18 %", "10 %", "10.5 %"]));
      expect(textos({ tipo, emision: "2027-01-10" })[0]).toBe("18 %");
    },
  );

  it("sin repetir cuando las dos fechas dan la misma tasa", () => {
    const f = { tipo: "07", emision: "2026-12-30", modificado: "2026-02-01" };
    expect(textos(f)).toEqual(["18 %", "10.5 %"]);
  });

  it("nota de crédito a 10.5 % (montos negativos) cuadra, con y sin documento modificado", () => {
    const base = { tipo: "07", emision: "2027-01-10" };
    expect(cuadra(base, "-100.00", "-10.50")).toBe(true);
    expect(
      cuadra({ ...base, modificado: "2026-12-15" }, "-100.00", "-10.50"),
    ).toBe(true);
    expect(cuadra(base, "-100.00", "10.50")).toBe(false);
  });

  it.each(["01", "03"])(
    "tipo %s no es nota: la fecha del documento modificado se ignora",
    (tipo) => {
      const f = { tipo, emision: "2027-01-10", modificado: "2026-12-20" };
      expect(textos(f)).toEqual(["18 %", "15 %"]);
    },
  );
});

describe("053 R-4 · igvCuadraConAlguna y casos reales", () => {
  it.each([["2025-10-05"], ["2026-10-05"], ["2027-10-05"]])(
    "mixta 21.48 / 1.61 (%s): no cuadra con ninguna tasa",
    (emision) => {
      expect(cuadra(factura(emision), "21.48", "1.61")).toBe(false);
    },
  );

  it("redondeo half-up y tolerancia ±0.01: base 1.00 a 10.5 % = 0.11", () => {
    const f = factura("2026-10-05");
    for (const igv of ["0.10", "0.11", "0.12"]) {
      expect(cuadra(f, "1.00", igv)).toBe(true);
    }
    expect(cuadra(f, "1.00", "0.09")).toBe(false);
    expect(cuadra(f, "1.00", "0.13")).toBe(false);
  });

  it("redondeo USD: 33.35 al 10.5 % = 3.50 cuadra; 3.52 no", () => {
    const tasas = tasasIgvDe(factura("2026-10-05"));
    const usd = (s: string): Money => Money.desde(s, "USD");
    expect(igvCuadraConAlguna(usd("33.35"), usd("3.50"), tasas)).toBe(true);
    expect(igvCuadraConAlguna(usd("33.35"), usd("3.52"), tasas)).toBe(false);
  });

  it("San Juan ISC: base con IGV 0.00 no cuadra con ninguna tasa (sin cambios)", () => {
    expect(cuadra(factura("2026-10-05"), "100.00", "0.00")).toBe(false);
    expect(cuadra(factura("2027-10-05"), "100.00", "0.00")).toBe(false);
  });

  it("sin tasas no cuadra", () => {
    expect(igvCuadraConAlguna(pen("100.00"), pen("18.00"), [])).toBe(false);
  });

  it("base e IGV en monedas distintas lanzan MonedaDistintaError", () => {
    expect(() =>
      igvCuadraConAlguna(
        pen("100.00"),
        Money.desde("18.00", "USD"),
        tasasIgvDe(factura("2026-10-05")),
      ),
    ).toThrow(MonedaDistintaError);
  });
});

// ---- Oráculo independiente en céntimos (BigInt), escrito desde las reglas de la spec. ----

interface FilaOraculo {
  readonly texto: string;
  readonly milesimas: bigint;
  readonly desde: string;
  readonly hasta: string;
}
const fila = (
  texto: string,
  milesimas: bigint,
  desde: string,
  hasta: string,
): FilaOraculo => ({ texto, milesimas, desde, hasta });
const ORACULO: readonly FilaOraculo[] = [
  fila("18 %", 180n, "0000-01-01", "9999-12-31"),
  fila("10 %", 100n, "2022-09-01", "2025-12-31"),
  fila("10.5 %", 105n, "2026-01-01", "2026-12-31"),
  fila("15 %", 150n, "2027-01-01", "2027-12-31"),
];

function vigentesOraculo(f: FechasTasa): FilaOraculo[] {
  const en = (v: FilaOraculo, d: string): boolean =>
    v.desde <= d && d <= v.hasta;
  return ORACULO.filter((v) => {
    if (!NOTAS.includes(f.tipo)) return en(v, f.emision);
    if (f.modificado === undefined) return v.desde <= f.emision;
    return en(v, f.emision) || en(v, f.modificado);
  });
}

const abs = (x: bigint): bigint => (x < 0n ? -x : x);
function esperadoOraculo(base: bigint, milesimas: bigint): bigint {
  const redondeado = (abs(base) * milesimas + 500n) / 1000n;
  return base < 0n ? -redondeado : redondeado;
}
function aTexto(centimos: bigint): string {
  const a = abs(centimos);
  const dec = (a % 100n).toString().padStart(2, "0");
  return `${centimos < 0n ? "-" : ""}${a / 100n}.${dec}`;
}

const fecha = fc
  .tuple(
    fc.constantFrom("2022", "2024", "2025", "2026", "2027", "2028"),
    fc.constantFrom("01-01", "06-15", "08-31", "09-01", "12-31"),
  )
  .map(([a, md]) => `${a}-${md}`);
const fechas: fc.Arbitrary<FechasTasa> = fc
  .record({
    tipo: fc.constantFrom("01", "03", ...NOTAS),
    emision: fecha,
    modificado: fc.option(fecha, { nil: undefined }),
  })
  .map(({ modificado, ...resto }) =>
    modificado === undefined ? resto : { ...resto, modificado },
  );

describe("053 CA-3 a CA-5 · propiedades contra el oráculo", () => {
  it("tasasIgvDe devuelve las mismas tasas, sin repetir y con 18 % primero", () => {
    fc.assert(
      fc.property(fechas, (f) => {
        const r: readonly VigenciaTasa[] = tasasIgvDe(f);
        expect(r[0]?.texto).toBe("18 %");
        expect(ordenados(r.map((v) => v.texto))).toEqual(
          ordenados(vigentesOraculo(f).map((v) => v.texto)),
        );
      }),
      { numRuns: 500 },
    );
  });

  it("igvCuadraConAlguna coincide con |igv − base × tasa| ≤ 0.01 para alguna tasa vigente", () => {
    fc.assert(
      fc.property(
        fechas,
        fc.bigInt({ min: -10_000_000n, max: 10_000_000n }),
        fc.constantFrom(...ORACULO),
        fc.bigInt({ min: -3n, max: 3n }),
        (f, base, objetivo, desvio) => {
          // IGV cerca de alguna de las cuatro tasas, vigente o no.
          const igv = esperadoOraculo(base, objetivo.milesimas) + desvio;
          const esperado = vigentesOraculo(f).some(
            (v) => abs(igv - esperadoOraculo(base, v.milesimas)) <= 1n,
          );
          expect(cuadra(f, aTexto(base), aTexto(igv))).toBe(esperado);
        },
      ),
      { numRuns: 1000 },
    );
  });
});
