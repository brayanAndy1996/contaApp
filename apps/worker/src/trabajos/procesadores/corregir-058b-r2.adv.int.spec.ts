// Spec 058b · B8, segunda ronda (adversarial): un `archivo.generar` ya encolado se cruza con una corrección en vivo. La corrección es la
// escritura real de la app (rol backend, `leerEstadoPeriodo` compartido y `aplicarAccion`), detenida a mitad de su transacción o lanzada
// mientras el worker guarda el ZIP. Nunca puede quedar un archivo con cifras que no son las de la compra. Datos sintéticos.
import { aplicarAccion, leerEstadoPeriodo, leerFilasReemplazo, type ContappDb, type CompraConXml, type DatosVersionCompra } from "@contapp/db";
import { compraLeidaAFila, prepararArchivo } from "@contapp/domain";
import type { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  AlmacenEspia,
  ctxDe,
  encolarGenerar,
  estadoDe,
  leerZipUnico,
  limpiarArchivos,
  lineasDeTxt,
  REGISTRO_PROVISIONAL,
  sha256Hex,
  type ParametrosGenerar,
} from "../../../test/archivos.js";
import { filaCompra, limpiarCompras, sembrarCompra } from "../../../test/compras.js";
import { conectarRedis, crearDbAdmin, crearDbRol, Escenario, limpiarPrefijo, nuevoPrefijo } from "../../../test/trabajos.js";
import { limpiarVentas, mundoVentas, PERIODO, RUC_FIXTURE, type MundoVentas } from "../../../test/ventas.js";
import { generarArchivo } from "./generar-archivo.js";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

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
  await limpiarCompras(admin, e?.estudios ?? []).catch(() => undefined);
  await limpiarVentas(admin, e?.estudios ?? []).catch(() => undefined);
  await e?.limpiar();
  await limpiarPrefijo(redis, prefijo).catch(() => undefined);
  redis?.disconnect();
  await Promise.all([backend?.close(), dbWorker?.close(), admin?.close()]);
});

/** El TC pasa de 3.700 a 3.750 y la fecha al 31: los datos de la versión que escribe `corregir`. */
const corregida = (c: CompraConXml): DatosVersionCompra => ({
  montos: { ...c.montos, biDg: "375.00", igvDg: "67.50", total: "442.50" },
  excluida: c.excluida, motivo: c.motivo, clasificada: c.clasificada, monedaMontos: "PEN", fechaCorregida: "2026-10-31", tipoCambioCorregido: "3.750",
});
/** Como el backend: estado del periodo con `FOR SHARE` y la acción; `antesDeConfirmar` corre con todo escrito y sin confirmar. */
function corregir(m: MundoVentas, compraId: string, antesDeConfirmar?: () => Promise<void>): Promise<string> {
  return backend.withTenant({ tenantId: m.T, userId: m.u } as never, async (tx) => {
    const { estado } = await leerEstadoPeriodo(tx, m.c.id, PERIODO, { compartido: true });
    if (estado === "generado") return "periodo_generado";
    await aplicarAccion(
      tx,
      { compraId, versionBase: 1, accion: "corregir", parametros: {}, usuarioId: m.u },
      { transformar: corregida, evaluar: () => [] },
    );
    await antesDeConfirmar?.();
    return "corregida";
  });
}
async function encolado(m: MundoVentas) {
  const razon = (await admin.pool.query("select razon_social from cliente where id = $1", [m.c.id])).rows[0].razon_social as string;
  const f = await dbWorker.withTenant({ tenantId: m.T }, (tx) => leerFilasReemplazo(tx, m.c.id, PERIODO, compraLeidaAFila));
  const { canon } = prepararArchivo({
    libro: "compras",
    cabecera: { rucDeclarante: m.c.ruc, periodo: PERIODO, libro: "compras", razonSocialDeclarante: razon },
    original: f.original.map((x) => x.fila),
    vigente: f.vigente.map((x) => x.fila),
    permitirProvisional: true,
    registro: REGISTRO_PROVISIONAL,
  });
  const p: ParametrosGenerar = { periodo: PERIODO, libro: "compras", estadoVisto: "abierto", huella: sha256Hex(canon) };
  return ctxDe(m, await encolarGenerar(admin, backend, redis, prefijo, m, p, { liberar: true }), p);
}
/** Una señal entre las dos transacciones: cada una se lanza desde la prueba, porque `withTenant` no se anida. */
function senal(): { dar: () => void; esperar: Promise<void> } {
  let dar = (): void => undefined;
  const esperar = new Promise<void>((r) => (dar = r));
  return { dar, esperar };
}
const espera = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const versiones = async (id: string): Promise<number> =>
  (await admin.pool.query("select count(*)::int as n from compra_version where compra_id = $1", [id])).rows[0].n as number;
const archivos = async (m: MundoVentas): Promise<number> =>
  (await admin.pool.query("select count(*)::int as n from archivo_generado where cliente_id = $1", [m.c.id])).rows[0].n as number;
const preparar = async () => {
  const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
  const id = await sembrarCompra(admin, m, filaCompra("1", { moneda: "USD", tipoCambio: "3.700", biDg: "370.00", igvDg: "66.60", total: "436.60" }));
  return { m, id, ctx: await encolado(m) };
};

describe("058b · B8 r2 · generación encolada y corrección a la vez", () => {
  it("la corrección, escrita y sin confirmar cuando el worker arranca: el worker espera y no genera (resumen_cambiado)", async () => {
    const { m, id, ctx } = await preparar();
    const escrita = senal();
    const confirmar = senal();
    const correccion = corregir(m, id, () => {
      escrita.dar();
      return confirmar.esperar;
    });
    await escrita.esperar;
    let terminada = false;
    const generacion = generarArchivo({ db: dbWorker, storage: new AlmacenEspia(), registro: REGISTRO_PROVISIONAL })(ctx)
      .catch((x: unknown) => x)
      .finally(() => (terminada = true));
    await espera(400);
    expect(terminada, "el worker espera a la corrección").toBe(false);
    confirmar.dar();
    expect(await correccion).toBe("corregida");
    expect(await generacion).toMatchObject({ detalle: "resumen_cambiado" });
    expect([await versiones(id), await archivos(m), (await estadoDe(admin, "compras", m.c.id))?.estado ?? "abierto"]).toEqual([2, 0, "abierto"]);
  });

  it("la corrección, lanzada mientras el worker guarda el ZIP: espera, ve el periodo generado y no escribe; el archivo lleva lo de antes", async () => {
    const { m, id, ctx } = await preparar();
    const almacen = new AlmacenEspia();
    const guardar = almacen.guardar.bind(almacen);
    const guardando = senal();
    const seguir = senal();
    almacen.guardar = async (ruta, bytes) => {
      guardando.dar();
      await seguir.esperar;
      return guardar(ruta, bytes);
    };
    const generacion = generarArchivo({ db: dbWorker, storage: almacen, registro: REGISTRO_PROVISIONAL })(ctx);
    await guardando.esperar;
    let terminada = false;
    const correccion = corregir(m, id).finally(() => (terminada = true));
    await espera(400);
    expect(terminada, "la corrección espera al worker").toBe(false);
    seguir.dar();
    await generacion;
    expect(await correccion).toBe("periodo_generado");
    expect([await versiones(id), await archivos(m)]).toEqual([1, 1]);
    const [linea] = lineasDeTxt(leerZipUnico(await almacen.leer(almacen.rutas()[0]!)).contenido);
    expect(linea!.split("|")).toEqual(expect.arrayContaining(["3.700", "370.00", "66.60", "436.60"]));
  });

  it("sin orden forzado, 12 cruces: o archivo con los soles de la compra o corrección, nunca las dos cosas", async () => {
    const vistos = new Set<string>();
    for (let i = 0; i < 12; i++) {
      const { m, id, ctx } = await preparar();
      const generar = () =>
        generarArchivo({ db: dbWorker, storage: new AlmacenEspia(), registro: REGISTRO_PROVISIONAL })(ctx).then(() => "generado", (x: { detalle?: string }) => x.detalle);
      const [g, c] = await Promise.all([espera(i % 3 === 0 ? 8 : 0).then(generar), espera(i % 3 === 1 ? 8 : 0).then(() => corregir(m, id))]);
      vistos.add(`${g}/${c}`);
      expect(["generado/periodo_generado", "resumen_cambiado/corregida"]).toContain(`${g}/${c}`);
      expect([await archivos(m), await versiones(id)]).toEqual(g === "generado" ? [1, 1] : [0, 2]);
    }
    expect(vistos.size).toBeGreaterThan(0);
  });
});
