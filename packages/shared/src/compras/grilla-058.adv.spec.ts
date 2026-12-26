// Spec 058a · T10, ronda adversarial (contratos, caja negra): el motivo de exclusión con texto que no se ve o que no es de una línea. Lo que
// está en rojo es un hallazgo (H-058-n, `docs/specs/ESTADO.md`).
import { describe, expect, it } from "vitest";
import { excluirCompraSchema, masivaExcluirSchema } from "./index.js";

const ID = "0198f2a0-7b1c-7d2e-8f3a-123456789abc";
/** «U+3164»: para que el fallo se lea. */
const escape = (t: string): string => [...t].map((x) => `U+${x.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`).join(" ");
const acepta = (motivo: string): boolean[] => [
  excluirCompraSchema.safeParse({ versionBase: 1, motivo }).success,
  masivaExcluirSchema.safeParse({ items: [{ compraId: ID, versionBase: 1 }], motivo }).success,
];

describe("R-4 · un motivo que no se ve no es un motivo", () => {
  it("solo separadores, ancho cero, BOM o marcas de dirección: se rechaza en fila y en lote", () => {
    for (const motivo of ["\u00a0\u2003\u3000", "\u200b\u2060\ufeff", "\u202e\u200f\u202c"]) expect(acepta(motivo), escape(motivo)).toEqual([false, false]);
  });

  it("tampoco los blancos que Unicode clasifica como letra, símbolo o marca (relleno Hangul, braille vacío, selector de variación)", () => {
    const aceptados = ["\u3164", "\u115f\u1160", "\uffa0", "\u2800\u2800", "\ufe0f", "\u034f"].filter((m) => acepta(m).some(Boolean));
    expect(aceptados.map(escape)).toEqual([]);
  });

  it("es una sola línea: un salto en medio no vale, tampoco el de Unicode (U+2028, U+2029, U+0085)", () => {
    const aceptados = ["\n", "\r", "\t", "\u0085", "\u2028", "\u2029"].filter((salto) => acepta(`uso${salto}personal`).some(Boolean));
    expect(aceptados.map(escape)).toEqual([]);
  });
});
