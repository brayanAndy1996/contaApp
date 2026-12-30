// Spec 059b · C3 (rojo hasta 0115). La tabla `venta_version` contra la BD real: columnas, llaves, CHECK, triggers, RLS, permisos
// por rol y superusuario, auditoría y migración con datos (R-9, R-11, R-12; CA-9, CA-10; plan 059b «BD»). Datos sintéticos.
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Client, type Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  checksDe,
  columnasDe,
  fksDe,
  funcionesSinSearchPath,
  grantsColumnas,
  grantsTabla,
  rlsDe,
  triggersDe,
  unicasDe,
} from "./archivos-catalogo";
import { EscenarioArchivos } from "./archivos-soporte";
import { abrirAdmin } from "./auth-soporte";
import { enRol, intento, PURGADOR } from "./cliente-purga-soporte";
import { enRollback, intentar, type ContappDb } from "./soporte";
import { codigo, crearDb, type ClientePrueba } from "./trabajos-soporte";
import { claveDe, MONTOS_CERO, PERIODO, type OpcionesVenta } from "./ventas-soporte";

const MONTOS = ["base_gravada", "igv", "exonerada", "inafecta", "isc", "icbper", "otros", "total"] as const;
type Monto = (typeof MONTOS)[number];
const F12 = { baseGravada: "500.00", igv: "90.00", total: "590.00" };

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

let n = 0;
const venta = (c: ClientePrueba, o: OpcionesVenta = {}, t = X) =>
  ec.venta(t, c, { tipo: "01", serie: "F001", numero: String(++n), montos: F12, ...o });

interface Version {
  clienteId: string;
  ventaId: string;
  periodo?: string;
  n?: number;
  accion?: string;
  usuarioId?: string;
  montos?: Partial<Record<Monto, string | null>>;
}
/** 550.00 + 99.00 = 649.00 por omisión. */
const valores = (v: Version): unknown[] => {
  const m: Record<Monto, string | null> = {
    base_gravada: "550.00",
    igv: "99.00",
    exonerada: "0.00",
    inafecta: "0.00",
    isc: "0.00",
    icbper: "0.00",
    otros: "0.00",
    total: "649.00",
    ...v.montos,
  };
  return [v.clienteId, v.periodo ?? PERIODO, v.ventaId, v.n ?? 2, ...MONTOS.map((k) => m[k]), v.accion ?? "corregir", v.usuarioId ?? ux];
};
const COLUMNAS = `cliente_id, periodo, venta_id, n, ${MONTOS.join(", ")}, accion, usuario_id`;
const PARAMETROS = Array.from({ length: 14 }, (_, i) => `$${i + 1}`).join(", ");
/** Para los roles de la app: el estudio sale del contexto. */
const INSERTAR = `insert into venta_version (${COLUMNAS}) values (${PARAMETROS})`;
const INSERTAR_ADMIN = `insert into venta_version (${COLUMNAS}, tenant_id) values (${PARAMETROS}, $15)`;

const insertar = async (v: Version, t = X) => codigo(await intentar(backend, { tenantId: t }, INSERTAR, valores(v)));

/** Solo los CHECK y NOT NULL: `replica` salta triggers y FK. Siempre se revierte. */
async function soloCheck(v: Partial<Version>): Promise<string> {
  const c = await admin.connect();
  try {
    await c.query("BEGIN");
    await c.query("SET LOCAL session_replication_role = replica");
    await c.query(INSERTAR_ADMIN, [...valores({ clienteId: randomUUID(), ventaId: randomUUID(), ...v }), randomUUID()]);
    return "ok";
  } catch (e) {
    return String((e as { code?: string }).code);
  } finally {
    await c.query("ROLLBACK");
    c.release();
  }
}

const filas = async (ventaId: string) =>
  (await admin.query("select count(*)::int as n from venta_version where venta_id = $1", [ventaId])).rows[0].n as number;

const CERO = Object.fromEntries(MONTOS.map((m) => [m, "0.00"])) as Record<Monto, string>;

// =================================================================================================
describe("0115 · columnas, llaves y catálogo", () => {
  it("tiene las columnas del plan (más, a lo sumo, `id`), solo la marca es anulable y los 8 montos en NUMERIC(14,2)", async () => {
    const cols = await columnasDe(admin, "venta_version");
    const por = new Map(cols.map((c) => [c.column_name as string, c]));
    expect(cols.map((c) => c.column_name as string).filter((c) => c !== "id").sort(), "falta venta_version (0115)").toEqual(
      // 060a (0116): suma las 5 columnas nuevas.
      ["tenant_id", "cliente_id", "periodo", "venta_id", "n", ...MONTOS, "descuento_base", "descuento_igv", "exportacion",
        "base_ivap", "ivap", "accion", "usuario_id", "creada_en",
        // 072 corte 2 (0117): la marca de la moneda de los montos.
        "moneda_montos"].sort(),
    );
    // 072 corte 2 (plan «BD»): la marca no tiene valor por defecto; vacía es un valor con significado.
    expect(cols.filter((c) => c.is_nullable === "YES").map((c) => c.column_name)).toEqual(["moneda_montos"]);
    for (const m of MONTOS) expect(por.get(m), m).toMatchObject({ data_type: "numeric", p: 14, s: 2 });
    expect(por.get("n")!.data_type).toBe("integer");
    expect(por.get("periodo")!.data_type).toBe("character");
    expect(por.get("creada_en")!.data_type).toBe("timestamp with time zone");
    expect(por.get("creada_en")!.defecto ?? "").toContain("now()");
    expect(por.get("tenant_id")!.defecto ?? "").toContain("app.tenant_id");
  });

  it("única (tenant_id, venta_id, n); FK a la venta y al cliente, ninguna con cascada", async () => {
    const unicas = (await unicasDe(admin, "venta_version")).filter((u) => u.parcial === null).map((u) => u.columnas.join(","));
    expect(unicas).toContain("tenant_id,venta_id,n");
    const fk = await fksDe(admin, "venta_version");
    expect(fk.find((f) => f.destino === "venta")).toMatchObject({ columnas: ["tenant_id", "venta_id"], destinos: ["tenant_id", "id"] });
    expect(fk.find((f) => f.destino === "cliente")).toMatchObject({ columnas: ["tenant_id", "cliente_id"], destinos: ["tenant_id", "id"] });
    const borrado = await admin.query(
      "select confdeltype::text as d, confupdtype::text as u from pg_constraint where conrelid = to_regclass('public.venta_version') and contype = 'f'",
    );
    expect(borrado.rows.length).toBeGreaterThan(0);
    for (const f of borrado.rows) expect(f).toEqual({ d: "a", u: "a" });
  });

  it("RLS ENABLE + FORCE con tenant_isolation FOR ALL; dueño contapp_migrator", async () => {
    const { tabla, politicas } = await rlsDe(admin, "venta_version");
    expect(tabla).toMatchObject({ relrowsecurity: true, relforcerowsecurity: true, dueno: "contapp_migrator" });
    expect(politicas.map((p) => p.polname)).toEqual(["tenant_isolation"]);
    expect(politicas[0].polcmd).toBe("*");
    expect(politicas[0].usando).toContain("app.tenant_id");
    expect(politicas[0].con_check).toContain("app.tenant_id");
  });

  it("permisos exactos: backend SELECT, INSERT y DELETE; worker SELECT; purgador SELECT y DELETE; sin UPDATE ni TRUNCATE", async () => {
    expect(await grantsTabla(admin, "venta_version")).toEqual({
      contapp_backend: ["DELETE", "INSERT", "SELECT"],
      contapp_purgador: ["DELETE", "SELECT"],
      contapp_worker: ["SELECT"],
    });
    expect(await grantsColumnas(admin, "venta_version")).toEqual({});
  });

  it("triggers por fila antes de insertar, actualizar y borrar, y antes del TRUNCATE; de contapp_migrator, search_path fijo", async () => {
    const t = await triggersDe(admin, "venta_version");
    const antes = t.filter((x) => x.antes);
    expect(antes.some((x) => x.porFila && x.insert), "BEFORE INSERT").toBe(true);
    expect(antes.some((x) => x.porFila && x.update), "BEFORE UPDATE").toBe(true);
    expect(antes.some((x) => x.porFila && x.delete), "BEFORE DELETE").toBe(true);
    const truncar = await admin.query(
      `select count(*)::int as n from pg_trigger where tgrelid = to_regclass('public.venta_version') and not tgisinternal
          and (tgtype & 32) <> 0 and (tgtype & 2) <> 0 and (tgtype & 1) = 0`,
    );
    expect(truncar.rows[0].n).toBe(1);
    for (const x of t) expect([x.habilitado, x.dueno], x.nombre).toEqual(["O", "contapp_migrator"]);
    expect(await funcionesSinSearchPath(admin, "venta_version")).toEqual([]);
    expect((await checksDe(admin, "venta_version")).length).toBeGreaterThan(0);
  });
});

// =================================================================================================
describe("0115 · CHECK (sin triggers)", () => {
  it("n empieza en 2: la 1 es la fila de `venta`", async () => {
    expect(await soloCheck({ n: 1 })).toBe("23514");
    expect(await soloCheck({ n: 0 })).toBe("23514");
    expect(await soloCheck({ n: 2 })).toBe("ok");
  });

  it("accion es corregir, cero u original", async () => {
    expect(await soloCheck({ accion: "excluir" })).toBe("23514");
    expect(await soloCheck({ accion: "corregir" })).toBe("ok");
    expect(await soloCheck({ accion: "cero", montos: CERO })).toBe("ok");
    expect(await soloCheck({ accion: "original" })).toBe("ok");
  });

  it.each(MONTOS)("con «cero», %s distinto de 0.00 no entra", async (m) => {
    // El total acompaña a la columna para que solo falle la regla del cero.
    const montos = m === "total" ? { ...CERO, total: "0.01" } : { ...CERO, [m]: "0.01", total: "0.01" };
    expect(await soloCheck({ accion: "cero", montos })).toBe("23514");
  });

  it.each(["corregir", "cero"])("con «%s», el total es la suma de los 7", async (accion) => {
    expect(await soloCheck({ accion, montos: { ...CERO, total: "1.00" } })).toBe("23514");
  });

  it("la suma cuenta las 7 columnas, también en negativo (nota de crédito)", async () => {
    const siete = { base_gravada: "-100.00", igv: "-18.00", exonerada: "-1.00", inafecta: "-2.00", isc: "-3.00", icbper: "-0.50", otros: "-0.25" };
    expect(await soloCheck({ montos: { ...siete, total: "-124.75" } })).toBe("ok");
    expect(await soloCheck({ montos: { ...siete, total: "-124.74" } })).toBe("23514");
  });

  it("«original» admite un total que no cuadra (así lo dio el SIRE)", async () => {
    expect(await soloCheck({ accion: "original", montos: { base_gravada: "100.00", igv: "18.00", total: "119.00" } })).toBe("ok");
    expect(await soloCheck({ accion: "corregir", montos: { base_gravada: "100.00", igv: "18.00", total: "119.00" } })).toBe("23514");
  });

  it.each(MONTOS)("%s no admite NULL", async (m) => {
    expect(await soloCheck({ montos: { [m]: null } })).toBe("23502");
  });
});

// =================================================================================================
describe("0115 · trigger de inserción", () => {
  it("la venta del SIRE y la agregada a mano admiten las versiones 2 y 3", async () => {
    const c = await ec.cliente(X);
    for (const origen of ["sire", "manual"] as const) {
      const v = await venta(c, { origen });
      expect(await insertar({ clienteId: c.id, ventaId: v }), origen).toBe("ok");
      await ec.versionVenta(X, c.id, v, { montos: { baseGravada: "550.00", igv: "99.00", total: "649.00" } });
      expect(await insertar({ clienteId: c.id, ventaId: v, n: 3 }), origen).toBe("ok");
    }
  });

  it("venta de otro cliente o de otro periodo: 23514 (también al superusuario)", async () => {
    const c = await ec.cliente(X);
    const otro = await ec.cliente(X);
    const v = await venta(c);
    const vSep = await venta(c, { periodo: "202609" });
    expect(await insertar({ clienteId: otro.id, ventaId: v }), "otro cliente").toBe("23514");
    expect(await insertar({ clienteId: c.id, ventaId: vSep }), "otro periodo").toBe("23514");
    expect(await insertar({ clienteId: c.id, ventaId: vSep, periodo: "202609" })).toBe("ok");
    await expect(admin.query(INSERTAR_ADMIN, [...valores({ clienteId: otro.id, ventaId: v }), X])).rejects.toMatchObject({
      code: "23514",
    });
  });

  it("venta inexistente o de otro estudio: nunca entra", async () => {
    const c = await ec.cliente(X);
    const cy = await ec.cliente(Y);
    const vy = await venta(cy, {}, Y);
    for (const ventaId of [randomUUID(), vy]) expect(["23503", "23514"]).toContain(await insertar({ clienteId: c.id, ventaId }));
    expect(await filas(vy)).toBe(0);
  });

  it("con una exclusión vigente no entra (23514, también al superusuario); restaurada, sí", async () => {
    const c = await ec.cliente(X);
    const v = await venta(c);
    const e = await ec.exclusion(X, c.id, v, { por: ux });
    expect(await insertar({ clienteId: c.id, ventaId: v })).toBe("23514");
    expect(await insertar({ clienteId: c.id, ventaId: v, accion: "cero", montos: CERO })).toBe("23514");
    await expect(admin.query(INSERTAR_ADMIN, [...valores({ clienteId: c.id, ventaId: v }), X])).rejects.toMatchObject({
      code: "23514",
    });
    await admin.query("update venta_exclusion set restaurada_por = $2, restaurada_en = now() where id = $1", [e, ux]);
    expect(await insertar({ clienteId: c.id, ventaId: v })).toBe("ok");
  });

  it("n = última + 1: ni 3 de entrada, ni repetida, ni con salto", async () => {
    const c = await ec.cliente(X);
    const v = await venta(c);
    expect(await insertar({ clienteId: c.id, ventaId: v, n: 3 })).toBe("23514");
    await ec.versionVenta(X, c.id, v, { accion: "cero" });
    expect(["23505", "23514"], "repetida").toContain(await insertar({ clienteId: c.id, ventaId: v, n: 2 }));
    expect(await insertar({ clienteId: c.id, ventaId: v, n: 4 }), "salto").toBe("23514");
    expect(await insertar({ clienteId: c.id, ventaId: v, n: 3 })).toBe("ok");
    await expect(admin.query(INSERTAR_ADMIN, [...valores({ clienteId: c.id, ventaId: v, n: 9 }), X])).rejects.toMatchObject({
      code: "23514",
    });
    expect(await filas(v)).toBe(1);
  });

  // 072 corte 2 (R-9): una venta en dólares ya se corrige, pero con la marca PEN (`venta-moneda-072.spec.ts`); sin marca, no.
  it("«corregir» sin marca solo en soles; en dólares entran «cero» y «original»", async () => {
    const c = await ec.cliente(X);
    const v = await venta(c, { moneda: "USD", tipoCambio: "3.300" });
    expect(await insertar({ clienteId: c.id, ventaId: v })).toBe("23514");
    expect(await insertar({ clienteId: c.id, ventaId: v, accion: "cero", montos: CERO })).toBe("ok");
    const original = { base_gravada: "500.00", igv: "90.00", total: "590.00" };
    expect(await insertar({ clienteId: c.id, ventaId: v, accion: "original", montos: original })).toBe("ok");
  });

  it.each(MONTOS)("«original» con %s distinto del de `venta` no entra (23514)", async (m) => {
    const c = await ec.cliente(X);
    const v = await venta(c);
    const original = { base_gravada: "500.00", igv: "90.00", total: "590.00" };
    const distinto = { ...original, [m]: "1.00" };
    expect(await insertar({ clienteId: c.id, ventaId: v, accion: "original", montos: distinto })).toBe("23514");
    expect(await insertar({ clienteId: c.id, ventaId: v, accion: "original", montos: original })).toBe("ok");
  });

  it("el mensaje del trigger no lleva datos (ni la venta, ni el cliente, ni montos)", async () => {
    const c = await ec.cliente(X);
    const v = await venta(c);
    await ec.exclusion(X, c.id, v, { por: ux, motivo: "CANARIO-MOTIVO" });
    const r = await intentar(backend, { tenantId: X }, INSERTAR, valores({ clienteId: c.id, ventaId: v }));
    expect(r).toMatchObject({ ok: false, code: "23514" });
    if (!r.ok) for (const d of [v, c.id, c.ruc, "550.00", "649.00", "CANARIO-MOTIVO"]) expect(r.message).not.toContain(d);
  });
});

// =================================================================================================
describe("0115 · nadie actualiza; borrar, solo las de una venta agregada a mano (o el purgador)", () => {
  async function corregida(origen: "sire" | "manual") {
    const c = await ec.cliente(X);
    const v = await venta(c, { origen });
    await ec.versionVenta(X, c.id, v, { accion: "cero" });
    return { c, v };
  }
  const borrar = "delete from venta_version where venta_id = $1";

  it.each(["sire", "manual"] as const)("UPDATE de una versión (%s): 42501 a backend, worker, migrador y superusuario", async (origen) => {
    const { v } = await corregida(origen);
    for (const set of ["total = total", "accion = 'corregir'", "n = 3", "usuario_id = usuario_id"]) {
      const sql = `update venta_version set ${set} where venta_id = $1`;
      for (const db of [backend, worker]) {
        expect(codigo(await intentar(db, { tenantId: X }, sql, [v])), set).toBe("42501");
      }
      await expect(admin.query(sql, [v]), set).rejects.toMatchObject({ code: "42501" });
      expect(await enRol(admin, "contapp_migrator", { tenantId: X }, (s) => intento(s, sql, [v])), set).toBe("42501");
    }
  });

  it("DELETE de una versión del SIRE: 42501 a backend, worker, migrador y superusuario", async () => {
    const { v } = await corregida("sire");
    for (const db of [backend, worker]) expect(codigo(await intentar(db, { tenantId: X }, borrar, [v]))).toBe("42501");
    await expect(admin.query(borrar, [v])).rejects.toMatchObject({ code: "42501" });
    expect(await enRol(admin, "contapp_migrator", { tenantId: X }, (s) => intento(s, borrar, [v]))).toBe("42501");
    expect(await filas(v)).toBe(1);
  });

  it("DELETE de una versión agregada a mano: el backend sí; el worker no (42501)", async () => {
    const { v } = await corregida("manual");
    expect(codigo(await intentar(worker, { tenantId: X }, borrar, [v]))).toBe("42501");
    expect(await intentar(backend, { tenantId: X }, borrar, [v])).toEqual({ ok: true, rowCount: 1 });
  });

  it("TRUNCATE: 42501 a backend, worker y migrador", async () => {
    for (const rol of ["contapp_backend", "contapp_worker", "contapp_migrator"]) {
      expect(await enRol(admin, rol, { tenantId: X }, (s) => intento(s, "truncate table venta_version")), rol).toBe("42501");
    }
  });

  it("el worker no inserta (42501)", async () => {
    const c = await ec.cliente(X);
    const v = await venta(c);
    expect(codigo(await intentar(worker, { tenantId: X }, INSERTAR, valores({ clienteId: c.id, ventaId: v })))).toBe("42501");
  });

  it("el purgador no borra una agregada a mano de un cliente que no está en eliminación", async () => {
    const { c, v } = await corregida("manual");
    const otro = await ec.cliente(X);
    for (const clientePurga of [null, otro.id]) {
      const r = await enRol(admin, PURGADOR, { tenantId: X, clientePurga }, (s) => intento(s, borrar, [v]));
      expect(["42501", "sin_filas"]).toContain(r);
    }
    expect(await enRol(admin, PURGADOR, { tenantId: X, clientePurga: c.id }, (s) => intento(s, borrar, [v]))).toBe("toca");
  });
});

// =================================================================================================
describe("0115 · otro estudio (RLS)", () => {
  it("no ve ni borra las versiones ajenas, y no puede escribirlas con el tenant_id del otro", async () => {
    const c = await ec.cliente(X);
    const v = await venta(c, { origen: "manual" });
    await ec.versionVenta(X, c.id, v, { accion: "cero" });
    const leer = (db: ContappDb, tenantId: string) =>
      enRollback(db, { tenantId }, async (tx) => (await tx.query("select n from venta_version where venta_id = $1", [v])).rows);
    expect(await leer(backend, X)).toEqual([{ n: 2 }]);
    expect(await leer(worker, X)).toEqual([{ n: 2 }]);
    expect(await leer(backend, Y)).toEqual([]);
    expect(await leer(worker, Y)).toEqual([]);
    expect(await intentar(backend, { tenantId: Y }, "delete from venta_version where venta_id = $1", [v])).toEqual({
      ok: true,
      rowCount: 0,
    });
    const r = await intentar(backend, { tenantId: Y }, INSERTAR_ADMIN, [...valores({ clienteId: c.id, ventaId: v, n: 3 }), X]);
    expect(["42501", "23503", "23514"]).toContain(codigo(r));
    expect(await filas(v)).toBe(1);
  });
});

// =================================================================================================
describe("0115 · auditoría", () => {
  it("auditoria_accion_valida admite venta.corregida, conserva las anteriores y se amplió NOT VALID", async () => {
    const r = (
      await admin.query(
        "select pg_get_constraintdef(oid) as d, convalidated from pg_constraint where conname = 'auditoria_accion_valida'",
      )
    ).rows[0];
    for (const a of ["venta.corregida", "venta.agregada", "venta.excluida", "envio.confirmado"]) expect(r.d, a).toContain(`'${a}'`);
    expect(r.convalidated).toBe(false);
  });
});

// =================================================================================================
describe("0115 · migrar con datos previos no cambia ninguna venta", () => {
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

  it("las filas quedan idénticas, sin reescribir la tabla, y `venta_version` nace vacía", async () => {
    const todas = tags();
    const i = todas.indexOf("0115_venta_version");
    expect(i, "falta la migración 0115_venta_version en el diario").toBeGreaterThanOrEqual(0);
    const base = process.env.MIGRATIONS_DATABASE_URL;
    if (!base) throw new Error("falta MIGRATIONS_DATABASE_URL");
    const nombre = `contapp_t59b_${randomBytes(5).toString("hex")}`;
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

      // `replica` salta triggers y FK de la siembra; los CHECK y NOT NULL siguen.
      await c.query("SET session_replication_role = replica");
      await c.query(
        `insert into venta (tenant_id, cliente_id, periodo, propuesta_id, origen, clave, tipo, serie, numero, numero_n, fecha,
                            tipo_doc_contraparte, doc_contraparte, moneda, base_gravada, igv, exonerada, inafecta, isc, icbper,
                            otros, total)
         values ($1, $2, $3, $4, 'sire', $5, '01', 'F001', '1', 1, '2026-10-05', '0', '-', 'PEN', 100, 18, $6, $6, $6, $6, $6, 119)`,
        [randomUUID(), randomUUID(), PERIODO, randomUUID(), claveDe("01", "F001", "1"), MONTOS_CERO.isc],
      );
      await c.query("SET session_replication_role = origin");
      const foto = async () => ({
        ventas: (await c!.query("select to_jsonb(v) as f from venta v order by id")).rows,
        nodo: (await c!.query("select pg_relation_filenode('venta') as v")).rows[0],
      });
      const antes = await foto();
      expect(antes.ventas).toHaveLength(1);

      // Solo la 0115: las siguientes pueden sumar columnas a `venta` (060a, 0116) y tienen su propia prueba.
      await aplicar(c, todas.slice(i, i + 1));

      expect(await foto()).toEqual(antes);
      expect((await c.query("select count(*)::int as n from venta_version")).rows[0]).toEqual({ n: 0 });
    } finally {
      await c?.end().catch(() => undefined);
      await raiz.query(`drop database if exists ${nombre} with (force)`).catch(() => undefined);
      await raiz.end().catch(() => undefined);
    }
  }, 120_000);
});
