// Spec 043 (T12b): `patronMonto` con las dos formas del negativo (R-2). `campos.ts` solo lo pide con `con-espacio`;
// aquí se fija también `pegado` y que cada llamada devuelve una copia nueva (sin `lastIndex` compartido).
import { describe, expect, it } from "vitest";
import { PATRON_MONTO_CON_ESPACIO, PATRON_MONTO_PEGADO, patronMonto } from "./montos-oficial";

describe("patronMonto", () => {
  it("`pegado`: acepta -12.34 y rechaza «- 12.34» y -0.00", () => {
    const p = patronMonto("pegado");
    expect(p.source).toBe(PATRON_MONTO_PEGADO.source);
    expect(p.test("-12.34")).toBe(true);
    expect(p.test("999999999999.99")).toBe(true);
    expect(p.test("- 12.34")).toBe(false);
    expect(p.test("-0.00")).toBe(false);
    expect(p.test("1234567890123.00")).toBe(false);
  });

  it("`con-espacio`: acepta «- 12.34» y rechaza -12.34 y «- 0.00»", () => {
    const p = patronMonto("con-espacio");
    expect(p.source).toBe(PATRON_MONTO_CON_ESPACIO.source);
    expect(p.test("- 12.34")).toBe(true);
    expect(p.test("12.34")).toBe(true);
    expect(p.test("-12.34")).toBe(false);
    expect(p.test("- 0.00")).toBe(false);
  });

  it("devuelve una copia nueva en cada llamada", () => {
    expect(patronMonto("pegado")).not.toBe(PATRON_MONTO_PEGADO);
    expect(patronMonto("con-espacio")).not.toBe(patronMonto("con-espacio"));
  });
});
