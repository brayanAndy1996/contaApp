/* eslint-disable @typescript-eslint/no-explicit-any -- filas de BD y contextos de trabajo dinámicos en pruebas */
// Spec 043 (T4, rojo; integración con PostgreSQL y Redis reales): `archivo.generar` con el formato OFICIAL (RCE Anexo 11, RVIE Anexo 3).
// Cubre CA-1 y CA-6 del lado del worker: la cabecera lleva la razón social del cliente, las filas llevan los datos nuevos, y un periodo
// sin operaciones genera un TXT vacío con `I=0` en el nombre (R-3). Modelo: `generar-archivo.int.spec.ts` (012b).
//
// CONTRATO que fija (T5, `generar-archivo.ts`):
//  - `cabecera.razonSocialDeclarante` = `cliente.razon_social` del cliente del trabajo (leída en la misma transacción), también para el
//    previo: la huella la calcula quien previsualiza con la misma cabecera. Sin esa razón social el formato oficial no prevalida.
//  - Periodo >= 202301 se genera con el oficial (D-1; `oficial: true` desde T11, R-1), también con `NODE_ENV=production`:
//    versión `provisional = false`, nombre `LE{RUC}{AAAAMM}00{080400|140400}02{O}{I}{M}2.TXT` (O=1, M=1, I=1 si hay líneas, 0 si no)
//    y ZIP `….zip`; TXT en latin1, `\r\n`, sin palote final: 37 campos (36 `|`) en compras y 33 (32 `|`) en ventas.
//  - Los datos nuevos salen en su posición: de `compra_version`/`venta` a los campos del anexo (fechas DD/MM/AAAA, montos con 2 decimales,
//    negativo pegado `-12.34`). El CAR (campo 4 del RCE) sale VACÍO mientras el parámetro `car` sea `vacio` (R-6), aunque esté guardado.
//  - Un periodo sin filas con el formato oficial (`permiteVacio`) genera: TXT de 0 bytes, `lineas = 0`, `I=0` en el nombre y el periodo
//    queda `generado`; no es `SIN_FILAS` (D-7).
import { leerFilasReemplazo, leerFilasReemplazoVentas, type ContappDb } from "@contapp/db";
import { compraLeidaAFila, prepararArchivo, ventaAFila } from "@contapp/domain";
import type { Redis } from "ioredis";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  AlmacenEspia,
  ctxDe,
  encolarGenerar,
  estadoDe,
  leerZipUnico,
  limpiarArchivos,
  sha256Hex,
  versionesDe,
  type Libro,
  type ParametrosGenerar,
} from "../../../test/archivos.js";
import { limpiarCompras } from "../../../test/compras.js";
import { conectarRedis, crearDbAdmin, crearDbRol, Escenario, fijarConfig, limpiarPrefijo, nuevoPrefijo } from "../../../test/trabajos.js";
import { limpiarVentas, mundoVentas, PERIODO, RUC_FIXTURE, type MundoVentas } from "../../../test/ventas.js";
import { ErrorArchivo, generarArchivo } from "./generar-archivo.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 60_000 });

let admin: ContappDb;
let backend: ContappDb;
let dbWorker: ContappDb;
let redis: Redis;
let e: Escenario;
const prefijo = nuevoPrefijo();
let configOriginal: any;

beforeAll(async () => {
  admin = crearDbAdmin();
  backend = crearDbRol("contapp_backend");
  dbWorker = crearDbRol("contapp_worker", 8);
  redis = conectarRedis();
  e = new Escenario(admin);
  configOriginal = (await admin.pool.query("select * from config_sistema where cola = 'archivos'")).rows[0];
  await fijarConfig(admin, "archivos", { global: 4, tenant: 2, espera: 0, reintentos: 1, base: 100 });
});
afterEach(async () => {
  await admin.pool.query(
    `update job_registro set estado = 'cancelado', terminado_en = now(), actualizado_en = now()
      where tenant_id = any($1::uuid[]) and estado = 'en_cola'`,
    [e?.estudios ?? []],
  );
});
afterAll(async () => {
  if (configOriginal !== undefined) {
    await admin.pool
      .query(
        `update config_sistema set concurrencia_global = $2, concurrencia_tenant = $3, espera_ruc_ms = $4, reintentos = $5,
           backoff_base_ms = $6, max_pendientes_tenant = $7, actualizado_en = now() where cola = $1`,
        ["archivos", configOriginal.concurrencia_global, configOriginal.concurrencia_tenant, configOriginal.espera_ruc_ms, configOriginal.reintentos, configOriginal.backoff_base_ms, configOriginal.max_pendientes_tenant],
      )
      .catch(() => undefined);
  }
  await limpiarArchivos(admin, e?.estudios ?? []).catch(() => undefined);
  await limpiarCompras(admin, e?.estudios ?? []).catch(() => undefined);
  await limpiarVentas(admin, e?.estudios ?? []).catch(() => undefined);
  await e?.limpiar();
  await limpiarPrefijo(redis, prefijo).catch(() => undefined);
  redis?.disconnect();
  await Promise.all([backend?.close(), dbWorker?.close(), admin?.close()]);
});

// ---------------------------------------------------------------------------------------------------------------
// Soporte local
// ---------------------------------------------------------------------------------------------------------------
const mundo = (): Promise<MundoVentas> => mundoVentas(e, backend, { ruc: RUC_FIXTURE });
const razonDe = async (m: MundoVentas): Promise<string> =>
  (await admin.pool.query("select razon_social from cliente where id = $1", [m.c.id])).rows[0].razon_social as string;

/** El previo del backend: mismo armado que el worker, con la razón social del cliente en la cabecera. */
async function huellaOficial(m: MundoVentas, libro: Libro): Promise<string> {
  const cabecera = { rucDeclarante: m.c.ruc, periodo: PERIODO, libro, razonSocialDeclarante: await razonDe(m) } as never;
  const preparado = await dbWorker.withTenant({ tenantId: m.T }, async (tx) => {
    if (libro === "compras") {
      const f = await leerFilasReemplazo(tx, m.c.id, PERIODO, compraLeidaAFila);
      return prepararArchivo({ libro: "compras", cabecera, original: f.original.map((x) => x.fila), vigente: f.vigente.map((x) => x.fila), permitirProvisional: false } as never);
    }
    const aFila = (v: any) => ventaAFila({ ...v, excluida: v.exclusion !== null });
    const f = await leerFilasReemplazoVentas(tx, m.c.id, PERIODO, aFila);
    return prepararArchivo({ libro: "ventas", cabecera, original: f.original, vigente: f.vigente, saltos: [], permitirProvisional: false } as never);
  });
  return sha256Hex((preparado as { canon: string }).canon);
}

async function generar(m: MundoVentas, libro: Libro, almacen = new AlmacenEspia(), nodeEnv = "test") {
  const p: ParametrosGenerar = { periodo: PERIODO, libro, estadoVisto: "abierto", huella: await huellaOficial(m, libro) };
  const id = await encolarGenerar(admin, backend, redis, prefijo, m, p);
  const resultado = (await generarArchivo({ db: dbWorker, storage: almacen, nodeEnv })(ctxDe(m, id, p))) as any;
  const [v, ...otras] = await versionesDe(admin, m.c.id, { libro });
  expect(otras).toEqual([]);
  const { nombre, contenido } = leerZipUnico(await almacen.leer(v!.ruta));
  return { resultado, version: v!, nombreEnZip: nombre, contenido, almacen, id };
}

/** Líneas del TXT (latin1, `\r\n`, sin palote final) y su campo `n` (desde 1). */
const lineasDe = (txt: Buffer): string[] => {
  const t = txt.toString("latin1");
  expect(t === "" || t.endsWith("\r\n"), "cada línea termina en CRLF").toBe(true);
  return t.split("\r\n").filter((l) => l !== "");
};
const campo = (linea: string, n: number): string => linea.split("|")[n - 1] ?? "<falta>";

// --- Siembras con los datos nuevos (superusuario; INSERT directo porque `compra_version` y `venta` son inmutables) ---
const SQL_COMPRA = `insert into compra (tenant_id, cliente_id, periodo, propuesta_id, clave, tipo_doc, serie, numero, doc_tipo, doc_numero,
    razon_social, fecha, moneda, tipo_cambio, origen, version_vigente)
  values ($1, $2, $3, null, $4, $5, $6, $7, '6', $8, $9, $10, 'PEN', null, 'agregada', 1) returning id`;
const SQL_VERSION = `insert into compra_version (tenant_id, compra_id, n, bi_dg, igv_dg, bi_dgng, igv_dgng, bi_dng, igv_dng, no_gravado, isc,
    icbper, otros_tributos, total, excluida, motivo, clasificada, accion, operacion_id, usuario_id,
    car, fecha_vencimiento, dam_anio, mod_fecha, mod_tipo, mod_serie, mod_dam, mod_numero)
  values ($1, $2, 1, $3, $4, 0, 0, 0, 0, 0, 0, 0, 0, $5, false, null, false, 'agregada', null, $6,
    $7, $8, $9, $10, $11, $12, $13, $14)`;
interface CompraSembrada {
  tipo: string;
  serie: string;
  numero: string;
  doc: string;
  razon: string;
  bi: string;
  igv: string;
  total: string;
  datos?: { car?: string; fechaVencimiento?: string; modificado?: { fecha: string; tipo: string; serie: string; numero: string } };
}
async function sembrarCompraOficial(m: MundoVentas, f: CompraSembrada): Promise<void> {
  const cx = await admin.pool.connect();
  try {
    await cx.query("BEGIN");
    const clave = `${f.tipo}|${f.serie}|${f.numero}|6|${f.doc}`;
    const c = await cx.query(SQL_COMPRA, [m.T, m.c.id, PERIODO, clave, f.tipo, f.serie, f.numero, f.doc, f.razon, "2026-10-05"]);
    const d = f.datos ?? {};
    const mod = d.modificado;
    await cx.query(SQL_VERSION, [
      m.T,
      c.rows[0].id,
      f.bi,
      f.igv,
      f.total,
      m.u,
      d.car ?? null,
      d.fechaVencimiento ?? null,
      null,
      mod?.fecha ?? null,
      mod?.tipo ?? null,
      mod?.serie ?? null,
      null,
      mod?.numero ?? null,
    ]);
    await cx.query("COMMIT");
  } catch (err) {
    await cx.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    cx.release();
  }
}

const SQL_VENTA = `insert into venta (tenant_id, cliente_id, periodo, propuesta_id, origen, clave, tipo, serie, numero, numero_n, fecha,
    tipo_doc_contraparte, doc_contraparte, moneda, tipo_cambio, base_gravada, igv, exonerada, inafecta, isc, icbper, otros, total, creada_por,
    fecha_vencimiento, mod_fecha, mod_tipo, mod_serie, mod_numero, nombre_contraparte)
  values ($1, $2, $3, null, 'manual', $4, $5, $6, $7, $8, '2026-10-05', $9, $10, 'PEN', null, $11, $12, 0, 0, 0, 0, 0, $13, $14,
    $15, $16, $17, $18, $19, $20)`;
interface VentaSembrada {
  tipo: string;
  serie: string;
  numero: string;
  tipoDoc?: string;
  doc: string;
  base: string;
  igv: string;
  total: string;
  datos?: { fechaVencimiento?: string; modificado?: { fecha: string; tipo: string; serie: string; numero: string }; nombreContraparte?: string };
}
async function sembrarVentaOficial(m: MundoVentas, v: VentaSembrada): Promise<void> {
  const d = v.datos ?? {};
  await admin.pool.query(SQL_VENTA, [
    m.T,
    m.c.id,
    PERIODO,
    `${v.tipo}|${v.serie}|${v.numero}`,
    v.tipo,
    v.serie,
    v.numero,
    Number(v.numero),
    v.tipoDoc ?? "6",
    v.doc,
    v.base,
    v.igv,
    v.total,
    m.u,
    d.fechaVencimiento ?? null,
    d.modificado?.fecha ?? null,
    d.modificado?.tipo ?? null,
    d.modificado?.serie ?? null,
    d.modificado?.numero ?? null,
    d.nombreContraparte ?? null,
  ]);
}

const nombreOficial = (m: MundoVentas, cod: "080400" | "140400", i: 0 | 1): string => `LE${m.c.ruc}${PERIODO}00${cod}02${1}${i}${1}2.TXT`;

// =================================================================================================
describe("RCE oficial: razón social del cliente y datos nuevos (CA-1, CA-7)", () => {
  it("cabecera con RUC y razón social del cliente; nombre oficial; datos nuevos en su campo; CAR vacío por defecto (R-6)", async () => {
    const m = await mundo();
    const razonCliente = await razonDe(m);
    await sembrarCompraOficial(m, { tipo: "01", serie: "F001", numero: "1001", doc: "20700000011", razon: "PRUEBA PROVEEDOR UNO S.A.C.", bi: "100.00", igv: "18.00", total: "118.00", datos: { car: "2070000001101F0010000001001" } });
    await sembrarCompraOficial(m, {
      tipo: "07",
      serie: "F001",
      numero: "6",
      doc: "20700000096",
      razon: "PRUEBA PROVEEDOR NC S.A.C.",
      bi: "-100.00",
      igv: "-18.00",
      total: "-118.00",
      datos: { car: "2070000009607F0010000000006", modificado: { fecha: "2026-10-01", tipo: "01", serie: "F001", numero: "1001" } },
    });
    await sembrarCompraOficial(m, { tipo: "14", serie: "S001", numero: "77", doc: "20700000045", razon: "PRUEBA SERVICIOS S.A.C.", bi: "200.00", igv: "36.00", total: "236.00", datos: { fechaVencimiento: "2026-11-05" } });

    const r = await generar(m, "compras");

    // Nombre oficial y ZIP; la versión es la del oficial (T11, R-1).
    expect(r.version.nombre_txt).toBe(nombreOficial(m, "080400", 1));
    expect(r.nombreEnZip).toBe(r.version.nombre_txt);
    expect(r.version.nombre_zip).toMatch(/\.zip$/);
    expect(r.version).toMatchObject({ provisional: false, lineas: 3, formato_id: "RCE-ANEXO11", formato_version: "anexo11-rs040-2022" });
    expect(r.resultado).toMatchObject({ nueva: true, lineas: 3, provisional: false });
    expect(r.version.formato_id).not.toMatch(/^CONTAPP-PROVISIONAL/);

    const lineas = lineasDe(r.contenido);
    expect(lineas).toHaveLength(3);
    for (const l of lineas) {
      expect(l.split("|"), l).toHaveLength(37);
      expect([campo(l, 1), campo(l, 2), campo(l, 3)]).toEqual([m.c.ruc, razonCliente, PERIODO]); // 1 RUC, 2 razón social del CLIENTE, 3 periodo
      expect(campo(l, 4), "CAR vacío mientras `car` sea «vacio»").toBe("");
      expect(campo(l, 37), "CAR original siempre vacío").toBe("");
      expect(campo(l, 5)).toBe("05/10/2026");
    }
    const porNumero = (n: string) => lineas.find((l) => campo(l, 10) === n)!;

    const factura = porNumero("1001");
    expect([campo(factura, 7), campo(factura, 8), campo(factura, 15), campo(factura, 16), campo(factura, 25)]).toEqual(["01", "F001", "100.00", "18.00", "118.00"]);
    expect([campo(factura, 6), campo(factura, 9)]).toEqual(["", ""]);
    for (const n of [28, 29, 30, 31, 32]) expect(campo(factura, n), `campo ${n}`).toBe("");

    const nc = porNumero("6");
    expect([campo(nc, 7), campo(nc, 15), campo(nc, 16), campo(nc, 25)]).toEqual(["07", "-100.00", "-18.00", "-118.00"]);
    expect([campo(nc, 28), campo(nc, 29), campo(nc, 30), campo(nc, 31), campo(nc, 32)]).toEqual(["01/10/2026", "01", "F001", "", "1001"]);

    const recibo = porNumero("77");
    expect([campo(recibo, 7), campo(recibo, 6)]).toEqual(["14", "05/11/2026"]);

    // Lo guardado es lo que se generó.
    expect(sha256Hex(r.contenido)).toBe(r.version.sha_txt);
    expect(await estadoDe(admin, "compras", m.c.id)).toMatchObject({ estado: "generado", marcado_por: m.u });
  });

  it("una nota de crédito SIN documento modificado no se genera: prevalidacion_fallida y sin rastro (R-4)", async () => {
    const m = await mundo();
    await sembrarCompraOficial(m, { tipo: "07", serie: "F001", numero: "9", doc: "20700000096", razon: "PRUEBA NC S.A.C.", bi: "-100.00", igv: "-18.00", total: "-118.00" });
    const almacen = new AlmacenEspia();
    const p: ParametrosGenerar = { periodo: PERIODO, libro: "compras", estadoVisto: "abierto", huella: await huellaOficial(m, "compras") };
    const id = await encolarGenerar(admin, backend, redis, prefijo, m, p);
    const error = await generarArchivo({ db: dbWorker, storage: almacen, nodeEnv: "test" })(ctxDe(m, id, p)).catch((x: unknown) => x);
    expect(error).toBeInstanceOf(ErrorArchivo);
    expect(error).toMatchObject({ detalle: "prevalidacion_fallida" });
    expect(await versionesDe(admin, m.c.id)).toEqual([]);
    expect(almacen.rutas()).toEqual([]);
  });
});

// =================================================================================================
describe("RVIE oficial: razón social del cliente y datos nuevos (CA-1, CA-7, R-5)", () => {
  it("cabecera del cliente; nombre del cliente, vencimiento y documento modificado en su campo; NC de periodo anterior a los campos 16 y 18", async () => {
    const m = await mundo();
    const razonCliente = await razonDe(m);
    await sembrarVentaOficial(m, { tipo: "01", serie: "F001", numero: "11", doc: "20700000096", base: "100.00", igv: "18.00", total: "118.00", datos: { nombreContraparte: "PRUEBA CLIENTE UNO S.A.C." } });
    await sembrarVentaOficial(m, {
      tipo: "07",
      serie: "F001",
      numero: "1",
      doc: "20700000096",
      base: "-50.00",
      igv: "-9.00",
      total: "-59.00",
      datos: { nombreContraparte: "PRUEBA CLIENTE UNO S.A.C.", modificado: { fecha: "2026-09-15", tipo: "01", serie: "F001", numero: "10" } },
    });
    await sembrarVentaOficial(m, { tipo: "14", serie: "S001", numero: "5", doc: "20700000045", base: "100.00", igv: "18.00", total: "118.00", datos: { fechaVencimiento: "2026-11-10" } });
    await sembrarVentaOficial(m, { tipo: "03", serie: "B001", numero: "290", tipoDoc: "0", doc: "-", base: "100.00", igv: "18.00", total: "118.00" });

    const r = await generar(m, "ventas");

    expect(r.version.nombre_txt).toBe(nombreOficial(m, "140400", 1));
    expect(r.version).toMatchObject({ provisional: false, lineas: 4, formato_id: "RVIE-ANEXO3", formato_version: "anexo3-rs112-2021" });
    const lineas = lineasDe(r.contenido);
    expect(lineas).toHaveLength(4);
    for (const l of lineas) {
      expect(l.split("|"), l).toHaveLength(33);
      expect([campo(l, 1), campo(l, 2), campo(l, 3), campo(l, 4)]).toEqual([m.c.ruc, razonCliente, PERIODO, ""]);
    }
    const porNumero = (serie: string, n: string) => lineas.find((l) => campo(l, 8) === serie && campo(l, 9) === n)!;

    const factura = porNumero("F001", "11");
    expect([campo(factura, 7), campo(factura, 11), campo(factura, 12), campo(factura, 13)]).toEqual(["01", "6", "20700000096", "PRUEBA CLIENTE UNO S.A.C."]);
    expect([campo(factura, 15), campo(factura, 16), campo(factura, 17), campo(factura, 18), campo(factura, 26)]).toEqual(["100.00", "0.00", "18.00", "0.00", "118.00"]);

    const nc = porNumero("F001", "1");
    // R-5: documento modificado de un periodo anterior -> base e IGV negativos en 16 y 18.
    expect([campo(nc, 15), campo(nc, 16), campo(nc, 17), campo(nc, 18), campo(nc, 26)]).toEqual(["0.00", "-50.00", "0.00", "-9.00", "-59.00"]);
    expect([campo(nc, 29), campo(nc, 30), campo(nc, 31), campo(nc, 32)]).toEqual(["15/09/2026", "01", "F001", "10"]);

    const recibo = porNumero("S001", "5");
    expect([campo(recibo, 7), campo(recibo, 6)]).toEqual(["14", "10/11/2026"]);

    const boleta = porNumero("B001", "290");
    expect([campo(boleta, 11), campo(boleta, 12), campo(boleta, 13)], "consumidor final: sin documento ni nombre").toEqual(["", "", ""]);
  });
});

// =================================================================================================
describe("periodo sin operaciones con el formato oficial: TXT vacío con I=0 (CA-6, R-3, D-7)", () => {
  it.each([
    ["compras", "080400"],
    ["ventas", "140400"],
  ] as const)("%s: se genera un archivo de 0 bytes, nombre con I=0, lineas=0 y el periodo queda generado", async (libro, codigo) => {
    const m = await mundo();
    const r = await generar(m, libro);
    expect(r.version.nombre_txt).toBe(nombreOficial(m, codigo, 0));
    expect(r.nombreEnZip).toBe(r.version.nombre_txt);
    expect(r.contenido.length).toBe(0);
    expect(r.version).toMatchObject({ lineas: 0, provisional: false });
    expect(r.resultado).toMatchObject({ nueva: true, lineas: 0 });
    expect(r.version.sha_txt).toBe(sha256Hex(Buffer.alloc(0)));
    expect(await estadoDe(admin, libro, m.c.id)).toMatchObject({ estado: "generado", marcado_por: m.u });
  });

  it.each([
    ["compras", "080400"],
    ["ventas", "140400"],
  ] as const)("%s: con NODE_ENV=production el oficial genera (T11, R-1): provisional = false", async (libro, codigo) => {
    const m = await mundo();
    const r = await generar(m, libro, new AlmacenEspia(), "production");
    expect(r.version.nombre_txt).toBe(nombreOficial(m, codigo, 0));
    expect(r.version).toMatchObject({ lineas: 0, provisional: false });
    expect(r.resultado).toMatchObject({ nueva: true, provisional: false });
  });

  it("el reintento del mismo trabajo devuelve la misma versión vacía y no crea otra (idempotencia)", async () => {
    const m = await mundo();
    const almacen = new AlmacenEspia();
    const p: ParametrosGenerar = { periodo: PERIODO, libro: "compras", estadoVisto: "abierto", huella: await huellaOficial(m, "compras") };
    const id = await encolarGenerar(admin, backend, redis, prefijo, m, { ...p });
    const proc = generarArchivo({ db: dbWorker, storage: almacen, nodeEnv: "test" });
    const primero: any = await proc(ctxDe(m, id, p));
    const segundo: any = await proc(ctxDe(m, id, p));
    expect(segundo).toEqual({ ...primero, nueva: false });
    expect(await versionesDe(admin, m.c.id)).toHaveLength(1);
  });
});
