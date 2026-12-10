/* eslint-disable @typescript-eslint/no-explicit-any -- filas de BD y contextos de trabajo dinámicos en pruebas */
// Spec 043 (T4, rojo; integración con PostgreSQL y Redis reales): la DESCARGA (041, `sire.propuesta.descargar`) y la IMPORTACIÓN (044,
// `sire.propuesta.importar`, compras) guardan los datos nuevos del formato oficial cuando vienen y dejan exactamente lo de hoy cuando
// no vienen (CA-7, CA-12). Los mismos fixtures sintéticos de 041/044 (`fixtures/sire/http/*-propuesta-202610.txt`).
//
// CONTRATO que fija (T5; ver `packages/sire-archivo/src/txt/mapeo-oficial.spec.ts` y `tests/aislamiento/formato-oficial-repos.spec.ts`):
//  - El mapeo de 041 (`mapearCompras`/`mapearVentas`) entrega `datosOficiales` en cada fila; el persistidor lo lleva a `compra_version`
//    (versión 1) o a `venta`. Sin las columnas nuevas en el archivo, las columnas quedan NULL.
//  - Lo que se guarda de hoy (claves, montos, razón social, versiones, hallazgos) es idéntico con y sin los datos nuevos: la comparación
//    de «iguales / distintas» (D-16, D-18) no mira los datos nuevos, así que descargar dos veces la misma propuesta da todas iguales.
//  - Descarga e importación del mismo contenido dejan los mismos datos nuevos.
// Rojo: hoy los datos nuevos no se leen ni se guardan (y las columnas de 0100 no existen).
import { randomUUID } from "node:crypto";
import type { ContappDb } from "@contapp/db";
import { leerTxt, mapearCompras, mapearVentas } from "@contapp/sire-archivo";
import type { Redis } from "ioredis";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { comprasDe, limpiarCompras } from "../../../test/compras.js";
import { AlmacenFalso, conCelda, sinColumna } from "../../../test/sire-archivo.js";
import { leerFixture } from "../../../test/sire-http.js";
import { conectarRedis, crearDbAdmin, crearDbRol, Escenario, fijarConfig, limpiarPrefijo, nuevoPrefijo, restaurarConfig } from "../../../test/trabajos.js";
import { encolarDescarga, limpiarVentas, mundoVentas, PERIODO, RUC_FIXTURE, ventasDe, type MundoVentas } from "../../../test/ventas.js";
import { descargarPropuesta } from "./descargar-propuesta.js";
import { importarPropuesta } from "./importar-propuesta.js";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

const COMPRAS = new Uint8Array(leerFixture("compras-propuesta-202610.txt"));
const VENTAS = new Uint8Array(leerFixture("ventas-propuesta-202610.txt"));
const NUEVAS_COMPRAS = ["CAR SUNAT", "Fecha Vcto/Pago", "Año", "Fecha Emisión Doc Modificado", "Tipo CP Modificado", "Serie CP Modificado", "COD. DAM O DSI", "Nro CP Modificado"];
const NUEVAS_VENTAS = ["CAR SUNAT", "Fecha Vcto/Pago", "Fecha Emisión Doc Modificado", "Tipo CP Modificado", "Serie CP Modificado", "Nro CP Modificado", "Apellidos Nombres/ Razón Social"];
const quitar = (b: Uint8Array, cols: string[]) => cols.reduce((acc, c) => sinColumna(acc, c), b);

let admin: ContappDb;
let backend: ContappDb;
let dbWorker: ContappDb;
let redis: Redis;
let e: Escenario;
let prefijo = nuevoPrefijo();
const prefijos = [prefijo];
beforeEach(() => {
  prefijo = nuevoPrefijo();
  prefijos.push(prefijo);
});

beforeAll(async () => {
  admin = crearDbAdmin();
  backend = crearDbRol("contapp_backend");
  dbWorker = crearDbRol("contapp_worker");
  redis = conectarRedis();
  e = new Escenario(admin);
  await fijarConfig(admin, "sire", { global: 4, tenant: 2, espera: 0, reintentos: 3, base: 100 });
});
afterAll(async () => {
  await restaurarConfig(admin).catch(() => undefined);
  await limpiarCompras(admin, e?.estudios ?? []).catch(() => undefined);
  await limpiarVentas(admin, e?.estudios ?? []).catch(() => undefined);
  await e?.limpiar();
  for (const x of prefijos) await limpiarPrefijo(redis, x).catch(() => undefined);
  redis?.disconnect();
  await Promise.all([dbWorker?.close(), backend?.close(), admin?.close()]);
});

const cancelarEnCola = (m: MundoVentas) =>
  admin.pool
    .query("update job_registro set estado = 'cancelado', motivo = 'cancelado_usuario', terminado_en = now(), actualizado_en = now() where cliente_id = $1 and estado = 'en_cola'", [m.c.id])
    .catch(() => undefined);

/** Mundo con el RUC del contribuyente de prueba y un id de trabajo real (el FK de `propuesta.trabajo_id` lo exige). */
async function mundo(libro: "compras" | "ventas"): Promise<{ m: MundoVentas; id: string }> {
  const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
  const id = await encolarDescarga(backend, redis, prefijo, m, { libro });
  await cancelarEnCola(m);
  return { m, id };
}
const ctx = (m: MundoVentas, id: string, parametros: Record<string, unknown>, tipo: string) =>
  ({
    trabajo: { id, tenantId: m.T, clienteId: m.c.id, ruc: m.c.ruc, tipo, parametros, intentos: 0, creadoPor: m.u },
    conToken: <T>(usar: (t: string) => Promise<T>): Promise<T> => usar("token-de-prueba"),
  }) as never;

/** Descarga (con el SIRE doble que entrega las filas del mapeo de 041) y devuelve el mundo. */
async function descargarCompras(bytes: Uint8Array): Promise<MundoVentas> {
  const { m, id } = await mundo("compras");
  const filas = mapearCompras(leerTxt(bytes), { ruc: RUC_FIXTURE, periodo: PERIODO });
  const sireApi = { descargarPropuesta: async () => ({ libro: "compras", periodo: PERIODO, filas }) };
  await descargarPropuesta({ db: dbWorker, sireApi: sireApi as never })(ctx(m, id, { periodo: PERIODO, libro: "compras" }, "sire.propuesta.descargar"));
  return m;
}
async function descargarVentas(bytes: Uint8Array): Promise<MundoVentas> {
  const { m, id } = await mundo("ventas");
  const filas = mapearVentas(leerTxt(bytes), { ruc: RUC_FIXTURE, periodo: PERIODO });
  const sireApi = { descargarPropuesta: async () => ({ libro: "ventas", periodo: PERIODO, filas }) };
  await descargarPropuesta({ db: dbWorker, sireApi: sireApi as never })(ctx(m, id, { periodo: PERIODO, libro: "ventas" }, "sire.propuesta.descargar"));
  return m;
}
async function importarCompras(bytes: Uint8Array): Promise<MundoVentas> {
  const { m, id } = await mundo("compras");
  const almacen = new AlmacenFalso();
  const objeto = `importaciones/${m.T}/${m.c.id}/${randomUUID()}`;
  await almacen.guardar(objeto, bytes);
  await importarPropuesta({ db: dbWorker, storage: almacen })(ctx(m, id, { periodo: PERIODO, libro: "compras", objeto }, "sire.propuesta.importar"));
  return m;
}

// Lo guardado de hoy, sin ids ni datos nuevos: tiene que ser igual con y sin las columnas nuevas.
async function comprasDeHoy(m: MundoVentas): Promise<unknown[]> {
  const filas = await admin.pool.query(
    `select c.clave, c.razon_social, c.version_vigente::int as version_vigente, v.n::int as n, v.accion, v.excluida, v.clasificada,
            v.bi_dg::text as bi_dg, v.igv_dg::text as igv_dg, v.bi_dgng::text as bi_dgng, v.igv_dgng::text as igv_dgng,
            v.bi_dng::text as bi_dng, v.igv_dng::text as igv_dng, v.no_gravado::text as no_gravado, v.isc::text as isc,
            v.icbper::text as icbper, v.otros_tributos::text as otros_tributos, v.total::text as total
       from compra c join compra_version v on v.compra_id = c.id where c.cliente_id = $1 order by c.clave, v.n`,
    [m.c.id],
  );
  return filas.rows;
}
const datosCompras = async (m: MundoVentas): Promise<Record<string, Record<string, unknown>>> => {
  const r = await admin.pool.query(
    `select c.clave, v.n::int as n, v.car, v.fecha_vencimiento::text as fecha_vencimiento, v.dam_anio::int as dam_anio, v.mod_fecha::text as mod_fecha,
            v.mod_tipo, v.mod_serie, v.mod_numero, v.mod_dam
       from compra c join compra_version v on v.compra_id = c.id and v.n = 1 where c.cliente_id = $1`,
    [m.c.id],
  );
  return Object.fromEntries(
    r.rows.map((f: any) => {
      const { clave, n, ...resto } = f;
      void n;
      return [clave as string, resto];
    }),
  );
};
const datosVentas = async (m: MundoVentas): Promise<Record<string, Record<string, unknown>>> => {
  const r = await admin.pool.query(
    `select clave, fecha_vencimiento::text as fecha_vencimiento, mod_fecha::text as mod_fecha, mod_tipo, mod_serie, mod_numero, nombre_contraparte
       from venta where cliente_id = $1`,
    [m.c.id],
  );
  return Object.fromEntries(r.rows.map(({ clave, ...resto }: any) => [clave as string, resto]));
};

const NULOS_C = { car: null, fecha_vencimiento: null, dam_anio: null, mod_fecha: null, mod_tipo: null, mod_serie: null, mod_numero: null, mod_dam: null };
const NULOS_V = { fecha_vencimiento: null, mod_fecha: null, mod_tipo: null, mod_serie: null, mod_numero: null, nombre_contraparte: null };

// =================================================================================================
describe("compras · la descarga guarda los datos nuevos del fixture de 041 (CA-7)", () => {
  it("el CAR de cada compra y el documento modificado de la nota de crédito; el resto NULL", async () => {
    const m = await descargarCompras(COMPRAS);
    const d = await datosCompras(m);
    expect(Object.keys(d)).toHaveLength(9);
    expect(d["01|F001|1040|6|20700000011"]).toEqual({ ...NULOS_C, car: "CARPRUEBA1040" });
    expect(d["01|F001|2056|6|20700000045"]).toEqual({ ...NULOS_C, car: "CARPRUEBA2056" }); // la mixta 21.48 / 1.61
    expect(d["07|F001|6|6|20700000096"]).toEqual({
      ...NULOS_C,
      car: "CARPRUEBA6",
      mod_fecha: "2026-10-05",
      mod_tipo: "01",
      mod_serie: "F001",
      mod_numero: "1040",
    });
  });

  it("con vencimiento y año de DAM en el archivo: fecha AAAA-MM-DD y año numérico en la columna", async () => {
    let b = conCelda(COMPRAS, 1, "Fecha Vcto/Pago", "20/11/2026");
    b = conCelda(b, 2, "Año", "2026");
    const d = await datosCompras(await descargarCompras(b));
    expect(d["01|F001|1040|6|20700000011"]).toMatchObject({ fecha_vencimiento: "2026-11-20" });
    expect(d["01|F001|2056|6|20700000045"]).toMatchObject({ dam_anio: 2026 });
  });

  it("CA-12: sin las columnas nuevas queda todo NULL y lo guardado de hoy es idéntico, con y sin ellas", async () => {
    const con = await descargarCompras(COMPRAS);
    const sin = await descargarCompras(quitar(COMPRAS, NUEVAS_COMPRAS));
    for (const [clave, d] of Object.entries(await datosCompras(sin))) expect(d, clave).toEqual(NULOS_C);
    expect(await comprasDeHoy(sin)).toEqual(await comprasDeHoy(con));
    expect((await comprasDe(admin, sin.c.id)).map((c) => c.clave)).toEqual((await comprasDe(admin, con.c.id)).map((c) => c.clave));
  });
});

describe("compras · la importación (044) deja lo mismo que la descarga del mismo contenido (CA-2 de 044, CA-7)", () => {
  it("mismos datos nuevos y mismo resto con el fixture base y con una variante con vencimiento", async () => {
    const variante = conCelda(COMPRAS, 1, "Fecha Vcto/Pago", "20/11/2026");
    for (const bytes of [COMPRAS, variante, quitar(COMPRAS, NUEVAS_COMPRAS)]) {
      const d = await descargarCompras(bytes);
      const i = await importarCompras(bytes);
      expect(await datosCompras(i)).toEqual(await datosCompras(d));
      expect(await comprasDeHoy(i)).toEqual(await comprasDeHoy(d));
    }
  });
});

// =================================================================================================
describe("ventas · la descarga guarda los datos nuevos del fixture de 041 (CA-7)", () => {
  it("nombre del cliente y documento modificado de la nota de crédito; las boletas a consumidor final sin nombre", async () => {
    const m = await descargarVentas(VENTAS);
    const d = await datosVentas(m);
    expect(Object.keys(d)).toHaveLength(8);
    expect(d["01|F001|10"]).toEqual({ ...NULOS_V, nombre_contraparte: "PRUEBA PROVEEDOR GENERICO S.A.C." });
    expect(d["07|F001|1"]).toEqual({
      ...NULOS_V,
      nombre_contraparte: "PRUEBA PROVEEDOR GENERICO S.A.C.",
      mod_fecha: "2026-10-05",
      mod_tipo: "01",
      mod_serie: "F001",
      mod_numero: "10",
    });
    expect(d["03|B001|290"]).toEqual(NULOS_V);
    expect(d["03|B001|292"]).toEqual(NULOS_V);
  });

  it("con fecha de vencimiento: AAAA-MM-DD", async () => {
    const d = await datosVentas(await descargarVentas(conCelda(VENTAS, 1, "Fecha Vcto/Pago", "15/11/2026")));
    expect(d["01|F001|10"]).toMatchObject({ fecha_vencimiento: "2026-11-15" });
  });

  it("CA-12: sin las columnas nuevas todo NULL y las mismas 8 ventas con los mismos montos", async () => {
    const con = await descargarVentas(VENTAS);
    const sin = await descargarVentas(quitar(VENTAS, NUEVAS_VENTAS));
    for (const [clave, d] of Object.entries(await datosVentas(sin))) expect(d, clave).toEqual(NULOS_V);
    const quitarIds = (xs: any[]) =>
      xs.map((x) => {
        const { id, propuesta_id: propuesta, ...r } = x;
        void id;
        void propuesta;
        return r;
      });
    expect(quitarIds(await ventasDe(admin, sin.c.id))).toEqual(quitarIds(await ventasDe(admin, con.c.id)));
  });
});

describe("la comparación con lo guardado no mira los datos nuevos (D-16, D-18; CA-12)", () => {
  it("descargar de nuevo la misma propuesta de compras con CAR: todas iguales, ninguna nueva ni distinta", async () => {
    const m = await descargarCompras(COMPRAS);
    const filas = mapearCompras(leerTxt(COMPRAS), { ruc: RUC_FIXTURE, periodo: PERIODO });
    const sireApi = { descargarPropuesta: async () => ({ libro: "compras", periodo: PERIODO, filas }) };
    const id = await encolarDescarga(backend, redis, prefijo, m, { libro: "compras" });
    await cancelarEnCola(m);
    const r: any = await descargarPropuesta({ db: dbWorker, sireApi: sireApi as never })(ctx(m, id, { periodo: PERIODO, libro: "compras" }, "sire.propuesta.descargar"));
    expect(r).toMatchObject({ recibidas: 9, nuevas: 0, iguales: 9, distintas: 0 });
  });

  it("lo mismo en ventas, y la fecha de vencimiento o el nombre distintos en la segunda descarga no crean diferencias", async () => {
    const m = await descargarVentas(VENTAS);
    const filas = mapearVentas(leerTxt(conCelda(VENTAS, 1, "Fecha Vcto/Pago", "15/11/2026")), { ruc: RUC_FIXTURE, periodo: PERIODO });
    const sireApi = { descargarPropuesta: async () => ({ libro: "ventas", periodo: PERIODO, filas }) };
    const id = await encolarDescarga(backend, redis, prefijo, m, { libro: "ventas" });
    await cancelarEnCola(m);
    const r: any = await descargarPropuesta({ db: dbWorker, sireApi: sireApi as never })(ctx(m, id, { periodo: PERIODO, libro: "ventas" }, "sire.propuesta.descargar"));
    expect(r).toMatchObject({ recibidas: 8, nuevas: 0, iguales: 8, distintas: 0 });
    // T8 (R-8, decisión del usuario 2026-12-06): la fila «igual» completa el dato que estaba en NULL; los montos no cambian.
    expect((await datosVentas(m))["01|F001|10"]!.fecha_vencimiento).toBe("2026-11-15");
  });
});
