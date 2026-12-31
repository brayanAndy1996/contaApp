// Spec 072, corte 2 (B7): los auxiliares que comparten las rutas de ventas, sin BD. El contrato HTTP lo cubren `ventas-usd-072.int` y
// `puede-volver-072.int`. Datos inventados.
import { describe, expect, it } from "vitest";
import type { VentaFila } from "@contapp/db";
import type { MontosVenta } from "@contapp/domain";
import { AccesoError } from "../acceso/errores.js";
import { aVentaDto, montosEnSoles, porConfirmar, puedeVolver } from "./apoyo.js";

const CERO: MontosVenta = {
  baseGravada: "0.00", descuentoBase: "0.00", igv: "0.00", descuentoIgv: "0.00", exportacion: "0.00", exonerada: "0.00", inafecta: "0.00",
  isc: "0.00", baseIvap: "0.00", ivap: "0.00", icbper: "0.00", otros: "0.00", total: "0.00",
};
const venta = (o: Partial<VentaFila> = {}): VentaFila => ({
  id: "0190a000-0000-7000-8000-0000000000b1", clienteId: "0190a000-0000-7000-8000-0000000000c1", periodo: "202610", propuestaId: null,
  origen: "manual", clave: "03|B001|291", tipo: "03", serie: "B001", numero: "291", numeroN: 291, fecha: "2026-10-05",
  tipoDocContraparte: "0", docContraparte: "-", moneda: "USD", tipoCambio: "3.750", ...CERO, baseGravada: "100.00", igv: "18.00", total: "118.00",
  creadaPor: null, creadaEn: new Date("2026-10-06T00:00:00Z"), exclusion: null, version: 1, monedaMontos: null, corregida: false, ...o,
});

describe("072 · montosEnSoles", () => {
  it("convierte cada componente y el total es su suma; no devuelve nada más que los trece montos", () => {
    const m = montosEnSoles(venta({ baseGravada: "0.15", igv: "0.03", total: "0.18" }), { moneda: "USD", tipoCambio: "3.300" });
    expect(m).toEqual({ ...CERO, baseGravada: "0.50", igv: "0.10", total: "0.60" });
  });

  it("un documento en soles vuelve igual, también si su total no cuadra", () => {
    const m = montosEnSoles({ ...CERO, baseGravada: "0.50", total: "0.59" }, { moneda: "PEN", tipoCambio: null });
    expect(m).toEqual({ ...CERO, baseGravada: "0.50", total: "0.59" });
  });

  it.each([
    ["sin tipo de cambio", "100.00", null],
    ["con tipo de cambio 0", "100.00", "0.000"],
    ["con un tipo de cambio que no es un número", "100.00", "tres"],
    ["con soles que no caben", "999999999999.99", "3.750"],
  ])("%s: 400 solicitud_invalida", (_n, baseGravada, tipoCambio) => {
    let error: unknown;
    try {
      montosEnSoles({ ...CERO, baseGravada }, { moneda: "USD", tipoCambio });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(AccesoError);
    expect(error).toMatchObject({ codigo: "solicitud_invalida" });
  });

  it("un defecto que no es de dinero no se disfraza de 400", () => {
    const rota = Object.defineProperty({ ...CERO }, "igv", { get: () => { throw new TypeError("defecto"); } });
    expect(() => montosEnSoles(rota, { moneda: "USD", tipoCambio: "3.750" })).toThrow(TypeError);
  });
});

describe("072 · estado de los montos y «Volver al original»", () => {
  it.each([
    ["agregada en dólares sin marca", {}, true],
    ["agregada en dólares con marca", { monedaMontos: "PEN" }, false],
    ["del SIRE en dólares", { origen: "sire" }, false],
    ["del SIRE en dólares sin tipo de cambio", { origen: "sire", tipoCambio: null }, false],
    ["agregada en dólares en 0.00", CERO, false],
    ["en soles", { moneda: "PEN", tipoCambio: null }, false],
  ] as [string, Partial<VentaFila>, boolean][])("%s", (_n, o, esperado) => {
    expect(porConfirmar(venta(o))).toBe(esperado);
    expect(aVentaDto(venta(o)).estadoMontos).toBe(esperado ? "por_confirmar" : "en_soles");
  });

  it("la señal de la lectura manda; sin ella vale `corregida`, como en el contrato", () => {
    expect(puedeVolver(venta({ corregida: false, puedeVolverAlOriginal: true }))).toBe(true);
    expect(puedeVolver(venta({ corregida: true }))).toBe(true);
    expect(aVentaDto(venta()).puedeVolverAlOriginal).toBe(false);
  });
});
