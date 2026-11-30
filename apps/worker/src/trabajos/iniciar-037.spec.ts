// Spec 037 · T4 (rojo). Cableado de `cliente.purgar` en `iniciarTrabajos` (D-3, D-4, D-8; plan 037, Contratos: Cola y Worker):
//  - al iniciar se programa el repetible diario con `ColaSistema.programarPurgaClientes()` (una vez, siempre: no depende de BUZON_PROGRAMADOR
//    ni de CORREO_PROGRAMADOR);
//  - el trabajo de sistema `{ tipo: "cliente.purgar" }` llama `purgarClientes({ db, storage, notificador, logger })` y NO los de `auth.purgar` ni
//    `kek.rotar`; `deps.storagePurga` (inyectable) o, si falta, `crearStoragePurga(process.env)` creado la primera vez que se usa (un worker que
//    no purga no exige configurar el storage); `notificador` es el mismo del ejecutor (`deps.notificador`);
//  - un fallo del procesador se registra como `trabajo_sistema_fallo` con `trabajo: "cliente.purgar"` y solo el `codigo`, sin lanzar.
// Mismo esquema de dobles que `iniciar.spec.ts` (BullMQ, despachador, reconciliador, ejecutor y caché de token son dobles).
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

describe("iniciarTrabajos · cliente.purgar (spec 037)", () => {
  it("programa el repetible diario una vez al iniciar", async () => {
    const { d } = deps();
    const en = await iniciarTrabajos(d);
    expect(h.sistema.programarPurgaClientes).toHaveBeenCalledTimes(1);
    await en.detener();
  });

  it("lo programa aunque el programador del buzón y el ciclo de correo estén apagados", async () => {
    vi.stubEnv("BUZON_PROGRAMADOR", "off");
    vi.stubEnv("CORREO_PROGRAMADOR", "off");
    const en = await iniciarTrabajos(deps().d);
    expect(h.sistema.programarBuzon).not.toHaveBeenCalled();
    expect(h.sistema.programarCorreo).not.toHaveBeenCalled();
    expect(h.sistema.programarPurgaClientes).toHaveBeenCalledTimes(1);
    await en.detener();
  });

  it("`cliente.purgar` llama a purgarClientes con la BD, el storage inyectado, el logger y el notificador del ejecutor; no toca auth.purgar ni kek.rotar", async () => {
    const storagePurga = { eliminarPrefijo: vi.fn(async () => 0) };
    const notificador = { avisar: vi.fn(async () => undefined) };
    const { d, db, logger } = deps({ storagePurga, notificador });
    const en = await iniciarTrabajos(d);

    await h.workerSistema.procesar!({ tipo: "cliente.purgar" });

    expect(h.purgarClientes).toHaveBeenCalledTimes(1);
    const o = h.purgarClientes.mock.calls[0]![0]!;
    expect(o.db).toBe(db);
    expect(o.storage).toBe(storagePurga);
    expect(o.notificador).toBe(notificador);
    expect(o.logger).toBe(logger);
    expect(h.ejecutor.deps!.notificador).toBe(notificador);
    expect(h.authPurgar).not.toHaveBeenCalled();
    expect(h.kekRotar).not.toHaveBeenCalled();
    expect(h.crearStoragePurga).not.toHaveBeenCalled();
    await en.detener();
  });

  it("`auth.purgar` y `kek.rotar` siguen sin llamar a purgarClientes", async () => {
    const kek = { activa: { kekId: "k2" }, anterior: () => ({ kekId: "k1" }) } as never;
    const en = await iniciarTrabajos(deps({ kek }).d);
    await h.workerSistema.procesar!({ tipo: "auth.purgar" });
    await h.workerSistema.procesar!({ tipo: "kek.rotar", desde: "k1" });
    expect(h.purgarClientes).not.toHaveBeenCalled();
    expect(h.authPurgar).toHaveBeenCalledTimes(1);
    expect(h.kekRotar).toHaveBeenCalledTimes(1);
    await en.detener();
  });

  it("sin `storagePurga` inyectado el de STORAGE se crea la primera vez que se usa, una sola vez, y no al iniciar", async () => {
    const real = { eliminarPrefijo: vi.fn(async () => 3) };
    h.crearStoragePurga.mockReturnValue(real);
    const en = await iniciarTrabajos(deps().d);
    expect(h.crearStoragePurga, "un worker que no purga no exige configurar el storage").not.toHaveBeenCalled();

    await h.workerSistema.procesar!({ tipo: "cliente.purgar" });
    const { storage } = h.purgarClientes.mock.calls[0]![0] as {
      storage: { eliminarPrefijo: (p: string) => Promise<number> };
    };
    expect(h.crearStoragePurga, "pasarlo no lo crea").not.toHaveBeenCalled();

    const prefijo = "xml/0190a000-0000-7000-8000-0000000000e1/0190a000-0000-7000-8000-0000000000c1/";
    await expect(storage.eliminarPrefijo(prefijo)).resolves.toBe(3);
    await expect(storage.eliminarPrefijo(prefijo)).resolves.toBe(3);
    expect(h.crearStoragePurga).toHaveBeenCalledTimes(1);
    expect(h.crearStoragePurga).toHaveBeenCalledWith(process.env);
    expect(real.eliminarPrefijo).toHaveBeenCalledTimes(2);
    expect(real.eliminarPrefijo).toHaveBeenCalledWith(prefijo);
    await en.detener();
  });

  it("si purgarClientes falla se registra `trabajo_sistema_fallo` con el trabajo y solo el código, sin lanzar ni filtrar el mensaje", async () => {
    const { d, logs } = deps();
    const en = await iniciarTrabajos(d);
    h.purgarClientes.mockRejectedValueOnce(
      Object.assign(new Error("CANARIO-mensaje 20100070970"), { codigo: "estudios_no_disponibles" }),
    );
    await expect(h.workerSistema.procesar!({ tipo: "cliente.purgar" })).resolves.toBeUndefined();
    h.purgarClientes.mockRejectedValueOnce(new Error("CANARIO-sin-codigo"));
    await h.workerSistema.procesar!({ tipo: "cliente.purgar" });

    const fallos = logs.filter((l) => l.evento === "trabajo_sistema_fallo");
    expect(fallos.map((l) => [l.trabajo, l.codigo])).toEqual([
      ["cliente.purgar", "estudios_no_disponibles"],
      ["cliente.purgar", "desconocido"],
    ]);
    expect(JSON.stringify(logs)).not.toContain("CANARIO");
    await en.detener();
  });
});
