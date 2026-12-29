/* eslint-disable @typescript-eslint/no-explicit-any -- filas de BD y contextos de trabajo dinámicos en pruebas */
// Spec 043 · T7 adversarial (ronda 1; integración con PostgreSQL y Redis reales). Filas viejas sin datos nuevos (plan, «Riesgos»:
// «El contador las completa o vuelve a descargar la propuesta»). Una venta NO se edita y la comparación D-18 no mira los datos
// nuevos: si volver a descargar tampoco los completa, una factura de un periodo descargado antes de 0100 no tiene NINGUNA vía para
// conseguir el nombre del cliente que el RVIE exige (FALTA_NOMBRE_CLIENTE) y el archivo del periodo queda bloqueado.
// Lo que falla es un hallazgo. Datos sintéticos de los fixtures de 041 (R-7).
import type { ContappDb } from "@contapp/db";
import { prevalidar, ventaAFila } from "@contapp/domain";
import { leerTxt, mapearVentas } from "@contapp/sire-archivo";
import type { Redis } from "ioredis";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { limpiarCompras } from "../../../test/compras.js";
import { sinColumna } from "../../../test/sire-archivo.js";
import { leerFixture } from "../../../test/sire-http.js";
import { conectarRedis, crearDbAdmin, crearDbRol, Escenario, fijarConfig, limpiarPrefijo, nuevoPrefijo, restaurarConfig } from "../../../test/trabajos.js";
import { encolarDescarga, limpiarVentas, mundoVentas, PERIODO, RUC_FIXTURE, type MundoVentas } from "../../../test/ventas.js";
import { descargarPropuesta } from "./descargar-propuesta.js";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

const VENTAS = new Uint8Array(leerFixture("ventas-propuesta-202610.txt"));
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

async function descargar(m: MundoVentas, bytes: Uint8Array): Promise<any> {
  const id = await encolarDescarga(backend, redis, prefijo, m, { libro: "ventas" });
  await cancelarEnCola(m);
  const filas = mapearVentas(leerTxt(bytes), { ruc: RUC_FIXTURE, periodo: PERIODO });
  const sireApi = { descargarPropuesta: async () => ({ libro: "ventas", periodo: PERIODO, filas }) };
  return descargarPropuesta({ db: dbWorker, sireApi: sireApi as never })(ctx(m, id, { periodo: PERIODO, libro: "ventas" }, "sire.propuesta.descargar"));
}

describe("H-043 · ventas viejas sin datos nuevos: «vuelve a descargar» no las completa", () => {
  it("periodo descargado sin las columnas nuevas (antes de 0100) y vuelto a descargar con ellas: la factura gana el nombre del cliente", async () => {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    await descargar(m, quitar(VENTAS, NUEVAS_VENTAS)); // lo que dejó la descarga de antes de 043
    await descargar(m, VENTAS); // «vuelve a descargar la propuesta» (plan, Riesgos)
    const r = await admin.pool.query(`select nombre_contraparte from venta where cliente_id = $1 and clave = '01|F001|10'`, [m.c.id]);
    expect(r.rows[0]?.nombre_contraparte, "la factura sigue sin nombre del cliente y la venta no se puede editar").not.toBeNull();
  });

  it("consecuencia: con lo guardado, la factura no prevalida con el formato oficial (FALTA_NOMBRE_CLIENTE)", async () => {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    await descargar(m, quitar(VENTAS, NUEVAS_VENTAS));
    await descargar(m, VENTAS);
    const r = await admin.pool.query(
      `select id, tipo, serie, numero, tipo_doc_contraparte, doc_contraparte, to_char(fecha, 'YYYY-MM-DD') as fecha, moneda,
              tipo_cambio::text as tipo_cambio, base_gravada::text as bg, igv::text as igv, nombre_contraparte,
              exportacion::text as exportacion, descuento_base::text as descuento_base, descuento_igv::text as descuento_igv,
              base_ivap::text as base_ivap, ivap::text as ivap
         from venta where cliente_id = $1 and clave = '01|F001|10'`,
      [m.c.id],
    );
    const v: any = r.rows[0];
    const fila = ventaAFila({
      id: v.id, origen: "sire", excluida: false, tipo: v.tipo, serie: v.serie, numero: v.numero, tipoDocContraparte: v.tipo_doc_contraparte,
      docContraparte: v.doc_contraparte, fecha: v.fecha, moneda: v.moneda, tipoCambio: v.tipo_cambio,
      baseGravada: v.bg, igv: v.igv, exonerada: "0.00", inafecta: "0.00", isc: "0.00", icbper: "0.00", otros: "0.00", total: "590.00",
      // 060a: los 5 montos nuevos, tal como quedaron guardados.
      exportacion: v.exportacion, descuentoBase: v.descuento_base, descuentoIgv: v.descuento_igv, baseIvap: v.base_ivap, ivap: v.ivap,
      ...(v.nombre_contraparte === null ? {} : { datosOficiales: { nombreContraparte: v.nombre_contraparte } }),
    } as never);
    const res = prevalidar([fila], {
      cabecera: { rucDeclarante: RUC_FIXTURE, periodo: PERIODO, libro: "ventas", razonSocialDeclarante: "PRUEBA CONTRIBUYENTE SAC" },
    });
    expect(res.errores.map((x) => x.codigo)).not.toContain("FALTA_NOMBRE_CLIENTE");
  });
});
