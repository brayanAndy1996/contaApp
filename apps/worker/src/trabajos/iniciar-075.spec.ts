// Spec 075 · T4 (rojo): cableado de `iniciarTrabajos` (plan 075, D-3, D-4): `sol.buzon.abrir` recibe `soloLeidos` según `SOL_PORTAL`
// y `sol.buzon.revisar` recibe `storage` y `logger` para las aperturas. Mismo esquema de dobles que `iniciar-046.spec.ts`.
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
  abrir: null as null | Record<string, unknown>,
  revisar: null as null | Record<string, unknown>,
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

vi.mock("./procesadores/abrir-mensaje.js", () => ({
  abrirMensaje: (d: Record<string, unknown>) => {
    h.abrir = d;
    return async () => ({});
  },
}));
vi.mock("./procesadores/revisar-buzon.js", () => ({
  revisarBuzon: (d: Record<string, unknown>) => {
    h.revisar = d;
    return async () => ({});
  },
}));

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
  h.abrir = null;
  h.revisar = null;
  h.crearWorkers.mockImplementation(() => ({
    cerrar: vi.fn(async () => undefined),
    ajustarConcurrencia: vi.fn(),
  }));
  h.ejecutor.esperar.mockResolvedValue(true);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("075 · cableado de los procesadores del buzón", () => {
  it.each([
    ["playwright", "playwright", true],
    ["mock", "mock", false],
    ["ausente", undefined, false],
  ])(
    "SOL_PORTAL %s: abrirMensaje recibe soloLeidos según el portal",
    async (_n, portal, esperado) => {
      vi.stubEnv("SOL_PORTAL", portal);
      vi.stubEnv("DISPLAY", ":99");
      const en = await iniciarTrabajos(deps().d);
      expect(h.abrir).toMatchObject({ soloLeidos: esperado });
      await en.detener();
    },
  );

  it("revisarBuzon recibe el storage y el logger del proceso", async () => {
    const storage = {};
    const { d } = deps({ storage });
    const en = await iniciarTrabajos(d);
    expect(h.revisar!.storage).toBe(storage);
    expect(h.revisar!.logger).toBe(d.logger);
    await en.detener();
  });
});
