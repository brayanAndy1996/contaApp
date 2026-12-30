// Spec 059b · C10 (H-059b-1): un trabajo que persiste filas del SIRE y se ejecuta con el periodo ya `enviado` (032, P-10) termina en error y no
// escribe nada, igual que con `generado`: descarga de compras y de ventas por la cola real, e importación del archivo de compras (044).
// `abierto` y `revisado` siguen aceptándose (DU-21, 012b P-9). Datos inventados.
import { randomUUID } from "node:crypto";
import type { ContappDb } from "@contapp/db";
import type { FilaPropuestaSire } from "@contapp/sunat";
import type { Redis } from "ioredis";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AlmacenEspia,
  ctxDe,
  encolarGenerar,
  estadoDe,
  fijarEstado,
  limpiarArchivos,
  sembrarVersion,
  versionesDe,
  type Libro,
  type ParametrosGenerar,
} from "../../../test/archivos.js";
import { contarCompras, filaCompra, limpiarCompras } from "../../../test/compras.js";
import { arrancar007b, esperarTerminal } from "../../../test/procesadores-007b.js";
import { AlmacenFalso } from "../../../test/sire-archivo.js";
import { leerFixture } from "../../../test/sire-http.js";
import { conectarRedis, crearDbAdmin, crearDbRol, Escenario, fijarConfig, limpiarPrefijo, nuevoPrefijo, restaurarConfig } from "../../../test/trabajos.js";
import {
  contarVentas,
  encolarDescarga,
  fila,
  limpiarVentas,
  mundoVentas,
  PERIODO,
  propuestasDe,
  RUC_FIXTURE,
  SireApiControlado,
  type FilaVenta,
} from "../../../test/ventas.js";
import { generarArchivo } from "./generar-archivo.js";
import { importarPropuesta } from "./importar-propuesta.js";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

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
  await limpiarArchivos(admin, e?.estudios ?? []).catch(() => undefined);
  await limpiarCompras(admin, e?.estudios ?? []).catch(() => undefined);
  await limpiarVentas(admin, e?.estudios ?? []).catch(() => undefined);
  await e?.limpiar();
  for (const x of prefijos) await limpiarPrefijo(redis, x).catch(() => undefined);
  redis?.disconnect();
  await Promise.all([dbWorker?.close(), backend?.close(), admin?.close()]);
});

const LIBROS = {
  compras: { fila: (n: string): FilaPropuestaSire => filaCompra(n), contar: contarCompras },
  ventas: { fila: (n: string): FilaVenta => fila("B001", n), contar: contarVentas },
} as const;

/** Una descarga con el periodo abierto, el periodo pasa a `estado` y otra descarga trae una fila nueva. */
async function segundaDescargaCon(libro: Libro, estado: "abierto" | "revisado" | "generado" | "enviado") {
  const L = LIBROS[libro];
  const api = new SireApiControlado().responder([L.fila("1")] as FilaVenta[]);
  const w = await arrancar007b({ prefijo, sireApi: api } as Parameters<typeof arrancar007b>[0]);
  api.contarTx = () => w.dbEstado.envolventes;
  try {
    const m = await mundoVentas(e, backend);
    const descargar = async () => esperarTerminal(e, await encolarDescarga(backend, redis, prefijo, m, { libro, periodo: PERIODO }), 30_000);
    expect((await descargar()).estado).toBe("completado");
    await fijarEstado(admin, libro, m, estado as never);
    api.responder([L.fila("1"), L.fila("2")] as FilaVenta[]);
    const r = await descargar();
    return {
      trabajo: [r.estado, r.motivo],
      filas: await L.contar(admin, m.c.id),
      propuestas: (await propuestasDe(admin, m.c.id)).length,
      estado: (await estadoDe(admin, libro, m.c.id))?.estado,
    };
  } finally {
    await w.detener({ esperaMs: 2000 });
  }
}

describe.each(["compras", "ventas"] as const)("descarga de %s que se ejecuta con el periodo cerrado o no", (libro) => {
  it.each(["generado", "enviado"] as const)("%s: error datos_invalidos, sin propuesta ni filas nuevas", async (estado) => {
    expect(await segundaDescargaCon(libro, estado)).toEqual({ trabajo: ["error", "datos_invalidos"], filas: 1, propuestas: 1, estado });
  });

  it.each(["abierto", "revisado"] as const)("%s: se acepta y agrega la nueva", async (estado) => {
    expect(await segundaDescargaCon(libro, estado)).toEqual({ trabajo: ["completado", null], filas: 2, propuestas: 2, estado });
  });
});

describe("importación del archivo de compras (044)", () => {
  it("el periodo pasó a `enviado` después de confirmar: falla sin escribir y borra el archivo", async () => {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    const almacen = new AlmacenFalso();
    const objeto = `importaciones/${m.T}/${m.c.id}/${randomUUID()}`;
    await almacen.guardar(objeto, new Uint8Array(leerFixture("compras-propuesta-202610.txt")));
    // El id de trabajo es solo de apoyo (FK de `propuesta.trabajo_id`): ningún worker lo recoge.
    const id = await encolarDescarga(backend, redis, prefijo, m, { libro: "compras" });
    await admin.pool.query("update job_registro set estado = 'cancelado', motivo = 'cancelado_usuario', terminado_en = now(), actualizado_en = now() where id = $1", [id]);
    await fijarEstado(admin, "compras", m, "enviado" as never);
    const trabajo = {
      id,
      tenantId: m.T,
      clienteId: m.c.id,
      ruc: m.c.ruc,
      tipo: "sire.propuesta.importar",
      parametros: { periodo: PERIODO, libro: "compras", objeto },
      intentos: 0,
      creadoPor: m.u,
    };
    const correr = importarPropuesta({ db: dbWorker, storage: almacen })({ trabajo, conToken: () => Promise.reject(new Error("sin token")) } as never);
    await expect(correr).rejects.toMatchObject({ clase: "datos" });
    expect([await contarCompras(admin, m.c.id), (await propuestasDe(admin, m.c.id)).length, almacen.objetos.has(objeto)]).toEqual([0, 0, false]);
  });
});

describe.each(["compras", "ventas"] as const)("generar %s con el periodo ya `enviado` (H-059b-5)", (libro) => {
  /** La versión 1 sembrada tiene la huella `c…c`; corre un trabajo nuevo con `huella` y devuelve lo que quedó. */
  async function generarCon(huella: string) {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    const cancelar = (id: string) =>
      admin.pool.query("update job_registro set estado = 'cancelado', motivo = 'cancelado_usuario', terminado_en = now(), actualizado_en = now() where id = $1", [id]);
    const deApoyo = await encolarDescarga(backend, redis, prefijo, m, { libro });
    await cancelar(deApoyo);
    const archivoId = await sembrarVersion(admin, m, libro, deApoyo);
    await fijarEstado(admin, libro, m, "enviado" as never);
    const antes = { estado: await estadoDe(admin, libro, m.c.id), versiones: await versionesDe(admin, m.c.id) };
    const p: ParametrosGenerar = { periodo: PERIODO, libro, estadoVisto: "abierto", huella };
    const id = await encolarGenerar(admin, backend, redis, prefijo, m, p);
    await cancelar(id);
    const almacen = new AlmacenEspia();
    const guardar = vi.spyOn(almacen, "guardar");
    const r: unknown = await generarArchivo({ db: dbWorker, storage: almacen })(ctxDe(m, id, p)).catch((x: unknown) => x);
    // El estado (con quién y cuándo lo marcó) y las versiones quedan como estaban, y no se guarda ningún ZIP.
    expect({ estado: await estadoDe(admin, libro, m.c.id), versiones: await versionesDe(admin, m.c.id) }).toEqual(antes);
    expect(guardar).not.toHaveBeenCalled();
    return { r, archivoId };
  }

  it("la misma huella: devuelve la versión existente, sin cambiar nada", async () => {
    const { r, archivoId } = await generarCon("c".repeat(64));
    expect(r).toMatchObject({ archivoId, version: 1, nueva: false });
  });

  it("otra huella: estado_invalido, sin cambiar nada", async () => {
    const { r } = await generarCon("d".repeat(64));
    expect(r).toMatchObject({ clase: "datos", detalle: "estado_invalido" });
  });
});
