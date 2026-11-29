// Spec 035 (T3, rojo): tablas de la migracion 0089 (`venta_cruce`, `venta_cruce_emitido` y el CHECK de acciones de auditoria) contra la
// BD real. Cubre D-4, D-9, CA-4, CA-7: columnas y tipos (NUMERIC(14,2), tipo de cambio NUMERIC(7,3), nulos), RLS FORCE, grants (el
// backend lee; el worker nada; nadie escribe directo), UPDATE y DELETE 42501 por trigger, FK compuestas (fila de otro cliente u otro
// estudio imposible), CHECK de periodo, conteos, estado, fuente, moneda y montos, y aislamiento entre estudios y entre clientes.
// Hasta T9 fallan por tabla inexistente. Modelo: `prorrata-tablas.spec.ts`. Contrato en `venta-cruce-soporte.ts`.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool } from "pg";
import { abrirAdmin } from "./auth-soporte";
import { enRevertida } from "./auditoria-soporte";
import {
  abrirPool,
  filasRaw,
  intentar,
  intentarRaw,
  type ContappDb,
} from "./soporte";
import { codigo, crearDb } from "./trabajos-soporte";
import {
  ACCIONES_CRUCE,
  emitido,
  EscenarioCruce,
  ROLES_APP,
  TABLAS_CRUCE,
  type ClientePrueba,
} from "./venta-cruce-soporte";

let admin: Pool;
let app: Pool;
let ec: EscenarioCruce;
let backend: ContappDb;
let worker: ContappDb;
let X: string;
let Y: string;
let cx: ClientePrueba;
let cx2: ClientePrueba;
let cy: ClientePrueba;
let ux: string;
let uy: string;
let cruX: string;
let cruY: string;

beforeAll(async () => {
  admin = abrirAdmin(8);
  app = abrirPool(2);
  ec = new EscenarioCruce(admin);
  X = (await ec.estudio()).id;
  Y = (await ec.estudio()).id;
  cx = await ec.cliente(X);
  cx2 = await ec.cliente(X);
  cy = await ec.cliente(Y);
  ux = await ec.usuarioDe(X);
  uy = await ec.usuarioDe(Y);
  backend = crearDb("contapp_backend", 4);
  worker = crearDb("contapp_worker", 4);
  // Estado base de lectura: un cruce con dos emitidos en cada estudio.
  cruX = await ec.cruce(X, cx);
  cruY = await ec.cruce(Y, cy);
});
afterAll(async () => {
  await ec?.limpiar();
  await Promise.all(
    [backend?.close(), worker?.close(), ec?.cerrar()].map((p) =>
      p?.catch(() => undefined),
    ),
  );
  await app?.end();
  await admin?.end();
});

const columnasDe = async (tabla: string) =>
  (
    await admin.query(
      `select column_name, data_type, udt_name, character_maximum_length as largo, numeric_precision as precision,
              numeric_scale as escala, is_nullable, column_default as defecto
         from information_schema.columns where table_schema = 'public' and table_name = $1`,
      [tabla],
    )
  ).rows as {
    column_name: string;
    data_type: string;
    udt_name: string;
    largo: number | null;
    precision: number | null;
    escala: number | null;
    is_nullable: string;
    defecto: string | null;
  }[];
const porNombre = async (tabla: string) =>
  Object.fromEntries((await columnasDe(tabla)).map((x) => [x.column_name, x]));
const privilegio = async (rol: string, tabla: string, priv: string) =>
  (
    await admin.query(
      "select has_table_privilege($1::name, $2::regclass, $3::text) as v",
      [rol, `public.${tabla}`, priv],
    )
  ).rows[0].v as boolean;
const algunaColumna = async (rol: string, tabla: string, priv: string) =>
  (
    await admin.query(
      "select has_any_column_privilege($1::name, $2::regclass, $3::text) as v",
      [rol, `public.${tabla}`, priv],
    )
  ).rows[0].v as boolean;
const fks = async (tabla: string) =>
  (
    await admin.query(
      `select c.confrelid::regclass::text as destino,
              (select array_agg(a.attname::text order by k.ord) from unnest(c.conkey) with ordinality k(att, ord)
                 join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.att) as columnas
         from pg_constraint c where c.conrelid = to_regclass($1) and c.contype = 'f'`,
      [`public.${tabla}`],
    )
  ).rows as { destino: string; columnas: string[] }[];
const indices = async (tabla: string) =>
  (
    await admin.query(
      `select (select array_agg(a.attname::text order by k.ord) from unnest(i.indkey::int2[]) with ordinality k(att, ord)
                 join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.att) as columnas,
              i.indisunique as unico, i.indisprimary as pk
         from pg_index i where i.indrelid = to_regclass($1)`,
      [`public.${tabla}`],
    )
  ).rows as { columnas: string[]; unico: boolean; pk: boolean }[];

const MONTOS = [
  "base_gravada",
  "igv",
  "exonerada",
  "inafecta",
  "isc",
  "icbper",
  "otros",
];

// =================================================================================================
describe("0089 · columnas y tipos (plan: Contratos · BD)", () => {
  const ESPERADAS: Record<string, string[]> = {
    venta_cruce: [
      "id",
      "tenant_id",
      "cliente_id",
      "periodo",
      "trabajo_id",
      "ejecutado_en",
      "emitidos",
      "vigentes",
      "anulados",
    ],
    venta_cruce_emitido: [
      "id",
      "tenant_id",
      "cruce_id",
      "tipo",
      "serie",
      "numero",
      "clave",
      "fecha_emision",
      "tipo_doc_receptor",
      "doc_receptor",
      "nombre_receptor",
      "moneda",
      "tipo_cambio",
      ...MONTOS,
      "total",
      "estado",
      "fuente",
    ],
  };
  for (const [tabla, esperadas] of Object.entries(ESPERADAS)) {
    it(`${tabla}: tiene todas las columnas del plan y ninguna termina en _at (013 usa _en)`, async () => {
      const nombres = (await columnasDe(tabla)).map((c) => c.column_name);
      expect(
        nombres,
        `falta la tabla ${tabla} (migracion 0089)`,
      ).not.toHaveLength(0);
      expect(nombres).toEqual(expect.arrayContaining(esperadas));
      expect(nombres.filter((n) => /_at$/.test(n))).toEqual([]);
    });
  }

  it("claves: id con uuid_v7 por defecto y tenant_id con app.tenant_id por defecto en las dos tablas", async () => {
    for (const t of TABLAS_CRUCE) {
      const c = await porNombre(t);
      expect(c.id, `falta ${t}`).toBeDefined();
      expect(c.id!.defecto).toMatch(/uuid_v7\(\)/);
      expect(c.tenant_id!.defecto).toMatch(/app\.tenant_id/);
    }
  });

  it("venta_cruce: periodo char(6) NOT NULL, conteos enteros NOT NULL, trabajo_id uuid nulo, ejecutado_en NOT NULL con now() por defecto", async () => {
    const c = await porNombre("venta_cruce");
    expect(Object.keys(c), "falta venta_cruce").not.toHaveLength(0);
    expect([
      c.periodo?.data_type,
      c.periodo?.largo,
      c.periodo?.is_nullable,
    ]).toEqual(["character", 6, "NO"]);
    for (const k of ["emitidos", "vigentes", "anulados"])
      expect([c[k]?.data_type, c[k]?.is_nullable], k).toEqual([
        "integer",
        "NO",
      ]);
    expect([c.trabajo_id?.udt_name, c.trabajo_id?.is_nullable]).toEqual([
      "uuid",
      "YES",
    ]);
    expect(c.ejecutado_en?.is_nullable).toBe("NO");
    expect(c.ejecutado_en?.defecto).toMatch(
      /now\(\)|clock_timestamp\(\)|CURRENT_TIMESTAMP/i,
    );
    expect(c.cliente_id?.is_nullable).toBe("NO");
  });

  it("venta_cruce_emitido: montos NUMERIC(14,2) NULL, total NUMERIC(14,2) NOT NULL, tipo_cambio NUMERIC(7,3) NULL (nunca real ni double)", async () => {
    const c = await porNombre("venta_cruce_emitido");
    expect(Object.keys(c), "falta venta_cruce_emitido").not.toHaveLength(0);
    for (const k of MONTOS)
      expect(
        [c[k]?.data_type, c[k]?.precision, c[k]?.escala, c[k]?.is_nullable],
        k,
      ).toEqual(["numeric", 14, 2, "YES"]);
    expect([
      c.total?.data_type,
      c.total?.precision,
      c.total?.escala,
      c.total?.is_nullable,
    ]).toEqual(["numeric", 14, 2, "NO"]);
    expect([
      c.tipo_cambio?.data_type,
      c.tipo_cambio?.precision,
      c.tipo_cambio?.escala,
      c.tipo_cambio?.is_nullable,
    ]).toEqual(["numeric", 7, 3, "YES"]);
  });

  it("venta_cruce_emitido: identidad, fecha, documento, moneda, estado y fuente NOT NULL; tipo y nombre del receptor nulos; cruce_id uuid NOT NULL", async () => {
    const c = await porNombre("venta_cruce_emitido");
    for (const k of [
      "cruce_id",
      "tipo",
      "serie",
      "numero",
      "clave",
      "fecha_emision",
      "doc_receptor",
      "moneda",
      "estado",
      "fuente",
    ])
      expect(c[k]?.is_nullable, k).toBe("NO");
    for (const k of ["tipo_doc_receptor", "nombre_receptor"])
      expect(c[k]?.is_nullable, k).toBe("YES");
    expect(c.fecha_emision?.data_type).toBe("date");
    expect(c.cruce_id?.udt_name).toBe("uuid");
  });
});

// =================================================================================================
describe("0089 · FK compuestas e indice (D-4)", () => {
  const FKS: [string, string, string[]][] = [
    ["venta_cruce", "cliente", ["tenant_id", "cliente_id"]],
    ["venta_cruce_emitido", "venta_cruce", ["tenant_id", "cruce_id"]],
  ];
  for (const [tabla, destino, columnas] of FKS) {
    it(`${tabla} -> ${destino} por (${columnas.join(", ")})`, async () => {
      const f = await fks(tabla);
      expect(f, `falta la tabla ${tabla}`).not.toHaveLength(0);
      expect(
        f.some(
          (x) =>
            x.destino.endsWith(destino) &&
            x.columnas.join() === columnas.join(),
        ),
        `FK ${tabla} -> ${destino}: ${JSON.stringify(f)}`,
      ).toBe(true);
    });
  }

  it("venta_cruce_emitido: indice por (tenant_id, cruce_id) para leer el ultimo cruce", async () => {
    const i = await indices("venta_cruce_emitido");
    expect(i, "falta venta_cruce_emitido").not.toHaveLength(0);
    expect(
      i.some((x) => !x.pk && x.columnas.join() === "tenant_id,cruce_id"),
      JSON.stringify(i),
    ).toBe(true);
  });

  it("venta_cruce: id es la clave primaria y hay indice para buscar el ultimo cruce por cliente y periodo", async () => {
    const i = await indices("venta_cruce");
    expect(i, "falta venta_cruce").not.toHaveLength(0);
    expect(i.some((x) => x.pk && x.columnas.join() === "id")).toBe(true);
    expect(
      i.some(
        (x) =>
          !x.pk &&
          x.columnas.slice(0, 3).join() === "tenant_id,cliente_id,periodo",
      ),
      JSON.stringify(i),
    ).toBe(true);
  });
});

// =================================================================================================
describe("0089 · RLS ENABLE + FORCE, dueno y tenant_isolation (CA-7)", () => {
  for (const tabla of TABLAS_CRUCE) {
    it(`${tabla}: RLS habilitada y forzada con tenant_isolation FOR ALL sobre app.tenant_id, dueno contapp_migrator, tenant_id uuid NOT NULL`, async () => {
      const t = await admin.query(
        `select c.relrowsecurity, c.relforcerowsecurity, o.rolname as dueno
           from pg_class c join pg_roles o on o.oid = c.relowner where c.oid = to_regclass($1)`,
        [`public.${tabla}`],
      );
      expect(t.rows, `falta la tabla ${tabla}`).toHaveLength(1);
      expect(t.rows[0]).toEqual({
        relrowsecurity: true,
        relforcerowsecurity: true,
        dueno: "contapp_migrator",
      });
      const p = await admin.query(
        `select polname, polcmd, pg_get_expr(polqual, polrelid) as usando, pg_get_expr(polwithcheck, polrelid) as con_check
           from pg_policy where polrelid = to_regclass($1)`,
        [`public.${tabla}`],
      );
      expect(p.rows.map((x) => x.polname)).toEqual(["tenant_isolation"]);
      expect(p.rows[0].polcmd).toBe("*");
      expect(p.rows[0].usando).toContain("app.tenant_id");
      expect(p.rows[0].con_check).toContain("app.tenant_id");
      const a = await admin.query(
        `select a.attnotnull, t.typname from pg_class c
           join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped
           join pg_type t on t.oid = a.atttypid where c.oid = to_regclass($1)`,
        [`public.${tabla}`],
      );
      expect(a.rows).toEqual([{ attnotnull: true, typname: "uuid" }]);
    });
  }
});

// =================================================================================================
describe("0089 · grants: el backend lee, el worker nada, nadie escribe directo; solo insercion (D-4, CA-7)", () => {
  it("backend: SELECT en las dos; ningun rol de la app tiene INSERT, UPDATE, DELETE ni TRUNCATE (ni por columna)", async () => {
    for (const t of TABLAS_CRUCE) {
      expect(
        await privilegio("contapp_backend", t, "SELECT"),
        `backend SELECT ${t}`,
      ).toBe(true);
      for (const rol of ROLES_APP) {
        for (const p of ["INSERT", "UPDATE", "DELETE", "TRUNCATE"])
          expect(await privilegio(rol, t, p), `${rol} ${p} ${t}`).toBe(false);
        for (const p of ["INSERT", "UPDATE"])
          expect(await algunaColumna(rol, t, p), `${rol} col ${p} ${t}`).toBe(
            false,
          );
      }
    }
  });

  it("worker, app, platform, enumerador, auth y registrador no tienen ningun privilegio sobre las dos tablas", async () => {
    for (const t of TABLAS_CRUCE)
      for (const rol of ROLES_APP.filter((r) => r !== "contapp_backend")) {
        expect(await privilegio(rol, t, "SELECT"), `${rol} SELECT ${t}`).toBe(
          false,
        );
        expect(
          await algunaColumna(rol, t, "SELECT"),
          `${rol} col SELECT ${t}`,
        ).toBe(false);
      }
  });

  it("escritura directa: el INSERT, UPDATE y DELETE del backend y del worker dan 42501 en las dos tablas", async () => {
    const sqls = [
      `insert into venta_cruce (cliente_id, periodo, emitidos, vigentes, anulados) values ('${cx2.id}', '202610', 0, 0, 0)`,
      "update venta_cruce set emitidos = 9",
      "delete from venta_cruce",
      `insert into venta_cruce_emitido (cruce_id, tipo, serie, numero, clave, fecha_emision, doc_receptor, moneda, total, estado, fuente)
         values ('${cruX}', '03', 'B001', '1', '03|B001|1', '2026-10-05', '-', 'PEN', 1, 'vigente', 'portal')`,
      "update venta_cruce_emitido set total = 1",
      "delete from venta_cruce_emitido",
    ];
    for (const [db, rol] of [
      [backend, "backend"],
      [worker, "worker"],
    ] as const) {
      for (const s of sqls)
        expect(
          codigo(await intentar(db, { tenantId: X, userId: ux }, s)),
          `${rol}: ${s.slice(0, 50)}`,
        ).toBe("42501");
    }
  });

  it("el worker no puede leer ninguna de las dos tablas (42501)", async () => {
    for (const t of TABLAS_CRUCE)
      expect(
        codigo(await intentar(worker, { tenantId: X }, `select * from ${t}`)),
        t,
      ).toBe("42501");
  });

  it("UPDATE y DELETE: hay un trigger que rechaza cada uno y el superusuario si puede (037: borrado del cliente)", async () => {
    for (const t of TABLAS_CRUCE) {
      const r = await admin.query(
        `select count(*) filter (where (tgtype & 8) = 8)::int as borra, count(*) filter (where (tgtype & 16) = 16)::int as actualiza
           from pg_trigger where tgrelid = to_regclass($1) and not tgisinternal`,
        [`public.${t}`],
      );
      expect(r.rows[0].borra, `${t}: trigger BEFORE DELETE`).toBeGreaterThan(0);
      expect(
        r.rows[0].actualiza,
        `${t}: trigger BEFORE UPDATE`,
      ).toBeGreaterThan(0);
    }
    const sembrado = await ec.cruce(X, cx2, { periodo: "202601" });
    const act = await enRevertida(admin, async (c) => {
      await c.query("update venta_cruce set vigentes = 1 where id = $1", [
        sembrado,
      ]);
    });
    expect(act.ok, "superusuario UPDATE").toBe(true);
    await admin.query("delete from venta_cruce_emitido where cruce_id = $1", [
      sembrado,
    ]);
    expect(
      (await admin.query("delete from venta_cruce where id = $1", [sembrado]))
        .rowCount,
    ).toBe(1);
  });

  it("el dueno (contapp_migrator, no superusuario) tampoco actualiza ni borra: el trigger solo exime al superusuario", async () => {
    for (const [t, sql] of [
      ["venta_cruce", "update venta_cruce set emitidos = 7 where id = $1"],
      ["venta_cruce", "delete from venta_cruce where id = $1"],
      [
        "venta_cruce_emitido",
        "update venta_cruce_emitido set total = 1 where cruce_id = $1",
      ],
      [
        "venta_cruce_emitido",
        "delete from venta_cruce_emitido where cruce_id = $1",
      ],
    ] as const) {
      const r = await enRevertida(admin, async (c) => {
        await c.query("select set_config('app.tenant_id', $1, true)", [X]);
        await c.query("SET LOCAL ROLE contapp_migrator");
        await c.query(sql, [cruX]);
      });
      expect(r.ok ? "ok" : r.code, `${t}: ${sql}`).toBe("42501");
    }
  });
});

// =================================================================================================
// Inserciones con el superusuario (pasa por CHECK, FK y triggers) en una transaccion que siempre se revierte.
type Fila = Record<string, unknown>;
const BASES: Record<string, () => Fila> = {
  venta_cruce: () => ({
    tenant_id: X,
    cliente_id: cx.id,
    periodo: "202610",
    emitidos: 0,
    vigentes: 0,
    anulados: 0,
  }),
  venta_cruce_emitido: () => {
    const e = emitido();
    return { tenant_id: X, cruce_id: cruX, ...e };
  },
};
const insertar = (tabla: string, o: Fila = {}) =>
  enRevertida(admin, async (c) => {
    const f = { ...BASES[tabla]!(), ...o };
    const k = Object.keys(f);
    await c.query(
      `insert into ${tabla} (${k.join(", ")}) values (${k.map((_, i) => `$${i + 1}`).join(", ")})`,
      Object.values(f),
    );
  });
const cod = (r: Awaited<ReturnType<typeof insertar>>) => (r.ok ? "ok" : r.code);

describe("0089 · CHECK de venta_cruce (periodo y conteos)", () => {
  it("un encabezado valido entra (la prueba no es vacua), con trabajo nulo", async () => {
    expect(cod(await insertar("venta_cruce"))).toBe("ok");
    expect(cod(await insertar("venta_cruce", { trabajo_id: null }))).toBe("ok");
  });

  it("periodo AAAAMM con mes 01 a 12; mes 00, mes 13 y texto dan 23514", async () => {
    for (const p of ["202600", "202613", "2026-1", "abcdef"])
      expect(cod(await insertar("venta_cruce", { periodo: p })), p).toBe(
        "23514",
      );
    expect(cod(await insertar("venta_cruce", { periodo: "202601" }))).toBe(
      "ok",
    );
    expect(cod(await insertar("venta_cruce", { periodo: "202612" }))).toBe(
      "ok",
    );
  });

  it("conteos: 0 o mas; negativo da 23514 y nulo da 23502", async () => {
    for (const k of ["emitidos", "vigentes", "anulados"]) {
      expect(cod(await insertar("venta_cruce", { [k]: -1 })), k).toBe("23514");
      expect(cod(await insertar("venta_cruce", { [k]: null })), k).toBe(
        "23502",
      );
    }
  });
});

describe("0089 · CHECK de venta_cruce_emitido (estado, fuente, moneda, montos y tipo de cambio)", () => {
  it("un emitido valido entra (la prueba no es vacua), tambien negativo (07), USD con tipo de cambio y con todos los montos nulos salvo el total", async () => {
    expect(cod(await insertar("venta_cruce_emitido"))).toBe("ok");
    expect(
      cod(
        await insertar("venta_cruce_emitido", {
          tipo: "07",
          total: "-118.00",
          base_gravada: "-100.00",
          igv: "-18.00",
        }),
      ),
    ).toBe("ok");
    expect(
      cod(
        await insertar("venta_cruce_emitido", {
          moneda: "USD",
          tipo_cambio: "3.752",
        }),
      ),
    ).toBe("ok");
    expect(
      cod(
        await insertar("venta_cruce_emitido", {
          base_gravada: null,
          igv: null,
          exonerada: null,
          inafecta: null,
          isc: null,
          icbper: null,
          otros: null,
          tipo_doc_receptor: null,
          nombre_receptor: null,
        }),
      ),
    ).toBe("ok");
  });

  it("estado: vigente o anulado; otro valor da 23514", async () => {
    expect(
      cod(await insertar("venta_cruce_emitido", { estado: "anulado" })),
    ).toBe("ok");
    for (const v of ["activo", "ANULADO", ""])
      expect(cod(await insertar("venta_cruce_emitido", { estado: v })), v).toBe(
        "23514",
      );
  });

  it("fuente: portal o sistema_propio; otro valor da 23514", async () => {
    expect(
      cod(await insertar("venta_cruce_emitido", { fuente: "sistema_propio" })),
    ).toBe("ok");
    for (const v of ["sol", "PORTAL", ""])
      expect(cod(await insertar("venta_cruce_emitido", { fuente: v })), v).toBe(
        "23514",
      );
  });

  it("moneda: PEN o USD; otra da 23514", async () => {
    for (const v of ["EUR", "pen", ""])
      expect(cod(await insertar("venta_cruce_emitido", { moneda: v })), v).toBe(
        "23514",
      );
  });

  it("montos: dentro de NUMERIC(14,2) entran (12 enteros), fuera dan 22003; el total nulo da 23502", async () => {
    expect(
      cod(
        await insertar("venta_cruce_emitido", {
          total: "999999999999.99",
          igv: "-999999999999.99",
        }),
      ),
    ).toBe("ok");
    for (const k of [...MONTOS, "total"])
      expect(
        cod(await insertar("venta_cruce_emitido", { [k]: "1000000000000.00" })),
        k,
      ).toBe("22003");
    expect(cod(await insertar("venta_cruce_emitido", { total: null }))).toBe(
      "23502",
    );
  });

  it("tipo de cambio: hasta 9999.999 entra; 10000 da 22003", async () => {
    expect(
      cod(
        await insertar("venta_cruce_emitido", {
          moneda: "USD",
          tipo_cambio: "9999.999",
        }),
      ),
    ).toBe("ok");
    expect(
      cod(
        await insertar("venta_cruce_emitido", {
          moneda: "USD",
          tipo_cambio: "10000.000",
        }),
      ),
    ).toBe("22003");
  });

  it("identidad y receptor: tipo, serie, numero, clave y documento no pueden ser nulos (23502)", async () => {
    for (const k of [
      "tipo",
      "serie",
      "numero",
      "clave",
      "doc_receptor",
      "fecha_emision",
    ])
      expect(cod(await insertar("venta_cruce_emitido", { [k]: null })), k).toBe(
        "23502",
      );
  });
});

// =================================================================================================
describe("0089 · FK compuestas: una fila de otro cliente u otro estudio es imposible (23503)", () => {
  it("venta_cruce: cliente de otro estudio y cliente inexistente dan 23503", async () => {
    expect(cod(await insertar("venta_cruce", { cliente_id: cy.id }))).toBe(
      "23503",
    );
    expect(
      cod(
        await insertar("venta_cruce", {
          cliente_id: "00000000-0000-4000-8000-0000000000aa",
        }),
      ),
    ).toBe("23503");
  });

  it("venta_cruce_emitido: el cruce de otro estudio o inexistente da 23503", async () => {
    expect(cod(await insertar("venta_cruce_emitido", { cruce_id: cruY }))).toBe(
      "23503",
    );
    expect(
      cod(
        await insertar("venta_cruce_emitido", {
          cruce_id: "00000000-0000-4000-8000-0000000000bb",
        }),
      ),
    ).toBe("23503");
    expect(
      cod(await insertar("venta_cruce_emitido", { tenant_id: Y })),
      "tenant distinto al del cruce",
    ).toBe("23503");
  });
});

// =================================================================================================
describe("0089 · aislamiento entre estudios y entre clientes (CA-7)", () => {
  const FILAS: [string, () => string, () => string][] = [
    ["venta_cruce", () => cruX, () => cruY],
  ];

  it("el backend de cada estudio ve solo las filas de su estudio y no las del otro, ni por id ni por cruce", async () => {
    for (const [tabla, propia, ajena] of FILAS) {
      const r = await backend.withTenant({ tenantId: X, userId: ux }, (tx) =>
        tx.query(`select id from ${tabla}`),
      );
      expect(
        r.rows.map((f) => f.id),
        `${tabla}: tabla vacia o sin RLS`,
      ).toContain(propia());
      expect(
        r.rows.map((f) => f.id),
        tabla,
      ).not.toContain(ajena());
      const porId = await backend.withTenant(
        { tenantId: X, userId: ux },
        (tx) => tx.query(`select 1 from ${tabla} where id = $1`, [ajena()]),
      );
      expect(porId.rowCount, `${tabla}: por id ajeno`).toBe(0);
    }
    const propias = await backend.withTenant(
      { tenantId: X, userId: ux },
      (tx) => tx.query("select cruce_id from venta_cruce_emitido"),
    );
    expect(propias.rowCount, "emitidos del estudio").toBeGreaterThan(0);
    expect(propias.rows.map((f) => f.cruce_id)).not.toContain(cruY);
    const ajenas = await backend.withTenant({ tenantId: X, userId: ux }, (tx) =>
      tx.query("select 1 from venta_cruce_emitido where cruce_id = $1", [cruY]),
    );
    expect(ajenas.rowCount, "emitidos del otro estudio por cruce").toBe(0);
    const y = await backend.withTenant({ tenantId: Y, userId: uy }, (tx) =>
      tx.query("select id from venta_cruce"),
    );
    expect(y.rows.map((f) => f.id)).toEqual([cruY]);
  });

  it("sin withTenant el backend ve 0 filas y el worker no tiene permiso (42501)", async () => {
    for (const t of TABLAS_CRUCE) {
      expect(
        await filasRaw(app, "contapp_backend", `select 1 from ${t}`),
        `backend sin contexto: ${t}`,
      ).toEqual([]);
      const w = await intentarRaw(app, "contapp_worker", `select 1 from ${t}`);
      expect(w.ok ? "ok" : w.code, `worker sin contexto: ${t}`).toBe("42501");
    }
  });

  it("las filas del cliente A no aparecen al pedir por el cliente B del mismo estudio", async () => {
    const sinFilas = await ec.cliente(X);
    const propias = await backend.withTenant(
      { tenantId: X, userId: ux },
      (tx) =>
        tx.query("select 1 from venta_cruce where cliente_id = $1", [cx.id]),
    );
    expect(propias.rowCount, "las del cliente sembrado").toBeGreaterThan(0);
    const ajenas = await backend.withTenant({ tenantId: X, userId: ux }, (tx) =>
      tx.query("select 1 from venta_cruce where cliente_id = $1", [
        sinFilas.id,
      ]),
    );
    expect(ajenas.rowCount).toBe(0);
  });
});

// =================================================================================================
describe("0089 · CHECK de acciones de auditoria (D-9)", () => {
  it("auditoria_accion_valida admite las dos acciones del cruce y sigue rechazando las ajenas (23514)", async () => {
    const ins = (accion: string) =>
      enRevertida(admin, async (c) => {
        await c.query(
          `insert into auditoria (tenant_id, actor_tipo, usuario_id, accion, cliente_id, entidad, entidad_id, datos)
           values ($1, 'usuario', $2, $3, $4, 'venta_cruce', $5, '{}'::jsonb)`,
          [X, ux, accion, cx.id, cruX],
        );
      });
    for (const a of [
      ...ACCIONES_CRUCE,
      "regla.creada",
      "prorrata.usada_guardada",
    ])
      expect((await ins(a)).ok, a).toBe(true);
    for (const a of [
      "ventas.cruce",
      "ventas.cruce_borrado",
      "ventas.cruzar",
      "venta.cruce_ejecutado",
    ]) {
      const mala = await ins(a);
      expect(mala.ok ? "ok" : mala.code, a).toBe("23514");
    }
  });
});
