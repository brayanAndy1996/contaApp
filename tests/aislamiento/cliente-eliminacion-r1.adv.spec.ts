/* eslint-disable @typescript-eslint/no-explicit-any -- filas de pg sin tipar, como el resto del soporte de aislamiento */
// Spec 037 · T15 · ronda adversarial 1 (BD). Ataques sobre 0095 con los roles REALES (withTenant de @contapp/db) y el superusuario solo
// para sembrar, mover fechas y mirar. Cada prueba que quede en rojo es un hallazgo (ver el informe de T15): no se debilita.
//   R1-1  barrido: tras purgar A no queda su RUC, su razón social ni el centinela de su credencial en NINGUNA tabla (también las que
//         no tienen cliente_id: la caché de CIIU guarda el RUC del propio cliente, spec 027 R-14).
//   R1-2  inventario (D-6): una tabla futura con `clientes uuid[]` no queda sin clasificar.
//   R1-3  inventario (D-6): toda tabla del estudio con una columna `ruc` (identifica al cliente sin cliente_id) está clasificada.
//   R1-4  contapp_migrator (único con EXECUTE en interno.cliente_purgar) con app.tenant_id / app.cliente_purga / app.purga_modo falsos.
//   R1-5  retención: borde de ±1 minuto alrededor de 5 años, con la zona horaria de la sesión en America/Lima y en Pacific/Kiritimati.
//   R1-6  reactivar en plazo por INSERT … ON CONFLICT DO UPDATE (otra forma de UPDATE OF archivado_at) da P0001.
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { abrirAdmin } from "./auth-soporte";
import {
  EscenarioEliminacion,
  SQL,
  cod,
  ejecutar,
  huellas,
  jsonDe,
  motivo,
  texto,
  type ClienteSembrado,
  type ContappDb,
} from "./cliente-eliminacion-soporte";
import { CLASIFICACION, MIGRATOR, TABLAS_PURGA, enRol, sinClasificar } from "./cliente-purga-soporte";

let admin: Pool;
let ep: EscenarioEliminacion;
let backend: ContappDb;
let worker: ContappDb;
let E: string;
let F: string;
let d1: string;

beforeAll(async () => {
  admin = abrirAdmin(6);
  ep = new EscenarioEliminacion(admin);
  backend = ep.db("contapp_backend", 3);
  worker = ep.db("contapp_worker", 3);
  E = await ep.estudioPurga();
  F = await ep.estudioPurga();
  d1 = await ep.dueno(E);
}, 240_000);

afterAll(async () => {
  await ep?.limpiar();
  await ep?.cerrarTodo();
  await admin?.end();
});

const solicitar = (c: { id: string; ruc: string }, tenantId = E, userId = d1) =>
  ejecutar(backend, { tenantId, userId }, SQL.solicitar, [c.id, c.ruc]);

async function vencido(tenantId = E, userId = d1): Promise<ClienteSembrado> {
  const a = await ep.clienteCompleto(tenantId);
  const r = await solicitar(a, tenantId, userId);
  expect(cod(r), texto(r)).toBe("ok");
  await ep.vencer(a.id);
  return a;
}

/** Tablas base de todos los esquemas que no son del sistema, con si tienen tenant_id. */
async function todasLasTablas(): Promise<{ tabla: string; conTenant: boolean }[]> {
  const r = await admin.query(
    `select format('%I.%I', t.table_schema, t.table_name) as tabla,
            exists (select 1 from information_schema.columns c
                     where c.table_schema = t.table_schema and c.table_name = t.table_name and c.column_name = 'tenant_id') as con_tenant
       from information_schema.tables t
      where t.table_type = 'BASE TABLE' and t.table_schema not in ('pg_catalog', 'information_schema', 'drizzle')
        and t.table_schema !~ '^pg_'
      order by 1`,
  );
  return r.rows.map((f: any) => ({ tabla: String(f.tabla), conTenant: Boolean(f.con_tenant) }));
}

// =================================================================================================
describe("R1-1 · barrido: tras purgar A nada lo nombra en ninguna tabla", () => {
  it("ni el RUC, ni la razón social, ni el centinela de la credencial de A quedan en ninguna fila del estudio ni global", async () => {
    const A = await vencido();
    // La caché de CIIU (spec 027, R-14: «CIIU del proveedor y del cliente») guarda el RUC del propio cliente; la escribe el worker.
    await worker.withTenant({ tenantId: E }, (tx) =>
      tx.query("select public.gnd_ciiu_guardar($1::jsonb)", [JSON.stringify([{ ruc: A.ruc, ciiu: "4711" }])]),
    );
    const r = await ejecutar(worker, { tenantId: E }, SQL.purgar, [A.id]);
    expect(jsonDe(r)?.estado, texto(r)).toBe("purgada");

    const agujas = [A.ruc, A.razonSocial, A.centinela];
    const hallazgos: string[] = [];
    for (const { tabla, conTenant } of await todasLasTablas()) {
      const donde = conTenant ? "where x.tenant_id = $4::uuid" : "";
      const q = await admin.query(
        `select count(*) filter (where strpos(x::text, $1) > 0)::int as ruc,
                count(*) filter (where strpos(x::text, $2) > 0)::int as rs,
                count(*) filter (where strpos(x::text, $3) > 0)::int as cent
           from ${tabla} x ${donde}`,
        conTenant ? [...agujas, E] : agujas,
      );
      const f = q.rows[0];
      for (const [k, n] of Object.entries(f)) if (Number(n) > 0) hallazgos.push(`${tabla}:${k}=${n}`);
    }
    expect(hallazgos, "restos de A tras la purga").toEqual([]);
  }, 120_000);
});

// =================================================================================================
describe("R1-2/R1-3 · inventario (D-6): lo que nombra a un cliente sin `cliente_id uuid` también cuenta", () => {
  it("una tabla nueva con `clientes uuid[]` (lista de clientes, p. ej. una pre-asignación) sale sin clasificar", async () => {
    const c = await admin.connect();
    try {
      await c.query("BEGIN");
      await c.query(
        "create table public.adv037_preasignacion (tenant_id uuid not null, id uuid primary key, clientes uuid[] not null)",
      );
      const sin = await sinClasificar(c);
      expect(sin, "la tabla con clientes uuid[] no la ve el inventario").toContain("adv037_preasignacion");
    } finally {
      await c.query("ROLLBACK").catch(() => undefined);
      c.release(true);
    }
  });

  it("toda tabla del estudio con una columna `ruc` (identifica al cliente sin cliente_id) está clasificada", async () => {
    const r = await admin.query(
      `select c.table_name::text as t from information_schema.columns c
        where c.table_schema = 'public' and c.column_name = 'ruc'
          and exists (select 1 from information_schema.columns k
                       where k.table_schema = c.table_schema and k.table_name = c.table_name and k.column_name = 'tenant_id')
        order by 1`,
    );
    const conRuc = r.rows.map((f: any) => String(f.t));
    expect(conRuc.length, "sanidad: hay tablas del estudio con ruc").toBeGreaterThan(0);
    expect(conRuc.filter((t) => !(t in CLASIFICACION)), "tablas con el RUC del cliente fuera de D-6").toEqual([]);
  });
});

// =================================================================================================
describe("R1-4 · contapp_migrator llama a interno.cliente_purgar con app.* falsificados", () => {
  let A: ClienteSembrado; // E, vencido
  let B: ClienteSembrado; // E, sin solicitud
  let C: ClienteSembrado; // F, vencido

  beforeAll(async () => {
    A = await vencido();
    B = await ep.sembrar(E);
    const dF = await ep.dueno(F);
    C = await vencido(F, dF);
  }, 240_000);

  const PURGAR = "select interno.cliente_purgar($1::uuid) as r";

  it("con app.tenant_id = F (el de C) no purga a A ni a C por el id de A: P0001 y nada cambia", async () => {
    const antesA = await huellas(admin, A.id);
    const antesC = await huellas(admin, C.id);
    await enRol(admin, MIGRATOR, { tenantId: F, clientePurga: A.id, purgaModo: "cliente" }, async (s) => {
      const r = await s.q(PURGAR, [A.id]);
      expect(r.ok ? "ok" : r.code).toBe("P0001");
      expect(await huellas(s.c, A.id)).toEqual(Object.fromEntries(TABLAS_PURGA.map((t) => [t, { n: 0, hash: "" }])));
    });
    expect(await huellas(admin, A.id)).toEqual(antesA);
    expect(await huellas(admin, C.id)).toEqual(antesC);
  });

  it("con app.tenant_id = E y el id de B (sin solicitud) da P0001 aunque app.cliente_purga = B y app.purga_modo = cliente", async () => {
    await enRol(admin, MIGRATOR, { tenantId: E, clientePurga: B.id, purgaModo: "cliente" }, async (s) => {
      const r = await s.q(PURGAR, [B.id]);
      expect(r.ok ? "ok" : r.code).toBe("P0001");
      const n = await s.c.query("select count(*)::int as n from public.compra where cliente_id = $1", [B.id]);
      expect(n.rows[0].n).toBeGreaterThan(0);
    });
  });

  it("con A vencido y app.cliente_purga = B / purga_modo = cliente fijados antes: purga solo A, B y su auditoría quedan iguales y los app.* vuelven", async () => {
    const antesB = await huellas(admin, B.id, [...TABLAS_PURGA, "auditoria", "auditoria_descifrado"]);
    await enRol(admin, MIGRATOR, { tenantId: E, clientePurga: B.id, purgaModo: "cliente" }, async (s) => {
      const r = await s.q(PURGAR, [A.id]);
      expect(r.ok ? r.rows[0].r.estado : r.code).toBe("purgada");
      // Mirar como superusuario dentro de la MISMA transacción (la RLS de notificacion es por usuario) y volver al rol.
      await s.c.query("reset role");
      expect(await huellas(s.c, B.id, [...TABLAS_PURGA, "auditoria", "auditoria_descifrado"])).toEqual(antesB);
      await s.c.query(`set local role ${MIGRATOR}`);
      const g = await s.c.query(
        "select current_setting('app.cliente_purga', true) as c, current_setting('app.purga_modo', true) as m, current_user::text as u",
      );
      expect(g.rows[0]).toEqual({ c: B.id, m: "cliente", u: MIGRATOR });
      // Con los app.* falsos ya restaurados, el migrator sigue sin poder anonimizar ni borrar la auditoría de B.
      const upd = await s.q(`update public.auditoria set datos = '{"anonimizado": true}'::jsonb where cliente_id = $1`, [B.id]);
      expect(upd.ok ? `toca ${upd.filas}` : upd.code).toBe("42501");
    });
  });
});

// =================================================================================================
describe("R1-5 · retención: borde de 5 años al minuto, con la zona horaria de la sesión", () => {
  it.each(["America/Lima", "Pacific/Kiritimati"])("%s: borra la de 5 años + 1 min y deja la de 5 años - 1 min (ambas tablas)", async (tz) => {
    const T = await ep.estudioPurga();
    const ins = async (offset: string): Promise<{ a: string; d: string }> => {
      const a = await admin.query(
        `insert into auditoria (tenant_id, ocurrida_en, actor_tipo, accion, entidad, datos)
         values ($1, date_trunc('milliseconds', now() - interval '5 years' + $2::interval), 'sistema', 'cliente.archivado', 'cliente',
                 '{}'::jsonb) returning id`,
        [T, offset],
      );
      const d = await admin.query(
        `insert into auditoria_descifrado (tenant_id, credencial_id, tipo, motivo, resultado, created_at)
         values ($1, gen_random_uuid(), 'sol', 'adv.037', 'ok', date_trunc('milliseconds', now() - interval '5 years' + $2::interval))
         returning id`,
        [T, offset],
      );
      return { a: a.rows[0].id, d: d.rows[0].id };
    };
    const vieja = await ins("-1 minute");
    const joven = await ins("+1 minute");
    const r = await worker.withTenant({ tenantId: T }, async (tx) => {
      await tx.query(`select set_config('timezone', $1, true)`, [tz]);
      return (await tx.query(SQL.retencion)).rows[0].r;
    });
    expect(r).toEqual({ auditoria: 1, descifrado: 1 });
    const quedan = await admin.query(
      `select (select array_agg(id::text order by id) from auditoria where tenant_id = $1) as a,
              (select array_agg(id::text order by id) from auditoria_descifrado where tenant_id = $1) as d`,
      [T],
    );
    expect(quedan.rows[0]).toEqual({ a: [joven.a], d: [joven.d] });
    void vieja;
  });
});

// =================================================================================================
describe("R1-6 · reactivar en plazo por otra forma de UPDATE OF archivado_at", () => {
  it("INSERT … ON CONFLICT (id) DO UPDATE SET archivado_at = null con una eliminación pendiente da P0001 cliente_en_eliminacion", async () => {
    const X = await ep.clienteSimple(E);
    expect(cod(await solicitar(X))).toBe("ok");
    const r = await ejecutar(
      backend,
      { tenantId: E, userId: d1 },
      "insert into public.cliente select * from public.cliente where id = $1::uuid on conflict (id) do update set archivado_at = null",
      [X.id],
      { revertir: true },
    );
    expect(motivo(r), texto(r)).toBe("P0001 cliente_en_eliminacion");
    const f = await admin.query("select archivado_at from cliente where id = $1", [X.id]);
    expect(f.rows[0].archivado_at).not.toBeNull();
  });
});
