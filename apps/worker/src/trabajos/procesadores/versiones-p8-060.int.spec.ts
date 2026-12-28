// Spec 060a · T24 (rojo), P-8 (H-060-2, H-060-6): un TXT idéntico crea versión nueva si cambian las modificadas, excluidas o agregadas;
// sin cambios, no (012b CA-14). En compras y ventas: generar, reabrir, entra una fila nueva, se excluye, generar otra vez; «Aceptar
// propuesta» no sigue (032 CA-9). Datos inventados. El caso de las modificadas (dos repartos de una nota) está en `ronda2-060.adv`.
import type { ContappDb } from "@contapp/db";
import type { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  AlmacenEspia,
  ctxDe,
  encolarGenerar,
  estadoDe,
  fijarEstado,
  huellaDe,
  limpiarArchivos,
  previoDe,
  REGISTRO_PROVISIONAL,
  sembrarExclusion,
  sembrarVentaSire,
  ventaFactura,
  versionesDe,
  type Libro,
  type ParametrosGenerar,
} from "../../../test/archivos.js";
import { filaCompra, limpiarCompras, nuevaVersion, sembrarCompra } from "../../../test/compras.js";
import { ColaEspia, ctxEnvio, EscrituraControlada, envioDe, fijarBandera, limpiarEnvios, sembrarEnvio, TIPO_ACEPTAR } from "../../../test/envios.js";
import { conectarRedis, crearDbAdmin, crearDbRol, Escenario, limpiarPrefijo, nuevoPrefijo } from "../../../test/trabajos.js";
import { limpiarVentas, mundoVentas, PERIODO, RUC_FIXTURE, sembrarPropuesta, type MundoVentas } from "../../../test/ventas.js";
import { aceptarPropuesta } from "./aceptar-propuesta.js";
import { generarArchivo, type ResultadoGenerarArchivo } from "./generar-archivo.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 60_000 });

let admin: ContappDb;
let backend: ContappDb;
let dbWorker: ContappDb;
let redis: Redis;
let e: Escenario;
const prefijo = nuevoPrefijo();

beforeAll(() => {
  admin = crearDbAdmin();
  backend = crearDbRol("contapp_backend", 4);
  dbWorker = crearDbRol("contapp_worker", 4);
  redis = conectarRedis();
  e = new Escenario(admin);
});
afterAll(async () => {
  await admin.pool.query(
    `update job_registro set estado = 'cancelado', terminado_en = now(), actualizado_en = now()
      where tenant_id = any($1::uuid[]) and estado = 'en_cola'`,
    [e?.estudios ?? []],
  );
  await limpiarEnvios(admin, e?.estudios ?? []).catch(() => undefined);
  await limpiarArchivos(admin, e?.estudios ?? []).catch(() => undefined);
  await limpiarCompras(admin, e?.estudios ?? []).catch(() => undefined);
  await limpiarVentas(admin, e?.estudios ?? []).catch(() => undefined);
  await e?.limpiar();
  await limpiarPrefijo(redis, prefijo).catch(() => undefined);
  redis?.disconnect();
  await Promise.all([backend?.close(), dbWorker?.close(), admin?.close()]);
});

/** Siembra las dos filas de partida y devuelve cómo entra una fila nueva ya excluida. */
async function sembrar(m: MundoVentas, libro: Libro): Promise<() => Promise<void>> {
  if (libro === "compras") {
    await sembrarCompra(admin, m, filaCompra("1"));
    await sembrarCompra(admin, m, filaCompra("2"));
    return async () => {
      const id = await sembrarCompra(admin, m, filaCompra("3"));
      await nuevaVersion(admin, m, id, { excluida: true, motivo: "No corresponde", accion: "excluir" });
    };
  }
  const prop = await sembrarPropuesta(admin, m, { filas: 2 });
  await sembrarVentaSire(admin, m, prop, ventaFactura("F001", "1"));
  await sembrarVentaSire(admin, m, prop, ventaFactura("F001", "2"));
  return async () => {
    const id = await sembrarVentaSire(admin, m, prop, ventaFactura("F001", "3"));
    await sembrarExclusion(admin, m, id, "No corresponde");
  };
}

async function generar(m: MundoVentas, almacen: AlmacenEspia, libro: Libro): Promise<ResultadoGenerarArchivo> {
  const p: ParametrosGenerar = { periodo: PERIODO, libro, estadoVisto: "abierto", huella: await huellaDe(admin, m, libro) };
  const id = await encolarGenerar(admin, backend, redis, prefijo, m, p);
  const proc = generarArchivo({ db: dbWorker, storage: almacen, registro: REGISTRO_PROVISIONAL });
  return (await proc(ctxDe(m, id, p))) as ResultadoGenerarArchivo;
}

/** «Aceptar propuesta» sobre la última versión: el estado en que queda el envío. */
async function aceptar(m: MundoVentas, almacen: AlmacenEspia, libro: Libro): Promise<{ estado: string; llamadas: number }> {
  await fijarBandera(admin, m.T, true);
  const envioId = await sembrarEnvio(admin, m, { libro, periodo: PERIODO, operacion: "aceptar", estado: "pendiente" });
  const puerto = new EscrituraControlada();
  const deps = { db: dbWorker, storage: almacen, sireEscritura: puerto, encolar: new ColaEspia().encolar };
  await aceptarPropuesta(deps)(ctxEnvio(m, envioId, TIPO_ACEPTAR));
  return { estado: (await envioDe(admin, envioId)).estado as string, llamadas: puerto.llamadas.length };
}

describe.each<Libro>(["compras", "ventas"])("060 P-8 · %s: entra una fila nueva, se excluye y se vuelve a generar", (libro) => {
  it("mismo TXT, versión 2 con 1 excluida; «Aceptar propuesta» no sigue; repetir sin cambios no crea la 3", async () => {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    const almacen = new AlmacenEspia();
    const entraExcluida = await sembrar(m, libro);
    expect(await generar(m, almacen, libro)).toMatchObject({ version: 1, nueva: true, lineas: 2 });

    await fijarEstado(admin, libro, m, "abierto"); // reabrir
    await entraExcluida();
    expect((await previoDe(admin, m, libro)).resumen).toMatchObject({ modificadas: 0, excluidas: 1, agregadas: 0 });
    const segunda = await generar(m, almacen, libro);

    expect(segunda).toMatchObject({ version: 2, nueva: true, lineas: 2 });
    const [v1, v2] = await versionesDe(admin, m.c.id);
    expect(v2!.sha_txt).toBe(v1!.sha_txt);
    expect([v1!.modificadas, v1!.excluidas, v1!.agregadas]).toEqual([0, 0, 0]);
    expect([v2!.modificadas, v2!.excluidas, v2!.agregadas]).toEqual([0, 1, 0]);
    expect(almacen.rutas().sort()).toEqual([v1!.ruta, v2!.ruta].sort());

    await fijarEstado(admin, libro, m, "abierto");
    expect(await generar(m, almacen, libro)).toEqual({ ...segunda, nueva: false });
    expect(await versionesDe(admin, m.c.id)).toHaveLength(2);
    expect(await estadoDe(admin, libro, m.c.id)).toMatchObject({ estado: "generado" });

    expect(await aceptar(m, almacen, libro)).toEqual({ estado: "cancelado", llamadas: 0 });
  });
});
