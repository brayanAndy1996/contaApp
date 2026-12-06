// Spec 045 · T4 (rojo). `TrabajosService` entrega a `iniciarTrabajos` el pool del navegador de los adaptadores (`Adaptadores.pool`) para que lo
// cierre al apagar; con adaptadores mock no hay pool. BD, Redis, llaves e `iniciarTrabajos` son dobles (mismo esquema que `trabajos.module.spec.ts`).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ iniciar: vi.fn() }));
vi.mock("./iniciar.js", () => ({
  iniciarTrabajos: async (d: unknown) => {
    h.iniciar(d);
    return { detener: vi.fn(async () => undefined), abortar: vi.fn() };
  },
}));
vi.mock("@contapp/db", async (original) => ({
  ...(await original<typeof import("@contapp/db")>()),
  createDb: () => ({ close: vi.fn(async () => undefined) }),
}));
vi.mock("ioredis", () => ({ Redis: class { disconnect = vi.fn(); } }));
vi.mock("@contapp/crypto/descifrado", () => ({
  crearKeyUnwrapper: () => ({ kekId: "k2" }),
  crearKeyUnwrapperAnterior: vi.fn(),
}));

import { crearAdaptadores, type Adaptadores } from "../adaptadores/adaptadores.module.js";
import { TrabajosService } from "./trabajos.module.js";

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("REDIS_URL", "redis://localhost:6379/3");
});
afterEach(() => vi.unstubAllEnvs());

describe("045 · TrabajosService y el pool del navegador", () => {
  it("pasa `pool` de los adaptadores a iniciarTrabajos", async () => {
    const pool = { cerrar: vi.fn(async () => undefined) };
    const base = crearAdaptadores({}, { warn: vi.fn() });
    const adaptadores = { ...base, pool } as Adaptadores;
    const s = new TrabajosService(adaptadores);
    await s.onApplicationBootstrap();
    expect(h.iniciar).toHaveBeenCalledWith(expect.objectContaining({ pool }));
  });

  it("con adaptadores mock no hay pool", async () => {
    const s = new TrabajosService(crearAdaptadores({}, { warn: vi.fn() }));
    await s.onApplicationBootstrap();
    const deps = h.iniciar.mock.calls[0]![0] as { pool?: unknown };
    expect(deps.pool).toBeUndefined();
  });
});
