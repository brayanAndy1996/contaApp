// Spec 053 · T3. La celda de IGV cuadra con las tasas vigentes en la fecha del comprobante (R-3, R-4, R-6; CA-1, CA-3,
// CA-5, CA-6). Contrato fijado (plan D-1): aplicarEdicion(montos, cambios, { tipo, emision, modificado? }).
import { describe, expect, it } from "vitest";
import type { FechasTasa } from "../dinero/tasas-igv";
import { montosDe } from "../../tests/ayudas/filas";
import { aplicarEdicion } from "./edicion";

const factura = (emision: string): FechasTasa => ({ tipo: "01", emision });
const igvDg = (bi: string, igv: string, fechas: FechasTasa) =>
  aplicarEdicion(montosDe("PEN", {}), { biDg: bi, igvDg: igv }, fechas, { moneda: "PEN", tipoCambio: null }).cuadre.celdas.find((c) => c.columna === "igvDg")!;
const cuadra = (igv: string, fechas: FechasTasa) => igvDg("100.00", igv, fechas).cuadra;

describe("aplicarEdicion · tasas por fecha", () => {
  it("CA-1: 100.00 / 10.50 del 2026-10-15 cuadra, sin explicación", () => {
    expect(igvDg("100.00", "10.50", factura("2026-10-15"))).toEqual({ columna: "igvDg", cuadra: true, explicacion: null });
  });

  it.each([
    ["2025-12-31", "10.00", true],
    ["2026-01-01", "10.00", false],
    ["2025-12-31", "10.50", false],
    ["2026-01-01", "10.50", true],
    ["2026-12-31", "10.50", true],
    ["2027-01-01", "10.50", false],
    ["2026-12-31", "15.00", false],
    ["2027-01-01", "15.00", true],
    ["2027-01-01", "18.00", true],
  ])("factura del %s con IGV %s: cuadra = %s", (emision, v, esperado) => {
    expect(cuadra(v, factura(emision))).toBe(esperado);
  });

  it.each<[string, FechasTasa]>([
    ["documento de 2026-12", { tipo: "07", emision: "2027-01-10", modificado: "2026-12-15" }],
    ["documento sin fecha (ausente)", { tipo: "07", emision: "2027-01-10" }],
    ["documento con fecha vacía", { tipo: "07", emision: "2027-01-10", modificado: "" }],
  ])("CA-5: nota de 2027 a 10.5 %%, %s: cuadra", (_n, fechas) => {
    expect(cuadra("10.50", fechas)).toBe(true);
  });

  it("CA-6: la explicación de la mixta nombra las tasas vigentes", () => {
    expect(igvDg("21.48", "1.61", factura("2026-10-05")).explicacion).toBe("1.61 no es 18 % ni 10.5 % de 21.48");
    expect(igvDg("21.48", "1.61", factura("2027-10-05")).explicacion).toBe("1.61 no es 18 % ni 15 % de 21.48");
  });
});
