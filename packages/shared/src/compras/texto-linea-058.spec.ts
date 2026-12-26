import { describe, expect, it } from "vitest";
import { excluirVentaSchema } from "../ventas/exclusion.js";
import { listarComprasSchema, motivoExclusionSchema, proveedorCompraSchema } from "./index.js";

// Spec 058a · T11: H-058-1 a H-058-3 en cada campo que se guarda en una línea.
const MEDIO_EMOJI = "zapatillas \ud83d";
const razon = (razonSocial: string): boolean => proveedorCompraSchema.safeParse({ tipo: "6", numero: "20700000024", razonSocial }).success;
const venta = (motivo: string): boolean => excluirVentaSchema.safeParse({ motivo }).success;
const compra = (motivo: string): boolean => motivoExclusionSchema.safeParse(motivo).success;

describe("texto de una línea que se guarda", () => {
  it.each([
    ["medio emoji", MEDIO_EMOJI],
    ["la otra mitad al inicio", "\udc5f zapatillas"],
    ["U+2028", "uso\u2028personal"],
    ["U+2029", "uso\u2029personal"],
  ])("%s: se rechaza en el motivo de compras y de ventas y en la razón social", (_n, texto) => {
    expect([compra(texto), venta(texto), razon(texto)]).toEqual([false, false, false]);
  });

  it.each(["Ñandú, café y pingüino", "zapatillas \u{1f45f}", "\u{1f468}\u200d\u{1f469}\u200d\u{1f467}", "\u2764\ufe0f", "\u{1f45f}".repeat(50)])("«%s» sigue valiendo", (texto) => {
    expect([compra(texto), venta(texto), razon(texto)]).toEqual([true, true, true]);
  });

  it("un motivo con espacios al borde se guarda recortado", () => {
    expect(motivoExclusionSchema.parse("  uso personal ")).toBe("uso personal");
  });

  it("la búsqueda no se guarda: admite U+2028 para encontrar un nombre antiguo, pero no el NUL", () => {
    expect(listarComprasSchema.safeParse({ q: "ACME\u2028SAC" }).success).toBe(true);
    expect(listarComprasSchema.safeParse({ q: "ACME\u0000" }).success).toBe(false);
  });
});
