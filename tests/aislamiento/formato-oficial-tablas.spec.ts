// Spec 043 (T4, rojo): migración 0100 «formato oficial». Columnas nuevas en `compra_version` y `venta`, sus CHECK, filas viejas en
// NULL, escritura por los roles de la app y RLS `ENABLE + FORCE` intacto (CA-7, CA-11, CA-12). Hasta T5 fallan: las columnas no
// existen. Solo datos sintéticos (R-7).
//
// CONTRATO que fija (plan 043, «Contratos: Columnas (0100)»). Todas NULL por defecto, sin montos nuevos:
//   compra_version: car varchar(27) CHECK ^[0-9A-Z]{1,27}$ · fecha_vencimiento date · dam_anio smallint CHECK > 1981 ·
//                   mod_fecha date · mod_tipo char(2) · mod_serie varchar(20) · mod_numero varchar(20) · mod_dam char(3)
//   venta:          fecha_vencimiento date · mod_fecha date · mod_tipo char(2) · mod_serie varchar(20) · mod_numero varchar(20) ·
//                   nombre_contraparte varchar(200)
//   `car`, `dam_anio` y `mod_dam` solo en compras; `nombre_contraparte` solo en ventas; `compra` (la identidad) no cambia.
// Nota para T5: `venta.spec.ts` (columnas de `venta`, igualdad exacta) debe sumar las seis columnas nuevas.
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { abrirAdmin } from "./auth-soporte";
import { enRollback, intentar, type ContappDb } from "./soporte";
import { codigo, crearDb, type ClientePrueba } from "./trabajos-soporte";
import { EscenarioCompras, INSERTAR_COMPRA, valoresCompra, valoresVersion } from "./compras-soporte";

const ROLES = ["contapp_backend", "contapp_worker"] as const;

let admin: Pool;
let ec: EscenarioCompras;
const dbs = {} as Record<(typeof ROLES)[number], ContappDb>;
let X: string;
let Y: string;
let cx: ClientePrueba;
let ux: string;

beforeAll(async () => {
  admin = abrirAdmin(6);
  ec = new EscenarioCompras(admin);
  X = (await ec.estudio()).id;
  Y = (await ec.estudio()).id;
  cx = await ec.cliente(X);
  ux = await ec.usuarioDe(X);
  for (const r of ROLES) dbs[r] = crearDb(r, 4);
});
afterAll(async () => {
  await ec?.limpiar();
  await Promise.all(Object.values(dbs).map((d) => d.close().catch(() => undefined)));
  await admin?.end();
});

// ── Ayudas ──────────────────────────────────────────────────────────────────────────────────────────────────
const COLS_COMPRA_VERSION = ["car", "fecha_vencimiento", "dam_anio", "mod_fecha", "mod_tipo", "mod_serie", "mod_numero", "mod_dam"] as const;
const COLS_VENTA = ["fecha_vencimiento", "mod_fecha", "mod_tipo", "mod_serie", "mod_numero", "nombre_contraparte"] as const;

const columnasDe = async (tabla: string) =>
  (
    await admin.query(
      `select column_name, data_type, character_maximum_length as largo, is_nullable, column_default
         from information_schema.columns where table_schema = 'public' and table_name = $1`,
      [tabla],
    )
  ).rows as { column_name: string; data_type: string; largo: number | null; is_nullable: string; column_default: string | null }[];

const CAR_VALIDO = "2070000004501F0010000000123"; // 27 caracteres, 0-9 y A-Z (ejemplo del apéndice A.3 del plan)

/** Datos nuevos de una versión de compra: todos los campos con valor. */
const DATOS_COMPRA = {
  car: CAR_VALIDO,
  fecha_vencimiento: "2026-11-05",
  dam_anio: 2026,
  mod_fecha: "2026-10-05",
  mod_tipo: "01",
  mod_serie: "F001",
  mod_numero: "1040",
  mod_dam: "118",
};
const DATOS_VENTA = {
  fecha_vencimiento: "2026-11-05",
  mod_fecha: "2026-10-05",
  mod_tipo: "01",
  mod_serie: "F001",
  mod_numero: "10",
  nombre_contraparte: "PRUEBA CLIENTE SINTETICO S.A.C.",
};

/** INSERT de una versión de compra con los datos nuevos (sin `tenant_id`: lo pone el contexto del estudio). */
const SQL_VERSION_CON_DATOS = `insert into compra_version (compra_id, n, bi_dg, igv_dg, bi_dgng, igv_dgng, bi_dng, igv_dng, no_gravado,
    isc, icbper, otros_tributos, total, excluida, motivo, clasificada, accion, operacion_id, usuario_id,
    car, fecha_vencimiento, dam_anio, mod_fecha, mod_tipo, mod_serie, mod_dam, mod_numero)
  values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19,
    $20, $21, $22, $23, $24, $25, $26, $27) returning id`;
const valoresVersionConDatos = (compraId: string, n: number, d: Partial<typeof DATOS_COMPRA> = DATOS_COMPRA): unknown[] => [
  ...valoresVersion(compraId, n, { usuarioId: ux }),
  d.car ?? null,
  d.fecha_vencimiento ?? null,
  d.dam_anio ?? null,
  d.mod_fecha ?? null,
  d.mod_tipo ?? null,
  d.mod_serie ?? null,
  d.mod_dam ?? null,
  d.mod_numero ?? null,
];

let consecutivo = 0;
/** INSERT de una venta manual con los datos nuevos (la clave y el número son únicos por llamada). */
async function insertarVentaConDatos(
  db: ContappDb,
  d: Partial<typeof DATOS_VENTA> | Record<string, unknown>,
  tenantId = X,
  clienteId = cx.id,
): Promise<ReturnType<typeof intentar>> {
  const n = String(7000 + ++consecutivo);
  const campos = Object.keys(d);
  return intentar(
    db,
    { tenantId },
    `insert into venta (cliente_id, periodo, propuesta_id, origen, clave, tipo, serie, numero, numero_n, fecha, tipo_doc_contraparte,
        doc_contraparte, moneda, tipo_cambio, base_gravada, igv, exonerada, inafecta, isc, icbper, otros, total, creada_por
        ${campos.map((c) => `, ${c}`).join("")})
     values ($1, '202610', null, 'manual', $2, '01', 'F001', $3, $4, '2026-10-05', '6', '20700000096', 'PEN', null, 100, 18, 0, 0, 0, 0, 0, 118, $5
        ${campos.map((_, i) => `, $${6 + i}`).join("")})`,
    [clienteId, `01|F001|${n}`, n, Number(n), ux, ...campos.map((c) => (d as Record<string, unknown>)[c])],
  );
}

// =================================================================================================
describe("0100 · columnas nuevas (CA-7)", () => {
  it("compra_version: las 8 columnas con su tipo y largo, todas NULL sin valor por defecto", async () => {
    const por = Object.fromEntries((await columnasDe("compra_version")).map((c) => [c.column_name, c]));
    for (const c of COLS_COMPRA_VERSION) expect(por[c], `falta compra_version.${c} (migración 0100)`).toBeDefined();
    expect([por.car!.data_type, por.car!.largo]).toEqual(["character varying", 27]);
    expect(por.fecha_vencimiento!.data_type).toBe("date");
    expect(por.dam_anio!.data_type).toBe("smallint");
    expect(por.mod_fecha!.data_type).toBe("date");
    expect([por.mod_tipo!.data_type, por.mod_tipo!.largo]).toEqual(["character", 2]);
    expect([por.mod_serie!.data_type, por.mod_serie!.largo]).toEqual(["character varying", 20]);
    expect([por.mod_numero!.data_type, por.mod_numero!.largo]).toEqual(["character varying", 20]);
    expect([por.mod_dam!.data_type, por.mod_dam!.largo]).toEqual(["character", 3]);
    for (const c of COLS_COMPRA_VERSION) expect([por[c]!.is_nullable, por[c]!.column_default], c).toEqual(["YES", null]);
  });

  it("venta: las 6 columnas con su tipo y largo, todas NULL sin valor por defecto", async () => {
    const por = Object.fromEntries((await columnasDe("venta")).map((c) => [c.column_name, c]));
    for (const c of COLS_VENTA) expect(por[c], `falta venta.${c} (migración 0100)`).toBeDefined();
    expect(por.fecha_vencimiento!.data_type).toBe("date");
    expect(por.mod_fecha!.data_type).toBe("date");
    expect([por.mod_tipo!.data_type, por.mod_tipo!.largo]).toEqual(["character", 2]);
    expect([por.mod_serie!.data_type, por.mod_serie!.largo]).toEqual(["character varying", 20]);
    expect([por.mod_numero!.data_type, por.mod_numero!.largo]).toEqual(["character varying", 20]);
    expect([por.nombre_contraparte!.data_type, por.nombre_contraparte!.largo]).toEqual(["character varying", 200]);
    for (const c of COLS_VENTA) expect([por[c]!.is_nullable, por[c]!.column_default], c).toEqual(["YES", null]);
  });

  it("car, dam_anio y mod_dam solo en compras; nombre_contraparte solo en ventas; `compra` (identidad) no cambia", async () => {
    const venta = (await columnasDe("venta")).map((c) => c.column_name);
    for (const c of ["car", "dam_anio", "mod_dam"]) expect(venta, `venta.${c} no corresponde`).not.toContain(c);
    const version = (await columnasDe("compra_version")).map((c) => c.column_name);
    expect(version).not.toContain("nombre_contraparte");
    const compra = (await columnasDe("compra")).map((c) => c.column_name);
    for (const c of [...COLS_COMPRA_VERSION, "nombre_contraparte"]) expect(compra, `compra.${c} no corresponde`).not.toContain(c);
    // Y la tabla de compras sigue sin columna de datos nuevos aunque `compra_version` ya las tenga (precondición del test).
    expect(version).toContain("car");
  });

  it("no se agregan montos: las columnas numeric son las de antes", async () => {
    const numericas = async (tabla: string) =>
      (await columnasDe(tabla)).filter((c) => c.data_type === "numeric").map((c) => c.column_name).sort();
    expect(await numericas("compra_version")).toEqual(
      // `tipo_cambio_corregido` (0114) no es un monto: es la única columna numeric que se sumó después.
      ["bi_dg", "igv_dg", "bi_dgng", "igv_dgng", "bi_dng", "igv_dng", "no_gravado", "isc", "icbper", "otros_tributos", "total", "tipo_cambio_corregido"].sort(),
    );
    expect(await numericas("venta")).toEqual(
      // 060a (0116) sumó 7 columnas numeric a `venta`; 0100 sigue sin agregar montos.
      ["base_gravada", "igv", "exonerada", "inafecta", "isc", "icbper", "otros", "total", "tipo_cambio", "descuento_base",
        "descuento_igv", "exportacion", "base_ivap", "ivap", "valor_fob", "op_gratuitas"].sort(),
    );
  });
});

// =================================================================================================
describe("0100 · filas existentes quedan en NULL (CA-7, CA-12)", () => {
  it("una compra y una venta sembradas sin los datos nuevos los devuelven en NULL", async () => {
    const compra = await ec.compra(X, cx, { origen: "agregada", usuarioId: ux });
    const venta = await ec.venta(X, cx, { origen: "manual", numero: "6001" });
    const v = await admin.query(`select ${COLS_COMPRA_VERSION.join(", ")} from compra_version where compra_id = $1`, [compra.id]);
    expect(v.rows).toHaveLength(1);
    for (const c of COLS_COMPRA_VERSION) expect(v.rows[0][c], `compra_version.${c}`).toBeNull();
    const x = await admin.query(`select ${COLS_VENTA.join(", ")} from venta where id = $1`, [venta]);
    expect(x.rows).toHaveLength(1);
    for (const c of COLS_VENTA) expect(x.rows[0][c], `venta.${c}`).toBeNull();
  });
});

// =================================================================================================
describe("0100 · CHECK y largos (CA-7)", () => {
  const compraBase = async (): Promise<string> => (await ec.compra(X, cx, { origen: "agregada", usuarioId: ux })).id;

  /** Intenta la versión 2 de una compra con esos datos nuevos, con el superusuario (pasa por CHECK y triggers). */
  const versionAdmin = async (datos: Partial<typeof DATOS_COMPRA>) => {
    const id = await compraBase();
    const cxn = await admin.connect();
    try {
      await cxn.query("begin");
      await cxn.query("select set_config('app.tenant_id', $1, true)", [X]);
      try {
        await cxn.query(SQL_VERSION_CON_DATOS, valoresVersionConDatos(id, 2, datos));
        return { ok: true as const };
      } catch (e) {
        return { ok: false as const, code: String((e as { code?: string }).code ?? "") };
      } finally {
        await cxn.query("rollback");
      }
    } finally {
      cxn.release();
    }
  };

  it("existen CHECK de car y de dam_anio en compra_version", async () => {
    const r = await admin.query(
      `select pg_get_constraintdef(oid) as def from pg_constraint where conrelid = to_regclass('public.compra_version') and contype = 'c'`,
    );
    const defs = (r.rows as { def: string }[]).map((x) => x.def);
    expect(defs.some((d) => d.includes("car") && d.includes("[0-9A-Z]")), "falta el CHECK de car").toBe(true);
    expect(defs.some((d) => d.includes("dam_anio") && d.includes("1981")), "falta el CHECK de dam_anio").toBe(true);
  });

  it("todos los datos válidos se aceptan (con sus límites: car de 1 y de 27, dam_anio 1982)", async () => {
    for (const d of [DATOS_COMPRA, { ...DATOS_COMPRA, car: "A" }, { ...DATOS_COMPRA, car: "9".repeat(27) }, { ...DATOS_COMPRA, dam_anio: 1982 }]) {
      expect(await versionAdmin(d), JSON.stringify(d)).toEqual({ ok: true });
    }
  });

  it.each([
    ["car en minúsculas", { car: "carprueba1" }],
    ["car vacío", { car: "" }],
    ["car con guion", { car: "20700000045-01" }],
    ["car con espacio", { car: "A B" }],
    ["car con tilde", { car: "ÁB" }],
    ["car con barra vertical", { car: "AB|CD" }],
  ])("CHECK de car rechaza (23514): %s", async (_n, extra) => {
    const r = await versionAdmin({ ...DATOS_COMPRA, ...extra });
    expect(r).toEqual({ ok: false, code: "23514" });
  });

  it.each([
    ["car de 28 caracteres", { car: "A".repeat(28) }, ["22001", "23514"]],
    ["mod_tipo de 3 caracteres", { mod_tipo: "010" }, ["22001"]],
    ["mod_dam de 4 caracteres", { mod_dam: "1180" }, ["22001"]],
    ["mod_serie de 21 caracteres", { mod_serie: "S".repeat(21) }, ["22001"]],
    ["mod_numero de 21 caracteres", { mod_numero: "9".repeat(21) }, ["22001"]],
  ])("el largo se respeta: %s", async (_n, extra, codigos) => {
    const r = await versionAdmin({ ...DATOS_COMPRA, ...extra });
    expect(r.ok).toBe(false);
    expect(codigos).toContain((r as { code: string }).code);
  });

  it.each([
    ["1981", 1981],
    ["0", 0],
    ["un año negativo", -2026],
  ])("CHECK dam_anio > 1981 rechaza (23514): %s", async (_n, anio) => {
    expect(await versionAdmin({ ...DATOS_COMPRA, dam_anio: anio })).toEqual({ ok: false, code: "23514" });
  });

  it("venta: nombre_contraparte hasta 200 caracteres; 201 se rechaza; mod_tipo de 3 y mod_serie de 21 también", async () => {
    expect(codigo(await insertarVentaConDatos(dbs.contapp_backend, { nombre_contraparte: "N".repeat(200) }))).toBe("ok");
    expect(codigo(await insertarVentaConDatos(dbs.contapp_backend, { nombre_contraparte: "N".repeat(201) }))).toBe("22001");
    expect(codigo(await insertarVentaConDatos(dbs.contapp_backend, { mod_tipo: "010" }))).toBe("22001");
    expect(codigo(await insertarVentaConDatos(dbs.contapp_backend, { mod_serie: "S".repeat(21) }))).toBe("22001");
    expect(codigo(await insertarVentaConDatos(dbs.contapp_backend, { mod_numero: "9".repeat(21) }))).toBe("22001");
  });
});

// =================================================================================================
describe("0100 · los roles de la app guardan y leen los datos nuevos (CA-7)", () => {
  for (const rol of ROLES) {
    it(`${rol}: compra con su versión 1 con todos los datos nuevos y lectura de vuelta`, async () => {
      // El worker solo escribe la versión 1 de una compra creada en su transacción (descarga e importación); el backend, también
      // al agregar a mano. Las dos rutas pasan por aquí: compra + versión 1 con los datos nuevos, en la misma transacción.
      const origen = rol === "contapp_worker" ? "sire" : "agregada";
      const propuestaId = origen === "sire" ? await ec.propuesta(X, cx, { libro: "compras", nuevas: 1 }) : null;
      const n = String(9000 + ++consecutivo);
      const filas = await enRollback(dbs[rol], { tenantId: X }, async (tx) => {
        const c = await tx.query(INSERTAR_COMPRA, valoresCompra(cx.id, { numero: n, origen, propuestaId, versionVigente: 1 }));
        const compraId = c.rows[0].id as string;
        await tx.query(SQL_VERSION_CON_DATOS, valoresVersionConDatos(compraId, 1));
        return (
          await tx.query(
            `select car, fecha_vencimiento::text as fecha_vencimiento, dam_anio::int as dam_anio, mod_fecha::text as mod_fecha,
                    mod_tipo, mod_serie, mod_numero, mod_dam from compra_version where compra_id = $1 and n = 1`,
            [compraId],
          )
        ).rows;
      });
      expect(filas).toEqual([DATOS_COMPRA]);
    });

    it(`${rol}: venta con todos los datos nuevos y lectura de vuelta`, async () => {
      const r = await enRollback(dbs[rol], { tenantId: X }, async (tx) => {
        const n = String(8000 + ++consecutivo);
        await tx.query(
          `insert into venta (cliente_id, periodo, propuesta_id, origen, clave, tipo, serie, numero, numero_n, fecha, tipo_doc_contraparte,
              doc_contraparte, moneda, tipo_cambio, base_gravada, igv, exonerada, inafecta, isc, icbper, otros, total, creada_por,
              fecha_vencimiento, mod_fecha, mod_tipo, mod_serie, mod_numero, nombre_contraparte)
           values ($1, '202610', null, 'manual', $2, '01', 'F001', $3, $4, '2026-10-05', '6', '20700000096', 'PEN', null, 100, 18, 0, 0,
              0, 0, 0, 118, $5, $6, $7, $8, $9, $10, $11)`,
          [cx.id, `01|F001|${n}`, n, Number(n), ux, ...Object.values(DATOS_VENTA)],
        );
        return (
          await tx.query(
            `select fecha_vencimiento::text as fecha_vencimiento, mod_fecha::text as mod_fecha, mod_tipo, mod_serie, mod_numero,
                    nombre_contraparte from venta where cliente_id = $1 and numero = $2`,
            [cx.id, n],
          )
        ).rows;
      });
      expect(r).toEqual([DATOS_VENTA]);
    });
  }

  it("la versión sigue siendo inmutable: el rol de la app no puede cambiar los datos nuevos de una versión (UPDATE)", async () => {
    const compra = await ec.compra(X, cx, { origen: "agregada", usuarioId: ux });
    const r = await intentar(dbs.contapp_backend, { tenantId: X }, "update compra_version set car = $2 where compra_id = $1", [compra.id, "ABC"]);
    expect(r.ok).toBe(false);
    expect(["42501", "55000"]).toContain((r as { code: string }).code);
  });
});

// =================================================================================================
describe("0100 · RLS ENABLE + FORCE intacto (CA-11)", () => {
  for (const tabla of ["compra_version", "venta"] as const) {
    it(`${tabla}: RLS habilitada y forzada, con la única política tenant_isolation sobre app.tenant_id`, async () => {
      const t = await admin.query(
        `select c.relrowsecurity, c.relforcerowsecurity, o.rolname as dueno
           from pg_class c join pg_roles o on o.oid = c.relowner where c.oid = to_regclass($1)`,
        [`public.${tabla}`],
      );
      expect(t.rows[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true, dueno: "contapp_migrator" });
      const p = await admin.query(
        `select polname, polcmd, pg_get_expr(polqual, polrelid) as usando from pg_policy where polrelid = to_regclass($1)`,
        [`public.${tabla}`],
      );
      expect(p.rows.map((x) => x.polname)).toEqual(["tenant_isolation"]);
      expect(p.rows[0].polcmd).toBe("*");
      expect(p.rows[0].usando).toContain("app.tenant_id");
    });
  }

  it("los datos nuevos de un estudio no se ven desde otro estudio (compra_version y venta)", async () => {
    // Siembra con el superusuario: una versión y una venta con datos en el estudio X.
    const compra = await ec.compra(X, cx, { origen: "agregada", usuarioId: ux });
    const cnx = await admin.connect();
    try {
      await cnx.query("begin");
      await cnx.query("select set_config('app.tenant_id', $1, true)", [X]);
      await cnx.query(SQL_VERSION_CON_DATOS, valoresVersionConDatos(compra.id, 2));
      await cnx.query("commit");
    } catch (e) {
      await cnx.query("rollback").catch(() => undefined);
      throw e;
    } finally {
      cnx.release();
    }
    // `venta` es inmutable (trigger): los datos nuevos entran por el INSERT.
    const venta = (
      await admin.query(
        `insert into venta (tenant_id, cliente_id, periodo, propuesta_id, origen, clave, tipo, serie, numero, numero_n, fecha,
            tipo_doc_contraparte, doc_contraparte, moneda, tipo_cambio, base_gravada, igv, exonerada, inafecta, isc, icbper, otros,
            total, creada_por, nombre_contraparte, fecha_vencimiento)
         values ($1, $2, '202610', null, 'manual', '01|F001|6100', '01', 'F001', '6100', 6100, '2026-10-05', '6', '20700000096', 'PEN',
            null, 100, 18, 0, 0, 0, 0, 0, 118, $3, 'PRUEBA CLIENTE', '2026-11-05') returning id`,
        [X, cx.id, ux],
      )
    ).rows[0].id as string;

    for (const rol of ROLES) {
      const desdeY = await enRollback(dbs[rol], { tenantId: Y }, async (tx) => ({
        versiones: (await tx.query("select car from compra_version where car is not null")).rows,
        ventas: (await tx.query("select nombre_contraparte from venta where nombre_contraparte is not null")).rows,
      }));
      expect(desdeY, rol).toEqual({ versiones: [], ventas: [] });
      const desdeX = await enRollback(dbs[rol], { tenantId: X }, async (tx) => ({
        versiones: (await tx.query("select car from compra_version where compra_id = $1 and car is not null", [compra.id])).rows,
        ventas: (await tx.query("select nombre_contraparte from venta where id = $1", [venta])).rows,
      }));
      expect(desdeX.versiones, rol).toEqual([{ car: CAR_VALIDO }]);
      expect(desdeX.ventas, rol).toEqual([{ nombre_contraparte: "PRUEBA CLIENTE" }]);
    }
  });
});

// =================================================================================================
// El nombre oficial del TXT termina en `.TXT` (CA-2) y `archivo_generado_nombre_txt_formato` (0040) solo acepta `.txt` en minúsculas:
// sin relajarlo en 0100, `insertarVersion` rechazaría la primera versión oficial (23514). Las versiones viejas (provisionales, `.txt`)
// siguen siendo válidas (CA-8) y el CHECK sigue cerrando `..`, espacios y rutas.
describe("0100 · archivo_generado acepta el nombre oficial `.TXT` y conserva el CHECK del nombre (CA-2, CA-8)", () => {
  const NOMBRE_OFICIAL = "LE20700000002202610000804000211" + "12.TXT"; // LE{RUC}{AAAAMM}00{080400}02{O}{I}{M}2
  const insertarNombre = async (nombreTxt: string, nombreZip = "LE20700000002202610000804000211" + "12.zip"): Promise<string> => {
    const cn = await admin.connect();
    try {
      await cn.query("begin");
      await cn.query("set local session_replication_role = replica"); // solo para no sembrar el trabajo y la FK; los CHECK siguen
      const id = "11111111-1111-4111-8111-111111111111";
      await cn.query(
        `insert into archivo_generado (id, tenant_id, cliente_id, periodo, libro, version, formato_id, formato_version, provisional,
           nombre_txt, nombre_zip, sha256_txt, sha256_zip, bytes_zip, lineas, huella, modificadas, excluidas, agregadas, impacto_igv_dg,
           impacto_igv_dgng, impacto_igv_dng, impacto_igv_total, avisos, ruta, trabajo_id, generado_por)
         values ($1, $2, $3, '202610', 'compras', 1, 'SEMBRADO', '0', true, $4, $5, decode(repeat('aa', 32), 'hex'),
           decode(repeat('bb', 32), 'hex'), 100, 1, repeat('c', 64), 0, 0, 0, 0, 0, 0, 0, '{}'::jsonb, $6, $7, $8)`,
        [id, X, cx.id, nombreTxt, nombreZip, `archivos/${X}/${cx.id}/${id}.zip`, "22222222-2222-4222-8222-222222222222", ux],
      );
      return "ok";
    } catch (e) {
      return String((e as { code?: string }).code ?? "sin_codigo");
    } finally {
      await cn.query("rollback").catch(() => undefined);
      cn.release();
    }
  };

  it("acepta el nombre oficial en mayúsculas (.TXT)", async () => {
    expect(await insertarNombre(NOMBRE_OFICIAL)).toBe("ok");
  });
  it("sigue aceptando el nombre provisional de las versiones viejas (.txt)", async () => {
    expect(await insertarNombre("CONTAPP-PROVISIONAL-20700000002-202610-RCE.txt", "CONTAPP-PROVISIONAL-20700000002-202610-RCE.zip")).toBe("ok");
  });
  it.each([
    ["con dos puntos seguidos", "LE2070..TXT"],
    ["con espacio", "LE 2070.TXT"],
    ["con barra", "a/LE2070.TXT"],
    ["sin extensión", "LE20700000002202610000804000211" + "12"],
    ["de más de 96 caracteres", "L".repeat(93) + ".TXT"],
  ])("sigue rechazando el nombre %s (23514)", async (_n, nombre) => {
    expect(await insertarNombre(nombre)).toBe("23514");
  });
});
