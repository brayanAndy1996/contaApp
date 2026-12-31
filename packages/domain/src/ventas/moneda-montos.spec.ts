// Spec 072, corte 2 · B1 (rojo). En qué moneda están los montos guardados de una venta y la única conversión al entrar (R-6, R-7,
// R-8; plan-corte2, «Entrega B · Dominio»). Contrato que fija la prueba para B3, exportado por el índice de `@contapp/domain`:
//   monedaDeMontosVenta(v: { moneda, tipoCambio, origen: "sire" | "manual", monedaMontos: "PEN" | null }): Moneda
//   ventaPorConfirmar(v: lo anterior & los trece montos como cadenas): boolean   (todo en 0.00: nada que confirmar)
//   ventaEnSoles(m: MontosVenta, d: { moneda, tipoCambio }): MontosVenta   (12 componentes; total = suma)
// La tabla de `monedaDeMontosVenta` es la prueba de P-1 (los montos del SIRE vienen en soles): si la comparación con el PDF lo
// desmiente, cambia aquí.
import { describe, expect, it } from "vitest";
import { DineroError } from "../index";
import type { Moneda, MontosVenta } from "../index";
import {
  COLUMNAS_13, monedaDeMontosVenta, montosDeVenta, usdAntigua, usdEnSoles, usdSire, ventaEnSoles, ventaPorConfirmar,
} from "../../tests/ayudas/ventas-usd";
import type { MontosVentaGuardados } from "../../tests/ayudas/ventas-usd";
import { DOCE_DISTINTOS, TOTAL_DOCE, leida } from "../../tests/ayudas/ventas-060";

const USD = { moneda: "USD", tipoCambio: "3.750" } as const;

/** Trece montos: ceros salvo los dados. */
const montos = (over: Record<string, string>): MontosVenta =>
  ({ ...Object.fromEntries(COLUMNAS_13.map((c) => [c, "0.00"])), ...over }) as unknown as MontosVenta;

describe("monedaDeMontosVenta", () => {
  it.each<[MontosVentaGuardados["origen"], Moneda, string | null, "PEN" | null, Moneda]>([
    ["sire", "PEN", null, null, "PEN"],
    ["sire", "USD", "3.750", null, "PEN"],
    ["sire", "USD", null, null, "USD"],
    ["sire", "USD", "3.750", "PEN", "PEN"],
    ["manual", "PEN", null, null, "PEN"],
    ["manual", "PEN", null, "PEN", "PEN"],
    ["manual", "USD", "3.750", null, "USD"],
    ["manual", "USD", null, null, "USD"],
    ["manual", "USD", "3.750", "PEN", "PEN"],
  ])("%s en %s, TC %s, marca %s → montos en %s", (origen, moneda, tipoCambio, monedaMontos, esperada) => {
    expect(monedaDeMontosVenta({ origen, moneda, tipoCambio, monedaMontos })).toBe(esperada);
  });
});

describe("R-8 · ventaPorConfirmar", () => {
  const cifras = { baseGravada: "100.00", igv: "18.00", total: "118.00" };

  it("solo una agregada en dólares sin marca, también sin tipo de cambio", () => {
    expect(ventaPorConfirmar(usdAntigua(cifras))).toBe(true);
    expect(ventaPorConfirmar(usdAntigua({ ...cifras, tipoCambio: null }))).toBe(true);
    expect(ventaPorConfirmar(usdEnSoles(cifras))).toBe(false);
    expect(ventaPorConfirmar(usdSire(cifras))).toBe(false);
    expect(ventaPorConfirmar(usdSire({ ...cifras, tipoCambio: null }))).toBe(false);
    expect(ventaPorConfirmar(usdAntigua({ ...cifras, moneda: "PEN", tipoCambio: null }))).toBe(false);
  });

  it("en 0.00 (o -0.00) no hay nada que confirmar", () => {
    expect(ventaPorConfirmar(usdAntigua())).toBe(false);
    expect(ventaPorConfirmar(usdAntigua({ baseGravada: "-0.00", igv: "-0.00", total: "-0.00" }))).toBe(false);
  });

  it("con el total en 0.00 pero componentes que se anulan, sí hay que confirmar", () => {
    expect(ventaPorConfirmar(usdAntigua({ baseGravada: "100.00", descuentoBase: "-100.00" }))).toBe(true);
  });
});

describe("CA-11 · ventaEnSoles convierte por componente y suma el total", () => {
  it.each<[string, Record<string, string>, Record<string, string>]>([
    ["US$ 100.03 + 18.01", { baseGravada: "100.03", igv: "18.01", total: "118.04" }, { baseGravada: "375.11", igv: "67.54", total: "442.65" }],
    ["exportación de US$ 533.33", { exportacion: "533.33", total: "533.33" }, { exportacion: "1999.99", total: "1999.99" }],
    ["nota de -20.00 - 3.60", { baseGravada: "-20.00", igv: "-3.60", total: "-23.60" }, { baseGravada: "-75.00", igv: "-13.50", total: "-88.50" }],
  ])("%s a 3.750", (_n, dolares, soles) => {
    expect(ventaEnSoles(montos(dolares), USD)).toEqual(montos(soles));
  });

  it("redondeo USD (caso real): 0.15 + 0.03 a 3.300 → 0.50 + 0.10 = 0.60, no 0.18 × 3.300 = 0.59", () => {
    const r = ventaEnSoles(montos({ baseGravada: "0.15", igv: "0.03", total: "0.18" }), { moneda: "USD", tipoCambio: "3.300" });
    expect(r).toEqual(montos({ baseGravada: "0.50", igv: "0.10", total: "0.60" }));
  });

  it("los doce componentes distintos, cada uno en su columna (IVAP incluido): total 1104.38", () => {
    const dolares = montosDeVenta(leida({ ...DOCE_DISTINTOS, total: TOTAL_DOCE }));
    expect(ventaEnSoles(dolares, USD)).toEqual({
      baseGravada: "375.00", descuentoBase: "-187.50", igv: "67.50", descuentoIgv: "-33.75", exportacion: "26.25", exonerada: "18.75",
      inafecta: "11.25", isc: "41.25", baseIvap: "750.00", ivap: "30.00", icbper: "1.88", otros: "3.75", total: "1104.38",
    });
  });

  it("el total sale de la suma: el que venía descuadrado no se convierte", () => {
    const r = ventaEnSoles(montos({ baseGravada: "100.00", igv: "18.00", total: "999.00" }), USD);
    expect(r.total).toBe("442.50");
  });

  it("no muta los montos recibidos", () => {
    const m = Object.freeze(montos({ baseGravada: "100.00", total: "100.00" }));
    expect(ventaEnSoles(m, USD).total).toBe("375.00");
    expect(m.total).toBe("100.00");
  });

  it.each([null, "", "0", "abc"])("sin un tipo de cambio válido (%j) lanza un error de dinero: nunca 1", (tipoCambio) => {
    expect(() => ventaEnSoles(montos({ baseGravada: "100.00", total: "100.00" }), { moneda: "USD", tipoCambio })).toThrow(DineroError);
  });

  it("lo que no cabe en NUMERIC(14,2) lanza un error de dinero", () => {
    const max = "999999999999.99";
    expect(() => ventaEnSoles(montos({ baseGravada: max, total: max }), USD)).toThrow(DineroError);
  });
});
