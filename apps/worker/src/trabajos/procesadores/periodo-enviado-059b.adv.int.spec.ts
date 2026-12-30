/* eslint-disable @typescript-eslint/no-explicit-any -- filas de BD dinámicas en pruebas */
// Spec 059b · segunda ronda adversarial (adversario), lado del worker: `enviado` en generar, y enviado → reabrir → descargar → corregir → archivo 2.
// Datos inventados. Solo pruebas.
import {
  bloquearPeriodoLibro,
  corregirVenta,
  leerFilasReemplazoVentas,
  leerFilaVenta,
  type ContappDb,
} from "@contapp/db";
import { prepararArchivo, ventaAFila } from "@contapp/domain";
import type { Redis } from "ioredis";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import {
  AlmacenEspia,
  ctxDe,
  encolarGenerar,
  estadoDe,
  fijarEstado,
  leerZipUnico,
  limpiarArchivos,
  lineasDeTxt,
  sembrarVentaSire,
  sha256Hex,
  versionesDe,
  type ParametrosGenerar,
} from "../../../test/archivos.js";
import { limpiarCompras } from "../../../test/compras.js";
import { arrancar007b, esperarTerminal } from "../../../test/procesadores-007b.js";
import { conectarRedis, crearDbAdmin, crearDbRol, Escenario, fijarConfig, limpiarPrefijo, nuevoPrefijo, restaurarConfig } from "../../../test/trabajos.js";
import { encolarDescarga, fila, limpiarVentas, mundoVentas, PERIODO, RUC_FIXTURE, sembrarPropuesta, SireApiControlado, ventasDe, type MundoVentas } from "../../../test/ventas.js";
import { generarArchivo } from "./generar-archivo.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 60_000 });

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
  backend = crearDbRol("contapp_backend", 4);
  dbWorker = crearDbRol("contapp_worker", 4);
  redis = conectarRedis();
  e = new Escenario(admin);
  await fijarConfig(admin, "sire", { global: 4, tenant: 2, espera: 0, reintentos: 3, base: 100 });
});
afterAll(async () => {
  await restaurarConfig(admin).catch(() => undefined);
  await admin.pool.query(
    `update job_registro set estado = 'cancelado', terminado_en = now(), actualizado_en = now()
      where tenant_id = any($1::uuid[]) and estado = 'en_cola'`,
    [e?.estudios ?? []],
  );
  await limpiarArchivos(admin, e?.estudios ?? []).catch(() => undefined);
  await limpiarCompras(admin, e?.estudios ?? []).catch(() => undefined);
  await limpiarVentas(admin, e?.estudios ?? []).catch(() => undefined);
  await e?.limpiar();
  for (const x of prefijos) await limpiarPrefijo(redis, x).catch(() => undefined);
  redis?.disconnect();
  await Promise.all([backend?.close(), dbWorker?.close(), admin?.close()]);
});

/** La huella del previo del backend: la misma lectura y composición, con el formato oficial. */
async function huellaDe(m: MundoVentas): Promise<string> {
  const razonSocialDeclarante = (await admin.pool.query("select razon_social from cliente where id = $1", [m.c.id])).rows[0].razon_social as string;
  const f = await backend.withTenant({ tenantId: m.T, userId: m.u }, (tx) =>
    leerFilasReemplazoVentas(tx, m.c.id, PERIODO, (v) => ventaAFila({ ...v, excluida: v.exclusion !== null } as any)),
  );
  const cabecera = { rucDeclarante: m.c.ruc, periodo: PERIODO, libro: "ventas" as const, razonSocialDeclarante };
  const p = prepararArchivo({ libro: "ventas", cabecera, original: f.original, vigente: f.vigente, saltos: [], permitirProvisional: false });
  expect(p.resultado.errores).toEqual([]);
  return sha256Hex(p.canon);
}
async function generar(m: MundoVentas, almacen: AlmacenEspia, huella: string, estadoVisto: "abierto" | "revisado" = "abierto"): Promise<any> {
  const p = { periodo: PERIODO, libro: "ventas", estadoVisto, huella } as ParametrosGenerar;
  const id = await encolarGenerar(admin, backend, redis, prefijo, m, p);
  return generarArchivo({ db: dbWorker, storage: almacen, nodeEnv: "production" })(ctxDe(m, id, p));
}

it.each([
  ["control: generado", "generado"],
  ["H-059b-5: enviado", "enviado"],
] as const)("%s · el segundo trabajo con el mismo previo devuelve la versión que ya existe (012b D6), sin crear otra", async (_n, estado) => {
  const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
  await sembrarVentaSire(admin, m, await sembrarPropuesta(admin, m, { filas: 1 }), fila("B001", "1"));
  const huella = await huellaDe(m);
  const almacen = new AlmacenEspia();
  const primera = await generar(m, almacen, huella);
  await fijarEstado(admin, "ventas", m, estado as never);
  const segunda = await generar(m, almacen, huella, "revisado").catch((x: unknown) => x);
  expect(await versionesDe(admin, m.c.id)).toHaveLength(1);
  expect((await estadoDe(admin, "ventas", m.c.id))?.estado).toBe(estado);
  expect(segunda).toMatchObject({ archivoId: primera.archivoId, version: 1, nueva: false });
});

it("ventas `enviado`: compras sí se descarga; reabierto, la descarga agrega la venta nueva, se corrige la vieja y sale el archivo 2 con el 1 intacto", async () => {
  const api = new SireApiControlado().responder([fila("B001", "1")]);
  const w = await arrancar007b({ prefijo, sireApi: api } as Parameters<typeof arrancar007b>[0]);
  api.contarTx = () => w.dbEstado.envolventes;
  try {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    const descargar = async (libro: "compras" | "ventas") => {
      const r = await esperarTerminal(e, await encolarDescarga(backend, redis, prefijo, m, { libro, periodo: PERIODO }), 30_000);
      return [r.estado, r.motivo];
    };
    expect(await descargar("ventas")).toEqual(["completado", null]);
    const almacen = new AlmacenEspia();
    await generar(m, almacen, await huellaDe(m));
    const [v1] = await versionesDe(admin, m.c.id);
    await fijarEstado(admin, "ventas", m, "enviado" as never);

    api.responder([fila("B001", "1"), fila("B001", "2")]);
    expect(await descargar("ventas")).toEqual(["error", "datos_invalidos"]);
    api.responder([]);
    expect(await descargar("compras"), "el otro libro sigue abierto").toEqual(["completado", null]);

    await fijarEstado(admin, "ventas", m, "revisado"); // reabierto y revisado: no cierra
    api.responder([fila("B001", "1"), fila("B001", "2")]);
    expect(await descargar("ventas")).toEqual(["completado", null]);
    const [b1] = await ventasDe(admin, m.c.id);
    await backend.withTenant({ tenantId: m.T, userId: m.u }, async (tx) => {
      await bloquearPeriodoLibro(tx, m.c.id, PERIODO, "ventas");
      const { version } = (await leerFilaVenta(tx, m.c.id, PERIODO, b1!.id))!;
      const montos = { baseGravada: "200.00", igv: "36.00", exonerada: "0.00", inafecta: "0.00", isc: "0.00", icbper: "0.00", otros: "0.00", total: "236.00", exportacion: "0.00", descuentoBase: "0.00", descuentoIgv: "0.00", baseIvap: "0.00", ivap: "0.00" };
      await corregirVenta(tx, { clienteId: m.c.id, periodo: PERIODO, ventaId: b1!.id, versionBase: version, usuarioId: m.u, montos });
    });
    expect(await generar(m, almacen, await huellaDe(m), "revisado")).toMatchObject({ version: 2, nueva: true, lineas: 2 });
    const vs = await versionesDe(admin, m.c.id);
    expect(vs[0]).toEqual(v1);
    expect(sha256Hex(await almacen.leer(v1!.ruta))).toBe(v1!.sha_zip);
    expect(vs[1]).toMatchObject({ modificadas: 1, impacto_total: "18.00" });
    const totales = lineasDeTxt(leerZipUnico(await almacen.leer(vs[1]!.ruta)).contenido).map((l) => l.split("|")[25]);
    expect(totales.sort()).toEqual(["118.00", "236.00"]);
  } finally {
    await w.detener({ esperaMs: 2000 });
  }
});
