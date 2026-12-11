// 046 · Ramas de selección SOL en adaptadores.module.ts que las suites de 045/046 no recorren (umbral de cobertura 90 %).
import { afterEach, describe, expect, it, vi } from "vitest";
import { PlaywrightSolAuth, PlaywrightSolPortal, SolEmitidosNoDisponible } from "@contapp/sunat-sol";
import {
  ConfiguracionAdaptadoresError,
  solAuthDesdeEntorno,
  solEmitidosDesdeEntorno,
  solPortalDesdeEntorno,
} from "./adaptadores.module.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("046 · selección SOL con playwright, sin pool propio", () => {
  it("SolAuth y SolPortal crean su pool perezoso si no se les pasa uno (no lanzan Chromium)", () => {
    expect(solAuthDesdeEntorno({ SOL_PORTAL: "playwright" })).toBeInstanceOf(PlaywrightSolAuth);
    expect(solPortalDesdeEntorno({ SOL_PORTAL: "playwright" })).toBeInstanceOf(PlaywrightSolPortal);
  });

  it("SolEmitidos con playwright es no_disponible", () => {
    expect(solEmitidosDesdeEntorno({ SOL_PORTAL: "playwright" })).toBeInstanceOf(SolEmitidosNoDisponible);
  });

  it("puerta con una fecha imposible no abre el buzón en producción", () => {
    const warn = vi.fn();
    const entorno = { SOL_PORTAL: "playwright", NODE_ENV: "production", SOL_PUERTA_BUZON: "2026-02-30" };
    const p = solPortalDesdeEntorno(entorno, undefined, { warn });
    expect(p).not.toBeInstanceOf(PlaywrightSolPortal);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).not.toContain("2026-02-30");
  });

  it("DEBUG con pw: → error de arranque que nombra SOL_PORTAL (SolAuth y SolPortal)", () => {
    vi.stubEnv("DEBUG", "pw:api");
    for (const crear of [
      () => solAuthDesdeEntorno({ SOL_PORTAL: "playwright" }),
      () => solPortalDesdeEntorno({ SOL_PORTAL: "playwright" }),
    ]) {
      let error: unknown;
      try {
        crear();
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(ConfiguracionAdaptadoresError);
      expect((error as ConfiguracionAdaptadoresError).variable).toBe("SOL_PORTAL");
    }
  });
});
