// Spec 037 · T22 (rojo hasta T23) · D-9, CA-13: barrido de seguridad de 30 días en el procesador `cliente.purgar`. BD y storage dobles.
//
// CONTRATO que fijan estas pruebas (plan 037, Contratos: Barrido; lo implementa T23 en `purgar-clientes.ts`):
//   - Por estudio, tras el bucle de pendientes (purga + storage + marca) y ANTES de la retención de auditoría, en su PROPIO
//     `withTenant({ tenantId })` lee `barridosPendientes(tx)` (un SELECT sin parámetros con el corte `interval '30 days'` en el texto).
//   - Por cada cliente leído que no se haya borrado ya en esta corrida, llama `storage.eliminarPrefijo` sobre los 3 prefijos exactos de
//     `prefijosCliente(tenantId, clienteId)` SIN transacción abierta. No marca nada ni escribe en la BD.
//   - `ResultadoPurgarClientes` suma `barridos` (clientes con los 3 prefijos OK) y `reaparecidos` (objetos borrados en el barrido).
//   - Logs: `cliente_barrido {tenant_id, cliente_id, objetos}` (info; warn si objetos > 0) y `cliente_barrido_pendiente {tenant_id,
//     cliente_id, codigo: "storage_fallo"}` (warn). Solo ids y conteos.
//   - Un fallo de lectura o de storage no detiene a los demás clientes, a los demás estudios ni a la retención.
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CANARIO_STORAGE,
  prefijosDe,
  StoragePurgaDoble,
} from "../../../test/purga.js";
import type { EventoLog } from "../registro.js";
import { purgarClientes } from "./purgar-clientes.js";

const E1 = "0190a000-0000-7000-8000-0000000000e1";
const E2 = "0190a000-0000-7000-8000-0000000000e2";
const C1 = "0190a000-0000-7000-8000-0000000000c1";
const C2 = "0190a000-0000-7000-8000-0000000000c2";
const C3 = "0190a000-0000-7000-8000-0000000000c3";
const C4 = "0190a000-0000-7000-8000-0000000000c4";
const RUC = "20100070970";
const RAZON = "CANARIO RAZON SOCIAL SAC";

const h = vi.hoisted(() => ({
  estudios: [] as string[],
  /** Eliminaciones vencidas por estudio (lo que descubre `eliminacionesPendientes`). */
  pendientes: new Map<string, string[]>(),
  /** Lo que devuelve el SELECT del barrido por estudio (o el error que lanza). */
  barridos: new Map<string, string[] | Error>(),
  /** Respuesta de `cliente_eliminacion_purgar` por cliente. */
  estados: new Map<string, string>(),
  tl: [] as string[],
  sqls: [] as Array<{ sql: string; valores: unknown[]; tenant: string | null }>,
  ctxs: [] as unknown[],
  abiertas: 0,
  maxAbiertas: 0,
  abiertasAlLlamar: [] as number[],
}));

function tx(tenant: string | null) {
  return {
    query: async (sql: string, valores: unknown[] = []) => {
      const s = sql.replace(/\s+/g, " ").toLowerCase();
      h.sqls.push({ sql: s, valores, tenant });
      const filas = (rows: unknown[]) => ({ rows, rowCount: rows.length });
      if (s.includes("estudios_ids"))
        return filas(h.estudios.map((id) => ({ estudios_ids: id })));
      if (s.includes("cliente_eliminacion_archivos_purgados")) {
        h.tl.push(`marcar ${tenant}/${String(valores[0])}`);
        return filas([{ cliente_eliminacion_archivos_purgados: null }]);
      }
      if (s.includes("cliente_eliminacion_purgar")) {
        const c = String(valores[0]);
        h.tl.push(`purgar ${tenant}/${c}`);
        return filas([
          {
            cliente_eliminacion_purgar: {
              estado: h.estados.get(c) ?? "purgada",
              conteos: {},
            },
          },
        ]);
      }
      if (s.includes("auditoria_retencion_purgar")) {
        h.tl.push(`retencion ${tenant}`);
        return filas([
          { auditoria_retencion_purgar: { auditoria: 0, descifrado: 0 } },
        ]);
      }
      if (s.includes("notificaciones_de_esta_transaccion")) return filas([]);
      if (/\bcliente_eliminacion\b(?!_)/.test(s)) {
        if (s.includes("30 days")) {
          h.tl.push(`barrido ${tenant}`);
          const r = h.barridos.get(tenant!) ?? [];
          if (r instanceof Error) throw r;
          return filas(r.map((c) => ({ cliente_id: c })));
        }
        h.tl.push(`descubrir ${tenant}`);
        return filas(
          (h.pendientes.get(tenant!) ?? []).map((c) => ({ cliente_id: c })),
        );
      }
      throw new Error(`consulta inesperada: ${s.slice(0, 80)}`);
    },
  };
}

function db() {
  const abrir = async <T>(
    tenant: string | null,
    ctx: unknown,
    fn: (t: unknown) => Promise<T>,
  ): Promise<T> => {
    h.ctxs.push(ctx);
    h.abiertas += 1;
    h.maxAbiertas = Math.max(h.maxAbiertas, h.abiertas);
    h.tl.push(`tx+ ${tenant ?? "sistema"}`);
    try {
      return await fn(tx(tenant));
    } finally {
      h.abiertas -= 1;
      h.tl.push("tx-");
    }
  };
  return {
    withSistema: vi.fn((fn: (t: unknown) => Promise<unknown>) =>
      abrir(null, undefined, fn),
    ),
    withTenant: vi.fn(
      (ctx: { tenantId: string }, fn: (t: unknown) => Promise<unknown>) =>
        abrir(ctx.tenantId, ctx, fn),
    ),
  };
}

function logger() {
  const eventos: Array<EventoLog & { nivel: string }> = [];
  return {
    eventos,
    logger: {
      info: (e: EventoLog) => eventos.push({ ...e, nivel: "info" }),
      warn: (e: EventoLog) => eventos.push({ ...e, nivel: "warn" }),
      error: (e: EventoLog) => eventos.push({ ...e, nivel: "error" }),
    },
  };
}

function almacen() {
  const s = new StoragePurgaDoble();
  s.alLlamar = (p) => {
    h.tl.push(`storage ${p}`);
    h.abiertasAlLlamar.push(h.abiertas);
  };
  return s;
}

const indice = (prefijo: string): number =>
  h.tl.findIndex((x) => x.startsWith(prefijo));
const indices = (prefijo: string): number[] =>
  h.tl.flatMap((x, i) => (x.startsWith(prefijo) ? [i] : []));
const leyoBarrido = (tenant: string) =>
  h.sqls.filter((q) => q.tenant === tenant && q.sql.includes("30 days"));

beforeEach(() => {
  h.estudios = [E1];
  h.pendientes = new Map();
  h.barridos = new Map();
  h.estados = new Map();
  h.tl = [];
  h.sqls = [];
  h.ctxs = [];
  h.abiertas = 0;
  h.maxAbiertas = 0;
  h.abiertasAlLlamar = [];
});

describe("D-9: cada corrida diaria vuelve a borrar el storage de los purgados hace menos de 30 días", () => {
  it("borra los 3 prefijos exactos del cliente leído, el objeto reaparecido incluido, y lo cuenta en `barridos` y `reaparecidos`", async () => {
    h.barridos.set(E1, [C2]);
    const s = almacen();
    s.sembrar(E1, C2, 2);
    const r = await purgarClientes({ db: db() as never, storage: s });

    expect([...s.llamadas].sort()).toEqual(prefijosDe(E1, C2).sort());
    expect(s.quedanDe(E1, C2)).toEqual([]);
    expect(r).toMatchObject({ barridos: 1, reaparecidos: 10 }); // 032 (D-10): 5 prefijos por cliente
  });

  it("sin objetos reaparecidos igual barre (idempotente) y `reaparecidos` es 0", async () => {
    h.barridos.set(E1, [C2]);
    const s = almacen();
    const r = await purgarClientes({ db: db() as never, storage: s });
    expect([...s.llamadas].sort()).toEqual(prefijosDe(E1, C2).sort());
    expect(r).toMatchObject({ barridos: 1, reaparecidos: 0 });
  });

  it("sin clientes por barrir no toca el storage y `barridos` y `reaparecidos` valen 0 (las claves existen)", async () => {
    const s = almacen();
    const r = await purgarClientes({ db: db() as never, storage: s });
    expect(s.llamadas).toEqual([]);
    expect(r).toHaveProperty("barridos", 0);
    expect(r).toHaveProperty("reaparecidos", 0);
  });

  it("solo toca el storage de los clientes que la lectura devolvió (varios, cada uno con sus 3 prefijos)", async () => {
    h.barridos.set(E1, [C2, C3]);
    const s = almacen();
    s.sembrar(E1, C2, 1);
    s.sembrar(E1, C3, 1);
    s.sembrar(E1, C4, 1); // purgado hace más de 30 días o activo: la lectura no lo devuelve
    const r = await purgarClientes({ db: db() as never, storage: s });
    expect([...s.llamadas].sort()).toEqual(
      [...prefijosDe(E1, C2), ...prefijosDe(E1, C3)].sort(),
    );
    expect(s.quedanDe(E1, C4)).toHaveLength(5); // 032 (D-10): 5 prefijos por cliente
    expect(r).toMatchObject({ barridos: 2, reaparecidos: 10 }); // 032 (D-10): 5 prefijos por cliente
  });

  it("nunca llama al storage con un prefijo que no sea de `prefijosCliente` (el doble rechaza cualquier otra forma)", async () => {
    h.barridos.set(E1, [C2, C3]);
    const s = almacen();
    const r = await purgarClientes({ db: db() as never, storage: s });
    expect(s.llamadas).toHaveLength(10); // 032 (D-10): 5 prefijos por cliente
    for (const p of s.llamadas)
      expect(p).toMatch(
        /^(archivos|xml|buzon|importaciones|envios)\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/$/, // 032 (D-10): 5 prefijos por cliente
      );
    expect(r.fallos).toBe(0);
  });
});

describe("D-9: orden y transacciones", () => {
  it("por estudio: pendientes (descubrir, purgar, storage, marcar) -> lectura del barrido -> storage del barrido -> retención", async () => {
    h.pendientes.set(E1, [C1]);
    h.barridos.set(E1, [C2]);
    const s = almacen();
    s.sembrar(E1, C1, 1);
    s.sembrar(E1, C2, 1);
    await purgarClientes({ db: db() as never, storage: s });

    const iDescubrir = indice(`descubrir ${E1}`);
    const iMarcar = indice(`marcar ${E1}/${C1}`);
    const iBarrido = indice(`barrido ${E1}`);
    const iRetencion = indice(`retencion ${E1}`);
    for (const i of [iDescubrir, iMarcar, iBarrido, iRetencion])
      expect(i).toBeGreaterThanOrEqual(0);
    expect(iDescubrir).toBeLessThan(iMarcar);
    expect(
      iMarcar,
      "el barrido lee DESPUÉS de marcar: así ve a los recién purgados",
    ).toBeLessThan(iBarrido);
    const delBarrido = prefijosDe(E1, C2).flatMap((p) =>
      indices(`storage ${p}`),
    );
    expect(delBarrido).toHaveLength(5); // 032 (D-10): 5 prefijos por cliente
    for (const i of delBarrido) {
      expect(i).toBeGreaterThan(iBarrido);
      expect(i).toBeLessThan(iRetencion);
    }
  });

  it("la lectura va en su PROPIO `withTenant({ tenantId })` (sin trabajoId), cerrado antes del storage, y nunca anidado", async () => {
    h.barridos.set(E1, [C2]);
    const s = almacen();
    await purgarClientes({ db: db() as never, storage: s });
    const iBarrido = indice(`barrido ${E1}`);
    expect(
      h.tl[iBarrido + 1],
      "la lectura cerró su transacción antes de seguir",
    ).toBe("tx-");
    expect(h.tl[iBarrido - 1]).toBe(`tx+ ${E1}`);
    expect(
      h.abiertasAlLlamar,
      "el storage del barrido corre sin transacción abierta",
    ).toEqual([0, 0, 0, 0, 0]); // 032 (D-10): 5 prefijos por cliente
    expect(h.maxAbiertas).toBe(1);
    for (const c of h.ctxs.filter((x) => x !== undefined))
      expect(c).toEqual({ tenantId: E1 });
  });

  it("la lectura es un SELECT sin parámetros y con el corte `30 days` en el texto", async () => {
    h.barridos.set(E1, []);
    await purgarClientes({ db: db() as never, storage: almacen() });
    const q = leyoBarrido(E1);
    expect(q).toHaveLength(1);
    expect(q[0]!.valores).toEqual([]);
    expect(q[0]!.sql).toMatch(/^\s*select\b/);
    expect(q[0]!.sql).toContain("interval '30 days'");
    expect(q[0]!.sql).not.toMatch(/\b(insert|update|delete)\b/);
  });

  it("no escribe en la BD: tras la lectura del barrido solo queda la retención (ni purgar, ni marcar, ni avisos)", async () => {
    h.barridos.set(E1, [C2, C3]);
    const s = almacen();
    s.sembrar(E1, C2, 1);
    const aviso = vi.fn(async () => undefined);
    await purgarClientes({
      db: db() as never,
      storage: s,
      notificador: { avisar: aviso },
    });
    const iBarrido = h.sqls.findIndex((q) => q.sql.includes("30 days"));
    const despues = h.sqls.slice(iBarrido + 1).map((q) => q.sql);
    expect(despues).toHaveLength(1);
    expect(despues[0]).toContain("auditoria_retencion_purgar");
    expect(
      h.tl.filter((x) => x.startsWith("marcar ") || x.startsWith("purgar ")),
    ).toEqual([]);
    expect(aviso).not.toHaveBeenCalled();
  });

  it("lee el barrido una vez por estudio, cada uno con su estudio, y barre con el estudio que corresponde", async () => {
    h.estudios = [E1, E2];
    h.barridos.set(E1, [C2]);
    h.barridos.set(E2, [C3]);
    const s = almacen();
    s.sembrar(E1, C2, 1);
    s.sembrar(E2, C3, 1);
    const r = await purgarClientes({ db: db() as never, storage: s });
    expect(leyoBarrido(E1)).toHaveLength(1);
    expect(leyoBarrido(E2)).toHaveLength(1);
    expect([...s.llamadasDe(E1)].sort()).toEqual(prefijosDe(E1, C2).sort());
    expect([...s.llamadasDe(E2)].sort()).toEqual(prefijosDe(E2, C3).sort());
    expect(
      s.llamadas.some(
        (p) => p.includes(`${E1}/${C3}/`) || p.includes(`${E2}/${C2}/`),
      ),
    ).toBe(false);
    expect(r).toMatchObject({ barridos: 2, reaparecidos: 10 }); // 032 (D-10): 5 prefijos por cliente
  });
});

describe("D-9: un cliente purgado en esta corrida no se barre dos veces", () => {
  it("C1 se purga y su storage se borra en el bucle; si la lectura del barrido también lo devuelve, no se vuelve a llamar", async () => {
    h.pendientes.set(E1, [C1]);
    h.barridos.set(E1, [C1, C2]);
    const s = almacen();
    s.sembrar(E1, C1, 1);
    s.sembrar(E1, C2, 1);
    const r = await purgarClientes({ db: db() as never, storage: s });
    expect(s.llamadasDe(E1).filter((p) => p.includes(`/${C1}/`))).toHaveLength(
      5, // 032 (D-10): 5 prefijos por cliente
    );
    expect(s.llamadasDe(E1).filter((p) => p.includes(`/${C2}/`))).toHaveLength(
      5, // 032 (D-10): 5 prefijos por cliente
    );
    expect(r).toMatchObject({
      purgados: 1,
      archivos: 1,
      barridos: 1,
      reaparecidos: 5, // 032 (D-10): 5 prefijos por cliente
    });
  });

  it("lo mismo con un `ya_purgada` cuyo storage se completó en la corrida", async () => {
    h.pendientes.set(E1, [C1]);
    h.estados.set(C1, "ya_purgada");
    h.barridos.set(E1, [C1]);
    const s = almacen();
    s.sembrar(E1, C1, 1);
    const r = await purgarClientes({ db: db() as never, storage: s });
    expect(s.llamadasDe(E1)).toHaveLength(5); // 032 (D-10): 5 prefijos por cliente
    expect(r).toMatchObject({
      purgados: 0,
      archivos: 1,
      barridos: 0,
      reaparecidos: 0,
    });
  });
});

describe("D-9: un fallo no detiene a los demás ni a la retención", () => {
  it("un prefijo que falla: `cliente_barrido_pendiente` (warn, storage_fallo), sin escribir en la BD; el otro cliente y la retención siguen", async () => {
    h.barridos.set(E1, [C2, C3]);
    const s = almacen();
    // C2 no tiene objetos: un fallo parcial no deja duda sobre cuánto cuenta `reaparecidos` (solo lo de C3).
    s.sembrar(E1, C3, 1);
    s.fallarEn(prefijosDe(E1, C2)[1]!, Infinity);
    const { logger: log, eventos } = logger();
    const r = await purgarClientes({
      db: db() as never,
      storage: s,
      logger: log,
    });

    expect(s.quedanDe(E1, C3), "C3 se barrió completo").toEqual([]);
    expect(
      s.llamadasDe(E1).filter((p) => p.includes(`/${C2}/`)),
      "los 3 prefijos de C2 se intentan aunque uno falle",
    ).toHaveLength(5); // 032 (D-10): 5 prefijos por cliente
    expect(r).toMatchObject({ barridos: 1, reaparecidos: 5, fallos: 0 }); // 032 (D-10): 5 prefijos por cliente
    const pend = eventos.filter(
      (e) => e.evento === "cliente_barrido_pendiente",
    );
    expect(pend).toEqual([
      {
        evento: "cliente_barrido_pendiente",
        nivel: "warn",
        tenant_id: E1,
        cliente_id: C2,
        codigo: "storage_fallo",
      },
    ]);
    expect(
      eventos
        .filter((e) => e.evento === "cliente_barrido")
        .map((e) => e.cliente_id),
    ).toEqual([C3]);
    expect(
      h.tl.filter((x) => x.startsWith("marcar ") || x.startsWith("purgar ")),
    ).toEqual([]);
    expect(h.tl, "la retención corrió").toContain(`retencion ${E1}`);
    expect(indice(`retencion ${E1}`)).toBeGreaterThan(
      Math.max(...indices("storage ")),
    );
  });

  it("el cliente que falló en el primer lugar no impide barrer al siguiente", async () => {
    h.barridos.set(E1, [C2, C3]);
    const s = almacen();
    for (const p of prefijosDe(E1, C2)) s.fallarEn(p, Infinity);
    const r = await purgarClientes({ db: db() as never, storage: s });
    expect(s.llamadasDe(E1).filter((p) => p.includes(`/${C3}/`))).toHaveLength(
      5, // 032 (D-10): 5 prefijos por cliente
    );
    expect(r).toMatchObject({ barridos: 1, reaparecidos: 0 });
  });

  it("un fallo de storage en el barrido del estudio 1 no impide el del estudio 2 ni la retención de ambos", async () => {
    h.estudios = [E1, E2];
    h.barridos.set(E1, [C2]);
    h.barridos.set(E2, [C3]);
    const s = almacen();
    for (const p of prefijosDe(E1, C2)) s.fallarEn(p, Infinity);
    s.sembrar(E2, C3, 1);
    const r = await purgarClientes({ db: db() as never, storage: s });
    expect(s.quedanDe(E2, C3)).toEqual([]);
    expect(h.tl).toContain(`retencion ${E1}`);
    expect(h.tl).toContain(`retencion ${E2}`);
    expect(r).toMatchObject({ barridos: 1, reaparecidos: 5 }); // 032 (D-10): 5 prefijos por cliente
  });

  it("si falla la lectura del barrido de un estudio: no lanza, no toca su storage y su retención y el estudio siguiente corren", async () => {
    h.estudios = [E1, E2];
    h.barridos.set(
      E1,
      Object.assign(new Error(`${CANARIO_STORAGE} ${RUC}`), { code: "40001" }),
    );
    h.barridos.set(E2, [C3]);
    const s = almacen();
    s.sembrar(E1, C2, 1);
    s.sembrar(E2, C3, 1);
    const { logger: log, eventos } = logger();
    const r = await purgarClientes({
      db: db() as never,
      storage: s,
      logger: log,
    });

    expect(s.llamadasDe(E1)).toEqual([]);
    expect(s.quedanDe(E2, C3)).toEqual([]);
    expect(h.tl).toContain(`retencion ${E1}`);
    expect(h.tl).toContain(`retencion ${E2}`);
    expect(r).toMatchObject({ barridos: 1, reaparecidos: 5 }); // 032 (D-10): 5 prefijos por cliente
    expect(JSON.stringify([eventos, r])).not.toContain(CANARIO_STORAGE);
    expect(JSON.stringify([eventos, r])).not.toContain(RUC);
    const aviso = eventos.find(
      (e) =>
        e.nivel !== "info" &&
        e.tenant_id === E1 &&
        e.cliente_id === undefined &&
        e.evento !== "auditoria_retencion_fallo",
    );
    expect(
      aviso,
      "un fallo de lectura queda registrado (warn/error) con el estudio y el código, sin el mensaje",
    ).toBeDefined();
  });

  it("un fallo del descubrimiento de pendientes no impide el barrido ni la retención del estudio", async () => {
    h.pendientes.set(E1, [C1]);
    h.barridos.set(E1, [C2]);
    const s = almacen();
    s.sembrar(E1, C2, 1);
    const base = db();
    const conFallo = {
      ...base,
      withTenant: vi.fn(
        async (
          ctx: { tenantId: string },
          fn: (t: unknown) => Promise<unknown>,
        ) =>
          base.withTenant(ctx, async (t) => {
            const q = (
              t as { query: (s: string, v?: unknown[]) => Promise<unknown> }
            ).query;
            return fn({
              query: async (sql: string, v?: unknown[]) => {
                if (!/30 days|auditoria_retencion/i.test(sql))
                  throw Object.assign(new Error("x"), { code: "57014" });
                return q(sql, v);
              },
            });
          }),
      ),
    };
    const r = await purgarClientes({ db: conFallo as never, storage: s });
    expect(s.quedanDe(E1, C2)).toEqual([]);
    expect(r).toMatchObject({ barridos: 1, reaparecidos: 5 }); // 032 (D-10): 5 prefijos por cliente
    expect(h.tl).toContain(`retencion ${E1}`);
  });
});

describe("D-9: logs y resultado solo con ids y conteos", () => {
  it("`cliente_barrido` es info sin objetos y warn con objetos (reaparecidos), con tenant_id, cliente_id y objetos", async () => {
    h.barridos.set(E1, [C2, C3]);
    const s = almacen();
    s.sembrar(E1, C3, 2);
    const { logger: log, eventos } = logger();
    await purgarClientes({ db: db() as never, storage: s, logger: log });
    const b = eventos.filter((e) => e.evento === "cliente_barrido");
    expect(b).toEqual([
      {
        evento: "cliente_barrido",
        nivel: "info",
        tenant_id: E1,
        cliente_id: C2,
        objetos: 0,
      },
      {
        evento: "cliente_barrido",
        nivel: "warn",
        tenant_id: E1,
        cliente_id: C3,
        objetos: 10, // 032 (D-10): 5 prefijos por cliente
      },
    ]);
  });

  it("ningún log ni el resultado llevan prefijos, rutas, RUC, razón social ni el texto de los errores del storage", async () => {
    h.barridos.set(E1, [C2, C3]);
    const s = almacen();
    s.sembrar(E1, C2, 2);
    s.sembrar(E1, C3, 1);
    s.fallarEn(prefijosDe(E1, C3)[0]!, Infinity);
    const { logger: log, eventos } = logger();
    const r = await purgarClientes({
      db: db() as never,
      storage: s,
      logger: log,
    });
    const visto = JSON.stringify([eventos, r]);
    for (const x of [CANARIO_STORAGE, RUC, RAZON])
      expect(visto).not.toContain(x);
    expect(visto).not.toMatch(/(archivos|xml|buzon)\//);
    const final = eventos.find((e) => e.evento === "purgar_clientes_terminado");
    expect(final).toMatchObject({ barridos: 1 });
    expect(
      (final as { reaparecidos?: number }).reaparecidos,
    ).toBeGreaterThanOrEqual(6);
  });
});

describe("D-9: dos corridas valen una", () => {
  it("la segunda corrida no encuentra nada que borrar: mismo storage, `reaparecidos` 0 y ninguna escritura en la BD", async () => {
    h.barridos.set(E1, [C2]);
    const s = almacen();
    s.sembrar(E1, C2, 2);
    const primera = await purgarClientes({ db: db() as never, storage: s });
    expect(primera).toMatchObject({ barridos: 1, reaparecidos: 10 }); // 032 (D-10): 5 prefijos por cliente
    h.sqls = [];
    const segunda = await purgarClientes({ db: db() as never, storage: s });
    expect(s.objetos.size).toBe(0);
    expect(segunda).toMatchObject({
      barridos: 1,
      reaparecidos: 0,
      purgados: 0,
      archivos: 0,
      pendientes: 0,
      fallos: 0,
    });
    expect(
      h.sqls.filter((q) => /cliente_eliminacion_(purgar|archivos)/.test(q.sql)),
    ).toEqual([]);
  });

  it("un objeto que reaparece entre corridas se borra en la siguiente", async () => {
    h.barridos.set(E1, [C2]);
    const s = almacen();
    await purgarClientes({ db: db() as never, storage: s });
    s.sembrar(E1, C2, 1);
    const r = await purgarClientes({ db: db() as never, storage: s });
    expect(s.quedanDe(E1, C2)).toEqual([]);
    expect(r).toMatchObject({ barridos: 1, reaparecidos: 5 }); // 032 (D-10): 5 prefijos por cliente
  });
});
