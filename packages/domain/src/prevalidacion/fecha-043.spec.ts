// Spec 043 (T12b): `esFechaValida` (módulo propio desde 043) con los años bisiestos del gregoriano, incluidos los siglos.
import { describe, expect, it } from "vitest";
import { esFechaValida } from "./fecha";

describe("esFechaValida", () => {
  it.each([
    ["2024-02-29", true, "múltiplo de 4"],
    ["2026-02-29", false, "año común"],
    ["2026-02-28", true, "último día de febrero común"],
    ["2000-02-29", true, "siglo múltiplo de 400"],
    ["1900-02-29", false, "siglo que no es múltiplo de 400"],
    ["2100-02-29", false, "siglo que no es múltiplo de 400"],
    ["2400-02-29", true, "siglo múltiplo de 400"],
    ["2026-04-31", false, "abril tiene 30 días"],
    ["2026-12-31", true, "fin de año"],
  ])("%s → %s (%s)", (fecha, valida) => {
    expect(esFechaValida(fecha)).toBe(valida);
  });

  it.each(["0000-01-01", "2026-13-01", "2026-00-10", "2026-01-00", "2026-1-01", "26-01-01", "2026-01-01T00:00", "", "２０２６-01-01"])(
    "sin forma AAAA-MM-DD válida: %j → false",
    (fecha) => {
      expect(esFechaValida(fecha)).toBe(false);
    },
  );
});
