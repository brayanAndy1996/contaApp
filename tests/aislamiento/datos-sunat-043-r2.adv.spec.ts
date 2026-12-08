// Spec 043 · T7 ronda 2 (adversario) sobre la migración 0101 (R-8): trigger `venta_inmutable`, trigger `compra_version_datos_completar`
// y la función SECURITY DEFINER `completar_datos_compras`. Cada sentencia corre en una transacción que se revierte. Solo datos
// sintéticos (R-7). Una prueba que falla señala un defecto; las que pasan caracterizan un límite.
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { abrirAdmin } from "./auth-soporte";
import type { ClientePrueba } from "./trabajos-soporte";
import { EscenarioCompras } from "./compras-soporte";

let admin: Pool;
let ec: EscenarioCompras;
let X: string;
let Y: string;
let cx: ClientePrueba;
let cy: ClientePrueba;

beforeAll(async () => {
  admin = abrirAdmin(4);
  ec = new EscenarioCompras(admin);
  X = (await ec.estudio()).id;
  Y = (await ec.estudio()).id;
  cx = await ec.cliente(X);
  cy = await ec.cliente(Y);
});
afterAll(async () => {
  await ec?.limpiar();
  await admin?.end();
});

type R = { code: string; rows: Record<string, unknown>[]; rowCount: number };

/**
 * Sentencias en una transacción revertida: `rol` (null = superusuario) con `app.tenant_id` (y más GUC). Devuelve «ok» o el SQLSTATE
 * de la primera que falla, y las filas de la última.
 */
async function como(rol: string | null, tenant: string | null, sentencias: [string, unknown[]?][], guc: Record<string, string> = {}): Promise<R> {
  const c = await admin.connect();
  try {
    await c.query("begin");
    if (tenant !== null) await c.query("select set_config('app.tenant_id', $1, true)", [tenant]);
    for (const [k, v] of Object.entries(guc)) await c.query("select set_config($1, $2, true)", [k, v]);
    if (rol !== null) {
      if (!/^contapp_[a-z]+$/.test(rol)) throw new Error("rol inválido en la prueba");
      await c.query(`set local role ${rol}`);
    }
    let ultima = { rows: [] as Record<string, unknown>[], rowCount: 0 };
    for (const [sql, params] of sentencias) {
      try {
        const r = await c.query(sql, params ?? []);
        ultima = { rows: r.rows, rowCount: r.rowCount ?? 0 };
      } catch (e) {
        return { code: String((e as { code?: string }).code ?? "error"), rows: [], rowCount: 0 };
      }
    }
    return { code: "ok", ...ultima };
  } finally {
    await c.query("rollback").catch(() => undefined);
    c.release();
  }
}

/** Venta del SIRE sembrada; `datos` (las 6 columnas) se fijan con el superusuario, que 0101 admite. */
let n = 0;
async function venta(tenant: string, cliente: ClientePrueba, datos: Record<string, string | null> = {}): Promise<string> {
  const id = await ec.venta(tenant, cliente, { numero: String(8000 + ++n) });
  const cols = Object.keys(datos);
  if (cols.length > 0) {
    await admin.query(`update venta set ${cols.map((k, i) => `${k} = $${i + 2}`).join(", ")} where id = $1`, [id, ...cols.map((k) => datos[k])]);
  }
  return id;
}

// =================================================================================================
describe("venta_inmutable (0101) · solo los 6 datos para SUNAT", () => {
  it.each([
    ["total junto con un dato permitido", "update venta set nombre_contraparte = 'NUEVO SAC', total = 1 where id = $1"],
    ["la clave junto con un dato permitido", "update venta set nombre_contraparte = 'NUEVO SAC', clave = 'x' where id = $1"],
    ["origen junto con un dato permitido", "update venta set fecha_vencimiento = '2026-11-01', origen = 'manual', propuesta_id = null where id = $1"],
    ["solo base_gravada", "update venta set base_gravada = base_gravada + 1 where id = $1"],
    ["solo periodo", "update venta set periodo = '202609' where id = $1"],
  ])("backend: %s → 42501", async (_n, sql) => {
    const id = await venta(X, cx);
    expect((await como("contapp_backend", X, [[sql, [id]]])).code).toBe("42501");
  });

  it("un UPDATE que no cambia nada (ni un dato) se rechaza con 42501 (límite)", async () => {
    const id = await venta(X, cx, { nombre_contraparte: "GUARDADO SAC" });
    expect((await como("contapp_backend", X, [["update venta set nombre_contraparte = nombre_contraparte where id = $1", [id]]])).code).toBe("42501");
  });

  it("backend: valor → otro valor y valor → NULL se admiten (la edición R-8)", async () => {
    const id = await venta(X, cx, { nombre_contraparte: "GUARDADO SAC", mod_tipo: "01" });
    expect((await como("contapp_backend", X, [["update venta set nombre_contraparte = 'OTRO SAC' where id = $1", [id]]])).code).toBe("ok");
    expect((await como("contapp_backend", X, [["update venta set nombre_contraparte = null, mod_tipo = null where id = $1", [id]]])).code).toBe("ok");
  });

  it("worker: NULL → valor sí; valor → NULL y valor → otro valor no (42501)", async () => {
    const id = await venta(X, cx, { nombre_contraparte: "GUARDADO SAC" });
    expect((await como("contapp_worker", X, [["update venta set fecha_vencimiento = '2026-11-05' where id = $1", [id]]])).code).toBe("ok");
    expect((await como("contapp_worker", X, [["update venta set nombre_contraparte = null where id = $1", [id]]])).code).toBe("42501");
    expect((await como("contapp_worker", X, [["update venta set nombre_contraparte = 'OTRO SAC' where id = $1", [id]]])).code).toBe("42501");
    // Ni escondido entre un NULL → valor de la misma sentencia.
    expect(
      (await como("contapp_worker", X, [["update venta set fecha_vencimiento = '2026-11-05', nombre_contraparte = 'OTRO SAC' where id = $1", [id]]])).code,
    ).toBe("42501");
  });

  it("RLS: el backend de otro estudio no alcanza la venta (0 filas, sin cambio)", async () => {
    const id = await venta(X, cx);
    const r = await como("contapp_backend", Y, [["update venta set nombre_contraparte = 'INTRUSO SAC' where id = $1", [id]]]);
    expect([r.code, r.rowCount]).toEqual(["ok", 0]);
  });

  it("superusuario: un monto sigue rechazado; y una columna futura queda protegida sin tocar el trigger", async () => {
    const id = await venta(X, cx);
    expect((await como(null, X, [["update venta set total = 1 where id = $1", [id]]])).code).toBe("42501");
    const r = await como(null, X, [
      ["alter table venta add column columna_futura_r2 integer"],
      ["update venta set columna_futura_r2 = 1 where id = $1", [id]],
    ]);
    expect(r.code).toBe("42501");
  });

  it("contapp_app (login, NOINHERIT) sin SET ROLE no puede actualizar venta", async () => {
    const id = await venta(X, cx);
    expect((await como("contapp_app", X, [["update venta set nombre_contraparte = 'X SAC' where id = $1", [id]]])).code).toBe("42501");
  });

  it.each([
    ["contapp_backend", "alter table venta disable trigger venta_inmutable"],
    ["contapp_worker", "alter table venta disable trigger venta_inmutable"],
    ["contapp_backend", "set session_replication_role = replica"],
    ["contapp_worker", "set session_replication_role = replica"],
    ["contapp_worker", "alter function public.venta_inmutable() owner to contapp_worker"],
    ["contapp_backend", "create or replace function public.venta_inmutable() returns trigger language plpgsql as $$ begin return new; end $$"],
    ["contapp_worker", "drop trigger compra_version_datos_completar on public.compra_version"],
    ["contapp_backend", "alter table compra_version disable trigger compra_version_datos_completar"],
  ])("%s no puede «%s» (42501)", async (rol, sql) => {
    expect((await como(rol, X, [[sql]])).code).toBe("42501");
  });

  it("purgador: sin UPDATE en venta; su DELETE del cliente en purga sigue funcionando", async () => {
    const id = await venta(X, cx, { nombre_contraparte: "GUARDADO SAC" });
    const guc = { "app.cliente_purga": cx.id };
    expect((await como("contapp_purgador", X, [["update venta set nombre_contraparte = null where id = $1", [id]]], guc)).code).toBe("42501");
    const r = await como("contapp_purgador", X, [["delete from venta where id = $1", [id]]], guc);
    expect([r.code, r.rowCount]).toEqual(["ok", 1]);
  });
});

// =================================================================================================
const SQL_COMPLETAR = "select public.completar_datos_compras($1::uuid, $2, $3::jsonb) as n";
const vigenteDe = async (compraId: string) =>
  (
    await admin.query(
      `select v.n, v.car, v.fecha_vencimiento::text as fv, to_char(v.mod_fecha, 'YYYY-MM-DD') as mod_fecha, rtrim(v.mod_tipo) as mod_tipo,
              v.mod_serie, v.mod_numero from compra c join compra_version v on v.compra_id = c.id where c.id = $1 order by v.n`,
      [compraId],
    )
  ).rows;

/** Completa como worker y devuelve el resultado y las versiones dentro de la MISMA transacción (luego se revierte). */
async function completarYLeer(tenant: string, cliente: string, periodo: string, datos: unknown[], compraId: string) {
  return como("contapp_worker", tenant, [
    [SQL_COMPLETAR, [cliente, periodo, JSON.stringify(datos)]],
    [
      `select (select count(*) from compra_version where compra_id = $1)::int as versiones,
              (select json_agg(json_build_object('n', n, 'car', car, 'mod_tipo', rtrim(mod_tipo), 'mod_serie', mod_serie) order by n)
                 from compra_version where compra_id = $1) as v`,
      [compraId],
    ],
  ]);
}

describe("completar_datos_compras (0101) · SECURITY DEFINER", () => {
  it("search_path fijo, SECURITY DEFINER del migrador y EXECUTE solo para contapp_worker", async () => {
    const r = await admin.query(
      `select p.prosecdef, p.proowner::regrole::text as dueno, p.proconfig,
              has_function_privilege('contapp_worker', p.oid, 'EXECUTE') as worker,
              has_function_privilege('contapp_backend', p.oid, 'EXECUTE') as backend,
              has_function_privilege('contapp_app', p.oid, 'EXECUTE') as app,
              has_function_privilege('contapp_platform', p.oid, 'EXECUTE') as platform,
              has_function_privilege('contapp_purgador', p.oid, 'EXECUTE') as purgador,
              has_function_privilege('contapp_auth', p.oid, 'EXECUTE') as auth,
              has_function_privilege('public', p.oid, 'EXECUTE') as publico
         from pg_proc p where p.oid = 'public.completar_datos_compras(uuid, text, jsonb)'::regprocedure`,
    );
    expect(r.rows[0]).toMatchObject({
      prosecdef: true,
      dueno: "contapp_migrator",
      proconfig: ["search_path=pg_catalog, pg_temp"],
      worker: true,
      backend: false,
      app: false,
      platform: false,
      purgador: false,
      auth: false,
      publico: false,
    });
  });

  it.each(["contapp_backend", "contapp_platform", "contapp_app"])("%s no la ejecuta (42501)", async (rol) => {
    const c = await ec.compra(X, cx);
    expect((await como(rol, X, [[SQL_COMPLETAR, [cx.id, c.periodo, JSON.stringify([{ clave: c.clave, car: "INTRUSO" }])]]])).code).toBe("42501");
  });

  it("un objeto temporal del worker no sombrea nada dentro de la función (pg_temp va último)", async () => {
    const c = await ec.compra(X, cx);
    const r = await como("contapp_worker", X, [
      ["create temp table compra_version (id int)"],
      ["create temp table compra (id int)"],
      [SQL_COMPLETAR, [cx.id, c.periodo, JSON.stringify([{ clave: c.clave, car: "CARR2TEMP" }])]],
    ]);
    // Sin permiso TEMP el intento ni empieza (también vale): lo que no puede pasar es que la función escriba en otra tabla.
    expect(["ok", "42501"]).toContain(r.code);
    if (r.code === "ok") expect(r.rows[0]).toEqual({ n: 1 });
  });

  it("otro estudio: con app.tenant_id de X y el cliente de Y no completa nada", async () => {
    const cY = await ec.compra(Y, cy);
    const r = await completarYLeer(X, cy.id, cY.periodo, [{ clave: cY.clave, car: "INTRUSOR2" }], cY.id);
    expect(r.code).toBe("ok");
    expect((await vigenteDe(cY.id))[0]!.car).toBeNull();
  });

  it("sin estudio en la sesión: 42501", async () => {
    const c = await ec.compra(X, cx);
    expect((await como("contapp_worker", null, [[SQL_COMPLETAR, [cx.id, c.periodo, "[]"]]])).code).toBe("42501");
  });

  it("solo la versión vigente: con la 2 vigente, la 1 queda en NULL; no crea versión", async () => {
    const c = await ec.compra(X, cx);
    await ec.version(X, c.id, 2, { clasificada: true, accion: "clasificar" });
    const r = await completarYLeer(X, cx.id, c.periodo, [{ clave: c.clave, car: "CARR2V2" }], c.id);
    expect(r.code).toBe("ok");
    expect(r.rows[0]).toMatchObject({ versiones: 2, v: [{ n: 1, car: null }, { n: 2, car: "CARR2V2" }] });
  });

  it("compra descartada: no se completa (aunque la clave coincida)", async () => {
    const c = await ec.compra(X, cx, { origen: "agregada", usuarioId: await ec.usuarioDe(X) });
    await admin.query("update compra set descartada_en = now() where id = $1", [c.id]);
    const r = await completarYLeer(X, cx.id, c.periodo, [{ clave: c.clave, car: "CARR2DESC" }], c.id);
    expect(r.code).toBe("ok");
    expect(r.rows[0]).toMatchObject({ v: [{ n: 1, car: null }] });
  });

  it("no pisa: un CAR con valor se queda; un modificado parcial no se mezcla con otro", async () => {
    const c = await ec.compra(X, cx);
    await ec.version(X, c.id, 2, { clasificada: true, accion: "clasificar" });
    await admin.query("update compra_version set car = 'CARGUARDADO', mod_tipo = '01' where compra_id = $1 and n = 2", [c.id]);
    const r = await completarYLeer(
      X,
      cx.id,
      c.periodo,
      [{ clave: c.clave, car: "OTRO", mod_fecha: "2026-10-01", mod_tipo: "07", mod_serie: "F009", mod_numero: "77" }],
      c.id,
    );
    expect(r.code).toBe("ok");
    expect(r.rows[0]).toMatchObject({ v: [{ n: 1 }, { n: 2, car: "CARGUARDADO", mod_tipo: "01", mod_serie: null }] });
  });

  it("superusuario: un monto, un dato con valor o una versión no vigente de compra_version siguen rechazados (42501)", async () => {
    const c = await ec.compra(X, cx);
    await ec.version(X, c.id, 2, { clasificada: true, accion: "clasificar" });
    expect((await como(null, X, [["update compra_version set total = total + 1 where compra_id = $1 and n = 2", [c.id]]])).code).toBe("42501");
    expect((await como(null, X, [["update compra_version set car = 'X1' where compra_id = $1 and n = 1", [c.id]]])).code).toBe("42501");
    await admin.query("update compra_version set car = 'CARGUARDADO' where compra_id = $1 and n = 2", [c.id]);
    expect((await como(null, X, [["update compra_version set car = 'CAROTRO' where compra_id = $1 and n = 2", [c.id]]])).code).toBe("42501");
    expect((await como(null, X, [["update compra_version set car = null where compra_id = $1 and n = 2", [c.id]]])).code).toBe("42501");
  });
});
