// Spec 037 · T2 (rojo hasta 0095) · D-2, CA-6: los triggers de solo insercion de las 13 tablas de purga y de `auditoria`.
// Fuera de la purga, DELETE, UPDATE y TRUNCATE (tambien TRUNCATE ... CASCADE) dan 42501 a contapp_backend, contapp_worker y
// contapp_migrator aunque fijen `app.cliente_purga`/`app.purga_modo`; contapp_purgador borra por fila SOLO las del cliente de
// `app.cliente_purga` (hijas sin cliente_id por su padre) y dentro de su estudio (`app.tenant_id`, RLS forzada): ni las de otro cliente
// del mismo estudio ni las de otro estudio aunque falsee `app.cliente_purga` o `app.tenant_id`. `auditoria`: anonimizar
// ({"anonimizado": true}, modo `cliente`) y borrar > 5 años (modo `retencion`), nada mas.
// Todo con el superusuario + SET LOCAL ROLE en transacciones que siempre se revierten (`enRol`, `intento`).
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { abrirAdmin } from "./auth-soporte";
import {
  CLASIFICACION,
  EscenarioPurga,
  MIGRATOR,
  NO_TOCA,
  ORDEN_PURGA,
  PURGADOR,
  SOLO_INSERCION,
  TABLAS_PURGA,
  contarDe,
  enRol,
  huellas,
  intento,
  sqlActualizar,
  sqlBorrar,
  sqlTruncar,
  type ClienteSembrado,
} from "./cliente-purga-soporte";

let admin: Pool;
let ep: EscenarioPurga;
let E: string;
let F: string;
let A: ClienteSembrado;
let B: ClienteSembrado;
let C: ClienteSembrado;

const SOLO = SOLO_INSERCION.map((s) => s.tabla);
const ROLES_FUERA = ["contapp_backend", "contapp_worker", MIGRATOR] as const;
const ANON = '{"anonimizado": true}';

beforeAll(async () => {
  admin = abrirAdmin(4);
  ep = new EscenarioPurga(admin);
  E = await ep.estudioPurga();
  F = await ep.estudioPurga();
  A = await ep.sembrar(E);
  B = await ep.sembrar(E);
  C = await ep.sembrar(F);
  // H-1: el mismo RUC de A cacheado en F (otro estudio): la purga de A borra solo la cache de CIIU de E.
  await admin.query(`insert into gnd_ciiu (tenant_id, ruc, ciiu) values ($1, $2, '4711')`, [F, A.ruc]);
}, 120_000);

afterAll(async () => {
  await ep?.limpiar();
  await ep?.cerrar();
  await admin?.end();
});

/** { tabla: desenlace } de `sql(tabla)` con los valores dados, cada intento deshecho. */
async function porTabla(
  rol: string,
  ctx: Parameters<typeof enRol>[2],
  tablas: readonly string[],
  sql: (t: string) => string,
  values: unknown[] = [],
): Promise<Record<string, string>> {
  return enRol(admin, rol, ctx, async (s) => {
    const out: Record<string, string> = {};
    for (const t of tablas) out[t] = await intento(s, sql(t), sql(t).includes("$1") ? values : []);
    return out;
  });
}
const todos = <V>(tablas: readonly string[], v: V): Record<string, V> => Object.fromEntries(tablas.map((t) => [t, v]));
const fueraDe = (r: Record<string, string>, permitidos: string[]): Record<string, string> =>
  Object.fromEntries(Object.entries(r).filter(([, v]) => !permitidos.includes(v)));

// =================================================================================================
describe("D-2 · catalogo de los triggers de solo insercion", () => {
  it("cada una de las 13 y auditoria tiene un trigger BEFORE TRUNCATE por sentencia (cubre TRUNCATE ... CASCADE)", async () => {
    const r = await admin.query(
      `select c.relname::text as tabla, bool_or((t.tgtype & 32) <> 0 and (t.tgtype & 1) = 0 and (t.tgtype & 2) <> 0) as truncate
         from pg_class c left join pg_trigger t on t.tgrelid = c.oid and not t.tgisinternal
        where c.relnamespace = 'public'::regnamespace and c.relname = any($1::text[])
        group by 1 order by 1`,
      [[...SOLO, "auditoria"]],
    );
    const sin = r.rows.filter((x) => !x.truncate).map((x) => x.tabla);
    expect(sin, "tablas sin BEFORE TRUNCATE").toEqual([]);
  });

  it("sus funciones de trigger son SECURITY INVOKER (current_user es quien borra), de contapp_migrator, con search_path fijo y sin EXECUTE para PUBLIC", async () => {
    const r = await admin.query(
      `select distinct p.oid::regprocedure::text as funcion, p.prosecdef, pg_get_userbyid(p.proowner) as dueno, p.proconfig as config,
              has_function_privilege('public', p.oid, 'EXECUTE') as publico
         from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid
        where c.relnamespace = 'public'::regnamespace and c.relname = any($1::text[]) and not t.tgisinternal
          and (t.tgtype & 2) <> 0 and ((t.tgtype & 8) <> 0 or (t.tgtype & 32) <> 0)`,
      [[...SOLO, "auditoria"]],
    );
    expect(r.rows.length).toBeGreaterThan(0);
    for (const f of r.rows) {
      expect({ definer: f.prosecdef, dueno: f.dueno, config: f.config, publico: f.publico }, f.funcion).toEqual({
        definer: false,
        dueno: MIGRATOR,
        config: ["search_path=pg_catalog, pg_temp"],
        publico: false,
      });
    }
  });
});

// =================================================================================================
describe("CA-6 · fuera de la purga: backend, worker y migrator reciben 42501 aunque fijen app.cliente_purga", () => {
  const ctx = () => ({ tenantId: E, clientePurga: A.id, purgaModo: "cliente" });

  it.each(ROLES_FUERA)("%s: DELETE de las filas de A en las 13 da 42501", async (rol) => {
    expect(await porTabla(rol, ctx(), SOLO, sqlBorrar, [A.id])).toEqual(todos(SOLO, "42501"));
  });

  it.each(ROLES_FUERA)("%s: UPDATE de las filas de A da 42501 (salvo las dos de importaciones, que solo prohiben borrar)", async (rol) => {
    const conUpdate = SOLO_INSERCION.filter((s) => s.update).map((s) => s.tabla);
    expect(await porTabla(rol, ctx(), conUpdate, sqlActualizar, [A.id])).toEqual(todos(conUpdate, "42501"));
  });

  it.each(ROLES_FUERA)("%s: TRUNCATE ... CASCADE de cada una y de cliente da 42501", async (rol) => {
    const tablas = [...SOLO, "cliente"];
    expect(await porTabla(rol, ctx(), tablas, sqlTruncar)).toEqual(todos(tablas, "42501"));
  });

  it.each(ROLES_FUERA)("%s: auditoria no se anonimiza, no se borra (ni la de > 5 años) ni se trunca aunque fije app.purga_modo", async (rol) => {
    const r = await enRol(admin, rol, { tenantId: E, clientePurga: A.id, purgaModo: "cliente" }, async (s) => ({
      anonimizar: await intento(s, `update public.auditoria set datos = $2::jsonb where ${CLASIFICACION.auditoria!.filtro}`, [A.id, ANON]),
      borrar: await intento(s, sqlBorrar("auditoria"), [A.id]),
      truncar: await intento(s, "truncate table public.auditoria"),
    }));
    const retencion = await enRol(admin, rol, { tenantId: E, purgaModo: "retencion" }, (s) =>
      intento(s, "delete from public.auditoria where id = $1", [A.auditoria.vieja]),
    );
    expect({ ...r, retencion }).toEqual({ anonimizar: "42501", borrar: "42501", truncar: "42501", retencion: "42501" });
  });
});

// =================================================================================================
describe("D-2 · contapp_purgador con el cliente fijado en app.cliente_purga", () => {
  it("borra las filas de A en las 13 (hijas antes que padres) y deja intactas las de B", async () => {
    const r = await enRol(admin, PURGADOR, { tenantId: E, clientePurga: A.id }, async (s) => {
      const borrado: Record<string, string> = {};
      for (const t of SOLO) {
        const x = await s.q(sqlBorrar(t), [A.id]);
        borrado[t] = x.ok ? (x.filas > 0 ? "toca" : "sin_filas") : x.code;
      }
      const restanA: Record<string, number> = {};
      const restanB: Record<string, number> = {};
      for (const t of SOLO) {
        restanA[t] = await contarDe(s.c, t, A.id);
        restanB[t] = await contarDe(s.c, t, B.id);
      }
      return { borrado, restanA, restanB };
    });
    expect(r.borrado).toEqual(todos(SOLO, "toca"));
    expect(r.restanA).toEqual(todos(SOLO, 0));
    expect(Object.values(r.restanB).every((n) => Number(n) > 0), JSON.stringify(r.restanB)).toBe(true);
  });

  it("no borra las de B (mismo estudio) con A fijado: 42501 o 0 filas en cada una", async () => {
    const r = await porTabla(PURGADOR, { tenantId: E, clientePurga: A.id }, SOLO, sqlBorrar, [B.id]);
    expect(fueraDe(r, NO_TOCA)).toEqual({});
  });

  it("app.tenant_id falsificado (F, el estudio de C) con A fijado: no borra las de C ni ve las de A", async () => {
    const deC = await porTabla(PURGADOR, { tenantId: F, clientePurga: A.id }, SOLO, sqlBorrar, [C.id]);
    const deA = await porTabla(PURGADOR, { tenantId: F, clientePurga: A.id }, SOLO, sqlBorrar, [A.id]);
    expect(fueraDe(deC, NO_TOCA)).toEqual({});
    expect(deA).toEqual(todos(SOLO, "sin_filas"));
  });

  it("app.cliente_purga de otro estudio (C) con app.tenant_id = E: no borra las de A ni las de B", async () => {
    const deA = await porTabla(PURGADOR, { tenantId: E, clientePurga: C.id }, SOLO, sqlBorrar, [A.id]);
    const deB = await porTabla(PURGADOR, { tenantId: E, clientePurga: C.id }, SOLO, sqlBorrar, [B.id]);
    expect(fueraDe(deA, NO_TOCA)).toEqual({});
    expect(fueraDe(deB, NO_TOCA)).toEqual({});
  });

  it.each([
    ["sin app.cliente_purga", null],
    ["app.cliente_purga vacio", ""],
    ["app.cliente_purga mal formado", "no-es-uuid"],
    ["app.cliente_purga de un cliente inexistente", "00000000-0000-4000-8000-000000000037"],
  ])("%s: no borra nada de A", async (_n, valor) => {
    const r = await porTabla(PURGADOR, { tenantId: E, clientePurga: valor }, SOLO, sqlBorrar, [A.id]);
    // Un valor mal formado puede fallar al convertirse (22P02); lo que nunca puede es borrar.
    expect(fueraDe(r, [...NO_TOCA, "22P02"])).toEqual({});
  });

  it("sin app.tenant_id no ve nada: 0 filas aunque fije a A", async () => {
    expect(await porTabla(PURGADOR, { clientePurga: A.id }, SOLO, sqlBorrar, [A.id])).toEqual(todos(SOLO, "sin_filas"));
  });

  it("UPDATE y TRUNCATE ... CASCADE dan 42501 tambien al purgador con A fijado", async () => {
    const upd = await porTabla(PURGADOR, { tenantId: E, clientePurga: A.id }, SOLO, sqlActualizar, [A.id]);
    const trunc = await porTabla(PURGADOR, { tenantId: E, clientePurga: A.id }, [...SOLO, "cliente", "auditoria"], sqlTruncar);
    expect(upd).toEqual(todos(SOLO, "42501"));
    expect(trunc).toEqual(todos([...SOLO, "cliente", "auditoria"], "42501"));
  });

  it("purga completa de A en ORDEN_PURGA: cada DELETE toca filas, A queda en 0 y B (E) y C (F) quedan iguales (conteo y huella)", async () => {
    const antesB = await huellas(admin, B.id);
    const antesC = await huellas(admin, C.id);
    const r = await enRol(admin, PURGADOR, { tenantId: E, clientePurga: A.id }, async (s) => {
      const borrado: Record<string, string> = {};
      for (const t of ORDEN_PURGA) {
        const x = await s.q(sqlBorrar(t), [A.id]);
        borrado[t] = x.ok ? (x.filas > 0 ? "toca" : "sin_filas") : `${x.code} ${x.message}`;
      }
      await s.c.query("RESET ROLE");
      const quedanA = Object.entries(await huellas(s.c, A.id))
        .filter(([, h]) => h.n > 0)
        .map(([t]) => t);
      // Tras borrar `cliente` el filtro por clave RUC ya no encuentra a A: la cache de CIIU se cuenta por su RUC directamente.
      const ciiuA = await s.c.query("select tenant_id from public.gnd_ciiu where ruc = $1 order by 1", [A.ruc]);
      return { borrado, quedanA, ciiuA: ciiuA.rows.map((f) => f.tenant_id), b: await huellas(s.c, B.id), c: await huellas(s.c, C.id) };
    });
    expect(r.borrado).toEqual(todos(ORDEN_PURGA, "toca"));
    expect(r.quedanA).toEqual([]);
    expect(r.ciiuA, "cache de CIIU del RUC de A: solo queda la de F").toEqual([F]);
    expect(r.b).toEqual(antesB);
    expect(r.c).toEqual(antesC);
    expect(Object.keys(antesB).sort()).toEqual(TABLAS_PURGA);
  });
});

// =================================================================================================
describe("D-5/D-8 · auditoria con contapp_purgador", () => {
  const anonimizar = (filtroDe: string) =>
    `update public.auditoria set datos = $2::jsonb where ${filtroDe}`;
  const deA = CLASIFICACION.auditoria!.filtro;

  it("modo cliente con A fijado: anonimiza TODAS las filas de A (cliente_id o entidad_id) a exactamente {\"anonimizado\": true}", async () => {
    const r = await enRol(admin, PURGADOR, { tenantId: E, clientePurga: A.id, purgaModo: "cliente" }, async (s) => {
      const x = await s.q(anonimizar(deA), [A.id, ANON]);
      const filas = await s.c.query(`select id, datos from public.auditoria where ${deA}`, [A.id]);
      return { x, filas: filas.rows };
    });
    expect(r.x.ok ? "ok" : r.x.code).toBe("ok");
    expect(r.filas.length).toBeGreaterThanOrEqual(3);
    for (const f of r.filas) expect(f.datos, f.id).toEqual({ anonimizado: true });
    const ids = r.filas.map((f: { id: string }) => f.id);
    for (const id of [A.auditoria.conCliente, A.auditoria.porEntidad, A.auditoria.vieja]) expect(ids).toContain(id);
  });

  it("modo cliente: otro contenido de datos, otra columna, las filas de B, sin modo o con modo retencion: no anonimiza", async () => {
    const ctx = { tenantId: E, clientePurga: A.id, purgaModo: "cliente" };
    const r = await enRol(admin, PURGADOR, ctx, async (s) => ({
      conRuc: await intento(s, anonimizar(deA), [A.id, '{"anonimizado": true, "ruc": "1"}']),
      vacio: await intento(s, anonimizar(deA), [A.id, "{}"]),
      falso: await intento(s, anonimizar(deA), [A.id, '{"anonimizado": false}']),
      accion: await intento(s, `update public.auditoria set accion = 'cliente.creado' where ${deA}`, [A.id]),
      deB: await intento(s, anonimizar(deA), [B.id, ANON]),
    }));
    const sinModo = await enRol(admin, PURGADOR, { tenantId: E, clientePurga: A.id }, (s) => intento(s, anonimizar(deA), [A.id, ANON]));
    const retencion = await enRol(admin, PURGADOR, { tenantId: E, clientePurga: A.id, purgaModo: "retencion" }, (s) =>
      intento(s, anonimizar(deA), [A.id, ANON]),
    );
    expect(fueraDe({ ...r, sinModo, retencion }, NO_TOCA)).toEqual({});
    expect(r.accion).toBe("42501");
  });

  it("modo cliente: no borra la auditoria de A (se conserva anonimizada)", async () => {
    const r = await enRol(admin, PURGADOR, { tenantId: E, clientePurga: A.id, purgaModo: "cliente" }, (s) =>
      intento(s, sqlBorrar("auditoria"), [A.id]),
    );
    expect(NO_TOCA).toContain(r);
  });

  it("modo retencion: borra solo lo de > 5 años del estudio de app.tenant_id", async () => {
    const r = await enRol(admin, PURGADOR, { tenantId: E, purgaModo: "retencion" }, async (s) => ({
      vieja: await intento(s, "delete from public.auditoria where id = $1", [A.auditoria.vieja]),
      reciente: await intento(s, "delete from public.auditoria where id = $1", [A.auditoria.conCliente]),
      ajena: await intento(s, "delete from public.auditoria where id = $1", [C.auditoria.vieja]),
    }));
    expect(r.vieja).toBe("toca");
    expect(NO_TOCA).toContain(r.reciente);
    expect(r.ajena).toBe("sin_filas");
  });

  it("modo cliente no borra lo viejo y sin modo tampoco", async () => {
    const cliente = await enRol(admin, PURGADOR, { tenantId: E, clientePurga: A.id, purgaModo: "cliente" }, (s) =>
      intento(s, "delete from public.auditoria where id = $1", [A.auditoria.vieja]),
    );
    const sinModo = await enRol(admin, PURGADOR, { tenantId: E }, (s) =>
      intento(s, "delete from public.auditoria where id = $1", [A.auditoria.vieja]),
    );
    expect(fueraDe({ cliente, sinModo }, NO_TOCA)).toEqual({});
  });
});
