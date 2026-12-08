// Spec 032 · T4 (rojo): selección `SIRE_ESCRITURA=off|mock|http` en el worker (R-4, P-6, CA-3, CA-13; plan «Archivos»).
//
// CONTRATO que fija (T10), en apps/worker/src/adaptadores/adaptadores.module.ts:
// - `SIRE_ESCRITURA` es una variable PROPIA (no la de `SIRE_CLIENT`): apagar la escritura no apaga las descargas, y al revés.
//   Ausente = `off`. `off` NO construye el adaptador: `Adaptadores.sireEscritura` es `undefined` (el worker no tiene con qué escribir).
//   `mock` = `MockSireEscritura`; `http` = `HttpSireEscritura` (de `@contapp/sunat`, URL fijas de SUNAT; el constructor no habla con la red).
//   Cualquier otro valor (incluidas mayúsculas) es un error de arranque que nombra la variable y nunca imprime el valor.
// - `sireEscrituraDesdeEntorno(env)` aplica la misma regla; `crearAdaptadores(env)` la suma a los 6 puertos de 009.
// - Producción: `NODE_ENV=production` con `SIRE_ESCRITURA=mock` NO arranca, ni siquiera con `PERMITIR_ADAPTADORES_MOCK=1` (el plan lo
//   llama «prohibido en producción»: escribe sobre datos reales). `off` y `http` arrancan. La variable no entra en `variablesEnMock`
//   (que sigue igual que en 009/041): su guarda es propia.
// - Token de inyección `SIRE_ESCRITURA = "SIRE_ESCRITURA"`, proveído y exportado por `AdaptadoresModule` (valor `undefined` con `off`).
// - `.env.example` deja `SIRE_ESCRITURA=off` (regla común de tasks.md: CI y E2E usan `mock`).
import "reflect-metadata";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import * as sunat from "@contapp/sunat";
import type { SireEscritura } from "@contapp/sunat";
import * as modulo from "./adaptadores.module.js";
import {
  AdaptadoresModule,
  ConfiguracionAdaptadoresError,
  crearAdaptadores,
  variablesEnMock,
  verificarGuardaProduccion,
  type Adaptadores,
} from "./adaptadores.module.js";

// Lo que agrega 032; se lee por nombre para que la prueba compile y falle por «no existe».
const { MockSireEscritura, HttpSireEscritura } = sunat as unknown as {
  MockSireEscritura: new () => SireEscritura;
  HttpSireEscritura: new (...a: never[]) => SireEscritura;
};
const { sireEscrituraDesdeEntorno, SIRE_ESCRITURA } = modulo as unknown as {
  sireEscrituraDesdeEntorno: (env: Record<string, string | undefined>) => SireEscritura | undefined;
  SIRE_ESCRITURA: string;
};

type Env = Record<string, string | undefined>;
const crear = crearAdaptadores as unknown as (env: Env, logger: { warn(m: string): void }, opciones?: unknown) => Adaptadores & { sireEscritura?: SireEscritura };
const logger = () => ({ warn: vi.fn() });
const redis = () => ({ redis: { get: vi.fn(), set: vi.fn(), del: vi.fn() }, prefijo: "t032:" });
/** Producción con todo lo demás permitido en mock: así lo único que puede hacer fallar el arranque es `SIRE_ESCRITURA`. */
const PROD: Env = { NODE_ENV: "production", PERMITIR_ADAPTADORES_MOCK: "1" };

const falla = (f: () => unknown): ConfiguracionAdaptadoresError => {
  try {
    f();
  } catch (e) {
    expect(e).toBeInstanceOf(ConfiguracionAdaptadoresError);
    return e as ConfiguracionAdaptadoresError;
  }
  throw new Error("no falló");
};

describe("SIRE_ESCRITURA: selección del adaptador (R-4, CA-13)", () => {
  it("el token de inyección es «SIRE_ESCRITURA»", () => {
    expect(SIRE_ESCRITURA).toBe("SIRE_ESCRITURA");
  });

  it.each([{}, { SIRE_ESCRITURA: undefined }, { SIRE_ESCRITURA: "off" }])(
    "ausente u `off` (%j): no se construye el adaptador (sireEscritura = undefined)",
    (env) => {
      expect(sireEscrituraDesdeEntorno(env)).toBeUndefined();
      expect(crear(env, logger()).sireEscritura).toBeUndefined();
    },
  );

  it("`mock` crea MockSireEscritura", () => {
    expect(sireEscrituraDesdeEntorno({ SIRE_ESCRITURA: "mock" })).toBeInstanceOf(MockSireEscritura);
    expect(crear({ SIRE_ESCRITURA: "mock" }, logger()).sireEscritura).toBeInstanceOf(MockSireEscritura);
  });

  it("`http` crea HttpSireEscritura sin hablar con la red", () => {
    expect(sireEscrituraDesdeEntorno({ SIRE_ESCRITURA: "http" })).toBeInstanceOf(HttpSireEscritura);
    expect(crear({ SIRE_ESCRITURA: "http", SIRE_CLIENT: "http" }, logger(), redis()).sireEscritura).toBeInstanceOf(HttpSireEscritura);
  });

  it("es independiente de SIRE_CLIENT: la lectura puede ser `http` con la escritura apagada, y al revés", () => {
    const lecturaHttp = crear({ SIRE_CLIENT: "http" }, logger(), redis());
    expect(lecturaHttp.sireApiClient.constructor.name).toBe("HttpSireApiClient");
    expect(lecturaHttp.sireEscritura).toBeUndefined();
    const escrituraMock = crear({ SIRE_CLIENT: "mock", SIRE_ESCRITURA: "mock" }, logger());
    expect(escrituraMock.sireApiClient.constructor.name).toBe("MockSireApiClient");
    expect(escrituraMock.sireEscritura).toBeInstanceOf(MockSireEscritura);
  });

  it("los 6 puertos de 009 siguen creándose igual", () => {
    const a = crear({ SIRE_ESCRITURA: "mock" }, logger());
    for (const p of ["sireAuth", "sireApiClient", "solAuth", "solPortal", "consultaRuc", "xmlProvider"] as const) expect(a[p]).toBeDefined();
  });

  it.each(["real", "MOCK", "Off", "1", "true", "valor-secreto-xyz", "https://otro-host.example", ""])(
    "SIRE_ESCRITURA=%j (no soportado): error de arranque que nombra la variable y no el valor",
    (valor) => {
      for (const crearConValor of [
        () => sireEscrituraDesdeEntorno({ SIRE_ESCRITURA: valor }),
        () => crear({ SIRE_ESCRITURA: valor }, logger()),
      ]) {
        const e = falla(crearConValor);
        expect(e.variable).toBe("SIRE_ESCRITURA");
        expect(e.message).toContain("SIRE_ESCRITURA");
        if (valor !== "") expect(e.message).not.toContain(valor);
      }
    },
  );
});

describe("SIRE_ESCRITURA en producción (CA-13)", () => {
  it("`mock` no arranca con NODE_ENV=production, ni siquiera con PERMITIR_ADAPTADORES_MOCK=1", () => {
    for (const env of [{ ...PROD, SIRE_ESCRITURA: "mock" }, { ...PROD, SIRE_CLIENT: "http", SIRE_ESCRITURA: "mock" }]) {
      const e = falla(() => crear(env, logger(), redis()));
      expect(e.variable).toBe("SIRE_ESCRITURA");
      expect(e.message).toContain("SIRE_ESCRITURA");
    }
  });

  it("la guarda de producción sola también la rechaza y no avisa en vez de fallar", () => {
    const l = logger();
    const e = falla(() => verificarGuardaProduccion({ ...PROD, SIRE_ESCRITURA: "mock" }, l));
    expect(e.variable).toBe("SIRE_ESCRITURA");
    expect(l.warn).not.toHaveBeenCalled();
  });

  it("fuera de producción `mock` arranca (desarrollo, CI y E2E)", () => {
    for (const NODE_ENV of ["development", "test", undefined]) {
      expect(crear({ NODE_ENV, SIRE_ESCRITURA: "mock" }, logger()).sireEscritura).toBeInstanceOf(MockSireEscritura);
    }
  });

  it("`off` y `http` arrancan en producción", () => {
    expect(crear({ ...PROD, SIRE_ESCRITURA: "off" }, logger(), redis()).sireEscritura).toBeUndefined();
    expect(crear({ ...PROD }, logger(), redis()).sireEscritura).toBeUndefined();
    expect(crear({ ...PROD, SIRE_CLIENT: "http", SIRE_ESCRITURA: "http" }, logger(), redis()).sireEscritura).toBeInstanceOf(HttpSireEscritura);
  });

  it("`variablesEnMock` no cambia: la variable nueva tiene su propia guarda", () => {
    expect(variablesEnMock({})).toEqual(["SIRE_CLIENT", "SOL_PORTAL", "RUC_CLIENT", "XML_PROVIDER"]);
    expect(variablesEnMock({ SIRE_ESCRITURA: "mock" })).not.toContain("SIRE_ESCRITURA");
    expect(variablesEnMock({ SIRE_ESCRITURA: "off" })).not.toContain("SIRE_ESCRITURA");
  });
});

describe("AdaptadoresModule y .env.example", () => {
  it("el módulo provee y exporta el puerto bajo el token «SIRE_ESCRITURA»", () => {
    const providers = Reflect.getMetadata("providers", AdaptadoresModule) as Array<{ provide?: unknown }>;
    const exports = Reflect.getMetadata("exports", AdaptadoresModule) as unknown[];
    expect(providers.some((p) => p.provide === "SIRE_ESCRITURA")).toBe(true);
    expect(exports).toContain("SIRE_ESCRITURA");
  });

  it(".env.example deja la escritura apagada por defecto (SIRE_ESCRITURA=off) y no la enciende en ninguna línea", () => {
    const lineas = readFileSync(new URL("../../../../.env.example", import.meta.url), "utf8")
      .split(/\r?\n/)
      .filter((l) => !l.trimStart().startsWith("#"));
    expect(lineas).toContain("SIRE_ESCRITURA=off");
    expect(lineas.filter((l) => l.startsWith("SIRE_ESCRITURA="))).toEqual(["SIRE_ESCRITURA=off"]);
  });
});
