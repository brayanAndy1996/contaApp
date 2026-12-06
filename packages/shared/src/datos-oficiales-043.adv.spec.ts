// Spec 043 · T7 adversarial (ronda 1): DTO de los datos para SUNAT (alta y edición de compras, alta de ventas).
// Una venta NO se edita (solo se agrega): un nombre del cliente que el DTO acepta y que el formato oficial siempre rechaza
// (R-4: `/`, `\`, fuera de latin1) bloquea el RVIE del periodo sin forma de corregirlo. Lo que falla es un hallazgo.
import { describe, expect, it } from "vitest";
import {
  datosOficialesCompraEdicionSchema,
  datosOficialesCompraSchema,
  datosOficialesVentaSchema,
} from "./datos-oficiales.js";

const ok = (s: { safeParse: (x: unknown) => { success: boolean } }, x: unknown): boolean => s.safeParse(x).success;

describe("H-043 · nombre del cliente de una venta que el RVIE nunca podrá escribir", () => {
  it.each([
    ["barra", "COMERCIAL A/B SAC"],
    ["barra invertida", "COMERCIAL A\\B SAC"],
    ["apóstrofo tipográfico (fuera de latin1)", "D’ONOFRIO SAC"],
    ["C1 (NEL)", "A\u0085B"],
    ["separador de línea U+2028", "A B"],
    ["marca combinante (NFD)", "JOSÉ PEREZ"],
    ["NBSP", "A B"],
    ["emoji", "TIENDA \u{1F600}"],
  ])("%s → 400 (si no, la venta queda en el periodo y bloquea el archivo)", (_n, nombre) => {
    expect(ok(datosOficialesVentaSchema, { nombreContraparte: nombre })).toBe(false);
  });

  it("solo espacios no es un nombre del cliente", () => {
    expect(ok(datosOficialesVentaSchema, { nombreContraparte: "   " })).toBe(false);
  });

  it("control: «ÑANDÚ & HIJOS S.A.C.» (latin1) sí es válido", () => {
    expect(ok(datosOficialesVentaSchema, { nombreContraparte: "ÑANDÚ & HIJOS S.A.C." })).toBe(true);
  });
});

describe("límites del DTO de compras (caracterización)", () => {
  it("año de la DAM: 1981, número, espacios y 5 dígitos → 400; 1982 → ok", () => {
    for (const damAnio of ["1981", 1990, " 1990", "19900", "١٩٩٠", "0", ""]) {
      expect(ok(datosOficialesCompraSchema, { damAnio }), JSON.stringify(damAnio)).toBe(false);
    }
    expect(ok(datosOficialesCompraSchema, { damAnio: "1982" })).toBe(true);
  });

  it("CAR con minúsculas, guion, espacio o 28 caracteres → 400", () => {
    for (const car of ["abc", "2070-0000", "2070 0000", "A".repeat(28), "", "\u0000"]) {
      expect(ok(datosOficialesCompraSchema, { car }), JSON.stringify(car)).toBe(false);
    }
  });

  it("documento modificado parcial, vacío, con tipos cambiados o con clave extra → 400", () => {
    const m = { fecha: "2026-10-01", tipo: "01", serie: "F001", numero: "1" };
    for (const modificado of [
      {},
      { fecha: "2026-10-01" },
      { ...m, numero: 1 },
      { ...m, fecha: "2026-02-29" },
      { ...m, fecha: "01/10/2026" },
      { ...m, serie: "f001" },
      { ...m, dam: "1a8" },
      { ...m, extra: "x" },
      null,
    ]) {
      expect(ok(datosOficialesCompraSchema, { modificado }), JSON.stringify(modificado)).toBe(false);
    }
    expect(ok(datosOficialesCompraSchema, { modificado: { ...m, fecha: "2024-02-29" } })).toBe(true);
  });

  it("edición: `{}`, clave de ventas, `__proto__` y `constructor` → 400; `null` borra", () => {
    expect(ok(datosOficialesCompraEdicionSchema, {})).toBe(false);
    expect(ok(datosOficialesCompraEdicionSchema, { nombreContraparte: "X" })).toBe(false);
    expect(ok(datosOficialesCompraEdicionSchema, JSON.parse('{"__proto__":{"car":"X"}}'))).toBe(false);
    expect(ok(datosOficialesCompraEdicionSchema, { constructor: { car: "X" } })).toBe(false);
    expect(ok(datosOficialesCompraEdicionSchema, { car: null })).toBe(true);
  });

  it("ventas: `car`, `damAnio` y `modificado.dam` → 400", () => {
    const m = { fecha: "2026-10-01", tipo: "01", serie: "F001", numero: "1" };
    expect(ok(datosOficialesVentaSchema, { car: "ABC" })).toBe(false);
    expect(ok(datosOficialesVentaSchema, { damAnio: "2020" })).toBe(false);
    expect(ok(datosOficialesVentaSchema, { modificado: { ...m, dam: "118" } })).toBe(false);
  });
});
