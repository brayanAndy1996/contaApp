// Spec 072, corte 2 · B2 (rojo hasta 0117). La marca `moneda_montos` de `venta` y `venta_version` y las acciones «convertir» y
// «confirmar», contra la BD real (plan-corte2 «BD (0117)» y «Datos existentes»; R-6 a R-9; CA-12, CA-13, CA-17). Datos inventados.
//
// CONTRATO (lo implementa B4):
//   venta.moneda_montos y venta_version.moneda_montos: text NULL, sin valor por defecto, CHECK `<tabla>_moneda_montos_valida`
//     (IS NULL OR = 'PEN') NOT VALID. Ninguna fila se reescribe.
//   venta_version.accion: corregir, cero, original, convertir, confirmar.
//   Trigger de inserción, venta en dólares: «corregir» exige marca PEN, tipo de cambio y no estar por confirmar; «convertir» y
//     «confirmar», marca PEN y solo en una agregada a mano por confirmar (sin marca vigente y la vigente no es «cero»); «original»
//     lleva la marca de `venta`; «cero» admite la marca vacía (la escribe la versión anterior mientras migra).
//     En soles nada cambia: lo que escribe la versión anterior (sin nombrar la columna) sigue entrando.
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Client, type Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checksDe, columnasDe } from "./archivos-catalogo";
import { EscenarioArchivos, rutaDeArchivo } from "./archivos-soporte";
import { abrirAdmin } from "./auth-soporte";
import { enRollback, intentar, type ContappDb } from "./soporte";
import { codigo, crearDb, type ClientePrueba } from "./trabajos-soporte";
import { claveDe, PERIODO, type OpcionesVenta } from "./ventas-soporte";

const MONTOS = [
  "base_gravada", "igv", "exonerada", "inafecta", "isc", "icbper", "otros", "total", "descuento_base", "descuento_igv",
  "exportacion", "base_ivap", "ivap",
] as const;
type Monto = (typeof MONTOS)[number];
type Cifras = Partial<Record<Monto, string>>;

const DOLARES = { baseGravada: "100.00", igv: "18.00", total: "118.00" };
const EN_DOLARES: Cifras = { base_gravada: "100.00", igv: "18.00", total: "118.00" };
const EN_SOLES: Cifras = { base_gravada: "375.00", igv: "67.50", total: "442.50" };
const CERO: Cifras = {};

let admin: Pool;
let ec: EscenarioArchivos;
let backend: ContappDb;
let worker: ContappDb;
let X: string;
let Y: string;
let ux: string;

beforeAll(async () => {
  admin = abrirAdmin(6);
  ec = new EscenarioArchivos(admin);
  X = (await ec.estudio()).id;
  Y = (await ec.estudio()).id;
  ux = await ec.usuarioDe(X);
  backend = crearDb("contapp_backend", 4);
  worker = crearDb("contapp_worker", 2);
});
afterAll(async () => {
  await ec?.limpiar();
  await backend?.close().catch(() => undefined);
  await worker?.close().catch(() => undefined);
  await admin?.end();
});

let numero = 0;
const venta = (c: ClientePrueba, o: OpcionesVenta) =>
  ec.venta(X, c, { tipo: "01", serie: "F001", numero: String(++numero), montos: DOLARES, ...o });

const USD = { moneda: "USD", tipoCambio: "3.750" } as const;
const CLASES = {
  sire: { ...USD, origen: "sire" },
  sireSinTc: { origen: "sire", moneda: "USD", tipoCambio: null },
  antigua: { ...USD, origen: "manual" },
  antiguaSinTc: { origen: "manual", moneda: "USD", tipoCambio: null },
  enSoles: { ...USD, origen: "manual", monedaMontos: "PEN" },
  enSolesSinTc: { origen: "manual", moneda: "USD", tipoCambio: null, monedaMontos: "PEN" },
  soles: { origen: "sire", moneda: "PEN" },
} satisfies Record<string, OpcionesVenta>;
type Clase = keyof typeof CLASES;

interface Version {
  accion: string;
  marca?: string | null;
  montos?: Cifras;
  n?: number;
}

/** INSERT como el backend. Sin `marca` no nombra la columna: es lo que escribe la versión anterior de la app. */
function sentencia(c: ClientePrueba, ventaId: string, v: Version, admin_ = false): [string, unknown[]] {
  const montos = MONTOS.map((m) => v.montos?.[m] ?? "0.00");
  const columnas = ["cliente_id", "periodo", "venta_id", "n", "accion", "usuario_id", ...MONTOS];
  const valores: unknown[] = [c.id, PERIODO, ventaId, v.n ?? 2, v.accion, ux, ...montos];
  if (v.marca !== undefined) {
    columnas.push("moneda_montos");
    valores.push(v.marca);
  }
  if (admin_) {
    columnas.push("tenant_id");
    valores.push(X);
  }
  return [`insert into venta_version (${columnas.join(", ")}) values (${valores.map((_, i) => `$${i + 1}`).join(", ")})`, valores];
}

const insertar = async (c: ClientePrueba, ventaId: string, v: Version) => {
  const [texto, valores] = sentencia(c, ventaId, v);
  return codigo(await intentar(backend, { tenantId: X }, texto, valores));
};
/** Inserta y deja la versión guardada (la siguiente `n`). */
async function guardar(c: ClientePrueba, ventaId: string, v: Version): Promise<void> {
  const n = v.n ?? (await filas(ventaId)) + 2;
  const [texto, valores] = sentencia(c, ventaId, { ...v, n }, true);
  await admin.query(texto, valores);
}
const filas = async (ventaId: string) =>
  (await admin.query("select count(*)::int as n from venta_version where venta_id = $1", [ventaId])).rows[0].n as number;

/** Solo CHECK y NOT NULL (`replica` salta triggers y FK). Siempre se revierte. */
async function soloCheck(v: Version): Promise<string> {
  const cx = await admin.connect();
  try {
    await cx.query("BEGIN");
    await cx.query("SET LOCAL session_replication_role = replica");
    const [texto, valores] = sentencia({ id: randomUUID() } as ClientePrueba, randomUUID(), v, true);
    await cx.query(texto, valores);
    return "ok";
  } catch (e) {
    return String((e as { code?: string }).code);
  } finally {
    await cx.query("ROLLBACK");
    cx.release();
  }
}

/** Una venta nueva de la clase dada y el código de la versión que se le intenta escribir. */
async function probar(clase: Clase, v: Version): Promise<string> {
  const c = await ec.cliente(X);
  return insertar(c, await venta(c, CLASES[clase]), v);
}

// =================================================================================================
describe("0117 · columnas y CHECK", () => {
  it.each(["venta", "venta_version"])("%s.moneda_montos es text, admite NULL y no tiene valor por defecto", async (tabla) => {
    const col = (await columnasDe(admin, tabla)).find((c) => c.column_name === "moneda_montos");
    expect(col, `falta ${tabla}.moneda_montos (0117)`).toMatchObject({ data_type: "text", is_nullable: "YES", defecto: null });
  });

  it.each(["venta", "venta_version"])("%s: el CHECK de la marca existe y se creó NOT VALID", async (tabla) => {
    const r = await admin.query(
      `select convalidated from pg_constraint where conrelid = to_regclass($1) and contype = 'c' and conname = $2`,
      [`public.${tabla}`, `${tabla}_moneda_montos_valida`],
    );
    expect(r.rows).toEqual([{ convalidated: false }]);
    expect((await checksDe(admin, tabla)).map((k) => k.nombre)).toContain(`${tabla}_moneda_montos_valida`);
  });

  it("venta admite NULL y 'PEN'; rechaza 'USD', 'pen' y vacío (23514)", async () => {
    const c = await ec.cliente(X);
    for (const monedaMontos of [null, "PEN"]) await venta(c, { ...CLASES.antigua, monedaMontos });
    for (const monedaMontos of ["USD", "pen", ""]) {
      await expect(venta(c, { ...CLASES.antigua, monedaMontos }), JSON.stringify(monedaMontos)).rejects.toMatchObject({ code: "23514" });
    }
  });

  it("venta_version admite NULL y 'PEN'; rechaza 'USD', 'pen' y vacío (23514)", async () => {
    for (const marca of [null, "PEN"]) expect(await soloCheck({ accion: "cero", marca }), String(marca)).toBe("ok");
    for (const marca of ["USD", "pen", ""]) expect(await soloCheck({ accion: "cero", marca }), JSON.stringify(marca)).toBe("23514");
  });

  it("accion suma «convertir» y «confirmar»; los nombres de compras y los ajenos no entran", async () => {
    for (const accion of ["convertir", "confirmar"]) {
      expect(await soloCheck({ accion, marca: "PEN", montos: EN_SOLES }), accion).toBe("ok");
    }
    for (const accion of ["convertir_soles", "confirmar_soles", "excluir"]) {
      expect(await soloCheck({ accion, marca: "PEN" }), accion).toBe("23514");
    }
  });

  it.each(["convertir", "confirmar"])("con «%s», el total es la suma de los componentes", async (accion) => {
    expect(await soloCheck({ accion, marca: "PEN", montos: { ...EN_SOLES, total: "442.49" } })).toBe("23514");
    expect(await soloCheck({ accion, marca: "PEN", montos: EN_SOLES })).toBe("ok");
  });
});

// =================================================================================================
describe("0117 · trigger: «corregir» en dólares (R-9, CA-13)", () => {
  const corregir = (marca?: string | null): Version => ({ accion: "corregir", marca, montos: EN_SOLES });

  it.each<[Clase, string]>([
    ["sire", "ok"],
    ["enSoles", "ok"],
    ["antigua", "23514"],
    ["antiguaSinTc", "23514"],
    ["sireSinTc", "23514"],
    ["enSolesSinTc", "23514"],
  ])("%s con marca PEN: %s", async (clase, esperado) => {
    expect(await probar(clase, corregir("PEN"))).toBe(esperado);
  });

  it.each<Clase>(["sire", "enSoles", "antigua"])("%s sin marca (versión anterior de la app): 23514", async (clase) => {
    expect(await probar(clase, corregir())).toBe("23514");
  });

  it("en soles sigue entrando lo que escribe la versión anterior, sin marca", async () => {
    expect(await probar("soles", corregir())).toBe("ok");
    expect(await probar("soles", corregir("PEN"))).toBe("ok");
  });

  it("también al superusuario", async () => {
    const c = await ec.cliente(X);
    const id = await venta(c, CLASES.antigua);
    const [texto, valores] = sentencia(c, id, corregir("PEN"), true);
    await expect(admin.query(texto, valores)).rejects.toMatchObject({ code: "23514" });
  });
});

// =================================================================================================
describe("0117 · trigger: «convertir» y «confirmar» (R-8, CA-12)", () => {
  describe.each(["convertir", "confirmar"])("%s", (accion) => {
    const montos = accion === "convertir" ? EN_SOLES : EN_DOLARES;

    it("en una agregada antigua por confirmar, con marca PEN: entra", async () => {
      expect(await probar("antigua", { accion, marca: "PEN", montos })).toBe("ok");
    });

    it.each<Clase>(["sire", "sireSinTc", "enSoles", "soles"])("en %s: 23514", async (clase) => {
      expect(await probar(clase, { accion, marca: "PEN", montos })).toBe("23514");
    });

    it("sin marca la dejaría por confirmar: 23514", async () => {
      expect(await probar("antigua", { accion, montos })).toBe("23514");
    });

    it("dos veces: la segunda ya no está por confirmar (23514)", async () => {
      const c = await ec.cliente(X);
      const id = await venta(c, CLASES.antigua);
      await guardar(c, id, { accion, marca: "PEN", montos });
      expect(await insertar(c, id, { accion, marca: "PEN", montos, n: 3 })).toBe("23514");
      expect(await insertar(c, id, { accion: "corregir", marca: "PEN", montos: EN_SOLES, n: 3 })).toBe("ok");
    });

    it("«original» (marca vacía, la de `venta`) la deja por confirmar otra vez", async () => {
      const c = await ec.cliente(X);
      const id = await venta(c, CLASES.antigua);
      await guardar(c, id, { accion, marca: "PEN", montos });
      expect(await insertar(c, id, { accion: "original", marca: null, montos: EN_DOLARES, n: 3 })).toBe("ok");
      await guardar(c, id, { accion: "original", montos: EN_DOLARES });
      expect(await insertar(c, id, { accion: "corregir", marca: "PEN", montos: EN_SOLES, n: 4 })).toBe("23514");
      expect(await insertar(c, id, { accion, marca: "PEN", montos, n: 4 })).toBe("ok");
    });

    it("tras un «cero» sin marca (versión anterior) no hay nada que confirmar: 23514", async () => {
      const c = await ec.cliente(X);
      const id = await venta(c, CLASES.antigua);
      await guardar(c, id, { accion: "cero", montos: CERO });
      expect(await insertar(c, id, { accion, marca: "PEN", montos, n: 3 })).toBe("23514");
      expect(await insertar(c, id, { accion: "corregir", marca: "PEN", montos: EN_SOLES, n: 3 })).toBe("ok");
    });
  });

  it("sin tipo de cambio solo queda «Ya están en soles»: «confirmar» entra", async () => {
    expect(await probar("antiguaSinTc", { accion: "confirmar", marca: "PEN", montos: EN_DOLARES })).toBe("ok");
  });
});

// =================================================================================================
describe("0117 · trigger: «original» y «cero»", () => {
  const original = (marca?: string | null): Version => ({ accion: "original", marca, montos: EN_DOLARES });

  it.each<[Clase, string | null, string]>([
    ["sire", null, "ok"],
    ["sire", "PEN", "23514"],
    ["antigua", null, "ok"],
    ["antigua", "PEN", "23514"],
    ["enSoles", "PEN", "ok"],
    ["enSoles", null, "23514"],
  ])("%s con marca %s: %s (lleva la de `venta`)", async (clase, marca, esperado) => {
    expect(await probar(clase, original(marca))).toBe(esperado);
  });

  it.each<Clase>(["sire", "sireSinTc", "antigua", "soles"])(
    "«cero» en %s entra sin marca (versión anterior) y con PEN",
    async (clase) => {
      expect(await probar(clase, { accion: "cero", montos: CERO })).toBe("ok");
      expect(await probar(clase, { accion: "cero", marca: "PEN", montos: CERO })).toBe("ok");
    },
  );
});

// =================================================================================================
describe("0117 · RLS, sin UPDATE y auditoría", () => {
  it("RLS ENABLE + FORCE intacto en las dos tablas", async () => {
    const r = await admin.query(
      `select relname, relrowsecurity, relforcerowsecurity from pg_class
        where oid in (to_regclass('public.venta'), to_regclass('public.venta_version')) order by relname`,
    );
    expect(r.rows).toEqual([
      { relname: "venta", relrowsecurity: true, relforcerowsecurity: true },
      { relname: "venta_version", relrowsecurity: true, relforcerowsecurity: true },
    ]);
  });

  it("otro estudio no ve las marcas ni puede convertir la venta ajena", async () => {
    const c = await ec.cliente(X);
    const id = await venta(c, CLASES.enSoles);
    const pendiente = await venta(c, CLASES.antigua);
    const leer = (db: ContappDb, tenantId: string) =>
      enRollback(db, { tenantId }, async (tx) => (await tx.query("select moneda_montos from venta where id = $1", [id])).rows);
    for (const db of [backend, worker]) {
      expect(await leer(db, X)).toEqual([{ moneda_montos: "PEN" }]);
      expect(await leer(db, Y)).toEqual([]);
    }
    const [texto, valores] = sentencia(c, pendiente, { accion: "confirmar", marca: "PEN", montos: EN_DOLARES });
    expect(["23503", "23514"]).toContain(codigo(await intentar(backend, { tenantId: Y }, texto, valores)));
    expect(await filas(pendiente)).toBe(0);
  });

  it.each<Clase>(["sire", "antigua"])("nadie actualiza la marca de `venta` (%s), tampoco el superusuario", async (clase) => {
    const c = await ec.cliente(X);
    const id = await venta(c, CLASES[clase]);
    const sql = "update venta set moneda_montos = 'PEN' where id = $1";
    for (const db of [backend, worker]) expect(codigo(await intentar(db, { tenantId: X }, sql, [id]))).toBe("42501");
    await expect(admin.query(sql, [id])).rejects.toMatchObject({ code: "42501" });
  });

  it("nadie actualiza la marca de una versión", async () => {
    const c = await ec.cliente(X);
    const id = await venta(c, CLASES.antigua);
    await guardar(c, id, { accion: "confirmar", marca: "PEN", montos: EN_DOLARES });
    const sql = "update venta_version set moneda_montos = null where venta_id = $1";
    for (const db of [backend, worker]) expect(codigo(await intentar(db, { tenantId: X }, sql, [id]))).toBe("42501");
    await expect(admin.query(sql, [id])).rejects.toMatchObject({ code: "42501" });
  });

  it.each(["convertir", "confirmar"])("«%s» se audita como venta.corregida, con periodo y acción y sin montos", async (accion) => {
    const c = await ec.cliente(X);
    const id = await venta(c, CLASES.antigua);
    const [texto, valores] = sentencia(c, id, { accion, marca: "PEN", montos: accion === "convertir" ? EN_SOLES : EN_DOLARES });
    await backend.withTenant({ tenantId: X, userId: ux }, (tx) => tx.query(texto, valores));
    const r = await admin.query("select datos from auditoria where tenant_id = $1 and accion = 'venta.corregida' and entidad_id = $2", [
      X,
      id,
    ]);
    expect(r.rows).toEqual([{ datos: { periodo: PERIODO, accion } }]);
  });
});

// =================================================================================================
describe("0117 · migrar con datos previos no cambia nada (CA-17)", () => {
  const CARPETA = resolve(__dirname, "../../packages/db/migrations");
  const tags = (): string[] =>
    (JSON.parse(readFileSync(`${CARPETA}/meta/_journal.json`, "utf8")) as { entries: { tag: string }[] }).entries.map((e) => e.tag);
  const aplicar = async (c: Client, lista: string[]) => {
    for (const tag of lista) {
      await c.query("BEGIN");
      for (const s of readFileSync(`${CARPETA}/${tag}.sql`, "utf8").split("--> statement-breakpoint"))
        if (s.trim() !== "") await c.query(s);
      await c.query("COMMIT");
    }
  };

  it("ventas, versiones, archivos, mes declarado y prorrata usada quedan idénticos, sin reescribir tablas y sin marca", async () => {
    const todas = tags();
    const i = todas.findIndex((t) => t.startsWith("0117_"));
    expect(i, "falta la migración 0117 en el diario").toBeGreaterThanOrEqual(0);
    const base = process.env.MIGRATIONS_DATABASE_URL;
    if (!base) throw new Error("falta MIGRATIONS_DATABASE_URL");
    const nombre = `contapp_b2_${randomBytes(5).toString("hex")}`;
    const raiz = new Client({ connectionString: base });
    await raiz.connect();
    let c: Client | undefined;
    try {
      await raiz.query(`create database ${nombre}`);
      const u = new URL(base);
      u.pathname = `/${nombre}`;
      c = new Client({ connectionString: u.toString() });
      await c.connect();
      await aplicar(c, todas.slice(0, i));

      const T = randomUUID();
      const CL = randomUUID();
      const U = randomUUID();
      // `replica` salta triggers y FK de la siembra; los CHECK y NOT NULL siguen.
      await c.query("SET session_replication_role = replica");
      const ids: string[] = [];
      for (const [num, origen, moneda, tc] of [
        ["1", "sire", "USD", "3.750"],
        ["2", "manual", "USD", "3.750"],
        ["3", "sire", "PEN", null],
      ] as const) {
        const r = await c.query(
          `insert into venta (tenant_id, cliente_id, periodo, propuesta_id, origen, clave, tipo, serie, numero, numero_n, fecha,
                              tipo_doc_contraparte, doc_contraparte, moneda, tipo_cambio, base_gravada, igv, exonerada, inafecta, isc,
                              icbper, otros, total)
           values ($1, $2, $3, $4, $5, $6, '01', 'F001', $7, $8, '2026-10-05', '0', '-', $9, $10, 100, 18, 0, 0, 0, 0, 0, 118)
           returning id`,
          [T, CL, PERIODO, origen === "sire" ? randomUUID() : null, origen, claveDe("01", "F001", num), num, Number(num), moneda, tc],
        );
        ids.push(r.rows[0].id as string);
      }
      const version = `insert into venta_version (tenant_id, cliente_id, periodo, venta_id, n, base_gravada, igv, exonerada,
          inafecta, isc, icbper, otros, total, accion, usuario_id)
        values ($1, $2, $3, $4, 2, $5, $6, 0, 0, 0, 0, 0, $7, $8, $9)`;
      await c.query(version, [T, CL, PERIODO, ids[1], "0.00", "0.00", "0.00", "cero", U]);
      await c.query(version, [T, CL, PERIODO, ids[2], "90.00", "16.20", "106.20", "corregir", U]);

      const archivoId = randomUUID();
      await c.query(
        `insert into archivo_generado (id, tenant_id, cliente_id, periodo, libro, version, formato_id, formato_version, provisional,
           nombre_txt, nombre_zip, sha256_txt, sha256_zip, bytes_zip, lineas, huella, modificadas, excluidas, agregadas,
           impacto_igv_total, avisos, ruta, trabajo_id, generado_por)
         values ($1, $2, $3, $4, 'ventas', 1, 'RVIE-REEMPLAZO', '0-provisional', true, 'a.txt', 'a.zip', $5, $6, 10, 3, $7, 1, 0, 1,
           1.00, '{}', $8, $9, $10)`,
        [archivoId, T, CL, PERIODO, Buffer.alloc(32, 1), Buffer.alloc(32, 2), "c".repeat(64), rutaDeArchivo(T, CL, archivoId), randomUUID(), U],
      );
      await c.query(
        `insert into declaracion_mensual (tenant_id, cliente_id, periodo, numero_orden, fecha_presentacion, tipo, ventas_gravadas_base,
           ventas_gravadas_igv, exportaciones, no_gravadas, igv_adq_dg, igv_adq_dgng, obtencion_id)
         values ($1, $2, '202609', 1, '2026-10-12', 'original', 1000, 180, 0, 500, 90, 9, $3)`,
        [T, CL, randomUUID()],
      );
      await c.query(
        `insert into prorrata_usada_manual (tenant_id, cliente_id, periodo, version, porcentaje, autor) values ($1, $2, $3, 1, 75.00, $4)`,
        [T, CL, PERIODO, U],
      );
      await c.query("SET session_replication_role = origin");

      const foto = async () => {
        const de = async (tabla: string) =>
          // Cada fila como texto: los montos se comparan sin pasar por `number`.
          (await c!.query(`select (to_jsonb(x) - 'moneda_montos')::text as f from ${tabla} x order by id`)).rows;
        return {
          venta: await de("venta"),
          version: await de("venta_version"),
          archivo: await de("archivo_generado"),
          declaracion: await de("declaracion_mensual"),
          usada: await de("prorrata_usada_manual"),
          nodos: (await c!.query("select pg_relation_filenode('venta') as v, pg_relation_filenode('venta_version') as vv")).rows[0],
        };
      };
      const antes = await foto();
      expect([antes.venta.length, antes.version.length, antes.archivo.length, antes.declaracion.length, antes.usada.length]).toEqual([
        3, 2, 1, 1, 1,
      ]);

      await aplicar(c, todas.slice(i, i + 1));

      expect(await foto()).toEqual(antes);
      const marcadas = await c.query(
        `select (select count(*)::int from venta where moneda_montos is not null) as v,
                (select count(*)::int from venta_version where moneda_montos is not null) as vv`,
      );
      expect(marcadas.rows[0]).toEqual({ v: 0, vv: 0 });

      // Lo que escribe la versión anterior de la app (sin nombrar la columna) sigue entrando tras la 0117.
      await c.query("SET session_replication_role = replica");
      await c.query(
        `insert into venta (tenant_id, cliente_id, periodo, origen, clave, tipo, serie, numero, fecha, tipo_doc_contraparte,
                            doc_contraparte, moneda, tipo_cambio, base_gravada, igv, exonerada, inafecta, isc, icbper, otros, total)
         values ($1, $2, $3, 'manual', $4, '01', 'F001', '9', '2026-10-05', '0', '-', 'USD', 3.750, 100, 18, 0, 0, 0, 0, 0, 118)`,
        [T, CL, PERIODO, claveDe("01", "F001", "9")],
      );
    } finally {
      await c?.end().catch(() => undefined);
      await raiz.query(`drop database if exists ${nombre} with (force)`).catch(() => undefined);
      await raiz.end().catch(() => undefined);
    }
  }, 120_000);
});
