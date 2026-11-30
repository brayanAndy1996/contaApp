// Spec 037 · T16 (H-4 de la ronda 1). La purga de `cliente.purgar` va sobre el MISMO storage con el que escribe el worker: con
// `deps.storage` inyectado (así lo arma `TrabajosModule`) y sin `deps.storagePurga`, purga sobre ese; si no implementa `eliminarPrefijo`
// falla cerrada (`storage_sin_purga`) y nunca crea otro con `crearStoragePurga`. Mismo esquema de dobles que `iniciar-037.spec.ts`.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  sistema: {
    encolar: vi.fn(),
    programarPurga: vi.fn(async () => undefined),
    programarBuzon: vi.fn(async () => undefined),
    programarCorreo: vi.fn(async () => undefined),
    programarPurgaClientes: vi.fn(async () => undefined),
    cerrar: vi.fn(async () => undefined),
  },
  workerSistema: {
    procesar: null as null | ((d: unknown) => Promise<void>),
    cerrar: vi.fn(async () => undefined),
  },
  colas: {
    agregarACola: vi.fn(async () => undefined),
    cerrar: vi.fn(async () => undefined),
  },
  ejecutor: {
    deps: null as null | { notificador?: unknown },
    ejecutar: vi.fn(async () => undefined),
    esperar: vi.fn(async () => true),
    soltarEnCurso: vi.fn(async () => undefined),
    abandonar: vi.fn(),
  },
  authPurgar: vi.fn(async () => ({})),
  kekRotar: vi.fn(async () => ({})),
  purgarClientes: vi.fn<(o: Record<string, unknown>) => Promise<object>>(async () => ({})),
  crearStoragePurga: vi.fn(),
}));

vi.mock("@contapp/queue/worker", () => ({
  crearColas: () => h.colas,
  crearWorkers: () => ({ cerrar: vi.fn(async () => undefined), ajustarConcurrencia: vi.fn() }),
  crearColaSistema: () => h.sistema,
  crearWorkerSistema: (o: { procesar: (d: unknown) => Promise<void> }) => {
    h.workerSistema.procesar = o.procesar;
    return { cerrar: h.workerSistema.cerrar };
  },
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
      return new Map([["sire", { concurrenciaGlobal: 4 }]]);
    }
  },
}));
vi.mock("@contapp/db", async (original) => ({
  ...(await original<typeof import("@contapp/db")>()),
  leerConfig: vi.fn(async () => new Map([["sire", { concurrenciaGlobal: 4 }]])),
}));
vi.mock("./ejecutor.js", () => ({
  Ejecutor: class {
    constructor(d: never) {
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
vi.mock("./procesadores/auth-purgar.js", () => ({ authPurgar: h.authPurgar }));
vi.mock("./procesadores/kek-rotar.js", () => ({ kekRotar: h.kekRotar }));
vi.mock("./procesadores/purgar-clientes.js", () => ({ purgarClientes: h.purgarClientes }));
vi.mock("@contapp/storage", async (original) => ({
  ...(await original<typeof import("@contapp/storage")>()),
  crearStoragePurga: (env: unknown) => h.crearStoragePurga(env),
}));

import { iniciarTrabajos, type DepsTrabajos } from "./iniciar.js";
import type { EventoLog } from "./registro.js";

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
    intervalos: { despachadorMs: 5, reconciliadorMs: 5, latidoMs: 5 },
    ...extra,
  } as unknown as DepsTrabajos;
  return { d, db, logger, logs };
}

beforeEach(() => {
  vi.stubEnv("BUZON_PROGRAMADOR", "on");
  vi.stubEnv("CORREO_PROGRAMADOR", "on");
  vi.clearAllMocks();
  h.ejecutor.esperar.mockResolvedValue(true);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("iniciarTrabajos · cliente.purgar sobre el storage que escribe (T16, H-4)", () => {
  it("con `storage` inyectado que implementa eliminarPrefijo, la purga usa ese mismo y no crea otro", async () => {
    const storage = {
      guardar: vi.fn(async () => undefined),
      leer: vi.fn(async () => new Uint8Array()),
      eliminar: vi.fn(async () => undefined),
      eliminarPrefijo: vi.fn(async () => 2),
    };
    const en = await iniciarTrabajos(deps({ storage }).d);
    await h.workerSistema.procesar!({ tipo: "cliente.purgar" });
    const o = h.purgarClientes.mock.calls[0]![0] as { storage: { eliminarPrefijo: (p: string) => Promise<number> } };
    const prefijo = "xml/0190a000-0000-7000-8000-0000000000e1/0190a000-0000-7000-8000-0000000000c1/";
    await expect(o.storage.eliminarPrefijo(prefijo)).resolves.toBe(2);
    expect(storage.eliminarPrefijo).toHaveBeenCalledWith(prefijo);
    expect(h.crearStoragePurga).not.toHaveBeenCalled();
    await en.detener();
  });

  it("con `storage` inyectado sin eliminarPrefijo, la purga falla cerrada con storage_sin_purga y no crea otro", async () => {
    const storage = {
      guardar: vi.fn(async () => undefined),
      leer: vi.fn(async () => new Uint8Array()),
      eliminar: vi.fn(async () => undefined),
    };
    const en = await iniciarTrabajos(deps({ storage }).d);
    await h.workerSistema.procesar!({ tipo: "cliente.purgar" });
    const o = h.purgarClientes.mock.calls[0]![0] as { storage: { eliminarPrefijo: (p: string) => Promise<number> } };
    await expect(o.storage.eliminarPrefijo("xml/x/y/")).rejects.toMatchObject({ codigo: "storage_sin_purga" });
    expect(h.crearStoragePurga).not.toHaveBeenCalled();
    await en.detener();
  });
});
