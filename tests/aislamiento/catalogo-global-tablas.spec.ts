// Spec 033 (T3, rojo): tablas de la migracion 0090 contra la BD real (D-1, D-3, D-7; CA-4, CA-6, CA-7). `proveedor_global` y su
// historial son de plataforma (sin tenant_id ni politicas; la app lee solo ruc, marcas y activa); `correccion_confirmacion` es del
// estudio con RLS forzada, solo insercion por funcion y sin lectura para la app (como `regla_confirmacion` de 021). CHECK de RUC 20,
// razon social y nota; el CHECK del motor admite R-ICB. Contrato en `catalogo-global-soporte.ts`. Hasta T9 fallan por tabla inexistente.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool } from "pg";
import { abrirAdmin } from "./auth-soporte";
import { abrirPool, intentar, intentarRaw, type ContappDb } from "./soporte";
import { codigo, crearDb } from "./trabajos-soporte";
import {
  EscenarioCatalogo,
  ROLES_APP,
  TABLAS_PLATAFORMA,
} from "./catalogo-global-soporte";

let admin: Pool;
let app: Pool;
let ec: EscenarioCatalogo;
let backend: ContappDb;
let worker: ContappDb;
let X: string;
let Y: string;
let ux: string;

beforeAll(async () => {
  admin = abrirAdmin(6);
  app = abrirPool(2);
  ec = new EscenarioCatalogo(admin);
  X = await ec.estudioCon();
  Y = await ec.estudioCon();
  ux = await ec.usuarioDe(X);
  backend = crearDb("contapp_backend", 3);
  worker = crearDb("contapp_worker", 3);
});
afterAll(async () => {
  await ec?.limpiar();
  await Promise.all(
    [backend?.close(), worker?.close()].map((p) => p?.catch(() => undefined)),
  );
  await app?.end();
  await admin?.end();
});

const columnas = async (tabla: string) =>
  Object.fromEntries(
    (
      await admin.query(
        `select column_name, data_type, character_maximum_length as largo, is_nullable, column_default as defecto
           from information_schema.columns where table_schema = 'public' and table_name = $1`,
        [tabla],
      )
    ).rows.map((c) => [c.column_name, c]),
  ) as Record<
    string,
    {
      data_type: string;
      largo: number | null;
      is_nullable: string;
      defecto: string | null;
    }
  >;
const privilegio = async (rol: string, tabla: string, priv: string) =>
  (
    await admin.query(
      "select has_table_privilege($1::name, $2::regclass, $3::text) as v",
      [rol, `public.${tabla}`, priv],
    )
  ).rows[0].v as boolean;
const columnasCon = async (rol: string, tabla: string, priv: string) =>
  (
    await admin.query(
      `select a.attname::text as c from pg_attribute a
        where a.attrelid = $2::regclass and a.attnum > 0 and not a.attisdropped
          and has_column_privilege($1::name, $2::regclass, a.attnum, $3::text)
        order by a.attname`,
      [rol, `public.${tabla}`, priv],
    )
  ).rows.map((x) => x.c as string);
const politicasDe = async (tabla: string) =>
  (
    await admin.query(
      `select policyname, cmd, roles::text[] as roles, qual, with_check from pg_policies
        where schemaname = 'public' and tablename = $1 order by policyname`,
      [tabla],
    )
  ).rows;
const insertarProveedor = (
  ruc: string,
  o: { razon?: string | null; nota?: string | null; version?: number } = {},
) =>
  intentarRaw(
    admin,
    null,
    `insert into proveedor_global (ruc, razon_social, emisor_isc, emisor_icbper, nota, activa, version, actualizada_en)
     values ($1, $2, true, false, $3, true, $4, now())`,
    [ruc, o.razon ?? null, o.nota ?? null, o.version ?? 1],
  );

// =================================================================================================
describe("0090 · columnas y tipos (plan: Contratos · BD 0090)", () => {
  it("proveedor_global: ruc char(11) PK, marcas y activa boolean NOT NULL, version integer NOT NULL, textos nulos; sin tenant_id", async () => {
    const c = await columnas("proveedor_global");
    expect(Object.keys(c), "falta proveedor_global (migracion 0090)").not.toHaveLength(0);
    expect(Object.keys(c).sort()).toEqual(
      [
        "activa",
        "actualizada_en",
        "emisor_icbper",
        "emisor_isc",
        "nota",
        "razon_social",
        "ruc",
        "version",
      ],
    );
    expect([c.ruc!.data_type, c.ruc!.largo, c.ruc!.is_nullable]).toEqual(["character", 11, "NO"]);
    for (const k of ["emisor_isc", "emisor_icbper", "activa"])
      expect([c[k]!.data_type, c[k]!.is_nullable], k).toEqual(["boolean", "NO"]);
    expect([c.version!.data_type, c.version!.is_nullable]).toEqual(["integer", "NO"]);
    expect([c.razon_social!.is_nullable, c.nota!.is_nullable]).toEqual(["YES", "YES"]);
    const pk = await admin.query(
      `select a.attname::text as c from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
        where i.indrelid = 'public.proveedor_global'::regclass and i.indisprimary`,
    );
    expect(pk.rows.map((x) => x.c)).toEqual(["ruc"]);
  });

  it("proveedor_global_historial: id uuid_v7, ruc, accion, antes, despues, usuario_id y ocurrida_en; sin tenant_id", async () => {
    const c = await columnas("proveedor_global_historial");
    expect(Object.keys(c), "falta proveedor_global_historial (migracion 0090)").not.toHaveLength(0);
    expect(Object.keys(c).sort()).toEqual(
      ["accion", "antes", "despues", "id", "ocurrida_en", "ruc", "usuario_id"],
    );
    expect(c.id!.defecto).toMatch(/uuid_v7\(\)/);
    expect([c.antes!.data_type, c.despues!.data_type]).toEqual(["jsonb", "jsonb"]);
  });

  it("correccion_confirmacion: exactamente estudio, id, cliente, compra, RUC, senal y fecha (sin usuario ni montos, D-7)", async () => {
    const c = await columnas("correccion_confirmacion");
    expect(Object.keys(c), "falta correccion_confirmacion (migracion 0090)").not.toHaveLength(0);
    expect(Object.keys(c).sort()).toEqual(
      ["cliente_id", "compra_id", "creada_en", "id", "ruc_proveedor", "senal", "tenant_id"],
    );
    expect([c.tenant_id!.data_type, c.tenant_id!.is_nullable]).toEqual(["uuid", "NO"]);
    expect(c.tenant_id!.defecto).toContain("app.tenant_id");
    expect(c.id!.defecto).toMatch(/uuid_v7\(\)/);
    for (const k of ["cliente_id", "compra_id", "ruc_proveedor", "senal"])
      expect(c[k]!.is_nullable, k).toBe("NO");
  });

  it("correccion_confirmacion: unica (tenant_id, compra_id, senal) y FK compuestas a cliente y compra", async () => {
    const u = await admin.query(
      `select (select array_agg(a.attname::text order by k.ord) from unnest(i.indkey::int2[]) with ordinality k(att, ord)
                 join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.att) as columnas
         from pg_index i where i.indrelid = to_regclass('public.correccion_confirmacion') and i.indisunique and not i.indisprimary`,
    );
    expect(u.rows.map((x) => x.columnas), "falta la unica").toContainEqual(["tenant_id", "compra_id", "senal"]);
    const f = await admin.query(
      `select c.confrelid::regclass::text as destino,
              (select array_agg(a.attname::text order by k.ord) from unnest(c.conkey) with ordinality k(att, ord)
                 join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.att) as columnas
         from pg_constraint c where c.conrelid = to_regclass('public.correccion_confirmacion') and c.contype = 'f'`,
    );
    const fks = f.rows.map((x) => `${String(x.destino).replace(/^public\./, "")}:${(x.columnas as string[]).join()}`);
    expect(fks).toContain("cliente:tenant_id,cliente_id");
    expect(fks).toContain("compra:tenant_id,compra_id");
  });
});

// =================================================================================================
describe("0090 · RLS, dueño y politicas (CA-6)", () => {
  it("correccion_confirmacion: RLS ENABLE + FORCE, dueño contapp_migrator y solo tenant_isolation FOR ALL sobre app.tenant_id", async () => {
    const t = await admin.query(
      `select c.relrowsecurity as rls, c.relforcerowsecurity as forzada, o.rolname as dueno
         from pg_class c join pg_roles o on o.oid = c.relowner where c.oid = to_regclass('public.correccion_confirmacion')`,
    );
    expect(t.rows, "falta correccion_confirmacion").toEqual([
      { rls: true, forzada: true, dueno: "contapp_migrator" },
    ]);
    const p = await politicasDe("correccion_confirmacion");
    expect(p.map((x) => [x.policyname, x.cmd])).toEqual([["tenant_isolation", "ALL"]]);
    expect(p[0].qual).toContain("app.tenant_id");
    expect(p[0].with_check).toContain("app.tenant_id");
  });

  it("pg_policies sin politicas entre estudios: en regla_confirmacion y correccion_confirmacion toda politica ata a app.tenant_id y ninguna es `true`", async () => {
    for (const tabla of ["regla_confirmacion", "correccion_confirmacion"]) {
      const p = await politicasDe(tabla);
      expect(p.length, `${tabla}: sin politicas (migracion 0090)`).toBeGreaterThan(0);
      for (const x of p) {
        expect(x.qual, `${tabla}.${x.policyname}`).toContain("app.tenant_id");
        expect(x.qual).not.toBe("true");
      }
    }
  });

  it("proveedor_global y su historial: dueño contapp_migrator, sin tenant_id y sin ninguna politica (tablas de plataforma)", async () => {
    const r = await admin.query(
      `select c.relname, o.rolname as dueno,
              exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped) as con_tenant
         from pg_class c join pg_roles o on o.oid = c.relowner
        where c.oid in (to_regclass('public.proveedor_global'), to_regclass('public.proveedor_global_historial')) order by c.relname`,
    );
    expect(r.rows, "faltan tablas (migracion 0090)").toEqual(
      [...TABLAS_PLATAFORMA].sort().map((relname) => ({ relname, dueno: "contapp_migrator", con_tenant: false })),
    );
    for (const t of TABLAS_PLATAFORMA) expect(await politicasDe(t), t).toEqual([]);
  });
});

// =================================================================================================
describe("0090 · grants (D-1, D-3, D-7)", () => {
  it("proveedor_global: backend y worker leen SOLO ruc, emisor_isc, emisor_icbper y activa (ni razon social, ni nota, ni version)", async () => {
    for (const rol of ["contapp_backend", "contapp_worker"]) {
      expect(await columnasCon(rol, "proveedor_global", "SELECT"), rol).toEqual([
        "activa",
        "emisor_icbper",
        "emisor_isc",
        "ruc",
      ]);
      expect(await privilegio(rol, "proveedor_global", "SELECT"), `${rol} tabla entera`).toBe(false);
    }
  });

  it("proveedor_global: solo contapp_auth escribe (SELECT, INSERT, UPDATE); nadie de la app borra ni trunca; los demas roles, nada", async () => {
    for (const p of ["SELECT", "INSERT", "UPDATE"])
      expect(await privilegio("contapp_auth", "proveedor_global", p), `auth ${p}`).toBe(true);
    for (const rol of ROLES_APP) {
      for (const p of ["DELETE", "TRUNCATE"])
        expect(await privilegio(rol, "proveedor_global", p), `${rol} ${p}`).toBe(false);
      if (rol === "contapp_auth") continue;
      for (const p of ["INSERT", "UPDATE"]) {
        expect(await privilegio(rol, "proveedor_global", p), `${rol} ${p}`).toBe(false);
        expect(await columnasCon(rol, "proveedor_global", p), `${rol} col ${p}`).toEqual([]);
      }
      if (rol !== "contapp_backend" && rol !== "contapp_worker")
        expect(await columnasCon(rol, "proveedor_global", "SELECT"), `${rol} SELECT`).toEqual([]);
    }
  });

  it("proveedor_global_historial: solo insercion de contapp_auth (SELECT e INSERT); ningun rol de la app lo lee ni lo cambia", async () => {
    expect(await privilegio("contapp_auth", "proveedor_global_historial", "INSERT")).toBe(true);
    expect(await privilegio("contapp_auth", "proveedor_global_historial", "SELECT")).toBe(true);
    for (const rol of ROLES_APP) {
      for (const p of ["UPDATE", "DELETE", "TRUNCATE"])
        expect(await privilegio(rol, "proveedor_global_historial", p), `${rol} ${p}`).toBe(false);
      if (rol === "contapp_auth") continue;
      for (const p of ["SELECT", "INSERT"])
        expect(await columnasCon(rol, "proveedor_global_historial", p), `${rol} ${p}`).toEqual([]);
    }
  });

  it("correccion_confirmacion: ningun rol de la app tiene ningun privilegio (escribe solo correccion_confirmar)", async () => {
    expect((await columnas("correccion_confirmacion")).tenant_id, "falta correccion_confirmacion").toBeDefined();
    for (const rol of ROLES_APP) {
      for (const p of ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE"])
        expect(await privilegio(rol, "correccion_confirmacion", p), `${rol} ${p}`).toBe(false);
      for (const p of ["SELECT", "INSERT", "UPDATE"])
        expect(await columnasCon(rol, "correccion_confirmacion", p), `${rol} col ${p}`).toEqual([]);
    }
  });

  it("CA-6: backend y worker reciben 42501 al leer regla_confirmacion o correccion_confirmacion, del estudio propio o de otro", async () => {
    const k = await ec.correccion(X, ec.rucNuevo(), "R-ISC");
    expect(k).toBeTruthy();
    for (const [db, rol] of [
      [backend, "contapp_backend"],
      [worker, "contapp_worker"],
    ] as const) {
      for (const tabla of ["regla_confirmacion", "correccion_confirmacion"]) {
        for (const t of [X, Y]) {
          expect(
            codigo(await intentar(db, { tenantId: t, userId: ux }, `select count(*) from ${tabla}`)),
            `${rol} ${tabla} ${t === X ? "propio" : "ajeno"}`,
          ).toBe("42501");
        }
      }
      expect(
        codigo(
          await intentar(
            db,
            { tenantId: X, userId: ux },
            "insert into correccion_confirmacion (cliente_id, compra_id, ruc_proveedor, senal) values (gen_random_uuid(), $1, '20100070970', 'R-ISC')",
            [k],
          ),
        ),
        `${rol} INSERT directo`,
      ).toBe("42501");
    }
  });

  it("D-1: el backend y el worker, dentro de withTenant, leen ruc/marcas/activa del catalogo pero no la razon social ni la nota (42501)", async () => {
    const ruc = ec.rucNuevo();
    await admin.query(
      `insert into proveedor_global (ruc, razon_social, emisor_isc, emisor_icbper, nota, activa, version, actualizada_en)
       values ($1, 'CANARIO-033 SAC', true, false, 'canario', true, 1, now())`,
      [ruc],
    );
    for (const [db, rol] of [
      [backend, "contapp_backend"],
      [worker, "contapp_worker"],
    ] as const) {
      const r = await db.withTenant({ tenantId: X }, (tx) =>
        tx.query("select ruc, emisor_isc, emisor_icbper, activa from proveedor_global where ruc = $1", [ruc]),
      );
      expect(r.rows, rol).toEqual([{ ruc, emisor_isc: true, emisor_icbper: false, activa: true }]);
      for (const col of ["razon_social", "nota", "*"])
        expect(
          codigo(await intentar(db, { tenantId: X }, `select ${col} from proveedor_global where ruc = $1`, [ruc])),
          `${rol} ${col}`,
        ).toBe("42501");
      expect(
        codigo(await intentar(db, { tenantId: X }, "update proveedor_global set emisor_isc = false where ruc = $1", [ruc])),
        `${rol} UPDATE`,
      ).toBe("42501");
    }
  });
});

// =================================================================================================
describe("0090 · CHECK (D-3) y codigo del motor", () => {
  it("proveedor_global acepta un RUC 20 y rechaza RUC 10, de 10 o 12 digitos o con letras (23514)", async () => {
    expect(codigo(await insertarProveedor(ec.rucNuevo())), "RUC 20 valido").toBe("ok");
    for (const ruc of ["10123456789", "2012345678 ", "20A23456789", "30123456789"])
      expect(codigo(await insertarProveedor(ruc)), ruc).toBe("23514");
    expect(codigo(await insertarProveedor("201234567890")), "12 digitos").not.toBe("ok");
  });

  it("proveedor_global: razon social de 201 caracteres, nota de 501 y version 0 dan 23514; 200 y 500 se admiten", async () => {
    expect(codigo(await insertarProveedor(ec.rucNuevo(), { razon: "R".repeat(200), nota: "N".repeat(500) }))).toBe("ok");
    expect(codigo(await insertarProveedor(ec.rucNuevo(), { razon: "R".repeat(201) })), "razon 201").toBe("23514");
    expect(codigo(await insertarProveedor(ec.rucNuevo(), { nota: "N".repeat(501) })), "nota 501").toBe("23514");
    expect(codigo(await insertarProveedor(ec.rucNuevo(), { version: 0 })), "version 0").toBe("23514");
  });

  it("proveedor_global_historial: accion solo creado|editado|activado|desactivado (23514)", async () => {
    const ins = (accion: string) =>
      intentarRaw(
        admin,
        null,
        `insert into proveedor_global_historial (ruc, accion, antes, despues, usuario_id, ocurrida_en)
         values ($1, $2, null, '{}'::jsonb, $3, now())`,
        [ec.rucNuevo(), accion, ux],
      );
    for (const a of ["creado", "editado", "activado", "desactivado"]) expect(codigo(await ins(a)), a).toBe("ok");
    for (const a of ["borrado", "CREADO", ""]) expect(codigo(await ins(a)), `accion ${JSON.stringify(a)}`).toBe("23514");
  });

  it("correccion_confirmacion: senal solo R-ISC|R-ICB y RUC solo 20 (23514); una sola fila por compra y senal (23505)", async () => {
    const k = await ec.compraDe(X, "20100070970");
    const ins = (ruc: string, senal: string) =>
      intentarRaw(
        admin,
        null,
        `insert into correccion_confirmacion (tenant_id, cliente_id, compra_id, ruc_proveedor, senal) values ($1, $2, $3, $4, $5)`,
        [X, k.clienteId, k.id, ruc, senal],
      );
    expect(codigo(await ins("20100070970", "R-ISC"))).toBe("ok");
    expect(codigo(await ins("20100070970", "R-ICB"))).toBe("ok");
    expect(codigo(await ins("20100070970", "DG")), "senal de 021").toBe("23514");
    expect(codigo(await ins("10100070970", "R-ISC")), "RUC 10").toBe("23514");
    await admin.query(
      `insert into correccion_confirmacion (tenant_id, cliente_id, compra_id, ruc_proveedor, senal) values ($1, $2, $3, '20100070970', 'R-ISC')`,
      [X, k.clienteId, k.id],
    );
    expect(codigo(await ins("20100070970", "R-ISC")), "repetida").toBe("23505");
  });

  it("estudio_regla_motor: admite R-ICB (y siguen R-ISC y R-STD); otro codigo da 23514", async () => {
    const ins = (c: string) =>
      intentar(
        backend,
        { tenantId: X, userId: ux },
        "insert into estudio_regla_motor (codigo, activa, actualizada_por) values ($1, false, $2)",
        [c, ux],
      );
    for (const c of ["R-ICB", "R-ISC", "R-STD"]) expect(codigo(await ins(c)), c).toBe("ok");
    expect(codigo(await ins("R-IC")), "R-IC").toBe("23514");
  });
});
