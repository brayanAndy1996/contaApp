// Spec 045 · T4 (rojo). Cableado de `iniciarTrabajos` (plan 045, Archivos: `iniciar.ts`; Contratos: `WORKER_COLAS`):
//  CA-9 · `WORKER_COLAS` filtra las colas de `config_sistema` que consume ESTE proceso (un `Worker` de BullMQ por cola elegida):
//    - ausente = todas las de `config_sistema`;
//    - `sire,xml` = solo esas: no se crea el worker de `sol` (no consume ni abre navegador por ahí);
//    - ESTRICTO (decisión de T4): se recortan los espacios alrededor de cada nombre; los nombres son los de `config_sistema` en minúscula y se
//      comparan exactos (`SIRE` no es `sire`); un duplicado se colapsa (un solo worker por cola); la lista vacía, el valor en blanco y un
//      elemento vacío (`sire,,xml`, `sire,`, `,`) son error. Cualquier nombre que no esté en `config_sistema` es error.
//    - el error es `ConfiguracionAdaptadoresError` con `variable === "WORKER_COLAS"`, su mensaje nombra la variable y NUNCA imprime el valor
//      recibido, y ocurre ANTES de crear workers, programar repetibles o tocar BullMQ.
//  CA-1 · `SolEmitidos` (035, hoy `MockSolEmitidos` fijo) según `SOL_PORTAL`: ausente/`mock` = mock; `playwright` = adaptador cuyo
//    `listarComprobantesEmitidos` rechaza con `ErrorPortal` `no_disponible`; otro valor = error de arranque que nombra `SOL_PORTAL`;
//    un `solEmitidos` inyectado siempre se respeta.
//  Apagado · `DepsTrabajos.pool?: { cerrar(): Promise<void> }` (el `PoolNavegador` de `Adaptadores.pool`) se cierra en `detener`, DESPUÉS de que
//    terminen los trabajos en curso (usan sus contextos), también si el cierre ordenado agotó su tiempo, y un fallo al cerrarlo no impide el apagado.
// Mismo esquema de dobles que `iniciar-037.spec.ts` (BullMQ, despachador, reconciliador, ejecutor y caché de token son dobles).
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

import {
  ErrorPortal,
  MockSolEmitidos,
  type CredencialSol,
} from "@contapp/sunat";
import { ConfiguracionAdaptadoresError } from "../adaptadores/adaptadores.module.js";
import { iniciarTrabajos, type DepsTrabajos } from "./iniciar.js";
import type { EventoLog } from "./registro.js";

const kek = { activa: { kekId: "k2" }, anterior: vi.fn() };
const cred: CredencialSol = {
  ruc: "20123456789",
  usuarioSol: "USUCANARIO",
  claveSol: "clave-canario-045-no-debe-salir",
};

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

describe("045 · CA-9 · WORKER_COLAS", () => {
  it("ausente: consume todas las colas de config_sistema, cada una con su concurrencia", async () => {
    const en = await iniciarTrabajos(deps().d);
    expect(colasConsumidas()).toEqual([
      { cola: "sire", concurrencia: 1 },
      { cola: "sol", concurrencia: 2 },
      { cola: "xml", concurrencia: 3 },
      { cola: "archivos", concurrencia: 4 },
    ]);
    await en.detener();
  });

  it("sire,xml: solo consume esas; no crea el worker de `sol` ni de `archivos`", async () => {
    vi.stubEnv("WORKER_COLAS", "sire,xml");
    const en = await iniciarTrabajos(deps().d);
    expect(colasConsumidas()).toEqual([
      { cola: "sire", concurrencia: 1 },
      { cola: "xml", concurrencia: 3 },
    ]);
    await en.detener();
  });

  it("sol: solo la cola `sol`", async () => {
    vi.stubEnv("WORKER_COLAS", "sol");
    const en = await iniciarTrabajos(deps().d);
    expect(colasConsumidas()).toEqual([{ cola: "sol", concurrencia: 2 }]);
    await en.detener();
  });

  it("con `sol` fuera de la lista y SOL_PORTAL=playwright, el proceso no consume `sol` ni pide navegador alguno", async () => {
    vi.stubEnv("WORKER_COLAS", "sire,xml");
    vi.stubEnv("SOL_PORTAL", "playwright");
    const lanzar = vi.fn();
    const en = await iniciarTrabajos(deps({ pool: { cerrar: lanzar } }).d);
    expect(colasConsumidas().map((c) => c.cola)).toEqual(["sire", "xml"]);
    expect(lanzar).not.toHaveBeenCalled(); // `cerrar` solo se llama al apagar
    await en.detener();
  });

  it("estricto: se recortan espacios, el orden no importa y un duplicado se colapsa", async () => {
    vi.stubEnv("WORKER_COLAS", "  xml ,sire , xml");
    const en = await iniciarTrabajos(deps().d);
    expect(
      colasConsumidas()
        .map((c) => c.cola)
        .sort(),
    ).toEqual(["sire", "xml"]);
    await en.detener();
  });

  it.each([
    ["nombre desconocido", "sire,foo-secreto"],
    ["una sola cola desconocida", "foo-secreto"],
    ["mayúsculas (los nombres son exactos, en minúscula)", "SIRE,xml"],
    ["primera en mayúscula", "Sire"],
    ["valor vacío", ""],
    ["valor en blanco", "   "],
    ["elemento vacío en medio", "sire,,xml"],
    ["coma final", "sire,"],
    ["solo comas", ","],
  ])(
    "error: %s -> falla al arrancar nombrando WORKER_COLAS, sin el valor y sin haber creado nada",
    async (_motivo, valor) => {
      vi.stubEnv("WORKER_COLAS", valor);
      const error = await iniciarTrabajos(deps().d).then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(ConfiguracionAdaptadoresError);
      const e = error as ConfiguracionAdaptadoresError;
      expect(e.variable).toBe("WORKER_COLAS");
      expect(e.message).toContain("WORKER_COLAS");
      expect(e.message).not.toContain("foo-secreto");
      // Falla antes de tocar BullMQ o programar nada.
      expect(h.crearWorkers).not.toHaveBeenCalled();
      expect(h.sistema.programarPurga).not.toHaveBeenCalled();
      expect(h.sistema.programarPurgaClientes).not.toHaveBeenCalled();
    },
  );

  it("error: un nombre válido en general pero ausente de config_sistema también es desconocido", async () => {
    h.config = new Map([["sire", { concurrenciaGlobal: 1 }]]);
    vi.stubEnv("WORKER_COLAS", "sire,sol");
    await expect(iniciarTrabajos(deps().d)).rejects.toMatchObject({
      variable: "WORKER_COLAS",
    });
    expect(h.crearWorkers).not.toHaveBeenCalled();
  });
});

describe("045 · CA-1 · SolEmitidos según SOL_PORTAL", () => {
  it.each([[undefined], ["mock"]])(
    "SOL_PORTAL=%s: `sol.ventas.cruzar` usa MockSolEmitidos",
    async (valor) => {
      vi.stubEnv("SOL_PORTAL", valor);
      const en = await iniciarTrabajos(deps().d);
      expect(h.cruzar.deps?.solEmitidos).toBeInstanceOf(MockSolEmitidos);
      await en.detener();
    },
  );

  it("SOL_PORTAL=playwright: listarComprobantesEmitidos rechaza con ErrorPortal no_disponible, sin filtrar la credencial", async () => {
    vi.stubEnv("SOL_PORTAL", "playwright");
    vi.stubEnv("DISPLAY", ":99"); // 046 (O-2): con ventana y `sol` consumida, el arranque exige pantalla
    const en = await iniciarTrabajos(deps().d);
    const puerto = h.cruzar.deps!.solEmitidos as {
      listarComprobantesEmitidos(
        c: CredencialSol,
        o: { periodo: string },
      ): Promise<unknown>;
    };
    expect(puerto).not.toBeInstanceOf(MockSolEmitidos);
    const error = await puerto
      .listarComprobantesEmitidos(cred, { periodo: "202401" })
      .then(
        () => undefined,
        (e: unknown) => e,
      );
    expect(error).toBeInstanceOf(ErrorPortal);
    expect(error).toMatchObject({ detalle: "no_disponible" });
    const e = error as Error;
    const texto = `${e.message}\n${e.stack ?? ""}\n${JSON.stringify(e)}`;
    for (const secreto of [cred.claveSol, cred.usuarioSol, cred.ruc])
      expect(texto).not.toContain(secreto);
    await en.detener();
  });

  it("un solEmitidos inyectado se respeta aun con SOL_PORTAL=playwright", async () => {
    vi.stubEnv("SOL_PORTAL", "playwright");
    vi.stubEnv("DISPLAY", ":99"); // 046 (O-2)
    const solEmitidos = { listarComprobantesEmitidos: vi.fn() };
    const en = await iniciarTrabajos(deps({ solEmitidos }).d);
    expect(h.cruzar.deps?.solEmitidos).toBe(solEmitidos);
    await en.detener();
  });

  it("SOL_PORTAL con otro valor: falla al arrancar nombrando SOL_PORTAL y sin el valor", async () => {
    vi.stubEnv("SOL_PORTAL", "chromium-secreto");
    const error = await iniciarTrabajos(deps().d).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ConfiguracionAdaptadoresError);
    expect((error as ConfiguracionAdaptadoresError).variable).toBe("SOL_PORTAL");
    expect((error as Error).message).toContain("SOL_PORTAL");
    expect((error as Error).message).not.toContain("chromium-secreto");
  });
});

describe("045 · apagado · cierre del pool del navegador", () => {
  it("detener cierra el pool una vez, y solo después de que terminen los trabajos en curso", async () => {
    const orden: string[] = [];
    const pool = {
      cerrar: vi.fn(async () => {
        orden.push("pool.cerrar");
      }),
    };
    let terminar!: (v: boolean) => void;
    h.ejecutor.esperar.mockImplementation(
      () =>
        new Promise<boolean>((r) => {
          terminar = (v) => {
            orden.push("ejecutor.esperar");
            r(v);
          };
        }),
    );
    const en = await iniciarTrabajos(deps({ pool }).d);
    const apagado = en.detener();
    await vi.waitFor(() => expect(h.ejecutor.esperar).toHaveBeenCalled());
    // Con un trabajo todavía en curso (usa su contexto) el pool sigue abierto.
    await new Promise((r) => setTimeout(r, 30));
    expect(pool.cerrar).not.toHaveBeenCalled();
    terminar(true);
    await apagado;
    expect(pool.cerrar).toHaveBeenCalledTimes(1);
    expect(orden).toEqual(["ejecutor.esperar", "pool.cerrar"]);
    await en.detener(); // idempotente: no vuelve a cerrar
    expect(pool.cerrar).toHaveBeenCalledTimes(1);
  });

  it("con el tiempo de cierre agotado también se cierra el pool", async () => {
    h.ejecutor.esperar.mockResolvedValue(false);
    const pool = { cerrar: vi.fn(async () => undefined) };
    const en = await iniciarTrabajos(deps({ pool }).d);
    await en.detener({ esperaMs: 10 });
    expect(h.ejecutor.soltarEnCurso).toHaveBeenCalledTimes(1);
    expect(pool.cerrar).toHaveBeenCalledTimes(1);
  });

  it("un fallo al cerrar el pool no impide el apagado ni su registro", async () => {
    const pool = { cerrar: vi.fn(async () => Promise.reject(new Error("navegador colgado"))) };
    const { d, logs } = deps({ pool });
    const en = await iniciarTrabajos(d);
    await expect(en.detener()).resolves.toBeUndefined();
    expect(pool.cerrar).toHaveBeenCalledTimes(1);
    expect(logs.map((l) => l.evento)).toContain("trabajos_detenidos");
    // Lo que informe el log no arrastra el mensaje del navegador (puede traer selectores o valores).
    expect(JSON.stringify(logs)).not.toContain("navegador colgado");
  });

  it("un pool que no cierra a tiempo no deja el apagado colgado", async () => {
    const pool = { cerrar: vi.fn(() => new Promise<void>(() => undefined)) };
    const en = await iniciarTrabajos(deps({ pool }).d);
    const t0 = Date.now();
    await en.detener({ esperaMs: 50 });
    expect(pool.cerrar).toHaveBeenCalledTimes(1);
    expect(Date.now() - t0).toBeLessThan(8_000);
  }, 15_000);

  it("sin pool (mock) el apagado es el de siempre", async () => {
    const { d, logs } = deps();
    const en = await iniciarTrabajos(d);
    await en.detener();
    expect(logs.map((l) => l.evento)).toEqual([
      "trabajos_iniciados",
      "trabajos_detenidos",
    ]);
  });
});
