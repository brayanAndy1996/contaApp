// Spec 058b · B8 (adversarial). Lo que el worker declara y lo que le llega DESPUÉS de corregir: la línea del archivo tras cada tipo de
// corrección (recalcular, dejar los soles, una sin TC, nota con los 10 casilleros, excluida), otra propuesta del SIRE que ya trae el TC que
// faltaba y un XML en dólares con las reglas encendidas. Cifras a mano. Datos sintéticos.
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
import { comprasDe, filaCompra, limpiarCompras, sembrarCompra } from "../../../test/compras.js";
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
const SOLES = { biDg: "370.00", igvDg: "66.60", total: "436.60" };

/** Columnas de monto en snake_case y como cadenas; las que faltan van en 0.00. */
type MontosBd = Record<string, string> & { total: string };

/** Una versión más, como la deja la app: marca `PEN`, montos completos y las columnas de 0114. */
async function version(
  compraId: string,
  accion: string,
  m: MontosBd,
  o: { tc?: string; fecha?: string; excluida?: boolean } = {},
): Promise<void> {
  await admin.pool.query(
    `insert into compra_version (tenant_id, compra_id, n, bi_dg, igv_dg, bi_dgng, igv_dgng, bi_dng, igv_dng, no_gravado, isc, icbper,
        otros_tributos, total, excluida, motivo, clasificada, accion, usuario_id, moneda_montos, tipo_cambio_corregido, fecha_corregida)
     select x.tenant_id, x.compra_id, x.n + 1, coalesce(j.bi_dg, 0), coalesce(j.igv_dg, 0), coalesce(j.bi_dgng, 0),
            coalesce(j.igv_dgng, 0), coalesce(j.bi_dng, 0), coalesce(j.igv_dng, 0), coalesce(j.no_gravado, 0), coalesce(j.isc, 0),
            coalesce(j.icbper, 0), coalesce(j.otros_tributos, 0), j.total, $4::boolean, case when $4::boolean then 'prueba' end, false, $2,
            x.usuario_id, 'PEN', $3::numeric, $5::date
       from compra_version x join compra c on c.id = x.compra_id and c.version_vigente = x.n
            cross join jsonb_to_record($6::jsonb) as j(bi_dg numeric, igv_dg numeric, bi_dgng numeric, igv_dgng numeric, bi_dng numeric,
              igv_dng numeric, no_gravado numeric, isc numeric, icbper numeric, otros_tributos numeric, total numeric)
      where c.id = $1`,
    [compraId, accion, o.tc ?? null, o.excluida ?? false, o.fecha ?? null, JSON.stringify(m)],
  );
  await admin.pool.query("update compra set version_vigente = version_vigente + 1 where id = $1", [compraId]);
}
const vigentes = async (clienteId: string) =>
  (
    await admin.pool.query(
      `select c.numero, c.tipo_cambio::text as tc_original, v.n::int as n, v.tipo_cambio_corregido::text as tc,
              v.fecha_corregida::text as fecha, v.total::text as total, v.moneda_montos as marca
         from compra c join compra_version v on v.compra_id = c.id and v.n = c.version_vigente
        where c.cliente_id = $1 order by c.numero`,
      [clienteId],
    )
  ).rows;

/** La huella del previo de ahora, con la misma lectura de filas que usan el backend y el worker, y la generación con ella. */
async function generar(m: MundoVentas) {
  const razon = (await admin.pool.query("select razon_social from cliente where id = $1", [m.c.id])).rows[0].razon_social as string;
  const f = await dbWorker.withTenant({ tenantId: m.T }, (tx) => leerFilasReemplazo(tx, m.c.id, PERIODO, compraLeidaAFila));
  const preparado = prepararArchivo({
    libro: "compras",
    cabecera: { rucDeclarante: m.c.ruc, periodo: PERIODO, libro: "compras", razonSocialDeclarante: razon },
    original: f.original.map((x) => x.fila),
    vigente: f.vigente.map((x) => x.fila),
    permitirProvisional: true,
    registro: REGISTRO_PROVISIONAL,
  });
  const p: ParametrosGenerar = { periodo: PERIODO, libro: "compras", estadoVisto: "abierto", huella: sha256Hex(preparado.canon) };
  const id = await encolarGenerar(admin, backend, redis, prefijo, m, p, { liberar: true });
  const almacen = new AlmacenEspia();
  await generarArchivo({ db: dbWorker, storage: almacen, registro: REGISTRO_PROVISIONAL })(ctxDe(m, id, p));
  return { lineas: lineasDeTxt(leerZipUnico(await almacen.leer(almacen.rutas()[0]!)).contenido), resumen: preparado.resumen };
}

const trabajo = (m: MundoVentas, id: string, tipo: string, parametros: Record<string, unknown>) => ({
  trabajo: {
    id, tenantId: m.T, clienteId: m.c.id, ruc: m.c.ruc, tipo, parametros: { periodo: PERIODO, ...parametros }, intentos: 0, creadoPor: m.u,
  },
  conToken: <T>(usar: (t: string) => Promise<T>): Promise<T> => usar("token-de-prueba"),
});
async function descargar(m: MundoVentas, filas: ReturnType<typeof filaCompra>[]): Promise<unknown> {
  const id = await encolarDescarga(backend, redis, prefijo, m, { libro: "compras" });
  await admin.pool.query(
    "update job_registro set estado = 'cancelado', motivo = 'cancelado_usuario', terminado_en = now(), actualizado_en = now() where cliente_id = $1 and estado = 'en_cola'",
    [m.c.id],
  );
  const sireApi = { descargarPropuesta: async () => ({ libro: "compras", periodo: PERIODO, filas }) };
  return descargarPropuesta({ db: dbWorker, sireApi: sireApi as never })(
    trabajo(m, id, "sire.propuesta.descargar", { libro: "compras" }) as never,
  );
}

describe("058b · B8 · el archivo del worker tras cada tipo de corrección", () => {
  it("cada línea lleva una sola vez el TC y los soles vigentes; la excluida corregida no va; el impacto en el IGV es el de los soles", async () => {
    const m = await mundo();
    const usd = (n: string, extra: Partial<ReturnType<typeof filaCompra>> = {}) =>
      sembrarCompra(admin, m, filaCompra(n, { moneda: "USD", ...extra }));
    const recalculada = await usd("1", { tipoCambio: "3.700", ...SOLES });
    const dejada = await usd("2", { tipoCambio: "3.700", ...SOLES });
    const sinTc = await usd("3");
    const yaEnSoles = await usd("4");
    const nota = await usd("5", {
      tipo: "07", biDg: "-100.01", igvDg: "-18.00", biDgng: "-50.55", igvDgng: "-9.10", biDng: "-33.33", igvDng: "-6.00", noGravado: "-7.77",
      isc: "-3.33", icbper: "-0.50", otros: "0.05", total: "-228.54",
    });
    const excluida = await usd("6", { tipoCambio: "3.700", ...SOLES });
    const A_3750 = { bi_dg: "375.00", igv_dg: "67.50", total: "442.50" };
    const A_9999 = { bi_dg: "999.90", igv_dg: "179.98", total: "1179.88" };
    await version(recalculada, "corregir", A_3750, { tc: "3.750" });
    await version(dejada, "editar", A_3750);
    await version(dejada, "corregir", A_3750, { tc: "3.750", fecha: "2026-10-31" });
    await version(sinTc, "corregir", A_3750, { tc: "3.750" });
    await version(yaEnSoles, "corregir", { bi_dg: "100.00", igv_dg: "18.00", total: "118.00" }, { tc: "3.750" });
    // × 3.750: −375.0375 → −375.04; −189.5625 → −189.56; −124.9875 → −124.99; −29.1375 → −29.14; −12.4875 → −12.49; 0.1875 → 0.19.
    await version(
      nota,
      "corregir",
      {
        bi_dg: "-375.04", igv_dg: "-67.50", bi_dgng: "-189.56", igv_dgng: "-34.13", bi_dng: "-124.99", igv_dng: "-22.50",
        no_gravado: "-29.14", isc: "-12.49", icbper: "-1.88", otros_tributos: "0.19", total: "-857.04",
      },
      { tc: "3.750" },
    );
    await version(excluida, "corregir", A_9999, { tc: "9.999" });
    await version(excluida, "excluir", A_9999, { tc: "9.999", excluida: true });

    const { lineas: textos, resumen } = await generar(m);
    expect(textos).toHaveLength(5);
    const lineas = textos.map((l) => l.split("|"));
    const con = (total: string) => lineas.filter((l) => l.includes(total));
    expect([con("442.50").length, con("118.00").length, con("-857.04").length]).toEqual([3, 1, 1]);
    for (const l of lineas) expect(l.filter((x) => x === "3.750"), l.join("|")).toHaveLength(1);
    expect(con("-857.04")[0]).toEqual(
      expect.arrayContaining(["-375.04", "-67.50", "-189.56", "-34.13", "-124.99", "-22.50", "-29.14", "-12.49", "-1.88", "0.19"]),
    );
    expect(con("31/10/2026")).toHaveLength(1);
    for (const viejo of ["436.60", "3.700", "9.999", "1179.88", "-228.54"]) expect(textos.join("\n"), viejo).not.toContain(viejo);
    // Vigente 67.50 × 3 + 18.00 − 124.13 = 96.37; original 66.60 × 3 (las sin TC no convierten) = 199.80.
    expect(resumen.impactoIgv.total.toString()).toBe("-103.43");
    expect(resumen.filasSinConvertir).toEqual([]);
  });
});

describe("058b · B8 · lo que llega después de corregir", () => {
  it("el SIRE ya trae el TC que faltaba: es «distinta», no se convierte otra vez ni se crea versión; una compra nueva entra aparte", async () => {
    const m = await mundo();
    const sinTc = filaCompra("1", { moneda: "USD" });
    expect(await descargar(m, [sinTc])).toMatchObject({ nuevas: 1 });
    const [c] = await comprasDe(admin, m.c.id);
    await version(c!.id, "corregir", { bi_dg: "375.00", igv_dg: "67.50", total: "442.50" }, { tc: "3.750" });
    const CORREGIDA = { numero: "1", tc_original: null, n: 2, tc: "3.750", total: "442.50", marca: "PEN" };
    expect(await vigentes(m.c.id)).toMatchObject([CORREGIDA]);
    expect(await descargar(m, [sinTc])).toMatchObject({ nuevas: 0, iguales: 1, distintas: 0 });
    const conTc = { ...sinTc, tipoCambio: "3.750", biDg: "375.00", igvDg: "67.50", total: "442.50" };
    expect(await descargar(m, [conTc, filaCompra("2")])).toMatchObject({ nuevas: 1, distintas: 1 });
    expect(await vigentes(m.c.id)).toMatchObject([CORREGIDA, { numero: "2", n: 1, tc: null, total: "118.00" }]);
  });

  it("un XML en dólares con las reglas encendidas no sugiere mover dólares en los soles corregidos ni cambia la fila", async () => {
    const m = await mundo();
    const ids = [
      await sembrarCompra(admin, m, filaCompra("1", { moneda: "USD", tipoCambio: "3.700", ...SOLES })),
      await sembrarCompra(admin, m, filaCompra("2", { moneda: "USD" })),
      await sembrarCompra(admin, m, filaCompra("3", { moneda: "USD", tipoCambio: "3.700", ...SOLES })),
    ];
    const A_3750 = { bi_dg: "375.00", igv_dg: "67.50", total: "442.50" };
    await version(ids[0]!, "corregir", A_3750, { tc: "3.750", fecha: "2026-10-31" });
    await version(ids[1]!, "corregir", A_3750, { tc: "3.750" });
    await version(ids[2]!, "corregir", { bi_dg: "999.90", igv_dg: "179.98", total: "1179.88" }, { tc: "9.999" });
    const antes = await vigentes(m.c.id);
    const p = puertosXml();
    const r = await obtenerXml({ db: dbWorker, xmlProvider: p.xml, storage: p.almacen, xmlSimuladoEnReglas: true })(
      trabajo(m, "00000000-0000-7000-8000-000000000058", "xml.obtener", { compraIds: [...ids].sort() }) as never,
    );
    expect(r).toMatchObject({ guardados: 3 });
    expect(await vigentes(m.c.id)).toEqual(antes);
    const reglas = await admin.pool.query(
      "select regla, sugerencia from compra_hallazgo where compra_id = any($1::uuid[]) and regla <> 'R-NEW'",
      [ids],
    );
    expect(reglas.rows).toEqual([]);
  });
});
