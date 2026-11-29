// Spec 033 · T16 (ronda adversarial 1): BD, RLS y k-anonimidad del catálogo global (0090, 0091). «Puntos para el adversario»:
// k-anonimidad con N = 3 (diferenciación, estudios Sybil), escalada (SET ROLE, alterar N, sombras en pg_temp), ACL de
// `auth.plataforma_vigente`, RLS forzada en las tablas nuevas y de 021, caracteres de control en razón social y nota, y el historial
// de solo inserción. Usa estudios, RUC y planes propios (EscenarioCatalogo) y llama como `contapp_backend` salvo que se diga.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool } from "pg";
import { abrirAdmin, abrirApp } from "./auth-soporte";
import { cod, deRucs, EscenarioCatalogo, filas, FIRMAS, llamar, SQL } from "./catalogo-global-soporte";
import type { Destino } from "./reglas-soporte";

let admin: Pool;
let app: Pool;
let ec: EscenarioCatalogo;
let adm: { id: string; token: Buffer };

beforeAll(async () => {
  admin = abrirAdmin(4);
  app = abrirApp(4);
  ec = new EscenarioCatalogo(admin);
  adm = await ec.administrador();
});
afterAll(async () => {
  await ec?.limpiar();
  await Promise.all([ec?.cerrar()].map((p) => p?.catch(() => undefined)));
  await app?.end();
  await admin?.end();
});

const SQL_ASIGNAR = "select * from auth.suscripcion_asignar($1::bytea, $2::uuid, $3::uuid, 0)";
const celdas = async (...rucs: string[]): Promise<string[]> =>
  deRucs(filas(await llamar(app, SQL.senales, [adm.token])), rucs)
    .map((x) => `${x.ruc}|${x.senal}|${x.n}`)
    .sort();
async function confirman(ruc: string, destino: Destino, estudios: readonly string[]): Promise<void> {
  for (const e of estudios) await ec.confirmacion(e, ruc, destino);
}

// =================================================================================================
describe("T16 · k-anonimidad frente al propio super-admin (D-4, P-1, P-4)", () => {
  it("diferenciación: cambiar el plan de UN estudio con auth.suscripcion_asignar no debe revelar si ese estudio aporta a una celda", async () => {
    const [a, b, c, x] = [await ec.estudioCon(), await ec.estudioCon(), await ec.estudioCon(), await ec.estudioCon()];
    const conX = ec.rucNuevo();
    const sinX = ec.rucNuevo();
    await confirman(conX, "DG", [a, b, x]);
    await confirman(sinX, "DG", [a, b, c]);
    expect(await celdas(conX, sinX)).toEqual([`${conX}|DG|3`, `${sinX}|DG|3`].sort());

    // El super-admin pasa a X a un plan gratuito (una ruta suya: PUT /plataforma/estudios/:id/suscripcion), mira y lo devuelve.
    const gratis = await ec.planDe("0.00");
    expect(cod(await llamar(app, SQL_ASIGNAR, [adm.token, x, gratis]))).toBe("ok");
    const durante = await celdas(conX, sinX);
    expect(cod(await llamar(app, SQL_ASIGNAR, [adm.token, x, await ec.planDe("49.00")]))).toBe("ok");
    expect(await celdas(conX, sinX), "vuelve a verse igual").toEqual([`${conX}|DG|3`, `${sinX}|DG|3`].sort());

    // Si la celda en la que X aporta cambia y la otra no, el super-admin sabe que X confirmó ese RUC en DG.
    const visible = (r: string) => durante.some((s) => s.startsWith(`${r}|`));
    expect(
      { conX: visible(conX), sinX: visible(sinX) },
      "la celda con X desaparece y la sin X sigue: el estudio X queda identificado",
    ).toEqual({ conX: visible(sinX), sinX: visible(sinX) });
  });

  it("Sybil sin pago: dos estudios sin suscripción a los que el super-admin asigna un plan con precio no deben hacer visible la confirmación de UN estudio real", async () => {
    const real = await ec.estudioCon();
    const ruc = ec.rucNuevo();
    await confirman(ruc, "DNG", [real]);
    const s1 = await ec.estudioCon({ estado: null });
    const s2 = await ec.estudioCon({ estado: null });
    await confirman(ruc, "DNG", [s1, s2]);
    expect(await celdas(ruc), "sin plan no cuentan").toEqual([]);
    // suscripcion_asignar crea una suscripción `activa` (sin pago alguno) para un estudio que no la tiene (0025, a1/D14).
    const pagado = await ec.planDe("49.00");
    expect(cod(await llamar(app, SQL_ASIGNAR, [adm.token, s1, pagado]))).toBe("ok");
    expect(cod(await llamar(app, SQL_ASIGNAR, [adm.token, s2, pagado]))).toBe("ok");
    expect(await celdas(ruc), "k = 3 queda en k = 1: se ve la confirmación del único estudio real").toEqual([]);
  });
});

// =================================================================================================
describe("T16 · escalada del super-admin y de los roles de la app (D-4, D-8)", () => {
  it("ningún rol de la app puede SET ROLE a contapp_migrator, contapp_auth, contapp_enumerador, contapp_registrador ni postgres", async () => {
    const fallos: string[] = [];
    for (const rol of ["contapp_backend", "contapp_worker", "contapp_app"])
      for (const destino of ["contapp_migrator", "contapp_auth", "contapp_enumerador", "contapp_registrador", "postgres"]) {
        const r = await llamar(app, `SET ROLE ${destino}`, [], { rol, revertir: true });
        if (cod(r) !== "42501") fallos.push(`${rol} -> ${destino}: ${cod(r)}`);
      }
    expect(fallos).toEqual([]);
  });

  it("alterar N o la función: el backend no puede ALTER/CREATE OR REPLACE catalogo_senales y una tabla en pg_temp con el mismo nombre no cambia los conteos", async () => {
    for (const sql of [
      `ALTER FUNCTION public.${FIRMAS.senales} SET search_path = pg_temp, public`,
      `ALTER FUNCTION public.${FIRMAS.senales} OWNER TO contapp_backend`,
      "CREATE OR REPLACE FUNCTION public.catalogo_senales(p_token_hash bytea) RETURNS TABLE (ruc character(11), senal text, n integer) LANGUAGE sql AS 'select null::char(11), null::text, 1'",
    ])
      expect(cod(await llamar(app, sql, [], { revertir: true })), sql).toBe("42501");

    const ruc = ec.rucNuevo();
    await confirman(ruc, "DGNG", [await ec.estudioCon(), await ec.estudioCon()]);
    const c = await app.connect();
    try {
      await c.query("BEGIN");
      await c.query("SET LOCAL ROLE contapp_backend");
      // Sombras en pg_temp (va en el search_path de la función): si alguna referencia no estuviera calificada, contaría estas filas.
      // Sin privilegio TEMP no hay sombra posible (también vale).
      await c.query("SAVEPOINT t");
      try {
        await c.query("CREATE TEMP TABLE sonda_temp (x int) ON COMMIT DROP");
      } catch (e) {
        expect((e as { code?: string }).code).toBe("42501");
        return;
      }
      await c.query("CREATE TEMP TABLE regla_confirmacion (tenant_id uuid, regla_id uuid, ruc_proveedor text, destino text) ON COMMIT DROP");
      await c.query("CREATE TEMP TABLE correccion_confirmacion (tenant_id uuid, ruc_proveedor text, senal text) ON COMMIT DROP");
      await c.query(
        `insert into pg_temp.regla_confirmacion select gen_random_uuid(), gen_random_uuid(), $1, 'DGNG' from generate_series(1, 5)`,
        [ruc],
      );
      const r = await c.query(SQL.senales, [adm.token]);
      expect(deRucs(r.rows, [ruc]), "2 estudios reales: oculta").toEqual([]);
    } finally {
      await c.query("ROLLBACK").catch(() => undefined);
      c.release();
    }
  });

  it("auth.plataforma_vigente: EXECUTE solo para contapp_migrator (y su dueño contapp_auth); nadie es miembro de esos roles; el backend recibe 42501", async () => {
    const r = await admin.query(
      `select r.rolname from pg_roles r
        where not r.rolsuper and r.rolname !~ '^pg_' and has_function_privilege(r.oid, 'auth.plataforma_vigente(bytea)', 'EXECUTE')
        order by 1`,
    );
    expect(r.rows.map((x) => x.rolname)).toEqual(["contapp_auth", "contapp_migrator"]);
    const m = await admin.query(
      `select g.rolname as rol, u.rolname as miembro from pg_auth_members am
         join pg_roles g on g.oid = am.roleid join pg_roles u on u.oid = am.member
        where g.rolname in ('contapp_migrator', 'contapp_auth', 'contapp_enumerador') and not u.rolsuper`,
    );
    expect(m.rows).toEqual([]);
    for (const rol of ["contapp_backend", "contapp_worker", "contapp_app"])
      expect(cod(await llamar(app, "select auth.plataforma_vigente($1::bytea) as v", [adm.token], { rol })), rol).toBe("42501");
  });
});

// =================================================================================================
describe("T16 · RLS forzada en las tablas nuevas y en las de 021 (CA-6)", () => {
  it("correccion_confirmacion y las de 021 que lee catalogo_senales: RLS ENABLE + FORCE, solo políticas por tenant (salvo auth_definer de contapp_auth) y el dueño sin BYPASSRLS", async () => {
    const tablas = ["correccion_confirmacion", "regla_confirmacion", "regla_aprendida", "estudio_reglas_config", "suscripcion", "compra"];
    const r = await admin.query(
      `select c.relname, c.relrowsecurity as rls, c.relforcerowsecurity as forzada, o.rolbypassrls as bypass, o.rolsuper as su
         from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_roles o on o.oid = c.relowner
        where n.nspname = 'public' and c.relname = any($1::text[]) order by 1`,
      [tablas],
    );
    expect(r.rows).toHaveLength(tablas.length);
    for (const t of r.rows) expect({ t: t.relname, rls: t.rls, forzada: t.forzada, bypass: t.bypass, su: t.su }).toEqual({
      t: t.relname,
      rls: true,
      forzada: true,
      bypass: false,
      su: false,
    });
    const p = await admin.query(
      `select tablename, policyname, roles::text[] as roles, coalesce(qual, '') as qual, coalesce(with_check, '') as wc
         from pg_policies where schemaname = 'public' and tablename = any($1::text[])`,
      [tablas],
    );
    const ajenas = p.rows.filter(
      (x) =>
        !(x.policyname === "tenant_isolation" && /current_setting\('app\.tenant_id'/.test(x.qual)) &&
        !(String(x.policyname).startsWith("auth_definer") && x.roles.length === 1 && x.roles[0] === "contapp_auth"),
    );
    expect(ajenas, "ninguna política entre estudios").toEqual([]);
    expect(p.rows.filter((x) => x.tablename === "correccion_confirmacion").map((x) => x.policyname)).toEqual(["tenant_isolation"]);
  });
});

// =================================================================================================
describe("T16 · inyección y caracteres invisibles en razón social y nota (D-3)", () => {
  it("auth.catalogo_crear rechaza (22023) separadores de línea en la razón social y marcas bidi en la nota", async () => {
    const casos: Array<[string, string | null, string | null]> = [
      ["razón con U+2028", "Distribuidora Andina SAC", null],
      ["razón con U+2029", "Distribuidora Andina SAC", null],
      ["nota con U+202E (RLO)", null, "Verificado ‮exe.FDP"],
      ["nota con U+2066 (LRI)", null, "Verificado ⁦en SUNAT"],
    ];
    const aceptados: string[] = [];
    for (const [k, razon, nota] of casos) {
      const r = await llamar(app, SQL.crear, [adm.token, ec.rucNuevo(), razon, true, false, nota]);
      if (cod(r) !== "22023") aceptados.push(`${k}: ${cod(r)}`);
    }
    expect(aceptados, "se guardan en el catálogo y en su historial").toEqual([]);
  });
});

// =================================================================================================
describe("T16 · historial de solo inserción (D-3, 0090)", () => {
  it("TRUNCATE de proveedor_global_historial como su dueño (contapp_migrator) se rechaza como UPDATE y DELETE (42501)", async () => {
    const ruc = ec.rucNuevo();
    expect(cod(await llamar(app, SQL.crear, [adm.token, ruc, null, true, false, null]))).toBe("ok");
    const c = await admin.connect();
    const resultado: Record<string, string> = {};
    try {
      for (const [k, sql] of [
        ["delete", "delete from public.proveedor_global_historial where ruc = $1"],
        ["update", "update public.proveedor_global_historial set accion = 'editado' where ruc = $1"],
        ["truncate", "truncate public.proveedor_global_historial"],
      ] as const) {
        await c.query("BEGIN");
        try {
          await c.query("SET LOCAL ROLE contapp_migrator");
          await c.query("SET LOCAL lock_timeout = '5s'");
          await c.query(sql, k === "truncate" ? [] : [ruc]);
          resultado[k] = "ok";
        } catch (e) {
          resultado[k] = String((e as { code?: string }).code);
        } finally {
          await c.query("ROLLBACK"); // nunca se confirma: el historial queda intacto
        }
      }
    } finally {
      c.release();
    }
    expect((await ec.historialDe(ruc)).length, "el historial sigue ahí").toBe(1);
    expect(resultado).toEqual({ delete: "42501", update: "42501", truncate: "42501" });
  });
});
