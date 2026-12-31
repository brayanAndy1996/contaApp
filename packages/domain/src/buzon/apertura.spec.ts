// Spec 075 (P-3, D-5): constantes de las aperturas automáticas de la revisión.
import { describe, expect, it } from "vitest";
import { MS_APERTURAS_REVISION, TOPE_APERTURAS_REVISION } from "../index";

describe("075 · aperturas automáticas", () => {
  it("el tope por revisión es 10 (P-3) y el lote tiene un límite de tiempo positivo", () => {
    expect(TOPE_APERTURAS_REVISION).toBe(10);
    expect(Number.isSafeInteger(MS_APERTURAS_REVISION)).toBe(true);
    expect(MS_APERTURAS_REVISION).toBeGreaterThan(0);
  });
});
