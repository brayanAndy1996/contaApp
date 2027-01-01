// Spec 046 · T4 (rojo). CA-1 en `adaptadores.module.ts` (plan 046, «Contratos» y P-5; decisión del usuario 2026-12-09: la puerta bloquea SOLO el buzón):
//  - `SOL_PORTAL=playwright` (fuera de producción): `solPortal` es `PlaywrightSolPortal` (de `@contapp/sunat-sol`) construido con el `PoolNavegador`
//    del proceso (el mismo de `Adaptadores.pool`); `solAuth` sigue siendo `PlaywrightSolAuth`;
//  - `NODE_ENV=production` + `playwright` + `SOL_PUERTA_BUZON=AAAA-MM-DD` (fecha real del calendario): igual, el portal real;
//  - `NODE_ENV=production` + `playwright` sin la puerta (ausente, vacía o con valor inválido): 075 (P-2) `solPortal` es `SolPortalSoloAutorizados` sobre el
//    real (el listado y la apertura sin `lecturaCompleta: true` siguen rechazando `no_disponible` sin lanzar Chromium), `solAuth` real (`PlaywrightSolAuth`)
//    sigue activo y `crearAdaptadores` NO lanza; se registra un `warn` que nombra `SOL_PUERTA_BUZON` y nunca imprime su valor;
//  - la puerta solo cuenta con `NODE_ENV=production` y `SOL_PORTAL=playwright`: fuera de producción no hace falta (ni su valor inválido avisa) y con
//    `mock` el portal sigue siendo `MockSolPortal`;
//  - `PlaywrightSolPortal` aún no existe (T5): se sustituye por una clase espía con `vi.mock`, como `PoolNavegador` en 045.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ErrorPortal,
  MockSolPortal,
  type CredencialSol,
} from "@contapp/sunat";

const h = vi.hoisted(() => ({
  lanzar: vi.fn(async () => {
    throw new Error("la prueba no debe lanzar Chromium");
  }),
  pools: [] as unknown[],
  portales: [] as { pool: unknown; opciones: unknown[] }[],
}));

vi.mock("@contapp/sunat-sol", async (original) => {
  const real = await original<Record<string, unknown>>();
  const Real = real.PoolNavegador as (new (op: Record<string, unknown>) => object) | undefined;
  class PlaywrightSolPortalEspia {
    constructor(pool: unknown, ...opciones: unknown[]) {
      h.portales.push({ pool, opciones });
    }
  }
  const base = { ...real, PlaywrightSolPortal: PlaywrightSolPortalEspia };
  if (typeof Real !== "function") return { ...base, PoolNavegador: undefined };
  class PoolEspia extends Real {
    constructor(op: Record<string, unknown>) {
      super({ ...op, lanzar: h.lanzar });
      h.pools.push(this);
    }
  }
  return { ...base, PoolNavegador: PoolEspia };
});

import * as sunatSol from "@contapp/sunat-sol";
import { crearAdaptadores } from "./adaptadores.module.js";

const sol = sunatSol as unknown as Record<string, new (...a: never[]) => object>;
const Espia = (): new (...a: never[]) => object => sol.PlaywrightSolPortal!;

const CANARIO = "valor-canario-puerta-no-debe-salir";
const CLAVE_CANARIO = "clave-canario-046-no-debe-salir";
const cred: CredencialSol = { ruc: "20123456789", usuarioSol: "USUCANARIO", claveSol: CLAVE_CANARIO };

/** Entorno de producción con lo mínimo para que la guarda de 009 no falle (RUC y XML siguen en mock). */
const PROD = {
  NODE_ENV: "production",
  SOL_PORTAL: "playwright",
  PERMITIR_ADAPTADORES_MOCK: "1",
  APP_ORIGIN: "https://app.example.pe",
};

function crear(env: Record<string, string | undefined>) {
  const avisos: string[] = [];
  const adaptadores = crearAdaptadores(env, { warn: (m: string) => avisos.push(String(m)) });
  return { a: adaptadores, avisos, avisosPuerta: avisos.filter((m) => m.includes("SOL_PUERTA_BUZON")) };
}

afterEach(() => {
  h.lanzar.mockClear();
  h.pools.length = 0;
  h.portales.length = 0;
});

describe("046 · CA-1 · playwright fuera de producción", () => {
  // NODE_ENV=development exige además SOL_RUCS_PERMITIDOS (seguro de desarrollo, ver adaptadores-046-rucs.spec.ts).
  it.each([{}, { NODE_ENV: "test" }])(
    "%j: el buzón es PlaywrightSolPortal sobre el pool del proceso y SolAuth sigue real, sin puerta",
    (extra) => {
      const { a, avisosPuerta } = crear({ SOL_PORTAL: "playwright", ...extra });
      expect(a.solPortal).toBeInstanceOf(Espia());
      expect(h.portales).toHaveLength(1);
      expect(h.portales[0]!.pool).toBe((a as { pool?: unknown }).pool);
      expect(h.pools).toContain((a as { pool?: unknown }).pool);
      expect(a.solAuth).toBeInstanceOf(sol.PlaywrightSolAuth!);
      expect(avisosPuerta).toEqual([]);
      expect(h.lanzar).not.toHaveBeenCalled(); // el navegador sigue perezoso
    },
  );

  it("development: buzón y SolAuth reales envueltos por la lista de RUC permitidos, sobre el pool del proceso", async () => {
    const { SolAuthLimitada, SolPortalLimitado } = await import("./adaptadores.module.js");
    const { a, avisosPuerta } = crear({ SOL_PORTAL: "playwright", NODE_ENV: "development", SOL_RUCS_PERMITIDOS: "20999999991" });
    expect(a.solPortal).toBeInstanceOf(SolPortalLimitado);
    expect(a.solAuth).toBeInstanceOf(SolAuthLimitada);
    expect(h.portales).toHaveLength(1);
    expect(h.portales[0]!.pool).toBe((a as { pool?: unknown }).pool);
    expect(avisosPuerta).toEqual([]);
    expect(h.lanzar).not.toHaveBeenCalled();
  });

  it("un valor inválido de SOL_PUERTA_BUZON fuera de producción no cuenta: ni cambia el portal ni avisa", () => {
    const { a, avisosPuerta } = crear({ SOL_PORTAL: "playwright", SOL_PUERTA_BUZON: CANARIO });
    expect(a.solPortal).toBeInstanceOf(Espia());
    expect(avisosPuerta).toEqual([]);
  });
});

describe("046 · CA-1 · producción con playwright y la puerta", () => {
  it.each(["2026-12-09", "2027-01-31", "2028-02-29"])("SOL_PUERTA_BUZON=%s: el buzón es PlaywrightSolPortal, sin aviso de puerta", (fecha) => {
    const { a, avisosPuerta } = crear({ ...PROD, SOL_PUERTA_BUZON: fecha });
    expect(a.solPortal).toBeInstanceOf(Espia());
    expect(h.portales[0]!.pool).toBe((a as { pool?: unknown }).pool);
    expect(a.solAuth).toBeInstanceOf(sol.PlaywrightSolAuth!);
    expect(avisosPuerta).toEqual([]);
  });

  it.each([
    ["ausente", undefined],
    ["vacía", ""],
    ["solo espacios", "   "],
    ["no es una fecha", CANARIO],
    ["mes imposible", "2026-13-01"],
    ["día imposible", "2026-02-30"],
    ["29 de febrero sin año bisiesto", "2027-02-29"],
    ["con hora", "2026-12-09T00:00:00Z"],
    ["otro orden", "09-12-2026"],
    ["un valor cualquiera de activación", "1"],
  ])("SOL_PUERTA_BUZON %s: el buzón queda no_disponible, SolAuth real sigue, el arranque no falla y el aviso nombra la variable sin su valor", async (_n, valor) => {
    const env = { ...PROD, ...(valor === undefined ? {} : { SOL_PUERTA_BUZON: valor }) };
    const { a, avisos, avisosPuerta } = crear(env);
    // portal: 075 (P-2) solo los autorizados llegan al real; sin lanzar Chromium
    expect(a.solPortal).toBeInstanceOf(sol.SolPortalSoloAutorizados!);
    expect(a.solPortal).not.toBeInstanceOf(Espia());
    expect(h.portales).toHaveLength(1);
    // SolAuth real
    expect(a.solAuth).toBeInstanceOf(sol.PlaywrightSolAuth!);
    expect((a as { pool?: unknown }).pool).toBeDefined();
    // aviso: uno, nombra la variable y no imprime valores
    expect(avisosPuerta).toHaveLength(1);
    for (const m of avisos) expect(m).not.toContain(CANARIO);
    // el valor recibido (si es largo, para no chocar con otras palabras del aviso) tampoco se imprime en el aviso de la puerta
    if (valor !== undefined && valor.trim().length > 4) expect(avisosPuerta[0]).not.toContain(valor.trim());
    // el buzón rechaza no_disponible, sin la credencial en el error y sin lanzar Chromium
    for (const llamar of [
      () => a.solPortal.listarMensajes(cred, { cursor: null, limite: 10 }),
      () => a.solPortal.obtenerMensaje(cred, "123", { maxBytesAdjunto: 1, maxBytesMensaje: 1 }),
    ]) {
      const error = await llamar().then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(ErrorPortal);
      expect(error).toMatchObject({ detalle: "no_disponible" });
      const e = error as Error;
      const texto = `${e.message}\n${e.stack ?? ""}\n${JSON.stringify(e)}`;
      for (const secreto of [CLAVE_CANARIO, cred.usuarioSol, cred.ruc]) expect(texto).not.toContain(secreto);
    }
    expect(h.lanzar).not.toHaveBeenCalled();
  });

  it("sin la puerta no hay error de arranque: crearAdaptadores no lanza", () => {
    expect(() => crear({ ...PROD })).not.toThrow();
  });

  it("la puerta no toca la guarda de 009: sin PERMITIR_ADAPTADORES_MOCK sigue fallando por RUC_CLIENT y XML_PROVIDER, no por la puerta ni por SOL_PORTAL", () => {
    const sinPermiso = { ...PROD, PERMITIR_ADAPTADORES_MOCK: undefined };
    let error: unknown;
    try {
      crear(sinPermiso);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(Error);
    const m = (error as Error).message;
    expect(m).toContain("RUC_CLIENT");
    expect(m).not.toContain("SOL_PUERTA_BUZON");
    expect(m).not.toContain("SOL_PORTAL");
  });
});

describe("046 · CA-1 · mock sigue por omisión y la puerta no lo toca", () => {
  it.each([{}, { SOL_PORTAL: "mock" }])("%j: MockSolPortal, sin pool ni aviso de puerta", (extra) => {
    const { a, avisosPuerta } = crear({ ...extra, SOL_PUERTA_BUZON: "2026-12-09" });
    expect(a.solPortal).toBeInstanceOf(MockSolPortal);
    expect(h.portales).toHaveLength(0);
    expect((a as { pool?: unknown }).pool).toBeUndefined();
    expect(avisosPuerta).toEqual([]);
  });

  it("producción con SOL_PORTAL=mock: sigue siendo MockSolPortal y no avisa de la puerta", () => {
    const { a, avisosPuerta } = crear({ ...PROD, SOL_PORTAL: "mock" });
    expect(a.solPortal).toBeInstanceOf(MockSolPortal);
    expect(avisosPuerta).toEqual([]);
  });
});
