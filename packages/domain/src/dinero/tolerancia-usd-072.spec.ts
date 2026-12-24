// Spec 072 · T1 (rojo). R-5: tolerancia del IGV cuando el documento es USD y los montos están en soles:
// 0.015 × TC + 0.01, hacia arriba. En cualquier otro caso, la de siempre (±0.01).
import { describe, expect, it } from "vitest";
import { TASA_IGV_18, igvCuadra } from "./igv";
import { Money } from "./money";
import { toleranciaIgv } from "./tasas-igv";
import { TOLERANCIA_IGV } from "./tolerancia";

const pen = (s: string) => Money.desde(s, "PEN");

describe("toleranciaIgv (R-5)", () => {
  it.each([
    ["3.750", "0.07"],
    ["3.755", "0.07"],
    ["3.300", "0.06"],
    ["3.000", "0.06"],
    ["1.000", "0.03"],
    ["0.001", "0.02"],
    ["9999.999", "150.01"],
  ])("TC %s → ±%s (inclusive, por arriba y por abajo)", (tipoCambio, tol) => {
    const t = toleranciaIgv("PEN", { moneda: "USD", tipoCambio });
    const base = pen("100.00");
    const cabe = (igv: Money) => igvCuadra(base, igv, TASA_IGV_18, t);
    const un = pen("0.01");
    expect(cabe(pen("18.00").sumar(pen(tol)))).toBe(true);
    expect(cabe(pen("18.00").restar(pen(tol)))).toBe(true);
    expect(cabe(pen("18.00").sumar(pen(tol)).sumar(un))).toBe(false);
    expect(cabe(pen("18.00").restar(pen(tol)).restar(un))).toBe(false);
  });

  it.each([
    ["documento en soles", "PEN", "PEN", null],
    ["montos aún en dólares (por confirmar)", "USD", "USD", "3.750"],
    ["documento USD sin TC", "PEN", "USD", null],
    ["documento USD con TC inválido", "PEN", "USD", "abc"],
  ] as const)("%s → TOLERANCIA_IGV", (_n, montos, moneda, tipoCambio) => {
    expect(toleranciaIgv(montos, { moneda, tipoCambio })).toBe(TOLERANCIA_IGV);
  });
});
