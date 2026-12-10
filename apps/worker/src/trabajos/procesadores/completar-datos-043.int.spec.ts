/* eslint-disable @typescript-eslint/no-explicit-any -- filas de BD y contextos de trabajo dinámicos en pruebas */
// Spec 043 · T8 (CA-13, R-8; integración con PostgreSQL y Redis reales). Volver a descargar o importar la propuesta de un periodo que se
// bajó antes de 0100 completa, en las filas «iguales», los datos nuevos que están en NULL: sin pisar los que ya tienen valor, sin tocar
// montos ni la comparación D-16/D-18 y, en compras, sobre la versión vigente sin crear una versión nueva.
// Datos sintéticos de los fixtures de 041 (R-7).
import { randomUUID } from "node:crypto";
import type { ContappDb } from "@contapp/db";
import { leerTxt, mapearCompras, mapearVentas } from "@contapp/sire-archivo";
import type { Redis } from "ioredis";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { comprasDe, limpiarCompras, nuevaVersion, versionesDe } from "../../../test/compras.js";
import { AlmacenFalso, conCelda, sinColumna } from "../../../test/sire-archivo.js";
import { leerFixture } from "../../../test/sire-http.js";
import { conectarRedis, crearDbAdmin, crearDbRol, Escenario, fijarConfig, limpiarPrefijo, nuevoPrefijo, restaurarConfig } from "../../../test/trabajos.js";
import { encolarDescarga, limpiarVentas, mundoVentas, PERIODO, RUC_FIXTURE, type MundoVentas } from "../../../test/ventas.js";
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
const ctx = (m: MundoVentas, id: string, parametros: Record<string, unknown>, tipo: string) =>
  ({
    trabajo: { id, tenantId: m.T, clienteId: m.c.id, ruc: m.c.ruc, tipo, parametros, intentos: 0, creadoPor: m.u },
    conToken: <T>(usar: (t: string) => Promise<T>): Promise<T> => usar("token-de-prueba"),
  }) as never;

async function descargar(m: MundoVentas, libro: "compras" | "ventas", bytes: Uint8Array): Promise<any> {
  const id = await encolarDescarga(backend, redis, prefijo, m, { libro });
  await cancelarEnCola(m);
  const esperado = { ruc: RUC_FIXTURE, periodo: PERIODO };
  const filas = libro === "compras" ? mapearCompras(leerTxt(bytes), esperado) : mapearVentas(leerTxt(bytes), esperado);
  const sireApi = { descargarPropuesta: async () => ({ libro, periodo: PERIODO, filas }) };
  return descargarPropuesta({ db: dbWorker, sireApi: sireApi as never })(ctx(m, id, { periodo: PERIODO, libro }, "sire.propuesta.descargar"));
}
async function importarCompras(m: MundoVentas, bytes: Uint8Array): Promise<any> {
  const id = await encolarDescarga(backend, redis, prefijo, m, { libro: "compras" });
  await cancelarEnCola(m);
  const almacen = new AlmacenFalso();
  const objeto = `importaciones/${m.T}/${m.c.id}/${randomUUID()}`;
  await almacen.guardar(objeto, bytes);
  return importarPropuesta({ db: dbWorker, storage: almacen })(ctx(m, id, { periodo: PERIODO, libro: "compras", objeto }, "sire.propuesta.importar"));
}

const datosVentas = async (m: MundoVentas): Promise<Record<string, Record<string, unknown>>> => {
  const r = await admin.pool.query(
    `select clave, fecha_vencimiento::text as fecha_vencimiento, mod_fecha::text as mod_fecha, mod_tipo, mod_serie, mod_numero, nombre_contraparte,
            base_gravada::text as base_gravada, igv::text as igv, total::text as total
       from venta where cliente_id = $1`,
    [m.c.id],
  );
  return Object.fromEntries(r.rows.map(({ clave, ...resto }: any) => [clave as string, resto]));
};
/** Datos nuevos de la versión VIGENTE de cada compra, con el número de versiones. */
const datosCompras = async (m: MundoVentas): Promise<Record<string, Record<string, unknown>>> => {
  const r = await admin.pool.query(
    `select c.clave, c.version_vigente::int as vigente, (select count(*)::int from compra_version x where x.compra_id = c.id) as versiones,
            v.car, v.fecha_vencimiento::text as fecha_vencimiento, v.dam_anio::int as dam_anio, v.mod_fecha::text as mod_fecha,
            rtrim(v.mod_tipo) as mod_tipo, v.mod_serie, v.mod_numero, v.total::text as total
       from compra c join compra_version v on v.compra_id = c.id and v.n = c.version_vigente where c.cliente_id = $1`,
    [m.c.id],
  );
  return Object.fromEntries(r.rows.map(({ clave, ...resto }: any) => [clave as string, resto]));
};

// =================================================================================================
describe("CA-13 · ventas: volver a descargar completa los datos nuevos en NULL de las filas iguales", () => {
  it("nombre del cliente, vencimiento y documento modificado se completan; montos y conteos sin cambio", async () => {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    await descargar(m, "ventas", quitar(VENTAS, NUEVAS_VENTAS)); // lo que dejó una descarga de antes de 0100
    const antes = await datosVentas(m);
    expect(antes["01|F001|10"]!.nombre_contraparte).toBeNull();

    const conVencimiento = conCelda(VENTAS, 1, "Fecha Vcto/Pago", "20/11/2026");
    const r = await descargar(m, "ventas", conVencimiento);
    expect(r).toMatchObject({ nuevas: 0, distintas: 0, iguales: 8 });

    const despues = await datosVentas(m);
    expect(Object.keys(despues).sort()).toEqual(Object.keys(antes).sort());
    expect(despues["01|F001|10"]).toMatchObject({ nombre_contraparte: "PRUEBA PROVEEDOR GENERICO S.A.C.", fecha_vencimiento: "2026-11-20" });
    expect(despues["07|F001|1"]).toMatchObject({ mod_fecha: "2026-10-05", mod_tipo: "01", mod_serie: "F001", mod_numero: "10" });
    for (const clave of Object.keys(antes)) {
      const { base_gravada, igv, total } = antes[clave]!;
      expect(despues[clave], clave).toMatchObject({ base_gravada, igv, total });
    }
  });

  it("un dato que ya tiene valor no se pisa (ni con otro valor del SIRE)", async () => {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    await descargar(m, "ventas", conCelda(VENTAS, 1, "Apellidos Nombres/ Razón Social", "NOMBRE GUARDADO SAC"));
    await descargar(m, "ventas", VENTAS);
    expect((await datosVentas(m))["01|F001|10"]!.nombre_contraparte).toBe("NOMBRE GUARDADO SAC");
  });

  it("una fila distinta (D-18) no se completa: queda la diferencia y sus datos siguen en NULL", async () => {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    await descargar(m, "ventas", quitar(VENTAS, NUEVAS_VENTAS));
    const r = await descargar(m, "ventas", conCelda(VENTAS, 1, "Total CP", "999.99"));
    expect(r.distintas).toBeGreaterThan(0);
    expect((await datosVentas(m))["01|F001|10"]!.nombre_contraparte).toBeNull();
  });
});

describe("CA-13 · compras: volver a descargar o importar completa la versión vigente sin crear versión", () => {
  it("descarga: el CAR y el documento modificado se completan en la versión 1 y no hay versión nueva", async () => {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    await descargar(m, "compras", quitar(COMPRAS, NUEVAS_COMPRAS));
    const antes = await datosCompras(m);
    const r = await descargar(m, "compras", COMPRAS);
    expect(r).toMatchObject({ nuevas: 0, distintas: 0 });
    const despues = await datosCompras(m);
    expect(despues["01|F001|1040|6|20700000011"]).toMatchObject({ car: "CARPRUEBA1040", vigente: 1, versiones: 1 });
    expect(despues["07|F001|6|6|20700000096"]).toMatchObject({ mod_fecha: "2026-10-05", mod_tipo: "01", mod_serie: "F001", mod_numero: "1040" });
    for (const clave of Object.keys(antes)) {
      expect(despues[clave], clave).toMatchObject({ total: antes[clave]!.total, vigente: antes[clave]!.vigente, versiones: antes[clave]!.versiones });
    }
  });

  it("importación (044): con una versión 2 vigente se completa la 2, la 1 queda como estaba y no hay versión 3", async () => {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    await descargar(m, "compras", quitar(COMPRAS, NUEVAS_COMPRAS));
    const compra = (await comprasDe(admin, m.c.id)).find((c) => c.clave === "01|F001|1040|6|20700000011")!;
    await nuevaVersion(admin, m, compra.id, { clasificada: true, accion: "clasificar" });
    await importarCompras(m, COMPRAS);
    const d = (await datosCompras(m))["01|F001|1040|6|20700000011"]!;
    expect(d).toMatchObject({ car: "CARPRUEBA1040", vigente: 2, versiones: 2 });
    const v1 = await admin.pool.query("select car from compra_version where compra_id = $1 and n = 1", [compra.id]);
    expect(v1.rows[0].car).toBeNull();
    expect((await versionesDe(admin, compra.id)).map((v) => v.n)).toEqual([1, 2]);
  });

  it("un dato que ya tiene valor no se pisa", async () => {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    await descargar(m, "compras", conCelda(COMPRAS, 1, "Fecha Vcto/Pago", "20/11/2026"));
    await descargar(m, "compras", conCelda(COMPRAS, 1, "Fecha Vcto/Pago", "25/11/2026"));
    expect((await datosCompras(m))["01|F001|1040|6|20700000011"]!.fecha_vencimiento).toBe("2026-11-20");
  });

  it("aislamiento: el worker no puede cambiar un monto ni un dato con valor de compra_version, ni otra columna de venta", async () => {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    await descargar(m, "compras", COMPRAS);
    await descargar(m, "ventas", VENTAS);
    const codigo = (sql: string) =>
      dbWorker.withTenant({ tenantId: m.T }, (tx) => tx.query(sql)).then(
        () => "ok",
        (x: any) => String(x?.code ?? x?.cause?.code ?? x?.codigo ?? "error"),
      );
    expect(await codigo("update compra_version set total = 1")).toBe("42501");
    expect(await codigo("update compra_version set car = 'X' where car is not null")).toBe("42501");
    expect(await codigo("update venta set total = 1")).toBe("42501");
    // Y no deja nada cambiado.
    expect((await datosCompras(m))["01|F001|1040|6|20700000011"]!.car).toBe("CARPRUEBA1040");
  });
});
