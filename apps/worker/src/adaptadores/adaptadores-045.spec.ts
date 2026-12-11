// Spec 045 · T4 (rojo). CA-1 en `adaptadores.module.ts` (plan 045, Archivos y Contratos):
//  - `SOL_PORTAL` ausente o `mock` -> `MockSolAuth` y `MockSolPortal` como hoy, sin pool de navegador;
//  - `SOL_PORTAL=playwright` -> `solAuth` es `PlaywrightSolAuth` (de `@contapp/sunat-sol`) y `solPortal` rechaza sus tres operaciones con
//    `ErrorPortal` de `detalle: "no_disponible"` (el buzón y el PDT 621 llegan en 046); `Adaptadores.pool` es el `PoolNavegador` del proceso;
//  - cualquier otro valor (`Playwright`, `chromium`...) -> `ConfiguracionAdaptadoresError` que nombra `SOL_PORTAL` y nunca imprime el valor;
//  - con `NODE_ENV=production`, `playwright` es un adaptador real: no cuenta en `variablesEnMock` ni en la guarda (D15);
//  - crear los adaptadores con `playwright` NO lanza Chromium: el navegador es perezoso (lo abre el primer contexto). Aquí se comprueba con
//    un `PoolNavegador` que reenvía un `lanzar` espía (contrato `PoolNavegador({ lanzar? })` del plan); nunca se abre un navegador real.
// `SolEmitidos` (035) no se crea aquí sino en `iniciar.ts`; se prueba en `trabajos/iniciar-045.spec.ts`.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ErrorPortal,
  MockSolAuth,
  MockSolPortal,
  type CredencialSol,
} from "@contapp/sunat";

const h = vi.hoisted(() => ({
  lanzar: vi.fn(async () => {
    throw new Error("la prueba no debe lanzar Chromium");
  }),
  pools: [] as unknown[],
}));

// Se envuelve el `PoolNavegador` real para inyectarle un `lanzar` espía. Hoy el paquete no lo exporta (T5): el doble se omite y la prueba falla
// por falta de `PlaywrightSolAuth`, no por error de la prueba.
vi.mock("@contapp/sunat-sol", async (original) => {
  const real = await original<Record<string, unknown>>();
  const Real = real.PoolNavegador as
    | (new (op: Record<string, unknown>) => object)
    | undefined;
  // Claves siempre presentes (aunque `undefined` hoy): vitest lanza si se lee una clave que el doble no define.
  if (typeof Real !== "function")
    return { ...real, PlaywrightSolAuth: real.PlaywrightSolAuth, PoolNavegador: undefined };
  class PoolEspia extends Real {
    constructor(op: Record<string, unknown>) {
      super({ ...op, lanzar: h.lanzar });
      h.pools.push(this);
    }
  }
  return { ...real, PoolNavegador: PoolEspia };
});

import * as sunatSol from "@contapp/sunat-sol";
import {
  ConfiguracionAdaptadoresError,
  crearAdaptadores,
  variablesEnMock,
  verificarGuardaProduccion,
} from "./adaptadores.module.js";

const sol = sunatSol as unknown as Record<string, unknown>;
const logger = () => ({ warn: vi.fn() });

const CLAVE_CANARIO = "clave-canario-045-no-debe-salir";
const cred: CredencialSol = {
  ruc: "20123456789",
  usuarioSol: "USUCANARIO",
  claveSol: CLAVE_CANARIO,
};

/** Crea los adaptadores con `SOL_PORTAL=playwright` y exige que el paquete exporte `PlaywrightSolAuth`. */
function crearConPlaywright(extra: Record<string, string> = {}) {
  expect(
    typeof sol.PlaywrightSolAuth,
    "@contapp/sunat-sol debe exportar PlaywrightSolAuth",
  ).toBe("function");
  return crearAdaptadores({ SOL_PORTAL: "playwright", ...extra }, logger());
}

afterEach(() => {
  h.lanzar.mockClear();
  h.pools.length = 0;
});

describe("045 · CA-1 · SOL_PORTAL ausente o mock (como hoy)", () => {
  it.each([{}, { SOL_PORTAL: "mock" }])(
    "%j: solAuth y solPortal son los mocks y no hay pool de navegador",
    (env) => {
      const a = crearAdaptadores(env, logger());
      expect(a.solAuth).toBeInstanceOf(MockSolAuth);
      expect(a.solPortal).toBeInstanceOf(MockSolPortal);
      expect((a as { pool?: unknown }).pool).toBeUndefined();
      expect(h.lanzar).not.toHaveBeenCalled();
    },
  );
});

describe("045 · CA-1 · SOL_PORTAL=playwright", () => {
  it("solAuth es PlaywrightSolAuth (no el mock)", () => {
    const a = crearConPlaywright();
    expect(a.solAuth).not.toBeInstanceOf(MockSolAuth);
    expect(a.solAuth).toBeInstanceOf(
      sol.PlaywrightSolAuth as new (...a: never[]) => object,
    );
  });

  it("los demás puertos no cambian: SIRE, RUC y XML siguen en mock", () => {
    const a = crearConPlaywright();
    expect(a.solPortal).not.toBeInstanceOf(MockSolPortal);
    expect(a.sireAuth.constructor.name).toBe("MockSireAuth");
    expect(a.consultaRuc.constructor.name).toBe("MockConsultaRuc");
    expect(a.xmlProvider.constructor.name).toBe("MockXmlProvider");
  });

  it("Adaptadores.pool es el pool del navegador, con cerrar(), para que el worker lo cierre al apagar", () => {
    const a = crearConPlaywright() as { pool?: { cerrar(): Promise<void> } };
    expect(a.pool).toBeDefined();
    expect(typeof a.pool!.cerrar).toBe("function");
    expect(h.pools).toContain(a.pool);
  });

  it.each([
    [
      "listarMensajes",
      (p: ReturnType<typeof crearAdaptadores>["solPortal"]) =>
        p.listarMensajes(cred, { cursor: null, limite: 10 }),
    ],
    [
      "obtenerMensaje",
      (p: ReturnType<typeof crearAdaptadores>["solPortal"]) =>
        p.obtenerMensaje(cred, "123", { maxBytesAdjunto: 1, maxBytesMensaje: 1 }),
    ],
    [
      "obtenerDeclaraciones621",
      (p: ReturnType<typeof crearAdaptadores>["solPortal"]) =>
        p.obtenerDeclaraciones621(cred, { periodo: "202401" }),
    ],
  ])(
    "solPortal.%s rechaza con ErrorPortal no_disponible, sin la credencial en el error y sin lanzar Chromium",
    async (_nombre, llamar) => {
      const a = crearConPlaywright();
      const error = await llamar(a.solPortal).then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(ErrorPortal);
      expect(error).toMatchObject({ detalle: "no_disponible" });
      const e = error as Error;
      const texto = `${e.message}\n${e.stack ?? ""}\n${JSON.stringify(e)}`;
      for (const secreto of [CLAVE_CANARIO, cred.usuarioSol, cred.ruc])
        expect(texto).not.toContain(secreto);
      expect(h.lanzar).not.toHaveBeenCalled();
    },
  );

  it("el navegador es perezoso: crear los adaptadores no lo lanza (ni con WORKER_COLAS sin `sol`)", () => {
    crearConPlaywright();
    crearConPlaywright({ WORKER_COLAS: "sire,xml" });
    // Los adaptadores sí pasaron por el `PoolNavegador` (la espía está cableada) y aun así nadie lanzó el navegador.
    expect(h.pools.length).toBeGreaterThan(0);
    expect(h.lanzar).not.toHaveBeenCalled();
  });
});

describe("045 · CA-1 · valor no soportado", () => {
  it.each(["Playwright", "PLAYWRIGHT", "chromium", " playwright", "playwright "])(
    "SOL_PORTAL=%j falla nombrando SOL_PORTAL y sin el valor (comparación exacta, minúsculas)",
    (valor) => {
      let error: unknown;
      try {
        crearAdaptadores({ SOL_PORTAL: valor }, logger());
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(ConfiguracionAdaptadoresError);
      const e = error as ConfiguracionAdaptadoresError;
      expect(e.message).toContain("SOL_PORTAL");
      expect(e.variable).toBe("SOL_PORTAL");
      expect(e.message).not.toContain(valor.trim());
    },
  );
});

describe("045 · CA-1 · guarda de producción (D15): playwright no cuenta como mock", () => {
  it("variablesEnMock no incluye SOL_PORTAL con playwright, pero sí con mock o ausente", () => {
    expect(variablesEnMock({ SOL_PORTAL: "playwright" })).not.toContain("SOL_PORTAL");
    expect(variablesEnMock({ SOL_PORTAL: "mock" })).toContain("SOL_PORTAL");
    expect(variablesEnMock({})).toContain("SOL_PORTAL");
  });

  it("producción con SIRE_CLIENT=http y SOL_PORTAL=playwright: el error nombra solo RUC_CLIENT y XML_PROVIDER", () => {
    let error: unknown;
    try {
      verificarGuardaProduccion(
        {
          NODE_ENV: "production",
          SIRE_CLIENT: "http",
          SOL_PORTAL: "playwright",
        },
        logger(),
      );
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ConfiguracionAdaptadoresError);
    const mensaje = (error as Error).message;
    expect(mensaje).toContain("RUC_CLIENT");
    expect(mensaje).toContain("XML_PROVIDER");
    expect(mensaje).not.toContain("SOL_PORTAL");
    expect(mensaje).not.toContain("SIRE_CLIENT");
  });

  it("producción con PERMITIR_ADAPTADORES_MOCK=1 y playwright: el warn no lista SOL_PORTAL", () => {
    const l = logger();
    const a = crearAdaptadores(
      {
        NODE_ENV: "production",
        SOL_PORTAL: "playwright",
        PERMITIR_ADAPTADORES_MOCK: "1",
        APP_ORIGIN: "https://app.example.pe",
      },
      l,
    );
    expect(a.solAuth).toBeInstanceOf(
      sol.PlaywrightSolAuth as new (...a: never[]) => object,
    );
    expect(l.warn).toHaveBeenCalledTimes(1);
    const aviso = String(l.warn.mock.calls[0]![0]);
    expect(aviso).toContain("RUC_CLIENT");
    expect(aviso).not.toContain("SOL_PORTAL");
  });

  it("producción con SOL_PORTAL ausente sigue fallando nombrando SOL_PORTAL (regresión)", () => {
    expect(() => crearAdaptadores({ NODE_ENV: "production" }, logger())).toThrow(
      /SOL_PORTAL/,
    );
  });
});
