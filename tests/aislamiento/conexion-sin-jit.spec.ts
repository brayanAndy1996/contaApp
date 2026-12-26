// Las conexiones que abre createDb arrancan con `jit=off`: compilar con JIT costaba segundos por consulta en el listado de compras
// (058, D-3). Va como opción de arranque, así que `RESET ALL` al liberar la conexión vuelve a `off`. No mide tiempos.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDb } from "@contapp/db";
import { tenantDe, semilla } from "./soporte";

type Db = ReturnType<typeof createDb>;
type Consulta = (texto: string, valores?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
type Contexto = (db: Db, fn: (q: Consulta) => Promise<void>) => Promise<void>;

const abiertas: Db[] = [];
function abrir(rolApp: "contapp_backend" | "contapp_worker", url?: string): Db {
  const db = createDb({ rolApp, poolMax: 1, ...(url === undefined ? {} : { url }) });
  abiertas.push(db);
  return db;
}

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(abiertas.splice(0).map((d) => d.close()));
});

/** withAuth no entrega un `tx`: se consulta por la conexión que el pool le prestó, dentro de la misma transacción. */
const conAuth: Contexto = async (db, fn) => {
  let cliente: { query: Consulta } | undefined;
  db.pool.once("acquire", (c) => (cliente = c as unknown as { query: Consulta }));
  await db.withAuth(async () => fn((t, v) => cliente!.query(t, v)));
};

const CONTEXTOS: [string, "contapp_backend" | "contapp_worker", Contexto][] = [
  ["withTenant", "contapp_backend", (db, fn) => db.withTenant({ tenantId: tenantDe("A") }, (tx) => fn((t, v) => tx.query(t, v)))],
  ["withUsuario", "contapp_backend", (db, fn) => db.withUsuario({ userId: semilla().uA }, (tx) => fn((t, v) => tx.query(t, v)))],
  ["withAuth", "contapp_backend", conAuth],
  ["withSistema", "contapp_worker", (db, fn) => db.withSistema((tx) => fn((t, v) => tx.query(t, v)))],
];

async function ajuste(q: Consulta, nombre: string): Promise<unknown> {
  return (await q("select current_setting($1) as v", [nombre])).rows[0]?.v;
}
const pid = async (q: Consulta) => (await q("select pg_backend_pid() as pid")).rows[0]?.pid;

describe.each(CONTEXTOS)("%s: sin JIT", (_nombre, rol, en) => {
  it("jit está en off, también en la conexión reutilizada después de que un fn lo encendió en la sesión", async () => {
    const db = abrir(rol);
    let primero: unknown;
    await en(db, async (q) => {
      expect(await ajuste(q, "jit")).toBe("off");
      primero = await pid(q);
      await q("select set_config('jit', 'on', false)");
    });
    await en(db, async (q) => {
      expect(await pid(q)).toBe(primero);
      expect(await ajuste(q, "jit")).toBe("off");
    });
  });

  it("con los umbrales de JIT en 0, el EXPLAIN ANALYZE de una consulta no trae la sección JIT", async () => {
    const db = abrir(rol);
    await en(db, async (q) => {
      for (const umbral of ["jit_above_cost", "jit_inline_above_cost", "jit_optimize_above_cost"]) {
        await q("select set_config($1, '0', true)", [umbral]);
      }
      const r = await q("explain (analyze, format json) select count(*) from generate_series(1, 100) g where g % 7 = 1");
      const [plan] = r.rows[0]?.["QUERY PLAN"] as Record<string, unknown>[];
      expect(plan).toHaveProperty("Plan");
      expect(plan).not.toHaveProperty("JIT");
    });
  });
});

describe("opciones de arranque del operador", () => {
  async function leer(db: Db): Promise<{ jit: unknown; espera: unknown }> {
    return db.withTenant({ tenantId: tenantDe("A") }, async (tx) => ({
      jit: await ajuste((t, v) => tx.query(t, v), "jit"),
      espera: await ajuste((t, v) => tx.query(t, v), "statement_timeout"),
    }));
  }
  const conOptions = (options: string) => {
    const url = process.env.DATABASE_URL!;
    return `${url}${url.includes("?") ? "&" : "?"}options=${encodeURIComponent(options)}`;
  };

  it("las de DATABASE_URL se conservan y jit sigue en off", async () => {
    const db = abrir("contapp_backend", conOptions("-c statement_timeout=12345"));
    expect(await leer(db)).toEqual({ jit: "off", espera: "12345ms" });
  });

  it("las de PGOPTIONS se conservan y jit sigue en off", async () => {
    vi.stubEnv("PGOPTIONS", "-c statement_timeout=23456");
    expect(await leer(abrir("contapp_backend"))).toEqual({ jit: "off", espera: "23456ms" });
  });

  it("un options vacío en la URL no rompe la conexión", async () => {
    const db = abrir("contapp_backend", conOptions(""));
    expect((await leer(db)).jit).toBe("off");
  });

  it("si el operador pide jit en sus opciones, gana lo suyo", async () => {
    const db = abrir("contapp_backend", conOptions("-c jit=on"));
    expect((await leer(db)).jit).toBe("on");
  });
});
