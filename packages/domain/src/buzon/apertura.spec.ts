// Spec 075 (P-3, D-5): constantes de las aperturas automáticas de la revisión.
import { describe, expect, it } from "vitest";
import { HORAS_ENFRIAMIENTO_APERTURA, MS_APERTURAS_REVISION, TOPE_APERTURAS_REVISION } from "../index";

describe("075 · aperturas automáticas", () => {
  it("el tope por revisión es 10 (P-3) y el lote tiene un límite de tiempo positivo", () => {
    expect(TOPE_APERTURAS_REVISION).toBe(10);
    expect(Number.isSafeInteger(MS_APERTURAS_REVISION)).toBe(true);
    expect(MS_APERTURAS_REVISION).toBeGreaterThan(0);
  });
});

describe("075 · enfriamiento de una apertura automática fallida (D-5, enmienda T14 r2)", () => {
  it("es de 24 horas, entero positivo", () => {
    expect(HORAS_ENFRIAMIENTO_APERTURA).toBe(24);
  });

  it("(error) no es cero ni negativo: un fallo siempre enfría", () => {
    expect(HORAS_ENFRIAMIENTO_APERTURA > 0 && Number.isInteger(HORAS_ENFRIAMIENTO_APERTURA)).toBe(true);
  });
});
