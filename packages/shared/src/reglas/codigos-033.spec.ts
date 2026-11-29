import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import * as shared from "../index.js";

// Spec 033 · T1 (rojo). `R-ICB` entra en las dos listas de códigos, justo después de R-ISC (plan 033, Contratos: Dominio y Shared; D-2).
//  - CODIGOS_REGLA       = R-ISC, R-ICB, R-MIX, R-RED, R-NEW, R-GP, R-STD
//  - CODIGOS_REGLA_MOTOR = R-ISC, R-ICB, R-MIX, R-RED, R-NEW, R-GP, R-HIS, R-STD
// R-ICB se acepta (individual y masiva) y el estudio puede apagarla; el resto de los códigos no cambia.
describe("R-ICB en los códigos de reglas (033 D-2)", () => {
  it("CODIGOS_REGLA incluye R-ICB inmediatamente después de R-ISC", () => {
    const l = [...shared.CODIGOS_REGLA] as string[];
    expect(l).toContain("R-ICB");
    expect(l.indexOf("R-ICB")).toBe(l.indexOf("R-ISC") + 1);
  });
  it("CODIGOS_REGLA_MOTOR incluye R-ICB inmediatamente después de R-ISC", () => {
    const l = [...shared.CODIGOS_REGLA_MOTOR] as string[];
    expect(l).toContain("R-ICB");
    expect(l.indexOf("R-ICB")).toBe(l.indexOf("R-ISC") + 1);
  });
  it("sin R-ICB las listas conservan el orden previo y R-STD sigue al final", () => {
    expect([...shared.CODIGOS_REGLA].filter((c) => c !== "R-ICB")).toEqual(["R-ISC", "R-MIX", "R-RED", "R-NEW", "R-GP", "R-STD"]);
    expect([...shared.CODIGOS_REGLA_MOTOR].filter((c) => c !== "R-ICB")).toEqual(["R-ISC", "R-MIX", "R-RED", "R-NEW", "R-GP", "R-HIS", "R-STD"]);
    expect([...shared.CODIGOS_REGLA].at(-1)).toBe("R-STD");
    expect([...shared.CODIGOS_REGLA_MOTOR].at(-1)).toBe("R-STD");
  });
  it("el estudio puede apagar R-ICB (codigoReglaMotorSchema)", () => {
    expect(shared.codigoReglaMotorSchema.safeParse("R-ICB").success).toBe(true);
  });
  it.each(["r-icb", "R-ICB ", "R-ICBPER", "R-IC", ""])("codigoReglaMotorSchema rechaza %j", (c) => {
    expect(shared.codigoReglaMotorSchema.safeParse(c).success).toBe(false);
  });
  it("R-ICB se acepta al aceptar una sugerencia", () => {
    expect(shared.aceptarSugerenciaSchema.safeParse({ versionBase: 1, regla: "R-ICB" }).success).toBe(true);
  });
  it("R-ICB se acepta en la masiva por regla", () => {
    expect(shared.masivaAceptarSchema.safeParse({ items: [{ compraId: randomUUID(), versionBase: 1 }], regla: "R-ICB" }).success).toBe(true);
  });
});
