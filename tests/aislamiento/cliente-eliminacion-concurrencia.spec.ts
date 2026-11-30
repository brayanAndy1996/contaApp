// Spec 037 · T3 (rojo hasta T9) · D-3, CA-8: concurrencia real (conexiones distintas, `Promise.all`). Un trabajo de A que pasa a
// 'ejecutando' mientras la purga espera su bloqueo hace que la purga responda 'esperando' sin borrar; dos purgas valen una; solicitar,
// cancelar, reactivar y purgar en carrera quedan consistentes, sin 40P01 (orden de bloqueo unico del plan: cliente ->
// cliente_eliminacion -> job_registro) ni huerfanos. Contrato en `cliente-eliminacion-soporte.ts`.
import type { Pool, PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { abrirAdmin } from "./auth-soporte";
import {
  EscenarioEliminacion,
  SQL,
  TABLAS_PURGA,
  cod,
  ejecutar,
  huellas,
  jsonDe,
  motivo,
  texto,
  type ClientePrueba,
  type ContappDb,
  type Huella,
  type Llamada,
} from "./cliente-eliminacion-soporte";
import { dormir } from "./trabajos-soporte";

let admin: Pool;
let ep: EscenarioEliminacion;
let backend: ContappDb;
let worker: ContappDb;
let E: string;
let d1: string;
let d2: string;

const RONDAS = 3;

beforeAll(async () => {
  admin = abrirAdmin(8);
  ep = new EscenarioEliminacion(admin);
  backend = ep.db("contapp_backend", 8);
  worker = ep.db("contapp_worker", 8);
  E = await ep.estudioPurga();
  d1 = await ep.dueno(E);
  d2 = await ep.dueno(E);
}, 60_000);

afterAll(async () => {
  await ep?.limpiar();
  await ep?.cerrarTodo();
  await admin?.end();
});

const purgar = (c: string): Promise<Llamada> => ejecutar(worker, { tenantId: E }, SQL.purgar, [c]);
const solicitar = (c: ClientePrueba, u = d1): Promise<Llamada> =>
  ejecutar(backend, { tenantId: E, userId: u }, SQL.solicitar, [c.id, c.ruc]);
const cancelar = (c: ClientePrueba, u = d1): Promise<Llamada> => ejecutar(backend, { tenantId: E, userId: u }, SQL.cancelar, [c.id]);
const reactivar = (c: ClientePrueba): Promise<Llamada> => ejecutar(backend, { tenantId: E, userId: d1 }, SQL.reactivar, [c.id]);

/** Tablas de purga salvo las que las propias llamadas cambian (job_registro lo cambia la prueba; notificacion, solicitar/cancelar). */
const SIN_RUIDO = TABLAS_PURGA.filter((t) => t !== "job_registro" && t !== "notificacion");

const restantes = (h: Record<string, Huella>): string[] =>
  Object.entries(h)
    .filter(([, x]) => x.n > 0)
    .map(([t]) => t);
const estadoDe = (r: Llamada): string => (r.ok ? String(jsonDe(r)?.estado) : r.code);
const sinDeadlock = (rs: Llamada[]) => expect(rs.map(cod).filter((c) => c === "40P01" || c === "40001"), rs.map(texto).join("\n")).toEqual([]);

async function vencido(): Promise<ClientePrueba & { razonSocial: string }> {
  const c = await ep.clienteSimple(E);
  expect(cod(await solicitar(c))).toBe("ok");
  await ep.vencer(c.id);
  return c;
}

/** Espera (hasta ~5 s) a que alguna sesion este bloqueada esperando un lock en una sentencia que contenga `fragmento`. */
async function esperarBloqueo(fragmento: string): Promise<boolean> {
  for (let i = 0; i < 50; i++) {
    const r = await admin.query(
      `select count(*)::int as n from pg_stat_activity where wait_event_type = 'Lock' and query like '%' || $1 || '%'`,
      [fragmento],
    );
    if (Number(r.rows[0].n) > 0) return true;
    await dormir(100);
  }
  return false;
}

// =================================================================================================
describe("CA-8 · un trabajo que pasa a 'ejecutando' mientras la purga espera", () => {
  it("la purga queda bloqueada por la fila del trabajo, ve 'ejecutando' al seguir y responde esperando sin borrar nada", async () => {
    const a = await vencido();
    const job = await ep.job(E, a, { estado: "en_cola" });
    const antes = await huellas(admin, a.id, SIN_RUIDO);
    const c: PoolClient = await admin.connect();
    let r: Llamada;
    try {
      await c.query("BEGIN");
      await c.query("select id from job_registro where id = $1 for update", [job]);
      const enCurso = purgar(a.id);
      const bloqueada = await esperarBloqueo("cliente_eliminacion_purgar");
      await c.query("update job_registro set estado = 'ejecutando', iniciado_en = now(), actualizado_en = now() where id = $1", [job]);
      await c.query("COMMIT");
      r = await enCurso;
      expect(bloqueada, "la purga debia esperar el bloqueo de la fila del trabajo").toBe(true);
    } finally {
      await c.query("ROLLBACK").catch(() => undefined);
      c.release();
    }
    expect(cod(r), texto(r)).toBe("ok");
    expect(estadoDe(r)).toBe("esperando");
    expect(await huellas(admin, a.id, SIN_RUIDO)).toEqual(antes);
    expect((await ep.fila(job))?.estado).toBe("ejecutando");
    expect((await ep.pendiente(a.id))?.purgada_en).toBeNull();
  });
});

// =================================================================================================
describe("CA-8 · carreras sin 40P01 ni huerfanos", () => {
  it.each(Array.from({ length: RONDAS }, (_, i) => i + 1))("ronda %i: dos purgas en paralelo valen una (purgada + ya_purgada)", async () => {
    const a = await vencido();
    const rs = await Promise.all([purgar(a.id), purgar(a.id)]);
    sinDeadlock(rs);
    expect(rs.map(estadoDe).sort()).toEqual(["purgada", "ya_purgada"]);
    expect(restantes(await huellas(admin, a.id))).toEqual([]);
    expect((await ep.auditoriaDe(a.id)).filter((f) => f.accion === "cliente.eliminado")).toHaveLength(1);
  });

  it.each(Array.from({ length: RONDAS }, (_, i) => i + 1))(
    "ronda %i: vencida — purgar x2, cancelar x2, solicitar y reactivar a la vez: una sola purga, 0 filas de A, desenlaces permitidos",
    async () => {
      const a = await vencido();
      const fecha = (await ep.pendiente(a.id))!.purga_en.getTime();
      const [p1, p2, k1, k2, s, ra] = await Promise.all([
        purgar(a.id),
        purgar(a.id),
        cancelar(a, d1),
        cancelar(a, d2),
        solicitar(a, d2),
        reactivar(a),
      ]);
      sinDeadlock([p1!, p2!, k1!, k2!, s!, ra!]);
      expect([estadoDe(p1!), estadoDe(p2!)].sort()).toEqual(["purgada", "ya_purgada"]);
      for (const k of [k1!, k2!]) expect(["P0001 eliminacion_vencida", "P0002"]).toContain(motivo(k));
      if (s!.ok) expect(new Date(s!.rows[0].purga_en).getTime()).toBe(fecha);
      else expect(s!.code).toBe("P0002");
      if (ra!.ok) expect(ra!.rows).toEqual([]);
      else expect(motivo(ra!)).toBe("P0001 cliente_en_eliminacion");
      expect(restantes(await huellas(admin, a.id))).toEqual([]);
      const el = await ep.eliminaciones(a.id);
      expect(el).toHaveLength(1);
      expect(el[0]!.purgada_en).not.toBeNull();
      expect(el[0]!.cancelada_en).toBeNull();
    },
  );

  it.each(Array.from({ length: RONDAS }, (_, i) => i + 1))(
    "ronda %i: en plazo — cancelar x2, solicitar x2 y purgar a la vez: nada se borra, a lo sumo una pendiente, cancelar a lo sumo una vez por pendiente",
    async () => {
      const a = await ep.clienteSimple(E);
      expect(cod(await solicitar(a))).toBe("ok");
      const antes = await huellas(admin, a.id, [...SIN_RUIDO, "job_registro"]);
      const [k1, k2, s1, s2, p] = await Promise.all([cancelar(a, d1), cancelar(a, d2), solicitar(a, d1), solicitar(a, d2), purgar(a.id)]);
      sinDeadlock([k1!, k2!, s1!, s2!, p!]);
      expect(["no_vencida", "cancelada"]).toContain(estadoDe(p!));
      for (const k of [k1!, k2!]) expect(["ok", "P0001 eliminacion_inexistente"]).toContain(motivo(k));
      for (const s of [s1!, s2!]) expect(cod(s), texto(s)).toBe("ok");
      expect(await huellas(admin, a.id, [...SIN_RUIDO, "job_registro"])).toEqual(antes);
      const el = await ep.eliminaciones(a.id);
      expect(el.filter((x) => x.cancelada_en === null).length).toBeLessThanOrEqual(1);
      expect(el.filter((x) => x.cancelada_en !== null).length).toBe([k1!, k2!].filter((k) => k.ok).length);
      for (const x of el) {
        expect(x.purgada_en).toBeNull();
        if (x.cancelada_en !== null) expect([d1, d2]).toContain(x.cancelada_por);
      }
    },
  );

  it("purgar de dos clientes del mismo estudio en paralelo: ambos purgados, sin 40P01", async () => {
    const [a, b] = [await vencido(), await vencido()];
    const rs = await Promise.all([purgar(a.id), purgar(b.id), purgar(a.id), purgar(b.id)]);
    sinDeadlock(rs);
    expect(rs.map(estadoDe).sort()).toEqual(["purgada", "purgada", "ya_purgada", "ya_purgada"]);
    expect(restantes(await huellas(admin, a.id))).toEqual([]);
    expect(restantes(await huellas(admin, b.id))).toEqual([]);
  });
});
