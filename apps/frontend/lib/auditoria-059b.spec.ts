import { describe, expect, it } from "vitest";
import { textoAccion } from "./auditoria";

// Spec 059b (plan, «BD»): corregir, poner en 0.00 y volver al original se auditan como `venta.corregida`. El nombre
// visible lo fija esta prueba: el plan no lo dice.
describe("auditoría · corregir ventas (059b)", () => {
  it("`venta.corregida` tiene nombre propio", () => {
    expect(textoAccion("venta.corregida")).toBe("Cambió los montos de una venta");
  });
});
