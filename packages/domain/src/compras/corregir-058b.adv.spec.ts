// Spec 058b · B8 (adversarial). Corregir la fecha y el TC contra un oráculo propio en céntimos y milésimas enteras (BigInt), sin usar el
// dominio para calcular lo esperado. Ataca: cadenas largas de correcciones con los 10 casilleros y signos, formas raras de TC y de fecha,
// bordes de tasa y de periodo, y los dos resúmenes sobre la misma fila corregida. Datos inventados.
import { describe, expect, it } from "vitest";
import { COLUMNAS_COMPRA, MontosComprobante, corregirCompra, resumirCambios, resumirCompras } from "../index";
import type { ColumnaCompra, CompraCorregible, CompraCorregida, FilaReemplazo } from "../index";

type Cents = Record<ColumnaCompra, bigint>;

const texto = (c: bigint): string => {
  const d = (c < 0n ? -c : c).toString().padStart(3, "0");
  return `${c < 0n ? "-" : ""}${d.slice(0, -2)}.${d.slice(-2)}`;
};
/** n / d redondeado a entero, mitad alejándose de cero. */
const cociente = (n: bigint, d: bigint): bigint => {
  const a = n < 0n ? -n : n;
  const q = (2n * a + d) / (2n * d);
  return n < 0n ? -q : q;
};
const aSoles = (usd: Cents, milesimas: bigint): Cents => mapa((k) => cociente(usd[k] * milesimas, 1000n));
const mapa = (f: (k: ColumnaCompra) => bigint): Cents =>
  Object.fromEntries(COLUMNAS_COMPRA.map((k) => [k, f(k)])) as Cents;
const cadenas = (c: Cents): CompraCorregible["montos"] => ({
  ...(Object.fromEntries(COLUMNAS_COMPRA.map((k) => [k, texto(c[k])])) as Record<ColumnaCompra, string>),
  total: texto(COLUMNAS_COMPRA.reduce((s, k) => s + c[k], 0n)),
});
const plano = (m: MontosComprobante): CompraCorregible["montos"] => ({ ...m.toJSON().columnas, total: m.total.toString() });
const tcTexto = (m: bigint): string => `${m / 1000n}.${(m % 1000n).toString().padStart(3, "0")}`;

let semilla = 5808;
const azar = (n: number): number => (semilla = (semilla * 48271) % 2147483647) % n;

function fila(over: Partial<CompraCorregible> = {}, usd: Partial<Cents> = { biDg: 10000n, igvDg: 1800n }): CompraCorregible {
  const montos = cadenas(aSoles(mapa((k) => usd[k] ?? 0n), 3700n));
  return {
    origen: "sire", periodo: "202612", tipoDoc: "01", fecha: "2026-12-10", moneda: "USD", tipoCambio: "3.700", monedaMontos: "PEN",
    montos, estadoMontos: "en_soles", totalReferencia: montos.total, ...over,
  };
}
function bien(c: CompraCorregible, cambios: Parameters<typeof corregirCompra>[1]): CompraCorregida {
  const r = corregirCompra(c, cambios);
  if (!r.ok) throw new Error(`rechazada: ${r.rechazo}`);
  return r;
}

describe("cadenas de correcciones con los 10 casilleros, notas en negativo y ceros", () => {
  it("400 filas sin TC, 8 TC seguidos cada una: siempre dólares × TC vigente, nunca el producto de dos TC", () => {
    for (let i = 0; i < 400; i++) {
      const nota = i % 3 === 0;
      const usd = mapa(() => {
        const x = BigInt(azar([1, 200, 1_000_000, 2_000_000_000][azar(4)]!));
        return nota ? -x : azar(5) === 0 ? -x : x;
      });
      let c = fila({ tipoDoc: nota ? "07" : "01", tipoCambio: null, monedaMontos: null, montos: cadenas(usd), totalReferencia: null });
      for (let j = 0; j < 8; j++) {
        const t = BigInt(1000 + azar(9000));
        if (tcTexto(t) === c.tipoCambio) continue;
        const r = bien(c, { tipoCambio: tcTexto(t), ...(j === 0 ? { soles: "convertir" as const } : {}) });
        const esperado = cadenas(aSoles(usd, t));
        expect(plano(r.montos), `fila ${i}, paso ${j}, TC ${tcTexto(t)}`).toEqual(esperado);
        expect(plano(r.dolares!)).toEqual(cadenas(usd));
        expect(r.monedaMontos).toBe("PEN");
        c = { ...c, montos: esperado, tipoCambio: r.tipoCambio, monedaMontos: "PEN", totalReferencia: esperado.total };
      }
    }
  });

  it("una compra de 0.00 en todo pide elegir como las demás y no divide ni inventa montos", () => {
    const cero = cadenas(mapa(() => 0n));
    const sinTc = fila({ tipoCambio: null, monedaMontos: null, montos: cero, totalReferencia: null });
    expect(corregirCompra(sinTc, { tipoCambio: "3.750" })).toMatchObject({ rechazo: "requiere_eleccion_soles", motivo: "sin_tc" });
    for (const soles of ["convertir", "mantener"] as const)
      expect(plano(bien(sinTc, { tipoCambio: "3.750", soles }).montos)).toEqual(cero);
    expect(plano(bien(fila({ montos: cero, totalReferencia: "0.00" }), { tipoCambio: "9.999" }).montos)).toEqual(cero);
  });
});

describe("TC y fecha con formas raras", () => {
  const TC_RAROS = [
    "3,750", " 3.75 ", "3.75 ", "3.7505", "3.750\n", "375e-2", "3.75e0", "+3.750", "-3.750", "03.75", "3.", ".75", "", " ", "0", "0.999", "0.9999",
    "10", "10.000", "9.9999", "9.9995", "3.7.5", "3_750", "0x3", "NaN", "Infinity", "٣.٧٥", "３.750", "1e1", "null",
  ];
  it("TC mal escritos o fuera de rango: rechazados, solos o con una fecha válida o una elección", () => {
    for (const tipoCambio of TC_RAROS)
      for (const extra of [{}, { fecha: "2026-12-11" }, { soles: "convertir" as const }])
        expect(corregirCompra(fila(), { tipoCambio, ...extra }), JSON.stringify(tipoCambio)).toEqual({ ok: false, rechazo: "solicitud_invalida" });
  });

  const FECHAS: [periodo: string, fecha: string, entra: boolean][] = [
    ["202802", "2028-02-29", true], ["202802", "2027-02-29", false], ["202702", "2027-02-29", false], ["202704", "2027-04-31", false],
    ["202704", "2027-04-30", true], ["202612", "2026-12-31", true], ["202612", "2027-01-01", false], ["202612", "2000-01-01", true],
    ["202612", "1999-12-31", false], ["202612", "2000-02-29", true], ["202612", "0000-00-00", false], ["202612", "2026-1-5", false],
    ["202612", "2026-12-11T00:00:00Z", false], ["202612", "2026-12-11 ", false], ["202612", "11/12/2026", false], ["202612", "", false],
    ["202612", "-2026-12-11", false], ["202612", "2026-13-01", false], ["202612", "20261211", false],
  ];
  it("fechas que no existen, con hora, fuera del periodo o anteriores al 2000", () => {
    for (const [periodo, fecha, entra] of FECHAS)
      for (const extra of [{}, { tipoCambio: "3.750" }])
        expect(corregirCompra(fila({ periodo }), { fecha, ...extra }).ok, `${periodo} ${JSON.stringify(fecha)}`).toBe(entra);
  });

  it("el día en que cambia la tasa: 10 % hasta 2025-12-31, 10.5 % en 2026, 15 % en 2027", () => {
    const con = (igv: bigint, fecha: string, tipoDoc = "01") =>
      fila({ periodo: "202701", tipoDoc, fecha, moneda: "PEN", tipoCambio: null, montos: cadenas(mapa((k) => (k === "biDg" ? 100000n : k === "igvDg" ? igv : 0n))) });
    const casos: [bigint, string, string][] = [
      [10000n, "2025-12-31", "2026-01-01"], [10500n, "2026-12-31", "2027-01-01"], [10500n, "2026-01-01", "2025-12-31"],
      [15000n, "2027-01-01", "2026-12-31"], [10000n, "2022-09-01", "2022-08-31"],
    ];
    for (const [igv, dentro, fuera] of casos) {
      expect(bien(con(igv, dentro), { fecha: fuera }), `${igv} ${dentro} → ${fuera}`).toMatchObject({ avisos: ["igv_no_cuadra"], cuadre: { cuadra: false } });
      expect(bien(con(igv, fuera), { fecha: dentro }), `${igv} ${fuera} → ${dentro}`).toMatchObject({ avisos: [], cuadre: { cuadra: true } });
    }
    // En una nota sin documento modificado conocido valen todas las tasas ya iniciadas: volver atrás del 1.º de enero sí avisa.
    expect(bien(con(15000n, "2027-01-02", "07"), { fecha: "2026-12-31" }).avisos).toEqual(["igv_no_cuadra"]);
    expect(bien(con(10500n, "2026-12-31", "07"), { fecha: "2027-01-02" }).avisos).toEqual([]);
  });
});

describe("los dos resúmenes con la misma fila corregida", () => {
  it("sin TC original y corregida: suma solo en vigente, igual en el resumen y en el previo; excluida, en ninguno", () => {
    const usd = mapa((k) => (k === "biDg" ? -10000n : k === "igvDg" ? -1800n : k === "isc" ? -333n : 0n));
    const pen = cadenas(aSoles(usd, 3750n));
    const original = MontosComprobante.desde("USD", cadenas(usd));
    const vigente = MontosComprobante.desde("PEN", pen);
    const base = {
      id: "a", comprobante: { tipo: "07", serie: "F001", numero: "1" }, proveedor: { tipo: "6", numero: "20700000026" },
      fechaEmision: "2026-12-10", moneda: "USD" as const, origenUsd: null,
    };
    const o: FilaReemplazo = { ...base, estado: "original", montos: original, tipoCambio: null };
    for (const excluida of [false, true]) {
      const r = resumirCompras([{ id: "a", origen: "sire", excluida, descartada: false, original, vigente }], new Map());
      const p = resumirCambios([o], [{ ...base, estado: excluida ? "excluida" : "modificada", montos: vigente, tipoCambio: "3.750" }]);
      expect(r.casilleros.vigente.total.toString()).toBe(excluida ? "0.00" : pen.total);
      expect(r.casilleros.original.total.toString()).toBe("0.00");
      expect(p.impactoIgv.total.toString()).toBe(excluida ? "0.00" : "-67.50");
      expect([...r.filasSinConvertir], `excluida ${excluida}: los dos dicen lo mismo`).toEqual([...p.filasSinConvertir]);
    }
  });
});
