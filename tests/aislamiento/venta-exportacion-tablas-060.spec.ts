// Spec 060a · T6 (rojo hasta 0116). Exportación, IVAP y descuentos en `venta` y `venta_version` contra la BD real: columnas,
// CHECK, trigger de versiones, inmutabilidad, RLS, purga, motivo `rango_no_soportado` y migración con datos (R-1, R-6, R-9;
// CA-3, CA-7, CA-8; plan 060a «BD»). Datos inventados.
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Client, type Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checksDe, columnasDe, grantsColumnas, rlsDe } from "./archivos-catalogo";
import { abrirAdmin } from "./auth-soporte";
import { enRol, intento, PURGADOR } from "./cliente-purga-soporte";
import { enRollback, intentar, type ContappDb } from "./soporte";
import { codigo, crearDb, type ClientePrueba } from "./trabajos-soporte";
import { claveDe, EscenarioVentas, PERIODO, type OpcionesVenta } from "./ventas-soporte";

const NUEVAS = ["descuento_base", "descuento_igv", "exportacion", "base_ivap", "ivap"] as const;
const INFORMATIVAS = ["valor_fob", "op_gratuitas"] as const;
const COMPONENTES = ["base_gravada", "igv", "exonerada", "inafecta", "isc", "icbper", "otros", ...NUEVAS] as const;
const MONTOS = [...COMPONENTES, "total"] as const;
type Monto = (typeof MONTOS)[number];
type Montos = Record<Monto, string | null>;

/** Doce componentes distintos; suman 3930.50. */
const DOCE: Record<Monto, string> = {
  base_gravada: "1000.00",
  igv: "180.00",
  descuento_base: "-100.00",
  descuento_igv: "-18.00",
  exportacion: "2000.00",
  exonerada: "300.00",
  inafecta: "40.00",
  isc: "5.00",
  base_ivap: "500.00",
  ivap: "20.00",
  icbper: "0.50",
  otros: "3.00",
  total: "3930.50",
};
/** Otros doce, para corregir; suman 4654.20. */
const OTROS: Record<Monto, string> = {
  base_gravada: "1100.00",
  igv: "198.00",
  descuento_base: "-110.00",
  descuento_igv: "-19.80",
  exportacion: "2500.00",
  exonerada: "310.00",
  inafecta: "41.00",
  isc: "6.00",
  base_ivap: "600.00",
  ivap: "24.00",
  icbper: "1.00",
  otros: "4.00",
  total: "4654.20",
};
const CERO = Object.fromEntries(MONTOS.map((m) => [m, "0.00"])) as Record<Monto, string>;

const API: Record<Monto, string> = {
  base_gravada: "baseGravada",
  igv: "igv",
  descuento_base: "descuentoBase",
  descuento_igv: "descuentoIgv",
  exportacion: "exportacion",
  exonerada: "exonerada",
  inafecta: "inafecta",
  isc: "isc",
  base_ivap: "baseIvap",
  ivap: "ivap",
  icbper: "icbper",
  otros: "otros",
  total: "total",
};
const enApi = (m: Record<Monto, string>): Record<string, string> => Object.fromEntries(MONTOS.map((k) => [API[k], m[k]]));

let admin: Pool;
let ec: EscenarioVentas;
let backend: ContappDb;
let worker: ContappDb;
let X: string;
let Y: string;
let ux: string;

beforeAll(async () => {
  admin = abrirAdmin(6);
  ec = new EscenarioVentas(admin);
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
  ec.venta(t, c, { tipo: "01", serie: "F001", numero: String(++n), montos: enApi(DOCE), ...o });

interface Version {
  clienteId: string;
  ventaId: string;
  n?: number;
  accion?: string;
  montos?: Partial<Montos>;
}
const valores = (v: Version): unknown[] => {
  const m: Montos = { ...OTROS, ...v.montos };
  return [v.clienteId, PERIODO, v.ventaId, v.n ?? 2, ...MONTOS.map((k) => m[k]), v.accion ?? "corregir", ux];
};
const COLUMNAS = `cliente_id, periodo, venta_id, n, ${MONTOS.join(", ")}, accion, usuario_id`;
const PARAMETROS = Array.from({ length: MONTOS.length + 6 }, (_, i) => `$${i + 1}`).join(", ");
const INSERTAR = `insert into venta_version (${COLUMNAS}) values (${PARAMETROS})`;
const INSERTAR_ADMIN = `insert into venta_version (${COLUMNAS}, tenant_id) values (${PARAMETROS}, $${MONTOS.length + 7})`;

const insertar = async (v: Version, db: ContappDb = backend, t = X) =>
  codigo(await intentar(db, { tenantId: t }, INSERTAR, valores(v)));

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

const versiones = async (ventaId: string) =>
  (await admin.query("select count(*)::int as n from venta_version where venta_id = $1", [ventaId])).rows[0].n as number;

const textos = (cols: readonly string[]) => cols.map((c) => `${c}::text as ${c}`).join(", ");

// =================================================================================================
describe("0116 · columnas y catálogo", () => {
  it.each(["venta", "venta_version"])("%s: las 5 columnas son NUMERIC(14,2) NOT NULL con 0.00 por omisión", async (tabla) => {
    const por = new Map((await columnasDe(admin, tabla)).map((c) => [c.column_name, c]));
    for (const c of NUEVAS) {
      expect(por.get(c), `falta ${tabla}.${c} (0116)`).toMatchObject({ data_type: "numeric", p: 14, s: 2, is_nullable: "NO" });
      expect(por.get(c)!.defecto ?? "", `${tabla}.${c}`).toMatch(/^'?0\.00/);
    }
  });

  it("venta: FOB y gratuitas NUMERIC(14,2), anulables y sin valor por omisión; venta_version no las tiene", async () => {
    const por = new Map((await columnasDe(admin, "venta")).map((c) => [c.column_name, c]));
    for (const c of INFORMATIVAS) {
      expect(por.get(c), `falta venta.${c} (0116)`).toMatchObject({ data_type: "numeric", p: 14, s: 2, is_nullable: "YES", defecto: null });
    }
    const version = (await columnasDe(admin, "venta_version")).map((c) => c.column_name);
    for (const c of INFORMATIVAS) expect(version).not.toContain(c);
    expect(version).toEqual(expect.arrayContaining([...NUEVAS]));
  });

  it("los dos CHECK de montos de venta_version nombran los 5 nuevos y `venta` sigue sin CHECK sobre ellos", async () => {
    const de = new Map((await checksDe(admin, "venta_version")).map((c) => [c.nombre, c.def]));
    for (const nombre of ["venta_version_cero_en_cero", "venta_version_total_es_suma"]) {
      for (const c of NUEVAS) expect(de.get(nombre), `${nombre}: ${c}`).toMatch(new RegExp(`\\b${c}\\b`));
    }
    const venta = (await checksDe(admin, "venta")).map((c) => c.def).join(" ");
    for (const c of [...NUEVAS, ...INFORMATIVAS]) expect(venta).not.toMatch(new RegExp(`\\b${c}\\b`));
  });

  it("no cambian RLS ni los permisos de columna: UPDATE de `venta` sigue en las 6 de la 0101", async () => {
    const datos = ["fecha_vencimiento", "mod_fecha", "mod_numero", "mod_serie", "mod_tipo", "nombre_contraparte"];
    expect(await grantsColumnas(admin, "venta")).toEqual({ contapp_backend: { UPDATE: datos }, contapp_worker: { UPDATE: datos } });
    for (const tabla of ["venta", "venta_version"]) {
      const { tabla: t, politicas } = await rlsDe(admin, tabla);
      expect(t, tabla).toMatchObject({ relrowsecurity: true, relforcerowsecurity: true });
      expect(politicas.map((p) => p.polname), tabla).toEqual(["tenant_isolation"]);
    }
  });
});

// =================================================================================================
describe("0116 · CHECK de venta_version con los 12 (sin triggers)", () => {
  it("los doce distintos suman el total; un céntimo de más o de menos no entra", async () => {
    expect(await soloCheck({ montos: DOCE })).toBe("ok");
    for (const total of ["3930.49", "3930.51"]) expect(await soloCheck({ montos: { ...DOCE, total } }), total).toBe("23514");
  });

  it.each(COMPONENTES)("«corregir»: %s entra en la suma del total", async (m) => {
    expect(await soloCheck({ montos: { ...CERO, [m]: "1.00", total: "1.00" } })).toBe("ok");
    expect(await soloCheck({ montos: { ...CERO, [m]: "1.00", total: "0.00" } })).toBe("23514");
  });

  it.each(COMPONENTES)("«cero»: %s distinto de 0.00 no entra", async (m) => {
    expect(await soloCheck({ accion: "cero", montos: CERO })).toBe("ok");
    expect(await soloCheck({ accion: "cero", montos: { ...CERO, [m]: "0.01", total: "0.01" } })).toBe("23514");
    expect(await soloCheck({ accion: "cero", montos: { ...CERO, [m]: "0.01" } })).toBe("23514");
  });

  it.each(NUEVAS)("%s no admite NULL, en ninguna de las dos tablas", async (m) => {
    expect(await soloCheck({ montos: { [m]: null } })).toBe("23502");
    const c = await ec.cliente(X);
    const v = await venta(c, { origen: "manual", montos: {} });
    // Con `replica` para saltar `venta_inmutable`: lo que rechaza aquí es el NOT NULL.
    const nulo = await admin.connect();
    try {
      await nulo.query("BEGIN");
      await nulo.query("SET LOCAL session_replication_role = replica");
      await expect(nulo.query(`update venta set ${m} = null where id = $1`, [v])).rejects.toMatchObject({ code: "23502" });
    } finally {
      await nulo.query("ROLLBACK");
      nulo.release();
    }
  });
});

// =================================================================================================
describe("0116 · trigger de versiones y permisos por rol", () => {
  it("el backend inserta los doce y quedan cada uno en su columna; `venta` no cambia", async () => {
    const c = await ec.cliente(X);
    const v = await venta(c);
    const antes = (await admin.query("select to_jsonb(x) as f from venta x where id = $1", [v])).rows[0].f;
    const fila = await backend.withTenant({ tenantId: X }, async (tx) => {
      await tx.query(INSERTAR, valores({ clienteId: c.id, ventaId: v }));
      return (await tx.query(`select ${textos(MONTOS)} from venta_version where venta_id = $1`, [v])).rows[0];
    });
    expect(fila).toEqual(OTROS);
    expect((await admin.query("select to_jsonb(x) as f from venta x where id = $1", [v])).rows[0].f).toEqual(antes);
    expect((await admin.query(`select ${textos(MONTOS)} from venta where id = $1`, [v])).rows[0]).toEqual(DOCE);
  });

  it("el worker no inserta versiones con los nuevos (42501)", async () => {
    const c = await ec.cliente(X);
    const v = await venta(c);
    expect(await insertar({ clienteId: c.id, ventaId: v }, worker)).toBe("42501");
    expect(await versiones(v)).toBe(0);
  });

  it.each(MONTOS)("«original» con %s distinto del de `venta` no entra (23514); con los doce iguales, sí", async (m) => {
    const c = await ec.cliente(X);
    const v = await venta(c);
    expect(await insertar({ clienteId: c.id, ventaId: v, accion: "original", montos: { ...DOCE, [m]: "7.77" } })).toBe("23514");
    expect(await insertar({ clienteId: c.id, ventaId: v, accion: "original", montos: DOCE })).toBe("ok");
    await expect(
      admin.query(INSERTAR_ADMIN, [...valores({ clienteId: c.id, ventaId: v, accion: "original", montos: { ...DOCE, [m]: "7.77" } }), X]),
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("el mensaje de un rechazo no lleva montos", async () => {
    const c = await ec.cliente(X);
    const v = await venta(c);
    const montos = { ...DOCE, exportacion: "98765.43" };
    const r = await intentar(backend, { tenantId: X }, INSERTAR, valores({ clienteId: c.id, ventaId: v, accion: "original", montos }));
    expect(r).toMatchObject({ ok: false, code: "23514" });
    if (!r.ok) for (const d of ["98765.43", "2000.00", v, c.id]) expect(r.message).not.toContain(d);
  });
});

// =================================================================================================
describe("los 7 campos nuevos de `venta` no se actualizan", () => {
  it.each(["sire", "manual"] as const)("venta %s: 42501 a backend, worker, migrador y superusuario", async (origen) => {
    const c = await ec.cliente(X);
    const v = await venta(c, { origen });
    for (const col of [...NUEVAS, ...INFORMATIVAS]) {
      for (const set of [`${col} = ${col}`, `${col} = coalesce(${col}, 0) + 1`]) {
        const sql = `update venta set ${set} where id = $1`;
        for (const db of [backend, worker]) expect(codigo(await intentar(db, { tenantId: X }, sql, [v])), set).toBe("42501");
        await expect(admin.query(sql, [v]), set).rejects.toMatchObject({ code: "42501" });
        expect(await enRol(admin, "contapp_migrator", { tenantId: X }, (s) => intento(s, sql, [v])), set).toBe("42501");
      }
    }
    expect((await admin.query(`select ${textos(MONTOS)} from venta where id = $1`, [v])).rows[0]).toEqual(DOCE);
  });
});

// =================================================================================================
describe("otro estudio (RLS)", () => {
  const COLS = [...NUEVAS, ...INFORMATIVAS].join(", ");

  it("no ve los montos nuevos de `venta` ni de sus versiones, con ningún rol", async () => {
    const c = await ec.cliente(X);
    const v = await venta(c, { valorFob: "1950.25", opGratuitas: "75.10" });
    await ec.versionVenta(X, c.id, v, { montos: enApi(OTROS) });
    const leer = (db: ContappDb, tenantId: string, sql: string) =>
      enRollback(db, { tenantId }, async (tx) => (await tx.query(sql, [v])).rows);
    const sqlVenta = `select ${COLS} from venta where id = $1`;
    const sqlVersion = `select ${NUEVAS.join(", ")} from venta_version where venta_id = $1`;
    for (const db of [backend, worker]) {
      expect(await leer(db, X, sqlVenta)).toHaveLength(1);
      expect(await leer(db, X, sqlVersion)).toHaveLength(1);
      expect(await leer(db, Y, sqlVenta)).toEqual([]);
      expect(await leer(db, Y, sqlVersion)).toEqual([]);
    }
  });

  it("no escribe una versión sobre una venta ajena, ni con su propio estudio ni con el del otro", async () => {
    const c = await ec.cliente(X);
    const v = await venta(c);
    expect(["23503", "23514"]).toContain(await insertar({ clienteId: c.id, ventaId: v }, backend, Y));
    const r = await intentar(backend, { tenantId: Y }, INSERTAR_ADMIN, [...valores({ clienteId: c.id, ventaId: v }), X]);
    expect(["42501", "23503", "23514"]).toContain(codigo(r));
    expect(await versiones(v)).toBe(0);
  });
});

// =================================================================================================
describe("purga del cliente", () => {
  it("el purgador borra las versiones y la venta con montos nuevos solo del cliente en eliminación", async () => {
    const c = await ec.cliente(X);
    const otro = await ec.cliente(X);
    const v = await venta(c, { valorFob: "1950.25", opGratuitas: "75.10" });
    await ec.versionVenta(X, c.id, v, { montos: enApi(OTROS) });
    const borrarVersiones = "delete from venta_version where venta_id = $1";
    const ajeno = await enRol(admin, PURGADOR, { tenantId: X, clientePurga: otro.id }, (s) => intento(s, borrarVersiones, [v]));
    expect(["42501", "sin_filas"]).toContain(ajeno);
    const r = await enRol(admin, PURGADOR, { tenantId: X, clientePurga: c.id }, async (s) => [
      await s.q(borrarVersiones, [v]),
      await s.q("delete from venta where id = $1", [v]),
    ]);
    expect(r).toMatchObject([
      { ok: true, filas: 1 },
      { ok: true, filas: 1 },
    ]);
  });
});

// =================================================================================================
describe("job_registro · motivo rango_no_soportado (R-9)", () => {
  const PREVIOS = [
    "sunat_no_responde", "credencial_invalida", "datos_invalidos", "portal_cambio", "interrumpido", "acceso_retirado",
    "cancelado_usuario", "error_interno", "marcado_por_sunat", "credencial_ilegible",
  ];

  it("la restricción admite el motivo nuevo, conserva los anteriores y se amplió NOT VALID", async () => {
    const r = (
      await admin.query("select pg_get_constraintdef(oid) as d, convalidated from pg_constraint where conname = 'job_registro_motivo_valido'")
    ).rows[0];
    for (const m of [...PREVIOS, "rango_no_soportado"]) expect(r.d, m).toContain(`'${m}'`);
    expect(r.convalidated).toBe(false);
  });

  it("el worker cierra una descarga con ese motivo; un motivo inventado sigue rechazado", async () => {
    const c = await ec.cliente(X);
    const id = await ec.job(X, c, { tipo: "sire.propuesta.descargar", estado: "ejecutando" });
    const cerrar = (motivo: string) =>
      intentar(worker, { tenantId: X }, "update job_registro set estado = 'error', motivo = $2, terminado_en = now() where id = $1", [
        id,
        motivo,
      ]);
    expect(codigo(await cerrar("motivo_inventado"))).toBe("23514");
    expect(await cerrar("datos_invalidos")).toMatchObject({ ok: true, rowCount: 1 });
    expect(await cerrar("rango_no_soportado")).toMatchObject({ ok: true, rowCount: 1 });
  });
});

// =================================================================================================
describe("0116 · migrar con datos hasta la 0115 (CA-7)", () => {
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
  const VIEJOS = ["base_gravada", "igv", "exonerada", "inafecta", "isc", "icbper", "otros", "total"];
  const INSERT_VENTA = `insert into venta (tenant_id, cliente_id, periodo, propuesta_id, origen, clave, tipo, serie, numero, numero_n,
      fecha, tipo_doc_contraparte, doc_contraparte, moneda, tipo_cambio, creada_por, ${VIEJOS.join(", ")})
    values ($1, $2, $3, $4, $5, $6, $7, 'F001', $8::text, $8::text::int, '2026-10-05', '0', '-', $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
    returning id`;

  it("mismas filas y mismo `relfilenode` en las dos tablas; las 5 nacen en 0.00 y FOB y gratuitas, sin dato", async () => {
    const todas = tags();
    const i = todas.indexOf("0116_venta_exportacion_ivap");
    expect(i, "falta la migración 0116_venta_exportacion_ivap en el diario").toBeGreaterThanOrEqual(0);
    const base = process.env.MIGRATIONS_DATABASE_URL;
    if (!base) throw new Error("falta MIGRATIONS_DATABASE_URL");
    const nombre = `contapp_t60_${randomBytes(5).toString("hex")}`;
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

      const [T, CL, P, U] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
      // `replica` salta triggers y FK de la siembra; los CHECK y NOT NULL siguen.
      await c.query("SET session_replication_role = replica");
      const siembra = async (numero: string, origen: "sire" | "manual", tipo: string, moneda: string, montos: string[]) =>
        (
          await c!.query(INSERT_VENTA, [
            T, CL, PERIODO, origen === "sire" ? P : null, origen, claveDe(tipo, "F001", numero), tipo, numero, moneda,
            moneda === "USD" ? "3.700" : null, origen === "manual" ? U : null, ...montos,
          ])
        ).rows[0].id as string;
      const cero = "0.00";
      const f1 = await siembra("1", "sire", "01", "PEN", ["1000.00", "180.00", cero, cero, cero, cero, cero, "1180.00"]);
      const nc = await siembra("2", "sire", "07", "PEN", ["-100.00", "-18.00", cero, cero, cero, cero, cero, "-118.00"]);
      await siembra("3", "manual", "01", "USD", ["100.00", "18.00", "1.00", "2.00", "3.00", "0.50", "4.00", "128.50"]);
      const version = `insert into venta_version (tenant_id, cliente_id, periodo, venta_id, n, ${VIEJOS.join(", ")}, accion, usuario_id)
        values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`;
      const de = (v: string, nv: number, accion: string, montos: string[]) =>
        c!.query(version, [T, CL, PERIODO, v, nv, ...montos, accion, U]);
      await de(f1, 2, "corregir", ["900.00", "162.00", cero, cero, cero, cero, cero, "1062.00"]);
      await de(f1, 3, "original", ["1000.00", "180.00", cero, cero, cero, cero, cero, "1180.00"]);
      await de(nc, 2, "cero", [cero, cero, cero, cero, cero, cero, cero, cero]);
      await c.query("SET session_replication_role = origin");

      const nuevas = new Set<string>([...NUEVAS, ...INFORMATIVAS]);
      const foto = async (tabla: "venta" | "venta_version") => {
        // Cada fila como texto, sin las columnas nuevas: los montos se comparan sin pasar por `number`.
        const quitar = [...nuevas].map((x) => ` - '${x}'`).join("");
        return {
          filas: (await c!.query(`select (to_jsonb(v)${quitar})::text as f from ${tabla} v order by id`)).rows,
          nodo: (await c!.query(`select pg_relation_filenode('${tabla}') as v`)).rows[0],
        };
      };
      const antes = { venta: await foto("venta"), version: await foto("venta_version") };
      expect(antes.venta.filas).toHaveLength(3);
      expect(antes.version.filas).toHaveLength(3);

      await aplicar(c, [todas[i]!]);

      expect(await foto("venta")).toEqual(antes.venta);
      expect(await foto("venta_version")).toEqual(antes.version);
      const ceros = Object.fromEntries(NUEVAS.map((x) => [x, "0.00"]));
      const v = (await c.query(`select ${textos(NUEVAS)}, ${textos(INFORMATIVAS)} from venta`)).rows;
      expect(v).toEqual(Array(3).fill({ ...ceros, valor_fob: null, op_gratuitas: null }));
      const vv = (await c.query(`select ${textos(NUEVAS)} from venta_version`)).rows;
      expect(vv).toEqual(Array(3).fill(ceros));

      // Lo que escribe la versión anterior de la app (sin nombrar las columnas) sigue entrando, en 0.00.
      await c.query("SET session_replication_role = replica");
      const nueva = await siembra("4", "sire", "01", "PEN", ["10.00", "1.80", cero, cero, cero, cero, cero, "11.80"]);
      await de(nueva, 2, "corregir", ["20.00", "3.60", cero, cero, cero, cero, cero, "23.60"]);
      expect((await c.query(`select ${textos(NUEVAS)} from venta_version where venta_id = $1`, [nueva])).rows).toEqual([ceros]);
    } finally {
      await c?.end().catch(() => undefined);
      await raiz.query(`drop database if exists ${nombre} with (force)`).catch(() => undefined);
      await raiz.end().catch(() => undefined);
    }
  }, 120_000);
});
