// Spec 012b (T1, rojo): `permiteProvisional(nodeEnv)` (D2; CA-4). Única función para backend y worker:
// `nodeEnv !== "production"`. En producción el formato provisional no se genera; en cualquier otro entorno, sí.
// 043 (R-9, CA-14): sin NODE_ENV (ausente o vacío) se comporta como producción.
import { describe, expect, it } from "vitest";
import { permiteProvisional } from "../index";

describe("permiteProvisional · D2", () => {
  it("production → falso", () => {
    expect(permiteProvisional("production")).toBe(false);
  });

  it.each(["development", "test", "staging", "local"] as const)("%j → verdadero", (entorno) => {
    expect(permiteProvisional(entorno)).toBe(true);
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
