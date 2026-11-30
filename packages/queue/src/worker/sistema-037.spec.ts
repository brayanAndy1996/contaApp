import { beforeEach, describe, expect, it, vi } from "vitest";

// Doble de bullmq con `upsertJobScheduler` (sin Redis): guarda un repetible por id, como BullMQ.
const falso = vi.hoisted(() => ({
  colas: [] as {
    nombre: string;
    llamadas: unknown[][];
    repetibles: Map<string, unknown[]>;
    agregados: unknown[][];
  }[],
}));

vi.mock("bullmq", () => ({
  Queue: class {
    llamadas: unknown[][] = [];
    repetibles = new Map<string, unknown[]>();
    agregados: unknown[][] = [];
    constructor(public nombre: string) {
      falso.colas.push(this);
    }
    async add(...a: unknown[]) {
      this.agregados.push(a);
    }
    async upsertJobScheduler(...a: unknown[]) {
      this.llamadas.push(a);
      this.repetibles.set(a[0] as string, a);
    }
    async close() {}
  },
  Worker: class {
    async close() {}
    on() {
      return this;
    }
  },
}));

import { COLA_SISTEMA, crearColaSistema, payloadSistemaSchema, procesarJobSistema } from "./index.js";

// Spec 037 · T1 (rojo). Trabajo de sistema `cliente.purgar` (plan 037, Contratos: Cola; D-3; CA-5, CA-8). Contrato fijado por estas pruebas
// (packages/queue/src/worker/index.ts), igual que `auth.purgar` de 003:
//  - payloadSistemaSchema acepta `{tipo: "cliente.purgar"}` ESTRICTO (sin `job_registro`); cualquier clave extra se rechaza (el job no lleva tenant,
//    cliente ni RUC: el worker descubre qué purgar en la BD) y los tipos previos (`kek.rotar`, `auth.purgar`, `buzon.programar`, `correo.programar`)
//    siguen igual.
//  - ColaSistema.programarPurgaClientes() = `upsertJobScheduler("cliente.purgar", {pattern: "10 4 * * *", tz: "America/Lima"}, {name: "cliente.purgar",
//    data: {tipo: "cliente.purgar"}, opts})` sobre la cola `programados`: id fijo, así que N workers que lo registran dejan UN repetible, distinto
//    del de `auth.purgar` (03:30).
const conexion = { host: "localhost", port: 6379 };

// `programarPurgaClientes` aún no existe en ColaSistema (lo agrega T7): se pide por nombre para que el archivo compile y la prueba falle con «no es una función».
type ColaConPurgaClientes = { programarPurgaClientes: () => Promise<void>; encolar: (d: never) => Promise<void>; cerrar: () => Promise<void> };
const nueva = (o: Parameters<typeof crearColaSistema>[0]): ColaConPurgaClientes => crearColaSistema(o) as unknown as ColaConPurgaClientes;

beforeEach(() => {
  falso.colas = [];
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("payloadSistemaSchema: cliente.purgar", () => {
  it("acepta {tipo: cliente.purgar} y lo devuelve igual", () => {
    const r = payloadSistemaSchema.safeParse({ tipo: "cliente.purgar" });
    expect(r.success).toBe(true);
    expect(r.data).toEqual({ tipo: "cliente.purgar" });
  });

  it.each([
    ["tenantId", { tenantId: "x" }],
    ["clienteId", { clienteId: "x" }],
    ["ruc", { ruc: "20100070970" }],
    ["estudios", { estudios: ["x"] }],
    ["dia", { dia: "2026-12-06" }],
    ["desde", { desde: "k1" }],
    ["job_registro", { job_registro: "x" }],
    ["constructor", { constructor: 1 }],
  ])("rechaza la clave extra %s", (_c, extra) => {
    expect(payloadSistemaSchema.safeParse({ tipo: "cliente.purgar", ...extra }).success).toBe(false);
  });

  it.each(["cliente.purgado", "Cliente.purgar", "cliente.purgar ", "cliente", "clientes.purgar", "cliente.eliminar", "", null, 1, undefined])(
    "rechaza el tipo %j",
    (tipo) => {
      expect(payloadSistemaSchema.safeParse({ tipo }).success).toBe(false);
    },
  );

  it("los tipos de sistema previos siguen aceptados", () => {
    expect(payloadSistemaSchema.safeParse({ tipo: "auth.purgar" }).success).toBe(true);
    expect(payloadSistemaSchema.safeParse({ tipo: "buzon.programar" }).success).toBe(true);
    expect(payloadSistemaSchema.safeParse({ tipo: "correo.programar" }).success).toBe(true);
    expect(payloadSistemaSchema.safeParse({ tipo: "kek.rotar", desde: "kek-2025" }).success).toBe(true);
  });
});

describe("ColaSistema.programarPurgaClientes", () => {
  it("llama a upsertJobScheduler con id fijo, patrón diario 04:10 de Lima y la plantilla del tick", async () => {
    const c = nueva({ conexion, prefijo: "p:" });
    expect(typeof c.programarPurgaClientes).toBe("function");
    await c.programarPurgaClientes();
    const q = falso.colas.find((x) => x.nombre === COLA_SISTEMA)!;
    expect(q).toBeDefined();
    expect(q.llamadas).toHaveLength(1);
    const [id, repeticion, plantilla] = q.llamadas[0] as [string, Record<string, unknown>, Record<string, unknown>];
    expect(id).toBe("cliente.purgar");
    expect(repeticion).toEqual({ pattern: "10 4 * * *", tz: "America/Lima" });
    expect(plantilla).toMatchObject({ name: "cliente.purgar", data: { tipo: "cliente.purgar" } });
    expect(plantilla.data).toEqual({ tipo: "cliente.purgar" });
    await c.cerrar();
  });

  it("la cola es `programados`", async () => {
    const c = nueva({ conexion });
    await c.programarPurgaClientes();
    expect(falso.colas.map((q) => q.nombre)).toEqual([COLA_SISTEMA]);
    expect(COLA_SISTEMA).toBe("programados");
  });

  it("es idempotente: dos workers y una repetición dejan el mismo id", async () => {
    const a = nueva({ conexion });
    const b = nueva({ conexion });
    await a.programarPurgaClientes();
    await b.programarPurgaClientes();
    await a.programarPurgaClientes();
    const ids = falso.colas.flatMap((q) => q.llamadas.map((l) => l[0]));
    expect(new Set(ids)).toEqual(new Set(["cliente.purgar"]));
    expect(ids).toHaveLength(3);
    for (const q of falso.colas) expect(q.repetibles.size).toBeLessThanOrEqual(1);
    await a.cerrar();
    await b.cerrar();
  });

  it("el repetible no lleva secretos, tenant, usuario, cliente, RUC ni correo en la plantilla", async () => {
    const c = nueva({ conexion });
    await c.programarPurgaClientes();
    const llamada = JSON.stringify(falso.colas[0]!.llamadas[0]);
    for (const prohibido of ["tenant", "usuario", "estudio", "ruc", "clave", "token", "@", "job_registro"]) {
      expect(llamada.toLowerCase()).not.toContain(prohibido);
    }
  });

  it("no toca el repetible de auth.purgar (03:30) ni los de buzon.programar y correo.programar", async () => {
    const c = nueva({ conexion });
    await c.programarPurgaClientes();
    const ids = falso.colas[0]!.llamadas.map((l) => l[0]);
    for (const otro of ["auth.purgar", "buzon.programar", "correo.programar"]) expect(ids).not.toContain(otro);
  });

  it("programarPurga, programarBuzon y programarCorreo siguen igual", async () => {
    const c = nueva({ conexion }) as unknown as Record<string, () => Promise<void>>;
    await c.programarPurga!();
    await c.programarBuzon!();
    await c.programarCorreo!();
    const llamadas = falso.colas[0]!.llamadas as [string, Record<string, unknown>][];
    expect(llamadas[0]![0]).toBe("auth.purgar");
    expect(llamadas[0]![1]).toMatchObject({ pattern: "30 3 * * *", tz: "America/Lima" });
    expect(llamadas[1]![0]).toBe("buzon.programar");
    expect(llamadas[1]![1]).toEqual({ every: 60_000 });
    expect(llamadas[2]![0]).toBe("correo.programar");
    expect(llamadas[2]![1]).toEqual({ every: 60_000 });
  });
});

describe("ColaSistema.encolar y procesarJobSistema con cliente.purgar", () => {
  it("encolar acepta {tipo: cliente.purgar} y lo agrega con el tipo como nombre", async () => {
    const c = nueva({ conexion });
    await c.encolar({ tipo: "cliente.purgar" } as never);
    expect(falso.colas[0]!.agregados[0]).toMatchObject(["cliente.purgar", { tipo: "cliente.purgar" }, expect.anything()]);
  });

  it("encolar rechaza claves de más sin tocar Redis", async () => {
    const c = nueva({ conexion });
    await expect(c.encolar({ tipo: "cliente.purgar", clienteId: "x" } as never)).rejects.toThrow();
    expect(falso.colas.every((q) => q.agregados.length === 0)).toBe(true);
  });

  it("procesarJobSistema entrega el payload válido al procesador", async () => {
    const procesar = vi.fn(async () => undefined);
    await procesarJobSistema({ data: { tipo: "cliente.purgar" } }, procesar);
    expect(procesar).toHaveBeenCalledTimes(1);
    expect(procesar).toHaveBeenCalledWith({ tipo: "cliente.purgar" });
  });

  it("un job cliente.purgar con claves extra o forjado se descarta sin efectos", async () => {
    const procesar = vi.fn(async () => undefined);
    await procesarJobSistema({ data: { tipo: "cliente.purgar", clienteId: "x" } }, procesar);
    await procesarJobSistema({ data: { tipo: "cliente.purgar", tenantId: "k" } }, procesar);
    expect(procesar).not.toHaveBeenCalled();
  });
});
