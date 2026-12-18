import { describe, expect, it } from "vitest";
import { MENSAJES_BUZON as M, parametrosDeValores, textoConflictoBuzon, valoresDeParametros } from "./buzon";

// Spec 046 · T8. Número de documento en la URL de la bandeja y texto del error `no_leido` (P-1 (b)).

describe("046 · número de documento en la URL", () => {
  it("un número válido se lee, se recorta y vuelve a la URL", () => {
    const v = valoresDeParametros(new URLSearchParams("atencion=todos&numero=%200001-123456%20"), false);
    expect(v.numero).toBe("0001-123456");
    expect(parametrosDeValores(v).get("numero")).toBe("0001-123456");
  });

  it.each(["abc-12345", "12345", "1".repeat(31), ""])("«%s» se ignora: la API respondería 400", (numero) => {
    const v = valoresDeParametros(new URLSearchParams({ numero }), false);
    expect(v.numero).toBe("");
    expect(parametrosDeValores(v).has("numero")).toBe(false);
  });
});

describe("046 · error no_leido", () => {
  it("se dice en español claro y sin el código", () => {
    const texto = textoConflictoBuzon("no_leido");
    expect(texto).toBe(M.noLeidoEnSol);
    expect(texto).toMatch(/aún no está leído en SUNAT/);
    expect(texto).toMatch(/ábrelo primero en SOL/i);
    expect(texto).not.toContain("no_leido");
  });
});
