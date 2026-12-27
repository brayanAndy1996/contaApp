// Spec 058b · B3 (rojo). La compra corregida en el worker (R-5, R-10, R-11; CA-6, CA-9, CA-11): la línea del archivo, la
// generación en cola con la huella de antes, la re-descarga (0 nuevas, 0 distintas) y la referencia del XML del mock, que
// sigue siendo la del original. La corrección se escribe como la deja la app: versión 2 con las columnas de 0114.
// Integración con PostgreSQL y Redis reales. Datos sintéticos.
import { leerFilasReemplazo, type ContappDb } from "@contapp/db";
import { compraLeidaAFila, prepararArchivo } from "@contapp/domain";
import type { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  AlmacenEspia,
  ctxDe,
  encolarGenerar,
  leerZipUnico,
  limpiarArchivos,
  lineasDeTxt,
  REGISTRO_PROVISIONAL,
  sha256Hex,
  type ParametrosGenerar,
} from "../../../test/archivos.js";
import { comprasDe, filaCompra, limpiarCompras, sembrarCompra, versionesDe } from "../../../test/compras.js";
import { conectarRedis, crearDbAdmin, crearDbRol, Escenario, limpiarPrefijo, nuevoPrefijo } from "../../../test/trabajos.js";
import { encolarDescarga, limpiarVentas, mundoVentas, PERIODO, RUC_FIXTURE, type MundoVentas } from "../../../test/ventas.js";
import { limpiarXml, puertosXml } from "../../../test/xml.js";
import { descargarPropuesta } from "./descargar-propuesta.js";
import { generarArchivo } from "./generar-archivo.js";
import { obtenerXml } from "./obtener-xml.js";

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
  await limpiarXml(admin, e?.estudios ?? []).catch(() => undefined);
  await limpiarCompras(admin, e?.estudios ?? []).catch(() => undefined);
  await limpiarVentas(admin, e?.estudios ?? []).catch(() => undefined);
  await e?.limpiar();
  await limpiarPrefijo(redis, prefijo).catch(() => undefined);
  redis?.disconnect();
  await Promise.all([backend?.close(), dbWorker?.close(), admin?.close()]);
});

const mundo = (): Promise<MundoVentas> => mundoVentas(e, backend, { ruc: RUC_FIXTURE });

/** US$ 100.00 + 18.00 a 3.700, como los trae el SIRE: en soles. */
const sireUsd = (numero = "1") =>
  filaCompra(numero, { moneda: "USD", tipoCambio: "3.700", biDg: "370.00", igvDg: "66.60", total: "436.60" });

interface Correccion {
  fecha?: string;
  tipoCambio?: string;
  montos?: { biDg: string; igvDg: string; total: string };
}

/** Versión 2 con la marca `PEN` y las columnas de 0114, sobre los montos de la 1. */
async function corregir(compraId: string, o: Correccion): Promise<void> {
  await admin.pool.query(
    `insert into compra_version (tenant_id, compra_id, n, bi_dg, igv_dg, bi_dgng, igv_dgng, bi_dng, igv_dng, no_gravado, isc, icbper,
        otros_tributos, total, excluida, motivo, clasificada, accion, usuario_id, moneda_montos, fecha_corregida, tipo_cambio_corregido)
     select tenant_id, compra_id, 2, coalesce($2::numeric, bi_dg), coalesce($3::numeric, igv_dg), bi_dgng, igv_dgng, bi_dng, igv_dng,
            no_gravado, isc, icbper, otros_tributos, coalesce($4::numeric, total), false, null, false, 'corregir', usuario_id, 'PEN',
            $5::date, $6::numeric
       from compra_version where compra_id = $1 and n = 1`,
    [compraId, o.montos?.biDg ?? null, o.montos?.igvDg ?? null, o.montos?.total ?? null, o.fecha ?? null, o.tipoCambio ?? null],
  );
  await admin.pool.query("update compra set version_vigente = 2 where id = $1", [compraId]);
}

const A_3750 = { tipoCambio: "3.750", montos: { biDg: "375.00", igvDg: "67.50", total: "442.50" } };

/** La huella del previo, con la misma lectura de filas que usan el backend y el worker. */
async function huella(m: MundoVentas, periodo: string): Promise<string> {
  const razon = (await admin.pool.query("select razon_social from cliente where id = $1", [m.c.id])).rows[0].razon_social as string;
  const f = await dbWorker.withTenant({ tenantId: m.T }, (tx) => leerFilasReemplazo(tx, m.c.id, periodo, compraLeidaAFila));
  const preparado = prepararArchivo({
    libro: "compras",
    cabecera: { rucDeclarante: m.c.ruc, periodo, libro: "compras", razonSocialDeclarante: razon },
    original: f.original.map((x) => x.fila),
    vigente: f.vigente.map((x) => x.fila),
    permitirProvisional: true,
    registro: REGISTRO_PROVISIONAL,
  });
  return sha256Hex(preparado.canon);
}

/** Encola con la huella dada (o la de ahora) y corre el procesador. */
async function generar(m: MundoVentas, o: { periodo?: string; huella?: string } = {}) {
  const periodo = o.periodo ?? PERIODO;
  const p: ParametrosGenerar = { periodo, libro: "compras", estadoVisto: "abierto", huella: o.huella ?? (await huella(m, periodo)) };
  const id = await encolarGenerar(admin, backend, redis, prefijo, m, p, { liberar: true });
  const almacen = new AlmacenEspia();
  try {
    await generarArchivo({ db: dbWorker, storage: almacen, registro: REGISTRO_PROVISIONAL })(ctxDe(m, id, p));
  } catch (error) {
    return { error: error as Error, lineas: [] as string[] };
  }
  const [ruta] = almacen.rutas();
  return { error: undefined, lineas: lineasDeTxt(leerZipUnico(await almacen.leer(ruta!)).contenido) };
}

describe("058b · el archivo lleva lo vigente (CA-6, CA-9)", () => {
  it("la línea lleva la fecha y el TC corregidos con sus soles, no los de la propuesta", async () => {
    const m = await mundo();
    const id = await sembrarCompra(admin, m, sireUsd());
    await corregir(id, { fecha: "2026-10-06", ...A_3750 });
    const r = await generar(m);
    expect(r.error).toBeUndefined();
    expect(r.lineas).toHaveLength(1);
    const campos = r.lineas[0]!.split("|");
    expect(campos).toEqual(expect.arrayContaining(["06/10/2026", "USD", "3.750", "375.00", "67.50", "442.50"]));
    for (const viejo of ["05/10/2026", "3.700", "370.00", "436.60"]) expect(campos, viejo).not.toContain(viejo);
  });

  it("202701 con IGV 10.50: antes no prevalida; con la fecha en 2026-12-28 genera y la línea la lleva", async () => {
    const m = await mundo();
    const fila = filaCompra("9", { fechaEmision: "2027-01-05", igvDg: "10.50", total: "110.50" });
    const id = await sembrarCompra(admin, m, fila, { periodo: "202701" });
    const antes = await generar(m, { periodo: "202701" });
    expect(antes.error).toMatchObject({ detalle: "prevalidacion_fallida" });
    await corregir(id, { fecha: "2026-12-28" });
    const r = await generar(m, { periodo: "202701" });
    expect(r.error).toBeUndefined();
    expect(r.lineas).toHaveLength(1);
    expect(r.lineas[0]!.split("|")).toContain("28/12/2026");
    expect(r.lineas[0]).not.toContain("05/01/2027");
  });

  it.each([
    ["la fecha", { fecha: "2026-10-06" }],
    ["el TC", A_3750],
  ])("una generación en cola con la huella de antes de corregir %s: resumen_cambiado y ningún archivo", async (_n, cambio) => {
    const m = await mundo();
    const id = await sembrarCompra(admin, m, sireUsd());
    const vieja = await huella(m, PERIODO);
    await corregir(id, cambio);
    const r = await generar(m, { huella: vieja });
    expect(r.error).toMatchObject({ detalle: "resumen_cambiado" });
    expect((await admin.pool.query("select 1 from archivo_generado where cliente_id = $1", [m.c.id])).rowCount).toBe(0);
  });
});

describe("058b · re-descargar no pisa la corrección (CA-11)", () => {
  async function descargar(m: MundoVentas, filas: ReturnType<typeof filaCompra>[]): Promise<unknown> {
    const id = await encolarDescarga(backend, redis, prefijo, m, { libro: "compras" });
    await admin.pool.query(
      "update job_registro set estado = 'cancelado', motivo = 'cancelado_usuario', terminado_en = now(), actualizado_en = now() where cliente_id = $1 and estado = 'en_cola'",
      [m.c.id],
    );
    const sireApi = { descargarPropuesta: async () => ({ libro: "compras", periodo: PERIODO, filas }) };
    return descargarPropuesta({ db: dbWorker, sireApi: sireApi as never })({
      trabajo: {
        id,
        tenantId: m.T,
        clienteId: m.c.id,
        ruc: m.c.ruc,
        tipo: "sire.propuesta.descargar",
        parametros: { periodo: PERIODO, libro: "compras" },
        intentos: 0,
        creadoPor: m.u,
      },
      conToken: <T>(usar: (t: string) => Promise<T>): Promise<T> => usar("token-de-prueba"),
    } as never);
  }

  const correcciones = async (clienteId: string) =>
    (
      await admin.pool.query(
        `select c.numero, c.fecha::text as fecha, c.tipo_cambio::text as tc, v.n::int as n, v.fecha_corregida::text as fecha_corregida,
                v.tipo_cambio_corregido::text as tc_corregido, v.total::text as total
           from compra c join compra_version v on v.compra_id = c.id and v.n = c.version_vigente
          where c.cliente_id = $1 order by c.numero`,
        [clienteId],
      )
    ).rows;

  it("la misma propuesta da 0 nuevas y 0 distintas; si SUNAT cambia su TC, es distinta frente al original", async () => {
    const m = await mundo();
    const filas = [sireUsd("1"), filaCompra("2")];
    expect(await descargar(m, filas)).toMatchObject({ nuevas: 2 });
    const ids = new Map((await comprasDe(admin, m.c.id)).map((c) => [c.numero, c.id]));
    await corregir(ids.get("1")!, { fecha: "2026-10-06", ...A_3750 });
    await corregir(ids.get("2")!, { fecha: "2026-10-07" });
    const antes = await correcciones(m.c.id);
    expect(antes).toMatchObject([
      { numero: "1", fecha: "2026-10-05", tc: "3.700", n: 2, fecha_corregida: "2026-10-06", tc_corregido: "3.750", total: "442.50" },
      { numero: "2", fecha: "2026-10-05", tc: null, n: 2, fecha_corregida: "2026-10-07", tc_corregido: null, total: "118.00" },
    ]);

    expect(await descargar(m, filas)).toMatchObject({ nuevas: 0, iguales: 2, distintas: 0 });
    expect(await correcciones(m.c.id)).toEqual(antes);
    for (const id of ids.values()) expect(await versionesDe(admin, id)).toHaveLength(2);

    // La propuesta trae ahora el TC que puso el contador: se compara con lo que trajo antes (3.700), no con la corrección.
    const nueva = [{ ...filas[0]!, tipoCambio: "3.750", biDg: "375.00", igvDg: "67.50", total: "442.50" }, filas[1]!];
    expect(await descargar(m, nueva)).toMatchObject({ nuevas: 0, distintas: 1 });
    expect(await correcciones(m.c.id)).toEqual(antes);
  });
});

describe("058b · el mock del XML recibe la fecha y el TC del original", () => {
  async function referencias(m: MundoVentas, compraIds: string[]) {
    const p = puertosXml();
    await obtenerXml({ db: dbWorker, xmlProvider: p.xml, storage: p.almacen })({
      trabajo: {
        id: "00000000-0000-7000-8000-000000000058",
        tenantId: m.T,
        clienteId: m.c.id,
        ruc: m.c.ruc,
        tipo: "xml.obtener",
        parametros: { periodo: PERIODO, compraIds: [...compraIds].sort() },
        intentos: 0,
        creadoPor: m.u,
      },
    } as never);
    return new Map(p.xml.llamadas.map((l) => [l.solicitud.numero, l.solicitud.referencia]));
  }

  it("con TC corregido van los montos, la fecha y el TC de la versión 1; una sin TC convertida sigue en dólares", async () => {
    const m = await mundo();
    const conTc = await sembrarCompra(admin, m, sireUsd("1"));
    // Del SIRE sin TC: 100.00 + 18.00 en dólares.
    const sinTc = await sembrarCompra(admin, m, filaCompra("2", { moneda: "USD" }));
    await corregir(conTc, { fecha: "2026-10-06", ...A_3750 });
    await corregir(sinTc, { tipoCambio: "3.750", montos: { biDg: "375.00", igvDg: "67.50", total: "442.50" } });

    const r = await referencias(m, [conTc, sinTc]);
    expect(r.get("1")).toMatchObject({
      fechaEmision: "2026-10-05",
      tipoCambio: "3.700",
      montosEn: "PEN",
      baseGravada: "370.00",
      total: "436.60",
    });
    expect(r.get("2")).toMatchObject({ fechaEmision: "2026-10-05", montosEn: "USD", baseGravada: "100.00", total: "118.00" });
    expect(r.get("2")).not.toHaveProperty("tipoCambio");
  });
});
