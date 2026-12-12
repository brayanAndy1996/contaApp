// Spec 046 · T4 (rojo). O-2 de 045 (CA-13): `iniciarTrabajos` falla al arrancar, ANTES de crear workers, programar repetibles o tocar BullMQ, si este
// proceso consume la cola `sol` con `SOL_PORTAL=playwright` y `SOL_NAVEGADOR` con ventana (por omisión) y no hay pantalla (`DISPLAY` ausente o vacío):
// Chromium con ventana no arranca sin ella y cada verificación terminaría en `ErrorTransitorioSol` con reintentos. El error es
// `ConfiguracionAdaptadoresError` con `variable === "DISPLAY"`, nombra la variable y nunca imprime valores. No aplica con `sin_ventana`, con
// `mock`, ni cuando `WORKER_COLAS` deja fuera `sol` (ese proceso no abre navegador). Mismo esquema de dobles que `iniciar-045.spec.ts`.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const COLAS_CONFIG = ["sire", "sol", "xml", "archivos"] as const;

const h = vi.hoisted(() => ({
  config: new Map<string, { concurrenciaGlobal: number }>(),
  crearWorkers: vi.fn(),
  sistema: {
    encolar: vi.fn(),
    programarPurga: vi.fn(async () => undefined),
    programarBuzon: vi.fn(async () => undefined),
    programarCorreo: vi.fn(async () => undefined),
    programarPurgaClientes: vi.fn(async () => undefined),
    cerrar: vi.fn(async () => undefined),
  },
  workerSistema: { cerrar: vi.fn(async () => undefined) },
  colas: {
    agregarACola: vi.fn(async () => undefined),
    cerrar: vi.fn(async () => undefined),
  },
  ejecutor: {
    deps: null as null | Record<string, unknown>,
    ejecutar: vi.fn(async () => undefined),
    esperar: vi.fn(async () => true),
    soltarEnCurso: vi.fn(async () => undefined),
    abandonar: vi.fn(),
  },
  cruzar: { deps: null as null | { solEmitidos: unknown } },
}));

vi.mock("@contapp/queue/worker", () => ({
  crearColas: () => h.colas,
  crearWorkers: (o: unknown) => h.crearWorkers(o),
  crearColaSistema: () => h.sistema,
  crearWorkerSistema: () => ({ cerrar: h.workerSistema.cerrar }),
}));
vi.mock("@contapp/queue", async (original) => ({
  ...(await original<typeof import("@contapp/queue")>()),
  Despachador: class {
    async ciclo() {}
  },
  Reconciliador: class {
    async ciclo() {}
  },
  CacheConfig: class {
    async obtener() {
      return h.config;
    }
  },
}));
vi.mock("@contapp/db", async (original) => ({
  ...(await original<typeof import("@contapp/db")>()),
  leerConfig: vi.fn(async () => h.config),
}));
vi.mock("./ejecutor.js", () => ({
  Ejecutor: class {
    constructor(d: Record<string, unknown>) {
      h.ejecutor.deps = d;
    }
    ejecutar = h.ejecutor.ejecutar;
    esperar = h.ejecutor.esperar;
    soltarEnCurso = h.ejecutor.soltarEnCurso;
    abandonar = h.ejecutor.abandonar;
  },
}));
vi.mock("./token-sire/cache-token.js", () => ({ CacheTokenSire: class {} }));
vi.mock("../credenciales/descifrar-credencial.js", () => ({
  crearServicioCredenciales: () => ({ descifrarCredencial: vi.fn() }),
}));
vi.mock("./procesadores/cruzar-emitidos.js", () => ({
  cruzarEmitidosSol: (d: { solEmitidos: unknown }) => {
    h.cruzar.deps = d;
    return async () => ({});
  },
}));

import { ConfiguracionAdaptadoresError } from "../adaptadores/adaptadores.module.js";
import { iniciarTrabajos, type DepsTrabajos } from "./iniciar.js";
import type { EventoLog } from "./registro.js";

const kek = { activa: { kekId: "k2" }, anterior: vi.fn() };

function deps(extra: Record<string, unknown> = {}) {
  const logs: EventoLog[] = [];
  const logger = {
    debug: (e: EventoLog) => logs.push(e),
    info: (e: EventoLog) => logs.push(e),
    warn: (e: EventoLog) => logs.push(e),
    error: (e: EventoLog) => logs.push(e),
  };
  const db = {
    withTenant: vi.fn(),
    withSistema: async (fn: (tx: unknown) => unknown) => fn({ query: vi.fn() }),
  };
  const d = {
    db,
    redis: {},
    conexionBull: { host: "h" },
    logger,
    kek,
    intervalos: { despachadorMs: 5, reconciliadorMs: 5, latidoMs: 5 },
    ...extra,
  } as unknown as DepsTrabajos;
  return { d, logs };
}

/** Las colas con las que se pidió crear los workers (nombre y concurrencia), en el orden recibido. */
function colasConsumidas(): Array<{ cola: string; concurrencia: number }> {
  expect(h.crearWorkers).toHaveBeenCalledTimes(1);
  return (h.crearWorkers.mock.calls[0]![0] as { colas: never }).colas;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("BUZON_PROGRAMADOR", "on");
  vi.stubEnv("CORREO_PROGRAMADOR", "on");
  // Un entorno limpio de las variables de la spec: un `.env` local no debe cambiar el resultado.
  vi.stubEnv("WORKER_COLAS", undefined);
  vi.stubEnv("SOL_PORTAL", undefined);
  vi.stubEnv("SOL_NAVEGADOR", undefined);
  vi.stubEnv("DISPLAY", undefined);
  h.config = new Map(
    COLAS_CONFIG.map((c, i) => [c, { concurrenciaGlobal: i + 1 }]),
  );
  h.cruzar.deps = null;
  h.crearWorkers.mockImplementation(() => ({
    cerrar: vi.fn(async () => undefined),
    ajustarConcurrencia: vi.fn(),
  }));
  h.ejecutor.esperar.mockResolvedValue(true);
});

afterEach(() => {
  vi.unstubAllEnvs();
});


const sinPantalla = () => {
  vi.stubEnv("SOL_PORTAL", "playwright");
  vi.stubEnv("DISPLAY", undefined);
};

describe("046 · O-2 · DISPLAY al arrancar el worker de `sol`", () => {
  it.each([
    ["DISPLAY ausente", undefined],
    ["DISPLAY vacío", ""],
    ["DISPLAY solo espacios", "   "],
  ])("playwright con ventana, cola `sol` consumida y %s: error de arranque que nombra DISPLAY, antes de crear nada", async (_n, valor) => {
    sinPantalla();
    vi.stubEnv("DISPLAY", valor);
    const error = await iniciarTrabajos(deps().d).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ConfiguracionAdaptadoresError);
    expect((error as ConfiguracionAdaptadoresError).variable).toBe("DISPLAY");
    expect((error as Error).message).toContain("DISPLAY");
    expect(h.crearWorkers).not.toHaveBeenCalled();
    expect(h.sistema.programarBuzon).not.toHaveBeenCalled();
    expect(h.sistema.programarPurga).not.toHaveBeenCalled();
  });

  it("WORKER_COLAS=sol (explícito) también lo exige", async () => {
    sinPantalla();
    vi.stubEnv("WORKER_COLAS", "sol");
    const error = await iniciarTrabajos(deps().d).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ConfiguracionAdaptadoresError);
    expect((error as ConfiguracionAdaptadoresError).variable).toBe("DISPLAY");
    expect(h.crearWorkers).not.toHaveBeenCalled();
  });

  it("con DISPLAY definido arranca y el aviso nunca imprime su valor", async () => {
    vi.stubEnv("SOL_PORTAL", "playwright");
    vi.stubEnv("DISPLAY", ":99-valor-canario");
    const { d, logs } = deps();
    const en = await iniciarTrabajos(d);
    expect(colasConsumidas().map((c) => c.cola)).toContain("sol");
    expect(JSON.stringify(logs)).not.toContain("valor-canario");
    await en.detener();
  });

  it.each([
    ["SOL_NAVEGADOR=sin_ventana (headless no necesita pantalla)", { SOL_NAVEGADOR: "sin_ventana" }],
    ["WORKER_COLAS=sire,xml (este proceso no consume `sol`)", { WORKER_COLAS: "sire,xml" }],
    ["WORKER_COLAS=archivos", { WORKER_COLAS: "archivos" }],
  ])("sin DISPLAY pero con %s: arranca", async (_n, entorno) => {
    sinPantalla();
    for (const [k, v] of Object.entries(entorno)) vi.stubEnv(k, v);
    const en = await iniciarTrabajos(deps().d);
    expect(h.crearWorkers).toHaveBeenCalledTimes(1);
    await en.detener();
  });

  it.each([
    ["SOL_PORTAL ausente", undefined],
    ["SOL_PORTAL=mock", "mock"],
  ])("sin DISPLAY y con %s: arranca (el mock no abre navegador)", async (_n, valor) => {
    vi.stubEnv("SOL_PORTAL", valor);
    vi.stubEnv("DISPLAY", undefined);
    const en = await iniciarTrabajos(deps().d);
    expect(h.crearWorkers).toHaveBeenCalledTimes(1);
    await en.detener();
  });

  it("SOL_NAVEGADOR inválido sigue fallando nombrando SOL_NAVEGADOR (no se confunde con la falta de pantalla)", async () => {
    sinPantalla();
    vi.stubEnv("SOL_NAVEGADOR", "valor-raro-xyz");
    const error = await iniciarTrabajos(deps().d).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ConfiguracionAdaptadoresError);
    expect((error as ConfiguracionAdaptadoresError).variable).toBe("SOL_NAVEGADOR");
    expect((error as Error).message).not.toContain("valor-raro-xyz");
  });
});
