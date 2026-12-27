// Spec 058b · B5. Lo que el worker escribe sobre una compra corregida: completar los datos para SUNAT al volver a descargar y obtener su XML
// con las reglas encendidas. Ninguno crea versión ni toca la fecha y el tipo de cambio corregidos. Datos sintéticos.
import type { ContappDb } from "@contapp/db";
import type { FilaPropuestaSire } from "@contapp/sunat";
import type { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { comprasDe, filaCompra, limpiarCompras } from "../../../test/compras.js";
import { conectarRedis, crearDbAdmin, crearDbRol, Escenario, limpiarPrefijo, nuevoPrefijo } from "../../../test/trabajos.js";
import { encolarDescarga, limpiarVentas, mundoVentas, PERIODO, RUC_FIXTURE, type MundoVentas } from "../../../test/ventas.js";
import { limpiarXml, puertosXml } from "../../../test/xml.js";
import { descargarPropuesta } from "./descargar-propuesta.js";
import { obtenerXml } from "./obtener-xml.js";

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
  dbWorker = crearDbRol("contapp_worker");
  redis = conectarRedis();
  e = new Escenario(admin);
});
afterAll(async () => {
  await limpiarXml(admin, e?.estudios ?? []).catch(() => undefined);
  await limpiarCompras(admin, e?.estudios ?? []).catch(() => undefined);
  await limpiarVentas(admin, e?.estudios ?? []).catch(() => undefined);
  await e?.limpiar();
  await limpiarPrefijo(redis, prefijo).catch(() => undefined);
  redis?.disconnect();
  await Promise.all([backend?.close(), dbWorker?.close(), admin?.close()]);
});

const trabajo = (m: MundoVentas, id: string, tipo: string, parametros: Record<string, unknown>) => ({
  trabajo: { id, tenantId: m.T, clienteId: m.c.id, ruc: m.c.ruc, tipo, parametros: { periodo: PERIODO, ...parametros }, intentos: 0, creadoPor: m.u },
  conToken: <T>(usar: (t: string) => Promise<T>): Promise<T> => usar("token-de-prueba"),
});
async function descargar(m: MundoVentas, filas: FilaPropuestaSire[]): Promise<unknown> {
  const id = await encolarDescarga(backend, redis, prefijo, m, { libro: "compras" });
  await admin.pool.query(
    "update job_registro set estado = 'cancelado', motivo = 'cancelado_usuario', terminado_en = now(), actualizado_en = now() where cliente_id = $1 and estado = 'en_cola'",
    [m.c.id],
  );
  const sireApi = { descargarPropuesta: async () => ({ libro: "compras", periodo: PERIODO, filas }) };
  return descargarPropuesta({ db: dbWorker, sireApi: sireApi as never })(trabajo(m, id, "sire.propuesta.descargar", { libro: "compras" }) as never);
}

/** Versión 2 con la fecha y el TC corregidos, como la deja la app. */
async function corregir(compraId: string): Promise<void> {
  await admin.pool.query(
    `insert into compra_version (tenant_id, compra_id, n, bi_dg, igv_dg, bi_dgng, igv_dgng, bi_dng, igv_dng, no_gravado, isc, icbper,
        otros_tributos, total, excluida, motivo, clasificada, accion, usuario_id, moneda_montos, fecha_corregida, tipo_cambio_corregido)
     select tenant_id, compra_id, 2, 375.00, 67.50, 0, 0, 0, 0, 0, 0, 0, 0, 442.50, false, null, false, 'corregir', usuario_id, 'PEN',
            '2026-10-06', 3.750
       from compra_version where compra_id = $1 and n = 1`,
    [compraId],
  );
  await admin.pool.query("update compra set version_vigente = 2 where id = $1", [compraId]);
}
const vigente = async (id: string): Promise<Record<string, unknown>> =>
  (
    await admin.pool.query(
      `select v.n::int as n, v.fecha_corregida::text as fecha, v.tipo_cambio_corregido::text as tc, v.total::text as total,
              v.fecha_vencimiento::text as vencimiento,
              (select count(*)::int from compra_version x where x.compra_id = c.id) as versiones,
              (select count(*)::int from compra_evaluacion x where x.compra_id = c.id) as evaluaciones
         from compra c join compra_version v on v.compra_id = c.id and v.n = c.version_vigente where c.id = $1`,
      [id],
    )
  ).rows[0];
const CORREGIDA = { n: 2, versiones: 2, fecha: "2026-10-06", tc: "3.750", total: "442.50" };

describe("058b · el worker conserva la corrección", () => {
  it("al completar los datos para SUNAT en una re-descarga y al re-evaluar con el XML", async () => {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    const fila = filaCompra("1", { moneda: "USD", tipoCambio: "3.700", biDg: "370.00", igvDg: "66.60", total: "436.60" });
    expect(await descargar(m, [fila])).toMatchObject({ nuevas: 1 });
    const id = (await comprasDe(admin, m.c.id))[0]!.id;
    await corregir(id);
    expect(await vigente(id)).toMatchObject({ ...CORREGIDA, vencimiento: null });

    expect(await descargar(m, [{ ...fila, datosOficiales: { fechaVencimiento: "2026-11-05" } }])).toMatchObject({ nuevas: 0, distintas: 0 });
    const completada = await vigente(id);
    expect(completada).toMatchObject({ ...CORREGIDA, vencimiento: "2026-11-05" });

    const p = puertosXml();
    const r = await obtenerXml({ db: dbWorker, xmlProvider: p.xml, storage: p.almacen, xmlSimuladoEnReglas: true })(
      trabajo(m, "00000000-0000-7000-8000-000000000058", "xml.obtener", { compraIds: [id] }) as never,
    );
    expect(r).toMatchObject({ guardados: 1 });
    expect(await vigente(id)).toEqual({ ...completada, evaluaciones: (completada.evaluaciones as number) + 1 });
  });
});
