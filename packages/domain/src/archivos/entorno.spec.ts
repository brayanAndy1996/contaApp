// Spec 012b (T1, rojo): `permiteProvisional(nodeEnv)` (D2; CA-4). Única función para backend y worker:
// `nodeEnv !== "production"`. En producción el formato provisional no se genera; en cualquier otro entorno, sí.
// 043 (R-9, CA-14): solo `development` o `test` exactos; sin NODE_ENV (ausente o vacío) o con otro valor, como producción.
import { describe, expect, it } from "vitest";
import { permiteProvisional } from "../index";

describe("permiteProvisional · D2", () => {
  it("production → falso", () => {
    expect(permiteProvisional("production")).toBe(false);
  });

  it.each(["development", "test"] as const)("%j → verdadero", (entorno) => {
    expect(permiteProvisional(entorno)).toBe(true);
  });

  // 043 (R-9, H-043-R2-2): lista permitida exacta; cualquier otro entorno se trata como producción.
  it.each(["staging", "local"] as const)("%j → falso (fuera de la lista exacta de R-9)", (entorno) => {
    expect(permiteProvisional(entorno)).toBe(false);
  });

  it("CA-14 (R-9): sin NODE_ENV (undefined) → falso, como en producción", () => {
    expect(permiteProvisional(undefined)).toBe(false);
  });

  it("CA-14 (R-9): NODE_ENV vacío también cuenta como ausente → falso", () => {
    expect(permiteProvisional("")).toBe(false);
  });

  it("devuelve siempre un booleano estricto y es pura: el mismo valor da el mismo resultado", () => {
    for (const v of ["production", "test", undefined, ""] as const) {
      expect(typeof permiteProvisional(v)).toBe("boolean");
      expect(permiteProvisional(v)).toBe(permiteProvisional(v));
    }
  });
});
