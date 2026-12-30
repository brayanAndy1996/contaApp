// Spec 072 · corte 2 · A1 (rojo). Contratos (plan-corte2, «Entrega A»), exportados por el índice del paquete:
//  - `totalesEnSoles(detalle, tc): TotalesXml | null`: cada cifra × TC (redondeo SUNAT); total = suma de las seis cifras si el XML
//    cuadra en su moneda, si no total × TC; `null` con TC inválido, monedas mezcladas o desborde de NUMERIC(14,2).
//  - `difiereDelXml(soles, xml, columnas)`: |diferencia| > 0.01 × max(1, columnas distintas de 0.00).
// Cifras inventadas; RUC de los fixtures.
import { describe, expect, it } from "vitest";
import { detalleSanJuan } from "../../tests/ayudas/ubl";
import { Money, difiereDelXml, totalesEnSoles } from "../index";
import type { DetalleXml } from "./index";

const CEROS = { gravado: "0.00", igv: "0.00", noGravado: "0.00", isc: "0.00", icbper: "0.00", otros: "0.00", total: "0.00" };
const usd = (t: Partial<DetalleXml["totales"]>, o: Partial<DetalleXml> = {}): DetalleXml =>
  detalleSanJuan({ moneda: "USD", totales: { ...CEROS, ...t }, ...o });

describe("totalesEnSoles", () => {
  it("US$ 100.03 + 18.01 con TC 3.750 → 375.11, 67.54 y 442.65", () => {
    expect(totalesEnSoles(usd({ gravado: "100.03", igv: "18.01", total: "118.04" }), "3.750")).toEqual({
      ...CEROS, gravado: "375.11", igv: "67.54", total: "442.65",
    });
  });

  it("convierte las seis cifras, también no gravado, ISC, ICBPER y otros; total = suma", () => {
    const d = usd({ gravado: "100.00", igv: "18.00", noGravado: "0.83", isc: "50.00", icbper: "0.50", otros: "2.00", total: "171.33" });
    expect(totalesEnSoles(d, "3.750")).toEqual({
      gravado: "375.00", igv: "67.50", noGravado: "3.11", isc: "187.50", icbper: "1.88", otros: "7.50", total: "642.49",
    });
  });

  it("caso real redondeo USD (F001-4062, TC 3.300): total = 0.50 + 0.10 = 0.60, no 0.18 × 3.300 = 0.59", () => {
    expect(totalesEnSoles(usd({ gravado: "0.15", igv: "0.03", total: "0.18" }), "3.300")).toEqual({
      ...CEROS, gravado: "0.50", igv: "0.10", total: "0.60",
    });
  });

  it("si el XML no cuadra en dólares, el total es total × TC (no la suma)", () => {
    expect(totalesEnSoles(usd({ gravado: "100.00", igv: "18.00", total: "120.00" }), "3.750")).toEqual({
      ...CEROS, gravado: "375.00", igv: "67.50", total: "450.00",
    });
  });

  it("nota de crédito: cifras negativas, mismo redondeo", () => {
    expect(totalesEnSoles(usd({ gravado: "-0.15", igv: "-0.03", total: "-0.18" }), "3.300")).toEqual({
      ...CEROS, gravado: "-0.50", igv: "-0.10", total: "-0.60",
    });
  });

  it.each(["", "abc", "0", "0.000", "-3.750", "3.7501", "10000", "3,750", " 3.750"])("TC inválido %j → null", (tc) => {
    expect(totalesEnSoles(usd({ gravado: "100.00", igv: "18.00", total: "118.00" }), tc)).toBeNull();
  });

  it("monedas mezcladas → null", () => {
    expect(totalesEnSoles(usd({ gravado: "100.00", igv: "18.00", total: "118.00" }, { monedaUnica: false }), "3.750")).toBeNull();
  });

  it.each([
    ["una cifra se sale de NUMERIC(14,2)", { gravado: "999999999.99", total: "999999999.99" }, "9999.999"],
    ["solo la suma se sale", { gravado: "200000000000.00", noGravado: "100000000000.00", total: "300000000000.00" }, "3.750"],
    ["solo total × TC (XML que no cuadra) se sale", { gravado: "1.00", total: "999999999999.99" }, "3.750"],
  ])("desborde: %s → null, sin lanzar", (_n, t, tc) => {
    expect(totalesEnSoles(usd(t), tc)).toBeNull();
  });
});

describe("difiereDelXml", () => {
  const pen = (s: string): Money => Money.desde(s, "PEN");

  it.each([
    ["375.11", "375.11", 1, false],
    ["375.12", "375.11", 1, false],
    ["375.10", "375.11", 1, false],
    ["375.13", "375.11", 1, true],
    ["375.09", "375.11", 1, true],
    ["0.01", "0.00", 0, false],
    ["0.02", "0.00", 0, true],
    ["375.14", "375.11", 3, false],
    ["375.15", "375.11", 3, true],
    ["-375.12", "-375.11", 1, false],
    ["-375.13", "-375.11", 1, true],
  ])("fila %s, XML %s, %i columnas → difiere = %s", (soles, xml, columnas, difiere) => {
    expect(difiereDelXml(pen(soles), pen(xml), columnas)).toBe(difiere);
  });

  it("una diferencia mayor que NUMERIC(14,2) difiere, sin lanzar", () => {
    expect(difiereDelXml(pen("999999999999.99"), pen("-999999999999.99"), 1)).toBe(true);
  });
});
