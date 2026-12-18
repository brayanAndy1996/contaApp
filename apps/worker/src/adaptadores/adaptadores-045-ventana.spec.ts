import { describe, expect, it } from "vitest";
import { ConfiguracionAdaptadoresError, navegadorConVentana } from "./adaptadores.module.js";

// 045 P-7: SOL real corta la conexión al navegador sin ventana; el worker `sol` corre con ventana por omisión.
describe("SOL_NAVEGADOR (045 P-7)", () => {
  it("ausente, vacío o con_ventana → con ventana", () => {
    expect(navegadorConVentana({})).toBe(true);
    expect(navegadorConVentana({ SOL_NAVEGADOR: "" })).toBe(true);
    expect(navegadorConVentana({ SOL_NAVEGADOR: "con_ventana" })).toBe(true);
  });

  it("sin_ventana → headless", () => {
    expect(navegadorConVentana({ SOL_NAVEGADOR: "sin_ventana" })).toBe(false);
  });

  it("otro valor falla al arrancar, nombra la variable y no imprime el valor", () => {
    let error: unknown;
    try {
      navegadorConVentana({ SOL_NAVEGADOR: "valor-raro-xyz" });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ConfiguracionAdaptadoresError);
    expect((error as ConfiguracionAdaptadoresError).variable).toBe("SOL_NAVEGADOR");
    expect((error as Error).message).not.toContain("valor-raro-xyz");
  });
});
