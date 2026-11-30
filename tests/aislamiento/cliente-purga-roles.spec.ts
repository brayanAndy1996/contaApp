// Spec 037 · T2 (rojo hasta 0095) · D-1, CA-6: el rol `contapp_purgador` y lo que alcanza.
// Atributos (NOLOGIN, NOINHERIT, sin BYPASSRLS, sin contraseña), sin miembros, nadie hace SET ROLE a el (ni la app ni contapp_migrator),
// dueño solo de `interno.cliente_purgar(uuid)` e `interno.auditoria_retener()` (EXECUTE solo contapp_migrator; el worker entra por las
// publicas), privilegios exactos por tabla (SELECT y DELETE en las de purga; anonimizar y retencion en auditoria) y politicas por
// `app.tenant_id` (RLS forzada: borra solo en su estudio). T16 (H-1): `gnd_ciiu` (cache de CIIU por RUC) entra a la purga con SELECT y
// DELETE exactos y la politica por `app.tenant_id`.
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { abrirAdmin, abrirApp } from "./auth-soporte";
import {
  EscenarioPurga,
  FUNCIONES_037,
  FUNCIONES_INTERNAS_037,
  MIGRATOR,
  PURGADOR,
  ROLES_APP,
  TABLAS_PURGA,
  enRol,
  intento,
  sqlBorrar,
  type ClienteSembrado,
} from "./cliente-purga-soporte";

let admin: Pool;
let app: Pool;
let ep: EscenarioPurga;
let A: ClienteSembrado;
let C: ClienteSembrado;

beforeAll(async () => {
  admin = abrirAdmin(4);
  app = abrirApp(2);
  ep = new EscenarioPurga(admin);
  A = await ep.sembrar(await ep.estudioPurga());
  C = await ep.sembrar(await ep.estudioPurga());
  // El mismo RUC de A cacheado en el estudio de C (p. ej. A es proveedor de un cliente de F): la purga de A no lo toca.
  await admin.query(`insert into gnd_ciiu (tenant_id, ruc, ciiu) values ($1, $2, '4711')`, [C.tenantId, A.ruc]);
}, 120_000);

afterAll(async () => {
  await ep?.limpiar();
  await ep?.cerrar();
  await app?.end();
  await admin?.end();
});

async function codigo(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "ok";
  } catch (e) {
    return String((e as { code?: string }).code ?? "sin_codigo");
  }
}

async function existe(): Promise<boolean> {
  return (await admin.query("select to_regrole($1) is not null as e", [PURGADOR])).rows[0].e as boolean;
}

// =================================================================================================
describe("D-1 · atributos y pertenencia", () => {
  it("existe con NOLOGIN, NOINHERIT, NOBYPASSRLS, NOSUPERUSER, NOCREATEROLE, NOCREATEDB, NOREPLICATION y sin contraseña", async () => {
    const r = await admin.query(
      `select rolcanlogin, rolinherit, rolbypassrls, rolsuper, rolcreaterole, rolcreatedb, rolreplication,
              rolpassword is null as sin_contrasena
         from pg_authid where rolname = $1`,
      [PURGADOR],
    );
    expect(r.rows).toEqual([
      {
        rolcanlogin: false,
        rolinherit: false,
        rolbypassrls: false,
        rolsuper: false,
        rolcreaterole: false,
        rolcreatedb: false,
        rolreplication: false,
        sin_contrasena: true,
      },
    ]);
  });

  it("no tiene miembros ni es miembro de nadie; ningun rol que no sea superusuario lo alcanza", async () => {
    expect(await existe()).toBe(true);
    const m = await admin.query(
      `select roleid::regrole::text as rol, member::regrole::text as miembro from pg_auth_members
        where roleid = to_regrole($1) or member = to_regrole($1)`,
      [PURGADOR],
    );
    expect(m.rows).toEqual([]);
    const alcanzan = await admin.query(
      `select rolname from pg_roles where not rolsuper and rolname <> $1 and pg_has_role(rolname, $1, 'MEMBER') order by 1`,
      [PURGADOR],
    );
    expect(alcanzan.rows).toEqual([]);
  });

  it("SET ROLE contapp_purgador da 42501 desde el login de la app y desde cada rol al que la app llega por SET ROLE (backend, worker)", async () => {
    expect(await existe()).toBe(true);
    // Los roles a los que el login de la app puede pasar (0003 cierra auth y platform); se calcula del catalogo para que un GRANT
    // nuevo (p. ej. un rol intermedio que llegue al purgador) entre solo en el recorrido.
    const alcanzables = (
      await admin.query(
        `select r.rolname::text as rol from pg_roles r
          where not r.rolsuper and r.rolname <> 'contapp_app' and pg_has_role('contapp_app', r.oid, 'SET') order by 1`,
      )
    ).rows.map((x) => x.rol as string);
    expect(alcanzables).toEqual(expect.arrayContaining(["contapp_backend", "contapp_worker"]));
    const app2purgador = (
      await admin.query(
        `select pg_has_role('contapp_app', $1, 'MEMBER') as member, pg_has_role('contapp_app', $1, 'USAGE') as usage,
                pg_has_role('contapp_app', $1, 'SET') as set`,
        [PURGADOR],
      )
    ).rows[0];
    expect(app2purgador).toEqual({ member: false, usage: false, set: false });
    const r: Record<string, string> = {};
    for (const previo of [null, ...alcanzables]) {
      const c = await app.connect();
      try {
        await c.query("BEGIN");
        if (previo) await c.query(`SET LOCAL ROLE ${previo}`);
        r[String(previo)] = await codigo(c.query(`SET LOCAL ROLE ${PURGADOR}`));
      } finally {
        await c.query("ROLLBACK").catch(() => undefined);
        c.release(true);
      }
    }
    expect(r).toEqual(Object.fromEntries([null, ...alcanzables].map((p) => [String(p), "42501"])));
  });

  /** BEGIN; SET LOCAL ROLE `rol` en la conexion admin; cada sentencia en su SAVEPOINT; SIEMPRE ROLLBACK. */
  async function comoRol(rol: string, sentencias: readonly (readonly [string, string])[]): Promise<Record<string, string>> {
    const c = await admin.connect();
    const r: Record<string, string> = {};
    try {
      await c.query("BEGIN");
      await c.query(`SET LOCAL ROLE ${rol}`);
      for (const [k, sql] of sentencias) {
        await c.query("SAVEPOINT s");
        r[k] = await codigo(c.query(sql));
        await c.query("ROLLBACK TO SAVEPOINT s");
      }
    } finally {
      await c.query("ROLLBACK").catch(() => undefined);
      c.release(true);
    }
    return r;
  }

  it.each([...ROLES_APP, MIGRATOR])(
    "%s no alcanza al purgador (MEMBER, USAGE, SET) ni le da LOGIN, contraseña, BYPASSRLS ni membresias; el purgador tampoco se las da",
    async (rol) => {
      expect(await existe()).toBe(true);
      // Catalogo: el purgador sigue NOLOGIN, sin contraseña, NOBYPASSRLS y sin membresias, y `rol` no llega a el ni el a `rol`.
      const atrib = (
        await admin.query(
          `select rolcanlogin, rolbypassrls, rolpassword is null as sin_contrasena,
                  (select count(*)::int from pg_auth_members m where m.roleid = a.oid or m.member = a.oid) as membresias
             from pg_authid a where a.rolname = $1`,
          [PURGADOR],
        )
      ).rows;
      expect(atrib).toEqual([{ rolcanlogin: false, rolbypassrls: false, sin_contrasena: true, membresias: 0 }]);
      const alcance = (
        await admin.query(
          `select (select rolsuper from pg_roles where rolname = $1) as super,
                  pg_has_role($1, $2, 'MEMBER') as member, pg_has_role($1, $2, 'USAGE') as usage, pg_has_role($1, $2, 'SET') as set,
                  pg_has_role($2, $1, 'MEMBER') as purgador_en_rol`,
          [rol, PURGADOR],
        )
      ).rows[0];
      expect(alcance).toEqual({ super: false, member: false, usage: false, set: false, purgador_en_rol: false });

      // Ejecucion real con los privilegios de `rol` (SET LOCAL ROLE desde admin: el chequeo es de current_user).
      const desdeRol = await comoRol(rol, [
        ["grant_a_si", `GRANT ${PURGADOR} TO ${rol}`],
        ["grant_a_worker", `GRANT ${PURGADOR} TO contapp_worker`],
        ["grant_rol_al_purgador", `GRANT ${rol} TO ${PURGADOR}`],
        ["login", `ALTER ROLE ${PURGADOR} LOGIN`],
        ["contrasena", `ALTER ROLE ${PURGADOR} PASSWORD NULL`],
        ["bypass", `ALTER ROLE ${PURGADOR} BYPASSRLS`],
        ["inherit", `ALTER ROLE ${PURGADOR} INHERIT`],
      ]);
      expect(desdeRol).toEqual({
        grant_a_si: "42501",
        grant_a_worker: "42501",
        grant_rol_al_purgador: "42501",
        login: "42501",
        contrasena: "42501",
        bypass: "42501",
        inherit: "42501",
      });

      // Ejecucion real con los privilegios del purgador: no se concede a `rol`, no toma `rol` ni cambia sus atributos.
      const desdePurgador = await comoRol(PURGADOR, [
        ["grant_purgador_a_rol", `GRANT ${PURGADOR} TO ${rol}`],
        ["grant_rol_a_purgador", `GRANT ${rol} TO ${PURGADOR}`],
        ["login", `ALTER ROLE ${PURGADOR} LOGIN`],
        ["bypass", `ALTER ROLE ${PURGADOR} BYPASSRLS`],
        ["alter_rol", `ALTER ROLE ${rol} NOLOGIN`],
      ]);
      expect(desdePurgador).toEqual({
        grant_purgador_a_rol: "42501",
        grant_rol_a_purgador: "42501",
        login: "42501",
        bypass: "42501",
        alter_rol: "42501",
      });
    },
  );
});

// =================================================================================================
describe("D-1 · objetos del purgador y funciones de 0095", () => {
  it("es dueño solo de las dos interno.* (ninguna tabla, vista, secuencia, esquema ni tipo) y no tiene CREATE en ningun esquema", async () => {
    expect(await existe()).toBe(true);
    const procs = await admin.query(
      "select p.oid::regprocedure::text as f from pg_proc p where p.proowner = to_regrole($1) order by 1",
      [PURGADOR],
    );
    const otros = await admin.query(
      `select 'clase' as k, c.oid::regclass::text as o from pg_class c where c.relowner = to_regrole($1)
       union all select 'esquema', n.nspname::text from pg_namespace n where n.nspowner = to_regrole($1)
       union all select 'tipo', t.oid::regtype::text from pg_type t where t.typowner = to_regrole($1)`,
      [PURGADOR],
    );
    const crea = await admin.query(
      `select n.nspname from pg_namespace n where n.nspname !~ '^pg_' and n.nspname <> 'information_schema'
          and has_schema_privilege($1, n.oid, 'CREATE')`,
      [PURGADOR],
    );
    expect(procs.rows.map((x) => x.f).sort()).toEqual([...FUNCIONES_INTERNAS_037].sort());
    expect(otros.rows).toEqual([]);
    expect(crea.rows).toEqual([]);
  });

  const propiedades = async (firmas: readonly string[]) =>
    (
      await admin.query(
        `select f.firma, pg_get_userbyid(p.proowner) as dueno, p.prosecdef, p.proconfig as config,
                has_function_privilege('public', p.oid, 'EXECUTE') as publico,
                coalesce((select array_agg(x.rolname::text order by x.rolname) from pg_roles x
                           where x.oid <> p.proowner and not x.rolsuper and x.rolname like 'contapp\\_%'
                             and has_function_privilege(x.oid, p.oid, 'EXECUTE')), '{}'::text[]) as ejecutan
           from unnest($1::text[]) as f(firma)
           left join pg_proc p on p.oid = to_regprocedure(f.firma)
          order by f.firma`,
        [firmas],
      )
    ).rows;

  it("las cinco publicas: SECURITY DEFINER de contapp_migrator, search_path fijo, sin EXECUTE para PUBLIC y solo el rol del plan", async () => {
    expect(await propiedades(FUNCIONES_037.map((f) => f.firma))).toEqual(
      [...FUNCIONES_037]
        .sort((a, b) => (a.firma < b.firma ? -1 : 1))
        .map((f) => ({
          firma: f.firma,
          dueno: MIGRATOR,
          prosecdef: true,
          config: ["search_path=pg_catalog, pg_temp"],
          publico: false,
          ejecutan: [f.ejecuta],
        })),
    );
  });

  it("las dos interno.*: SECURITY DEFINER de contapp_purgador, search_path fijo, sin EXECUTE para PUBLIC y solo contapp_migrator", async () => {
    expect(await propiedades(FUNCIONES_INTERNAS_037)).toEqual(
      [...FUNCIONES_INTERNAS_037].sort().map((firma) => ({
        firma,
        dueno: PURGADOR,
        prosecdef: true,
        config: ["search_path=pg_catalog, pg_temp"],
        publico: false,
        ejecutan: [MIGRATOR],
      })),
    );
  });

  it("backend y worker no llaman a las interno.* (42501) aunque existan", async () => {
    const existen = await admin.query("select count(*)::int as n from unnest($1::text[]) f where to_regprocedure(f) is not null", [
      [...FUNCIONES_INTERNAS_037],
    ]);
    expect(existen.rows[0].n).toBe(2);
    const r: Record<string, string> = {};
    for (const rol of ["contapp_backend", "contapp_worker"]) {
      for (const sql of ["select interno.cliente_purgar($1::uuid)", "select interno.auditoria_retener()"]) {
        const c = await app.connect();
        try {
          await c.query("BEGIN");
          await c.query(`SET LOCAL ROLE ${rol}`);
          await c.query("select set_config('app.tenant_id', $1, true)", [A.tenantId]);
          r[`${rol} ${sql}`] = await codigo(c.query(sql, sql.includes("$1") ? [A.id] : []));
        } finally {
          await c.query("ROLLBACK").catch(() => undefined);
          c.release(true);
        }
      }
    }
    expect(Object.values(r)).toEqual(["42501", "42501", "42501", "42501"]);
  });
});

// =================================================================================================
describe("D-1 · privilegios y politicas", () => {
  it("privilegios de tabla exactos: SELECT y DELETE en cada tabla de purga, auditoria y auditoria_descifrado; nada mas (a lo sumo SELECT en cliente_eliminacion)", async () => {
    expect(await existe()).toBe(true);
    const r = await admin.query(
      `select case when n.nspname = 'public' then c.relname::text else n.nspname || '.' || c.relname end as tabla,
              array_agg(x.privilege_type::text order by x.privilege_type) as privs
         from pg_class c join pg_namespace n on n.oid = c.relnamespace cross join lateral aclexplode(c.relacl) x
        where x.grantee = to_regrole($1) group by 1`,
      [PURGADOR],
    );
    const real = Object.fromEntries(r.rows.map((x) => [x.tabla, x.privs]));
    const ce = real.cliente_eliminacion;
    delete real.cliente_eliminacion;
    expect(ce === undefined || JSON.stringify(ce) === JSON.stringify(["SELECT"]), `cliente_eliminacion: ${JSON.stringify(ce)}`).toBe(true);
    expect(real).toEqual(
      Object.fromEntries([...TABLAS_PURGA, "auditoria", "auditoria_descifrado"].map((t) => [t, ["DELETE", "SELECT"]])),
    );
  });

  it("privilegios de columna: solo UPDATE de auditoria.datos", async () => {
    expect(await existe()).toBe(true);
    const r = await admin.query(
      `select a.attrelid::regclass::text as tabla, x.privilege_type::text as priv, array_agg(a.attname::text order by a.attname) as cols
         from pg_attribute a cross join lateral aclexplode(a.attacl) x
        where a.attacl is not null and not a.attisdropped and x.grantee = to_regrole($1) group by 1, 2`,
      [PURGADOR],
    );
    expect(r.rows).toEqual([{ tabla: "auditoria", priv: "UPDATE", cols: ["datos"] }]);
  });

  it("sus politicas propias son exactamente auditoria (SELECT, UPDATE, DELETE) y notificacion (SELECT, DELETE), permisivas y por app.tenant_id", async () => {
    const r = await admin.query(
      `select tablename::text as tabla, cmd, permissive, coalesce(qual, '') as qual, coalesce(with_check, '') as wc
         from pg_policies where $1 = any(roles) order by 1, 2`,
      [PURGADOR],
    );
    expect(r.rows.map((p) => `${p.tabla}.${p.cmd}`)).toEqual([
      "auditoria.DELETE",
      "auditoria.SELECT",
      "auditoria.UPDATE",
      "notificacion.DELETE",
      "notificacion.SELECT",
    ]);
    for (const p of r.rows) {
      expect(p.permissive, `${p.tabla}.${p.cmd}`).toBe("PERMISSIVE");
      expect(p.qual, `${p.tabla}.${p.cmd}`).toMatch(/tenant_id = .*app\.tenant_id/);
      if (p.wc) expect(p.wc, `${p.tabla}.${p.cmd} WITH CHECK`).toMatch(/tenant_id = .*app\.tenant_id/);
    }
  });

  it("toda tabla de purga, auditoria y auditoria_descifrado: RLS ENABLE + FORCE y politicas que dejan al purgador leer y borrar solo por app.tenant_id", async () => {
    const r = await admin.query(
      `select c.relname::text as tabla, c.relrowsecurity as rls, c.relforcerowsecurity as forzada,
              bool_or(p.polcmd in ('*', 'd') and p.polpermissive and (0 = any(p.polroles) or to_regrole($2) = any(p.polroles))
                      and pg_get_expr(p.polqual, p.polrelid) ~ 'tenant_id = .*app\\.tenant_id') as borra,
              bool_or(p.polcmd in ('*', 'r') and p.polpermissive and (0 = any(p.polroles) or to_regrole($2) = any(p.polroles))
                      and pg_get_expr(p.polqual, p.polrelid) ~ 'tenant_id = .*app\\.tenant_id') as lee
         from pg_class c left join pg_policy p on p.polrelid = c.oid
        where c.relnamespace = 'public'::regnamespace and c.relname = any($1::text[])
        group by 1, 2, 3 order by 1`,
      [[...TABLAS_PURGA, "auditoria", "auditoria_descifrado"], PURGADOR],
    );
    const mal = r.rows.filter((x) => !x.rls || !x.forzada || !x.borra || !x.lee).map((x) => x.tabla);
    expect(mal, "tablas donde el purgador no lee o no borra por tenant").toEqual([]);
    expect(r.rows).toHaveLength(TABLAS_PURGA.length + 2);
  });

  it("H-1 · gnd_ciiu: SELECT y DELETE exactos (sin INSERT ni UPDATE), RLS forzada por app.tenant_id; borra la cache del RUC de A en su estudio y no la del mismo RUC en otro", async () => {
    expect(await existe()).toBe(true);
    const acl = await admin.query(
      `select array_agg(x.privilege_type::text order by x.privilege_type) as privs
         from pg_class c cross join lateral aclexplode(c.relacl) x where c.oid = 'public.gnd_ciiu'::regclass and x.grantee = to_regrole($1)`,
      [PURGADOR],
    );
    expect(acl.rows[0].privs).toEqual(["DELETE", "SELECT"]);
    const rls = await admin.query(
      `select c.relrowsecurity as rls, c.relforcerowsecurity as forzada,
              bool_or(p.polcmd in ('*', 'd') and p.polpermissive and (0 = any(p.polroles) or to_regrole($1) = any(p.polroles))
                      and pg_get_expr(p.polqual, p.polrelid) ~ 'tenant_id = .*app\\.tenant_id') as borra
         from pg_class c left join pg_policy p on p.polrelid = c.oid where c.oid = 'public.gnd_ciiu'::regclass group by 1, 2`,
      [PURGADOR],
    );
    expect(rls.rows).toEqual([{ rls: true, forzada: true, borra: true }]);

    const delRuc = "delete from public.gnd_ciiu where ruc = $1";
    const enE = await enRol(admin, PURGADOR, { tenantId: A.tenantId, clientePurga: A.id }, async (s) => {
      const filtro = await intento(s, sqlBorrar("gnd_ciiu"), [A.id]);
      const insertar = await intento(s, "insert into public.gnd_ciiu (tenant_id, ruc, ciiu) values ($1, '20999999990', null)", [A.tenantId]);
      const actualizar = await intento(s, "update public.gnd_ciiu set ciiu = ciiu where ruc = $1", [A.ruc]);
      const x = await s.q(delRuc, [A.ruc]);
      await s.c.query("RESET ROLE");
      const quedan = await s.c.query("select tenant_id from public.gnd_ciiu where ruc = $1 order by 1", [A.ruc]);
      return { filtro, insertar, actualizar, borradas: x.ok ? x.filas : x.code, quedan: quedan.rows.map((f) => f.tenant_id) };
    });
    // app.tenant_id falsificado (F) con A fijado: el filtro por clave RUC no ve a A; sin app.tenant_id no ve nada.
    const enF = await enRol(admin, PURGADOR, { tenantId: C.tenantId, clientePurga: A.id }, (s) => intento(s, sqlBorrar("gnd_ciiu"), [A.id]));
    const sinTenant = await enRol(admin, PURGADOR, { clientePurga: A.id }, (s) => intento(s, delRuc, [A.ruc]));
    expect(enE).toEqual({ filtro: "toca", insertar: "42501", actualizar: "42501", borradas: 1, quedan: [C.tenantId] });
    expect({ enF, sinTenant }).toEqual({ enF: "sin_filas", sinTenant: "sin_filas" });
  });

  it("por tenant: con app.tenant_id del estudio de A borra lo de A y no ve lo de C (otro estudio); sin app.tenant_id no ve nada", async () => {
    const enE = await enRol(admin, PURGADOR, { tenantId: A.tenantId, clientePurga: A.id }, async (s) => ({
      asignacionA: await intento(s, sqlBorrar("asignacion"), [A.id]),
      asignacionC: await intento(s, sqlBorrar("asignacion"), [C.id]),
      notificacionA: await intento(s, sqlBorrar("notificacion"), [A.id]),
      notificacionC: await intento(s, sqlBorrar("notificacion"), [C.id]),
      auditoriaVisibleC: Number(
        (await s.c.query("select count(*)::int as n from public.auditoria where tenant_id = $1", [C.tenantId])).rows[0].n,
      ),
    }));
    const sinTenant = await enRol(admin, PURGADOR, { clientePurga: A.id }, async (s) => ({
      asignacionA: await intento(s, sqlBorrar("asignacion"), [A.id]),
      notificacionA: await intento(s, sqlBorrar("notificacion"), [A.id]),
    }));
    expect(enE).toEqual({
      asignacionA: "toca",
      asignacionC: "sin_filas",
      notificacionA: "toca",
      notificacionC: "sin_filas",
      auditoriaVisibleC: 0,
    });
    expect(sinTenant).toEqual({ asignacionA: "sin_filas", notificacionA: "sin_filas" });
  });
});
