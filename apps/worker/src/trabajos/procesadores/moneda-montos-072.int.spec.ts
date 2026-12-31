// Spec 072 (T6, rojo): `archivo.generar` con compras en dólares (CA-1, CA-5; plan «Contratos · BD»). La versión generada desde la
// 072 queda con `montos_en_soles = true`, el TXT lleva los soles guardados (nunca convertidos otra vez) y una agregada en dólares
// «por confirmar» impide generar. Integración con PostgreSQL y Redis reales y un storage en memoria. Cifras inventadas.
import { confirmarVentaEnSoles, convertirVentaASoles, type ContappDb } from "@contapp/db";
import type { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  AlmacenEspia,
  ctxDe,
  encolarGenerar,
  huellaDe,
  leerZipUnico,
  limpiarArchivos,
  lineasDeTxt,
  previoDe,
  PERIODO,
  REGISTRO_PROVISIONAL,
  sembrarVentaSire,
  ventaBoleta,
  versionesDe,
  type ParametrosGenerar,
} from "../../../test/archivos.js";
import { filaCompra, limpiarCompras, RUC_FIXTURE, sembrarCompra } from "../../../test/compras.js";
import { conectarRedis, crearDbAdmin, crearDbRol, Escenario, limpiarPrefijo, nuevoPrefijo } from "../../../test/trabajos.js";
import { limpiarVentas, mundoVentas, sembrarPropuesta, type MundoVentas } from "../../../test/ventas.js";
import { generarArchivo, type ResultadoGenerarArchivo } from "./generar-archivo.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 60_000 });

let admin: ContappDb;
let backend: ContappDb;
let dbWorker: ContappDb;
let redis: Redis;
let e: Escenario;
const prefijo = nuevoPrefijo();

beforeAll(async () => {
  admin = crearDbAdmin();
  backend = crearDbRol("contapp_backend");
  dbWorker = crearDbRol("contapp_worker", 8);
  redis = conectarRedis();
  e = new Escenario(admin);
});

afterAll(async () => {
  await admin.pool.query(
    `update job_registro set estado = 'cancelado', terminado_en = now(), actualizado_en = now()
      where tenant_id = any($1::uuid[]) and estado = 'en_cola'`,
    [e?.estudios ?? []],
  );
  await limpiarArchivos(admin, e?.estudios ?? []).catch(() => undefined);
  await limpiarCompras(admin, e?.estudios ?? []).catch(() => undefined);
  await limpiarVentas(admin, e?.estudios ?? []).catch(() => undefined);
  await e?.limpiar();
  await limpiarPrefijo(redis, prefijo).catch(() => undefined);
  redis?.disconnect();
  await Promise.all([backend?.close(), dbWorker?.close(), admin?.close()]);
});

const mundo = (): Promise<MundoVentas> => mundoVentas(e, backend, { ruc: RUC_FIXTURE });
const USD = { moneda: "USD" as const, tipoCambio: "3.750" };
/** US$ 100.00 + 18.00 como los trae el SIRE: en soles. */
const sireUsd = (numero = "1") => filaCompra(numero, { ...USD, biDg: "375.00", igvDg: "67.50", total: "442.50" });

/** Versión 2 con la marca `PEN` y los montos dados, como la deja «Convertir a soles». */
async function convertida(compraId: string, bi: string, igv: string, total: string): Promise<void> {
  await admin.pool.query(
    `insert into compra_version (tenant_id, compra_id, n, bi_dg, igv_dg, bi_dgng, igv_dgng, bi_dng, igv_dng, no_gravado, isc, icbper,
        otros_tributos, total, excluida, motivo, clasificada, accion, usuario_id, moneda_montos)
     select tenant_id, compra_id, 2, $2, $3, 0, 0, 0, 0, 0, 0, 0, 0, $4, false, null, false, 'convertir_soles', usuario_id, 'PEN'
       from compra_version where compra_id = $1 and n = 1`,
    [compraId, bi, igv, total],
  );
  await admin.pool.query("update compra set version_vigente = 2 where id = $1", [compraId]);
}

async function generar(
  m: MundoVentas,
  almacen: AlmacenEspia,
  libro: "compras" | "ventas" = "compras",
): Promise<{ resultado?: ResultadoGenerarArchivo; error?: Error }> {
  const p: ParametrosGenerar = {
    periodo: PERIODO,
    libro,
    estadoVisto: "abierto",
    huella: await huellaDe(admin, m, libro),
  };
  const id = await encolarGenerar(admin, backend, redis, prefijo, m, p, { liberar: true });
  const proc = generarArchivo({ db: dbWorker, storage: almacen, registro: REGISTRO_PROVISIONAL });
  try {
    return { resultado: (await proc(ctxDe(m, id, p))) as ResultadoGenerarArchivo };
  } catch (error) {
    return { error: error as Error };
  }
}

const marcaDelArchivo = async (clienteId: string): Promise<Array<boolean | null>> =>
  (await admin.pool.query("select montos_en_soles from archivo_generado where cliente_id = $1", [clienteId])).rows.map(
    (f) => (f as { montos_en_soles: boolean | null }).montos_en_soles,
  );

const lineas = async (almacen: AlmacenEspia): Promise<string[]> => {
  expect(almacen.rutas()).toHaveLength(1);
  return lineasDeTxt(leerZipUnico(await almacen.leer(almacen.rutas()[0]!)).contenido);
};

describe("072 · archivo.generar con compras en dólares", () => {
  it("CA-1: la fila del SIRE sale con sus soles y la versión queda `montos_en_soles`", async () => {
    const m = await mundo();
    const almacen = new AlmacenEspia();
    await sembrarCompra(admin, m, sireUsd());
    const r = await generar(m, almacen);
    expect(r.error).toBeUndefined();
    const [linea] = await lineas(almacen);
    expect(linea!.split("|")).toEqual(expect.arrayContaining(["375.00", "67.50", "442.50", "USD", "3.750"]));
    expect(linea).not.toContain("1406.25");
    expect(await versionesDe(admin, m.c.id)).toHaveLength(1);
    expect(await marcaDelArchivo(m.c.id)).toEqual([true]);
  });

  it("CA-5: una agregada en dólares «por confirmar» impide generar y no queda versión ni archivo", async () => {
    const m = await mundo();
    const almacen = new AlmacenEspia();
    await sembrarCompra(admin, m, sireUsd());
    await sembrarCompra(admin, m, filaCompra("2", { ...USD }), { origen: "agregada" });
    expect((await previoDe(admin, m, "compras", PERIODO, REGISTRO_PROVISIONAL)).resultado.errores.map((x) => x.codigo)).toEqual([
      "MONTOS_POR_CONFIRMAR",
    ]);
    const r = await generar(m, almacen);
    expect(r.error).toMatchObject({ detalle: "prevalidacion_fallida" });
    expect(almacen.rutas()).toEqual([]);
    expect(await marcaDelArchivo(m.c.id)).toEqual([]);
  });

  it("una agregada ya convertida sale con los soles de su versión, sin convertirla otra vez", async () => {
    const m = await mundo();
    const almacen = new AlmacenEspia();
    const id = await sembrarCompra(admin, m, filaCompra("2", { ...USD }), { origen: "agregada" });
    await convertida(id, "375.00", "67.50", "442.50");
    const r = await generar(m, almacen);
    expect(r.error).toBeUndefined();
    const [linea] = await lineas(almacen);
    expect(linea!.split("|")).toEqual(expect.arrayContaining(["375.00", "67.50", "442.50", "USD", "3.750"]));
    expect(await marcaDelArchivo(m.c.id)).toEqual([true]);
  });

  // 072 (corte 2): antes (H-072-7) quedaba vacío porque las ventas en dólares estaban sin comprobar; ahora van en soles y la
  // marca separa lo generado desde la 072 de lo anterior (los avisos de `packages/db` la miran).
  it("un archivo de ventas queda con `montos_en_soles`", async () => {
    const m = await mundo();
    const almacen = new AlmacenEspia();
    const propuesta = await sembrarPropuesta(admin, m, { filas: 1 });
    await sembrarVentaSire(admin, m, propuesta, ventaBoleta("290"));
    const r = await generar(m, almacen, "ventas");
    expect(r.error).toBeUndefined();
    expect((await versionesDe(admin, m.c.id)).map((v) => v.libro)).toEqual(["ventas"]);
    expect(await marcaDelArchivo(m.c.id)).toEqual([true]);
  });
});

// Corte 2: las ventas en dólares. US$ 100.00 + 18.00 a 3.750; lo guardado son los soles.
const DOLARES_VENTA = { baseGravada: "100.00", igv: "18.00", total: "118.00" };
const SOLES_VENTA = { baseGravada: "375.00", igv: "67.50", total: "442.50" };
const MONTOS_EN_SOLES = {
  ...SOLES_VENTA,
  exonerada: "0.00", inafecta: "0.00", isc: "0.00", icbper: "0.00", otros: "0.00",
  exportacion: "0.00", descuentoBase: "0.00", descuentoIgv: "0.00", baseIvap: "0.00", ivap: "0.00",
};

/** Boleta B001-291 agregada a mano en dólares antes de la 072: sin marca, o sea, por confirmar. */
async function ventaAntigua(m: MundoVentas): Promise<string> {
  const r = await admin.pool.query(
    `insert into venta (tenant_id, cliente_id, periodo, origen, clave, tipo, serie, numero, numero_n, fecha, tipo_doc_contraparte,
        doc_contraparte, moneda, tipo_cambio, base_gravada, igv, exonerada, inafecta, isc, icbper, otros, total, creada_por)
     values ($1, $2, $3, 'manual', '03|B001|291', '03', 'B001', '291', 291, '2026-10-05', '1', '45678912', 'USD', 3.750,
        100, 18, 0, 0, 0, 0, 0, 118, $4) returning id`,
    [m.T, m.c.id, PERIODO, m.u],
  );
  return r.rows[0].id as string;
}
const decidir = (m: MundoVentas, ventaId: string, decision: "convertir" | "ya_en_soles"): Promise<void> =>
  backend.withTenant({ tenantId: m.T, userId: m.u }, (tx) => {
    const datos = { clienteId: m.c.id, periodo: PERIODO, ventaId, versionBase: 1, usuarioId: m.u };
    return decision === "convertir"
      ? convertirVentaASoles(tx, { ...datos, montos: MONTOS_EN_SOLES })
      : confirmarVentaEnSoles(tx, datos);
  });
const campos = (linea: string): string[] => linea.split("|");

describe("072 · archivo.generar con ventas en dólares", () => {
  it("CA-10: la venta del SIRE sale con sus soles, sin convertirlos otra vez, con su moneda y tipo de cambio", async () => {
    const m = await mundo();
    const almacen = new AlmacenEspia();
    const propuesta = await sembrarPropuesta(admin, m, { filas: 1 });
    await sembrarVentaSire(admin, m, propuesta, ventaBoleta("290", { ...SOLES_VENTA, ...USD }));
    const r = await generar(m, almacen, "ventas");
    expect(r.error).toBeUndefined();
    const [linea] = await lineas(almacen);
    expect(campos(linea!)).toEqual(expect.arrayContaining(["375.00", "67.50", "442.50", "USD", "3.750"]));
    expect(linea).not.toContain("1406.25");
    expect(await marcaDelArchivo(m.c.id)).toEqual([true]);
  });

  it("CA-12: una agregada en dólares por confirmar impide generar y no queda versión ni archivo", async () => {
    const m = await mundo();
    const almacen = new AlmacenEspia();
    await ventaAntigua(m);
    expect((await previoDe(admin, m, "ventas")).resultado.errores.map((x) => x.codigo)).toEqual(["MONTOS_POR_CONFIRMAR"]);
    const r = await generar(m, almacen, "ventas");
    expect(r.error).toMatchObject({ detalle: "prevalidacion_fallida" });
    expect(almacen.rutas()).toEqual([]);
    expect(await marcaDelArchivo(m.c.id)).toEqual([]);
  });

  it("una antigua convertida sale con los soles de su versión", async () => {
    const m = await mundo();
    const almacen = new AlmacenEspia();
    await decidir(m, await ventaAntigua(m), "convertir");
    const r = await generar(m, almacen, "ventas");
    expect(r.error).toBeUndefined();
    const [linea] = await lineas(almacen);
    expect(campos(linea!)).toEqual(expect.arrayContaining(["375.00", "67.50", "442.50", "USD", "3.750"]));
    expect(await marcaDelArchivo(m.c.id)).toEqual([true]);
  });

  it("«Ya están en soles»: la línea lleva 100.00 + 18.00, sin multiplicar", async () => {
    const m = await mundo();
    const almacen = new AlmacenEspia();
    await decidir(m, await ventaAntigua(m), "ya_en_soles");
    const r = await generar(m, almacen, "ventas");
    expect(r.error).toBeUndefined();
    const [linea] = await lineas(almacen);
    expect(campos(linea!)).toEqual(expect.arrayContaining([...Object.values(DOLARES_VENTA), "USD", "3.750"]));
    expect(linea).not.toContain("375.00");
  });

  it("una generación en cola con la huella de cuando estaba por confirmar: resumen_cambiado", async () => {
    const m = await mundo();
    const almacen = new AlmacenEspia();
    const id = await ventaAntigua(m);
    const p: ParametrosGenerar = {
      periodo: PERIODO,
      libro: "ventas",
      estadoVisto: "abierto",
      huella: await huellaDe(admin, m, "ventas"),
    };
    const trabajo = await encolarGenerar(admin, backend, redis, prefijo, m, p, { liberar: true });
    await decidir(m, id, "ya_en_soles");
    const proc = generarArchivo({ db: dbWorker, storage: almacen, registro: REGISTRO_PROVISIONAL });
    await expect(proc(ctxDe(m, trabajo, p))).rejects.toMatchObject({ detalle: "resumen_cambiado" });
    expect(almacen.rutas()).toEqual([]);
  });
});
