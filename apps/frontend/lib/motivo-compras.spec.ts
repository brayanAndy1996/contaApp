import { describe, expect, it } from "vitest";
import { MENSAJES_COMPRAS as M, errorDeMotivo } from "./compras";

// Spec 058a (R-4): el mensaje dice la causa del rechazo. `errorDeMotivo` es el mismo para una fila y para un lote.

describe("errorDeMotivo", () => {
  it.each(["Gasto personal", "Gasto personal 🎉", "a".repeat(200)])("admite un motivo válido", (motivo) => {
    expect(errorDeMotivo(motivo)).toBeNull();
  });

  it.each([
    ["vacío", ""],
    ["espacios", "   "],
    ["ancho cero", "\u200b\u200d"],
    ["relleno Hangul", "\u3164"],
    ["braille vacío", "\u2800"],
    ["solo saltos", "\n\t"],
  ])("sin texto visible (%s) pide escribirlo", (_caso, motivo) => {
    expect(errorDeMotivo(motivo)).toBe(M.motivoObligatorio);
  });

  it.each([
    ["medio emoji solo", "\ud83c"],
    ["medio emoji tras texto", "Gasto \ud83c"],
    ["salto de línea", "Gasto\npersonal"],
    ["tabulación", "Gasto\tpersonal"],
    ["separador de línea Unicode", "Gasto\u2028personal"],
  ])("con un carácter que no se puede guardar (%s) lo dice", (_caso, motivo) => {
    expect(errorDeMotivo(motivo)).toBe(M.motivoCaracter);
  });

  it("201 caracteres visibles siguen diciendo el límite", () => {
    expect(errorDeMotivo("a".repeat(201))).toBe(M.motivoMaximo);
  });
});
