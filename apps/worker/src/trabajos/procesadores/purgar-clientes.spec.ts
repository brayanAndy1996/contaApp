// Spec 037 · T4 (rojo). Procesador `cliente.purgar` (D-3, D-4, D-8; CA-5, CA-8, CA-9, CA-11). BD y storage dobles.
// El contrato completo que fijan estas pruebas está en `apps/worker/test/purga.ts` (cabecera): por estudio y en su propio `withTenant` sin
// `trabajoId`, descubre las eliminaciones vencidas o con archivos pendientes, llama `cliente_eliminacion_purgar(uuid)`, borra el storage
// DESPUÉS del commit (3 prefijos) y recién entonces `cliente_eliminacion_archivos_purgados(uuid)`; avisa por campana a los Dueños; al final
// de cada estudio corre `auditoria_retencion_purgar()`. Logs y resultado: solo ids y conteos.
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  cargarPurgarClientes,
  CANARIO_STORAGE,
  prefijosDe,
  StoragePurgaDoble,
  type PurgarClientes,
} from "../../../test/purga.js";
import type { EventoLog } from "../registro.js";

const E1 = "0190a000-0000-7000-8000-0000000000e1";
const E2 = "0190a000-0000-7000-8000-0000000000e2";
const C1 = "0190a000-0000-7000-8000-0000000000c1";
const C2 = "0190a000-0000-7000-8000-0000000000c2";
const C3 = "0190a000-0000-7000-8000-0000000000c3";
const D1 = "0190a000-0000-7000-8000-0000000000d1";
const D2 = "0190a000-0000-7000-8000-0000000000d2";
const RUC = "20100070970";
const RAZON = "CANARIO RAZON SOCIAL SAC";

type Resp = { estado: string; conteos?: Record<string, unknown>; [k: string]: unknown } | Error;

const h = vi.hoisted(() => ({
  estudios: [] as string[],
  pendientes: new Map<string, string[]>(),
  respuestas: new Map<string, unknown[]>(),
  destinatarios: new Map<string, string[]>(),
  retencion: new Map<string, unknown>(),
  tl: [] as string[],
  sqls: [] as Array<{ sql: string; valores: unknown[]; tenant: string | null }>,
  ctxs: [] as unknown[],
  abiertas: 0,
  maxAbiertas: 0,
  abiertasAlLlamar: [] as number[],
  abiertasAlAvisar: [] as number[],
}));

function error(msg: string, code?: string): Error {
  return Object.assign(new Error(msg), code === undefined ? {} : { code });
}

function tx(tenant: string | null) {
  return {
    query: async (sql: string, valores: unknown[] = []) => {
      const s = sql.replace(/\s+/g, " ").toLowerCase();
      h.sqls.push({ sql: s, valores, tenant });
      const filas = (rows: unknown[]) => ({ rows, rowCount: rows.length });
      if (s.includes("estudios_ids"))
        return filas(h.estudios.map((id) => ({ estudios_ids: id })));
      if (s.includes("cliente_eliminacion_archivos_purgados")) {
        const c = String(valores[0]);
        h.tl.push(`marcar ${tenant}/${c}`);
        h.pendientes.set(
          tenant!,
          (h.pendientes.get(tenant!) ?? []).filter((x) => x !== c),
        );
        return filas([{ cliente_eliminacion_archivos_purgados: null }]);
      }
      if (s.includes("cliente_eliminacion_purgar")) {
        const c = String(valores[0]);
        h.tl.push(`purgar ${tenant}/${c}`);
        const cola = h.respuestas.get(c) ?? [{ estado: "purgada", conteos: {} }];
        const r = cola.length > 1 ? cola.shift() : cola[0];
        if (r instanceof Error) throw r;
        return filas([{ cliente_eliminacion_purgar: r }]);
      }
      if (s.includes("auditoria_retencion_purgar")) {
        h.tl.push(`retencion ${tenant}`);
        const r = h.retencion.get(tenant!) ?? { auditoria: 0, descifrado: 0 };
        if (r instanceof Error) throw r;
        return filas([{ auditoria_retencion_purgar: r }]);
      }
      if (s.includes("notificaciones_de_esta_transaccion")) {
        h.tl.push(`destinatarios ${tenant}`);
        return filas((h.destinatarios.get(tenant!) ?? []).map((u) => ({ usuario_id: u })));
      }
      if (/\bcliente_eliminacion\b(?!_)/.test(s) && s.includes("30 days")) {
        // 037 T22 (CA-13): el barrido de 30 días lee otra lista; estas pruebas no barren nada (las del barrido: purgar-clientes-barrido.spec.ts).
        h.tl.push(`barrido ${tenant}`);
        return filas([]);
      }
      if (/\bcliente_eliminacion\b(?!_)/.test(s)) {
        h.tl.push(`descubrir ${tenant}`);
        return filas((h.pendientes.get(tenant!) ?? []).map((c) => ({ cliente_id: c })));
      }
      throw new Error(`consulta inesperada: ${s.slice(0, 80)}`);
    },
  };
}

function db() {
  const abrir = async <T>(tenant: string | null, ctx: unknown, fn: (t: unknown) => Promise<T>): Promise<T> => {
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
    withSistema: vi.fn((fn: (t: unknown) => Promise<unknown>) => abrir(null, undefined, fn)),
    withTenant: vi.fn((ctx: { tenantId: string }, fn: (t: unknown) => Promise<unknown>) =>
      abrir(ctx.tenantId, ctx, fn),
    ),
  };
}

function logger() {
  const eventos: EventoLog[] = [];
  return {
    eventos,
    logger: {
      info: (e: EventoLog) => eventos.push(e),
      warn: (e: EventoLog) => eventos.push(e),
      error: (e: EventoLog) => eventos.push(e),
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

function notificador(modo: "ok" | "rechaza" | "cuelga" = "ok") {
  const avisar = vi.fn(async (t: string, u: string[]) => {
    h.tl.push(`aviso ${t} ${u.join(",")}`);
    h.abiertasAlAvisar.push(h.abiertas);
    if (modo === "rechaza") throw error(`${CANARIO_STORAGE} aviso`);
    if (modo === "cuelga") await new Promise<void>(() => undefined);
  });
  return { avisar };
}

const indice = (prefijo: string): number => h.tl.findIndex((x) => x.startsWith(prefijo));
const ultimo = (prefijo: string): number => h.tl.map((x) => x.startsWith(prefijo)).lastIndexOf(true);

let purgarClientes: PurgarClientes;

beforeEach(async () => {
  h.estudios = [E1];
  h.pendientes = new Map([[E1, [C1]]]);
  h.respuestas = new Map();
  h.destinatarios = new Map();
  h.retencion = new Map();
  h.tl = [];
  h.sqls = [];
  h.ctxs = [];
  h.abiertas = 0;
  h.maxAbiertas = 0;
  h.abiertasAlLlamar = [];
  h.abiertasAlAvisar = [];
  purgarClientes = await cargarPurgarClientes();
});

const responder = (c: string, ...r: Resp[]): void => {
  h.respuestas.set(c, r);
};

describe("D-3, D-4: la BD primero, el storage después del commit, la marca al final", () => {
  it("purga el cliente vencido: purgar -> commit -> 3 prefijos -> marcar, con ninguna transacción abierta en el storage", async () => {
    responder(C1, { estado: "purgada", conteos: { compra: 3, venta: 2 } });
    const s = almacen();
    s.sembrar(E1, C1);
    const { logger: log } = logger();

    const r = await purgarClientes({ db: db() as never, storage: s, logger: log });

    expect([...s.llamadas].sort()).toEqual(prefijosDe(E1, C1).sort());
    expect(s.quedanDe(E1, C1)).toEqual([]);
    expect(h.abiertasAlLlamar).toEqual([0, 0, 0, 0, 0]); // 032 (D-10): 5 prefijos por cliente
    const iPurgar = indice(`purgar ${E1}/${C1}`);
    expect(iPurgar).toBeGreaterThanOrEqual(0);
    expect(h.tl[iPurgar + 1], "la purga cerró su transacción antes de seguir").toBe("tx-");
    expect(indice("storage ")).toBeGreaterThan(iPurgar);
    expect(indice(`marcar ${E1}/${C1}`)).toBeGreaterThan(ultimo("storage "));
    expect(r).toMatchObject({ purgados: 1, archivos: 1, objetos: 10, pendientes: 0, esperando: 0, fallos: 0 }); // 032 (D-10): 5 prefijos por cliente
  });

  it("llama a las funciones públicas con el id del cliente como único parámetro", async () => {
    await purgarClientes({ db: db() as never, storage: almacen() });
    const purgar = h.sqls.filter((q) => q.sql.includes("cliente_eliminacion_purgar"));
    const marcar = h.sqls.filter((q) => q.sql.includes("cliente_eliminacion_archivos_purgados"));
    const retencion = h.sqls.filter((q) => q.sql.includes("auditoria_retencion_purgar"));
    expect(purgar.map((q) => [q.tenant, q.valores])).toEqual([[E1, [C1]]]);
    expect(marcar.map((q) => [q.tenant, q.valores])).toEqual([[E1, [C1]]]);
    expect(retencion.map((q) => [q.tenant, q.valores])).toEqual([[E1, []]]);
  });

  it("todo corre en `withTenant({ tenantId })` sin trabajoId ni usuario, nunca anidado, y sin tocar job_registro (trabajo de sistema)", async () => {
    h.estudios = [E1, E2];
    h.pendientes = new Map([
      [E1, [C1]],
      [E2, [C2]],
    ]);
    await purgarClientes({ db: db() as never, storage: almacen() });
    const tenant = h.ctxs.filter((c) => c !== undefined);
    expect(tenant.length).toBeGreaterThan(0);
    for (const c of tenant) expect(c).toEqual({ tenantId: expect.stringMatching(/e[12]$/) });
    expect(h.maxAbiertas).toBe(1);
    expect(h.sqls.some((q) => q.sql.includes("job_registro"))).toBe(false);
  });

  it("descubre con el corte en SQL: `now()`, sin parámetros y con la cancelada y lo ya marcado excluidos por la consulta", async () => {
    await purgarClientes({ db: db() as never, storage: almacen() });
    const d = h.sqls.find((q) => /\bcliente_eliminacion\b(?!_)/.test(q.sql))!;
    expect(d.tenant).toBe(E1);
    expect(d.sql).toMatch(/now\(\)/);
    expect(d.sql).toMatch(/cancelada_en is null/);
    expect(d.sql).toMatch(/archivos_purgados_en is null/);
    expect(d.valores.some((v) => v instanceof Date)).toBe(false);
  });

  it("varios clientes y estudios: cada uno con SUS prefijos y sin cruzar tenants", async () => {
    h.estudios = [E1, E2];
    h.pendientes = new Map([
      [E1, [C1, C2]],
      [E2, [C3]],
    ]);
    const s = almacen();
    s.sembrar(E1, C1);
    s.sembrar(E1, C2);
    s.sembrar(E2, C3);
    const r = await purgarClientes({ db: db() as never, storage: s });
    expect([...s.llamadas].sort()).toEqual(
      [...prefijosDe(E1, C1), ...prefijosDe(E1, C2), ...prefijosDe(E2, C3)].sort(),
    );
    expect(s.objetos.size).toBe(0);
    expect(r).toMatchObject({ purgados: 3, archivos: 3, objetos: 30 }); // 032 (D-10): 5 prefijos por cliente
    const marcados = h.sqls.filter((q) => q.sql.includes("cliente_eliminacion_archivos_purgados")).map((q) => [q.tenant, q.valores[0]]);
    expect(marcados).toEqual([
      [E1, C1],
      [E1, C2],
      [E2, C3],
    ]);
  });

  it("sin pendientes: no purga, no toca el storage ni notifica; solo corre la retención", async () => {
    h.pendientes = new Map();
    const s = almacen();
    const n = notificador();
    const r = await purgarClientes({ db: db() as never, storage: s, notificador: n });
    expect(s.llamadas).toEqual([]);
    expect(n.avisar).not.toHaveBeenCalled();
    expect(h.sqls.some((q) => q.sql.includes("cliente_eliminacion_purgar"))).toBe(false);
    expect(h.tl).toContain(`retencion ${E1}`);
    expect(r).toEqual({
      purgados: 0,
      esperando: 0,
      archivos: 0,
      objetos: 0,
      pendientes: 0,
      fallos: 0,
      auditoria: 0,
      descifrado: 0,
      barridos: 0,
      reaparecidos: 0,
    });
  });
});

describe("CA-8: un trabajo en vuelo del cliente (`esperando`)", () => {
  it("no toca el storage, no marca, no avisa y lo cuenta; la corrida siguiente lo purga", async () => {
    responder(C1, { estado: "esperando", conteos: {} }, { estado: "purgada", conteos: { compra: 1 } });
    h.destinatarios.set(E1, [D1]);
    const s = almacen();
    s.sembrar(E1, C1);
    const n = notificador();
    const { logger: log, eventos } = logger();

    const r1 = await purgarClientes({ db: db() as never, storage: s, notificador: n, logger: log });
    expect(s.llamadas).toEqual([]);
    expect(s.quedanDe(E1, C1)).toHaveLength(10); // 032 (D-10): 5 prefijos por cliente
    expect(h.tl.some((x) => x.startsWith("marcar"))).toBe(false);
    expect(n.avisar).not.toHaveBeenCalled();
    expect(r1).toMatchObject({ esperando: 1, purgados: 0, archivos: 0, objetos: 0 });
    expect(eventos.find((e) => e.evento === "cliente_purga_esperando")).toMatchObject({
      tenant_id: E1,
      cliente_id: C1,
    });

    const r2 = await purgarClientes({ db: db() as never, storage: s, notificador: n, logger: log });
    expect(r2).toMatchObject({ purgados: 1, archivos: 1, esperando: 0, objetos: 10 }); // 032 (D-10): 5 prefijos por cliente
    expect(s.quedanDe(E1, C1)).toEqual([]);
    expect(h.tl.filter((x) => x.startsWith("marcar"))).toEqual([`marcar ${E1}/${C1}`]);
  });

  it.each(["cancelada", "no_vencida"])(
    "con estado %s no toca el storage, no marca ni avisa y no cuenta como purgado",
    async (estado) => {
      responder(C1, { estado, conteos: {} });
      const s = almacen();
      s.sembrar(E1, C1);
      const n = notificador();
      h.destinatarios.set(E1, [D1]);
      const r = await purgarClientes({ db: db() as never, storage: s, notificador: n });
      expect(s.llamadas).toEqual([]);
      expect(h.tl.some((x) => x.startsWith("marcar"))).toBe(false);
      expect(n.avisar).not.toHaveBeenCalled();
      expect(r).toMatchObject({ purgados: 0, archivos: 0, esperando: 0, objetos: 0, fallos: 0 });
    },
  );
});

describe("CA-5: el fallo del storage se reintenta hasta marcar", () => {
  it("si un prefijo falla no marca, queda pendiente, no lanza y no detiene a los demás clientes", async () => {
    h.pendientes = new Map([[E1, [C1, C2]]]);
    const s = almacen();
    s.sembrar(E1, C1);
    s.sembrar(E1, C2);
    s.fallarEn(prefijosDe(E1, C1)[1]!);
    const { logger: log, eventos } = logger();

    const r = await purgarClientes({ db: db() as never, storage: s, logger: log });

    expect(h.tl.filter((x) => x.startsWith("marcar"))).toEqual([`marcar ${E1}/${C2}`]);
    expect(r).toMatchObject({ purgados: 2, archivos: 1, pendientes: 1, fallos: 0 });
    expect(s.quedanDe(E1, C2)).toEqual([]);
    expect(s.quedan(prefijosDe(E1, C1)[1]!).length).toBeGreaterThan(0);
    expect(eventos.find((e) => e.evento === "cliente_archivos_pendientes")).toMatchObject({
      tenant_id: E1,
      cliente_id: C1,
      codigo: "storage_fallo",
    });
    expect(h.tl, "la retención corre aunque haya pendientes").toContain(`retencion ${E1}`);
    expect(JSON.stringify(eventos)).not.toContain("CANARIO");
  });

  it("la corrida siguiente lo reintenta (`ya_purgada`), borra lo que faltaba, marca y no lo cuenta como purgado otra vez", async () => {
    responder(C1, { estado: "purgada", conteos: { compra: 2 } }, { estado: "ya_purgada", conteos: {} });
    const s = almacen();
    s.sembrar(E1, C1);
    s.fallarEn(prefijosDe(E1, C1)[1]!);

    const r1 = await purgarClientes({ db: db() as never, storage: s });
    expect(r1).toMatchObject({ purgados: 1, pendientes: 1, archivos: 0 });
    expect(h.tl.some((x) => x.startsWith("marcar"))).toBe(false);

    const r2 = await purgarClientes({ db: db() as never, storage: s });
    expect(r2).toMatchObject({ purgados: 0, pendientes: 0, archivos: 1 });
    expect(s.quedanDe(E1, C1)).toEqual([]);
    expect(h.tl.filter((x) => x.startsWith("marcar"))).toEqual([`marcar ${E1}/${C1}`]);
  });

  it("el fallo persistente se repite cada corrida sin marcar nunca", async () => {
    responder(C1, { estado: "purgada", conteos: {} }, { estado: "ya_purgada", conteos: {} });
    const s = almacen();
    s.sembrar(E1, C1);
    s.fallarEn(prefijosDe(E1, C1)[0]!, Infinity);
    for (let i = 0; i < 3; i++) await purgarClientes({ db: db() as never, storage: s });
    expect(h.tl.some((x) => x.startsWith("marcar"))).toBe(false);
    expect(s.llamadas.filter((p) => p === prefijosDe(E1, C1)[0]!)).toHaveLength(3);
  });

  it("`ya_purgada` con archivos pendientes borra el storage y marca (sin avisar de nuevo)", async () => {
    responder(C1, { estado: "ya_purgada", conteos: {} });
    h.destinatarios.set(E1, [D1]);
    const s = almacen();
    s.sembrar(E1, C1);
    const n = notificador();
    const r = await purgarClientes({ db: db() as never, storage: s, notificador: n });
    expect(s.quedanDe(E1, C1)).toEqual([]);
    expect(h.tl.filter((x) => x.startsWith("marcar"))).toEqual([`marcar ${E1}/${C1}`]);
    expect(r).toMatchObject({ purgados: 0, archivos: 1, objetos: 10 }); // 032 (D-10): 5 prefijos por cliente
    expect(n.avisar).not.toHaveBeenCalled();
  });

  it("idempotencia: dos corridas seguidas valen una; la segunda no descubre nada ni toca el storage", async () => {
    const s = almacen();
    s.sembrar(E1, C1);
    await purgarClientes({ db: db() as never, storage: s });
    const llamadas = s.llamadas.length;
    h.tl = [];
    const r2 = await purgarClientes({ db: db() as never, storage: s });
    expect(s.llamadas).toHaveLength(llamadas);
    expect(h.tl.some((x) => x.startsWith("purgar") || x.startsWith("marcar"))).toBe(false);
    expect(r2).toMatchObject({ purgados: 0, archivos: 0, objetos: 0 });
  });
});

describe("P-7: aviso por campana a los Dueños al completar", () => {
  it("lee los destinatarios en la MISMA transacción de la purga y avisa DESPUÉS del commit, una vez por cliente", async () => {
    h.destinatarios.set(E1, [D1, D2]);
    const n = notificador();
    await purgarClientes({ db: db() as never, storage: almacen(), notificador: n });
    await vi.waitFor(() => expect(n.avisar).toHaveBeenCalledTimes(1));
    expect(n.avisar).toHaveBeenCalledWith(E1, [D1, D2]);
    const iPurgar = indice(`purgar ${E1}/${C1}`);
    const iDest = indice(`destinatarios ${E1}`);
    expect(iDest).toBeGreaterThan(iPurgar);
    expect(h.tl.slice(iPurgar, iDest + 1)).not.toContain("tx-");
    expect(indice("aviso ")).toBeGreaterThan(iDest);
    expect(h.tl.indexOf("tx-", iDest)).toBeLessThan(indice("aviso "));
    expect(h.abiertasAlAvisar).toEqual([0]);
  });

  it("sin notificador no consulta destinatarios y purga igual", async () => {
    h.destinatarios.set(E1, [D1]);
    const s = almacen();
    s.sembrar(E1, C1);
    const r = await purgarClientes({ db: db() as never, storage: s });
    expect(h.sqls.some((q) => q.sql.includes("notificaciones_de_esta_transaccion"))).toBe(false);
    expect(r).toMatchObject({ purgados: 1, archivos: 1 });
  });

  it("sin destinatarios no avisa", async () => {
    h.destinatarios.set(E1, []);
    const n = notificador();
    await purgarClientes({ db: db() as never, storage: almacen(), notificador: n });
    await Promise.resolve();
    expect(n.avisar).not.toHaveBeenCalled();
  });

  it("si el aviso rechaza, la purga y el marcado siguen, no lanza y el error no llega al log", async () => {
    h.destinatarios.set(E1, [D1]);
    const s = almacen();
    s.sembrar(E1, C1);
    const n = notificador("rechaza");
    const { logger: log, eventos } = logger();
    const r = await purgarClientes({ db: db() as never, storage: s, notificador: n, logger: log });
    expect(r).toMatchObject({ purgados: 1, archivos: 1, fallos: 0 });
    expect(h.tl.filter((x) => x.startsWith("marcar"))).toHaveLength(1);
    expect(JSON.stringify(eventos)).not.toContain("CANARIO");
  });

  it("si el aviso se cuelga no bloquea el trabajo (sin esperarlo)", async () => {
    h.destinatarios.set(E1, [D1]);
    const n = notificador("cuelga");
    const r = await Promise.race([
      purgarClientes({ db: db() as never, storage: almacen(), notificador: n }),
      new Promise<string>((res) => setTimeout(() => res("colgado"), 2_000)),
    ]);
    expect(r).toMatchObject({ purgados: 1 });
  });
});

describe("tolerancia a fallos de la BD", () => {
  it("un cliente que falla (40P01) cuenta como fallo, se registra solo el código y los demás y la retención siguen", async () => {
    h.pendientes = new Map([[E1, [C1, C2]]]);
    responder(C1, error(`${CANARIO_STORAGE} ruc ${RUC} ${RAZON}`, "40P01"));
    const s = almacen();
    s.sembrar(E1, C1);
    s.sembrar(E1, C2);
    const { logger: log, eventos } = logger();

    const r = await purgarClientes({ db: db() as never, storage: s, logger: log });

    expect(r).toMatchObject({ fallos: 1, purgados: 1, archivos: 1 });
    expect(s.quedanDe(E1, C1)).toHaveLength(10); // 032 (D-10): 5 prefijos por cliente
    expect(s.quedanDe(E1, C2)).toEqual([]);
    expect(eventos.find((e) => e.evento === "cliente_purga_fallo")).toMatchObject({
      tenant_id: E1,
      cliente_id: C1,
      codigo: "40P01",
    });
    expect(h.tl).toContain(`retencion ${E1}`);
    const texto = JSON.stringify(eventos) + JSON.stringify(r);
    expect(texto).not.toContain("CANARIO");
    expect(texto).not.toContain(RUC);
  });

  it("un error sin código se registra como `desconocido`", async () => {
    responder(C1, error("boom"));
    const { logger: log, eventos } = logger();
    await purgarClientes({ db: db() as never, storage: almacen(), logger: log });
    expect(eventos.find((e) => e.evento === "cliente_purga_fallo")).toMatchObject({ codigo: "desconocido" });
  });
});

describe("D-8, CA-11: retención de auditoría de más de 5 años", () => {
  it("corre por estudio, en su withTenant, DESPUÉS de las purgas de ese estudio, y suma los conteos", async () => {
    h.estudios = [E1, E2];
    h.pendientes = new Map([
      [E1, [C1]],
      [E2, [C3]],
    ]);
    h.retencion.set(E1, { auditoria: 3, descifrado: 1 });
    h.retencion.set(E2, { auditoria: 4, descifrado: 0 });
    const { logger: log, eventos } = logger();

    const r = await purgarClientes({ db: db() as never, storage: almacen(), logger: log });

    for (const [e, c] of [
      [E1, C1],
      [E2, C3],
    ] as const) {
      expect(ultimo(`marcar ${e}/${c}`), `retención de ${e} tras sus purgas`).toBeLessThan(indice(`retencion ${e}`));
    }
    expect(h.tl.filter((x) => x.startsWith("retencion"))).toEqual([`retencion ${E1}`, `retencion ${E2}`]);
    expect(r).toMatchObject({ auditoria: 7, descifrado: 1 });
    expect(eventos.find((e) => e.evento === "purgar_clientes_terminado")).toMatchObject({
      purgados: 2,
      auditoria: 7,
      descifrado: 1,
    });
  });

  it("si la retención falla en un estudio se registra el código y los demás estudios siguen", async () => {
    h.estudios = [E1, E2];
    h.pendientes = new Map();
    h.retencion.set(E1, error(`${CANARIO_STORAGE} retención`, "42501"));
    h.retencion.set(E2, { auditoria: 2, descifrado: 5 });
    const { logger: log, eventos } = logger();
    const r = await purgarClientes({ db: db() as never, storage: almacen(), logger: log });
    expect(r).toMatchObject({ auditoria: 2, descifrado: 5 });
    expect(eventos.find((e) => e.evento === "auditoria_retencion_fallo")).toMatchObject({
      tenant_id: E1,
      codigo: "42501",
    });
    expect(JSON.stringify(eventos)).not.toContain("CANARIO");
  });
});

describe("CA-9: logs y resultado sin datos del cliente", () => {
  it("solo ids y conteos: ni RUC, ni razón social, ni rutas, ni mensajes de error, ni campos que la BD devuelva de más", async () => {
    h.pendientes = new Map([[E1, [C1, C2]]]);
    h.destinatarios.set(E1, [D1]);
    responder(C1, {
      estado: "purgada",
      conteos: { compra: 3, venta: 2, ruc: RUC, razon_social: RAZON },
      ruc: RUC,
      razon_social: RAZON,
    });
    responder(C2, { estado: "purgada", conteos: { compra: 1 } });
    const s = almacen();
    s.sembrar(E1, C1);
    s.sembrar(E1, C2);
    s.fallarEn(prefijosDe(E1, C2)[2]!);
    const n = notificador("rechaza");
    const { logger: log, eventos } = logger();

    const r = await purgarClientes({ db: db() as never, storage: s, notificador: n, logger: log });
    await Promise.resolve();

    const texto = JSON.stringify({ r, eventos });
    for (const prohibido of [RUC, RAZON, "CANARIO", "archivos/", "xml/", "buzon/"])
      expect(texto, `«${prohibido}» no debe aparecer`).not.toContain(prohibido);
    for (const e of eventos)
      for (const [k, v] of Object.entries(e))
        if (k !== "evento") expect(["string", "number", "boolean"], `${e.evento}.${k}`).toContain(typeof v);
    for (const e of eventos)
      for (const clave of Object.keys(e))
        expect(["ruc", "razon_social", "ruta", "prefijo", "mensaje", "error", "message", "stack"]).not.toContain(clave);
    expect(Object.values(r).every((v) => typeof v === "number")).toBe(true);
    expect(eventos.find((e) => e.evento === "cliente_purgado")).toMatchObject({
      tenant_id: E1,
      cliente_id: C1,
      filas: 5,
    });
    expect(eventos.find((e) => e.evento === "cliente_archivos_purgados")).toMatchObject({
      tenant_id: E1,
      cliente_id: C1,
      objetos: 10, // 032 (D-10): 5 prefijos por cliente
    });
  });

  it("un logger que lanza no detiene la purga", async () => {
    const s = almacen();
    s.sembrar(E1, C1);
    const malo = {
      info: () => {
        throw new Error("logger caído");
      },
      warn: () => {
        throw new Error("logger caído");
      },
      error: () => {
        throw new Error("logger caído");
      },
    };
    const r = await purgarClientes({ db: db() as never, storage: s, logger: malo });
    expect(r).toMatchObject({ purgados: 1, archivos: 1 });
  });
});
