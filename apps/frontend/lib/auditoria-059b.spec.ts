import { ACCIONES_VERSION_VENTA } from "@contapp/shared";
import { describe, expect, it } from "vitest";
import { textoAccion, textoDetalle } from "./auditoria";

// Spec 059b (plan, «BD»): corregir, poner en 0.00 y volver al original se auditan como `venta.corregida`. El nombre
// visible lo fija esta prueba: el plan no lo dice.
describe("auditoría · corregir ventas (059b)", () => {
  it("`venta.corregida` tiene nombre propio", () => {
    expect(textoAccion("venta.corregida")).toBe("Cambió los montos de una venta");
  });
});

// Revisión C13 (R-5): el detalle dice qué se hizo, a partir de `datos.accion` (trigger de la 0115).
describe("auditoría · detalle de `venta.corregida`", () => {
  const detalle = (datos: Record<string, unknown>) => textoDetalle({ accion: "venta.corregida", datos });

  it.each([
    ["corregir", "Corrección"],
    ["cero", "Puesta en 0.00"],
    ["original", "Vuelta al original"],
  ])("%s se lee «%s»", (accion, texto) => {
    expect(detalle({ periodo: "202610", accion })).toBe(`Periodo: 202610 · Operación: ${texto}`);
  });

  it.each(ACCIONES_VERSION_VENTA)("toda acción del contrato tiene nombre propio: %s", (accion) => {
    expect(detalle({ accion })).toMatch(/^Operación: (?!Otra operación$).+/);
  });

  it.each(["primera", "borrar_todo", "toString", "__proto__", ""])("error: un valor desconocido (%j) no sale en crudo", (accion) => {
    expect(detalle({ periodo: "202610", accion })).toBe("Periodo: 202610 · Operación: Otra operación");
  });

  it.each([undefined, null, {}, ["cero"]])("error: sin acción legible (%j) queda solo el periodo", (accion) => {
    expect(detalle({ periodo: "202610", accion })).toBe("Periodo: 202610");
  });
});
