/* eslint-disable @typescript-eslint/no-explicit-any -- filas de BD y contextos de trabajo dinámicos en pruebas */
// Spec 044 · T6 (ronda adversarial 1): el trabajo `sire.propuesta.importar` (procesador, persistidor de compras y reconciliador de la
// cola). Caja blanca sobre `importar-propuesta.ts`, `iniciar.ts` (ganchos) y `packages/queue/src/reconciliador.ts`. PostgreSQL y
// Redis reales. Cada prueba que falla es un hallazgo H-044-1-n (`docs/specs/044-importar-archivo-sire/resultados.md`). Solo pruebas.
import { randomUUID } from "node:crypto";
import type { ContappDb } from "@contapp/db";
import type { Redis } from "ioredis";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { arrancar007b, esperarTerminal } from "../../../test/procesadores-007b.js";
import { comprasDe, limpiarCompras } from "../../../test/compras.js";
import { AlmacenFalso, filasDeDatos } from "../../../test/sire-archivo.js";
import { leerFixture, zipDe } from "../../../test/sire-http.js";
import {
  conectarRedis,
  crearDbAdmin,
  crearDbRol,
  encolarYPublicar,
  Escenario,
  fijarConfig,
  limpiarPrefijo,
  nuevoPrefijo,
  restaurarConfig,
} from "../../../test/trabajos.js";
import { limpiarVentas, mundoVentas, PERIODO, propuestasDe, RUC_FIXTURE, type MundoVentas } from "../../../test/ventas.js";
import { PERSISTIDORES } from "../persistidores/index.js";
import { importarPropuesta } from "./importar-propuesta.js";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

const TIPO = "sire.propuesta.importar";
const TXT = new Uint8Array(leerFixture("compras-propuesta-202610.txt"));
const FILAS = filasDeDatos(TXT);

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

const rutaObjeto = (tenantId: string, clienteId: string): string => `importaciones/${tenantId}/${clienteId}/${randomUUID()}`;

const cancelarEnCola = (m: MundoVentas) =>
  admin.pool
    .query(
      "update job_registro set estado = 'cancelado', motivo = 'cancelado_usuario', terminado_en = now(), actualizado_en = now() where cliente_id = $1 and estado = 'en_cola'",
      [m.c.id],
    )
    .catch(() => undefined);

/** Encola un `sire.propuesta.importar` real (como el backend) con ese objeto. */
const encolar = async (m: MundoVentas, objeto: string): Promise<string> =>
  (
    await encolarYPublicar(backend, redis, prefijo, m.T, {
      tipo: TIPO,
      clienteId: m.c.id,
      parametros: { periodo: PERIODO, libro: "compras", objeto },
      prioridad: "interactivo",
      creadoPor: m.u,
    })
  ).trabajo.id as string;

const ctxDe = (m: MundoVentas, id: string, objeto: string) => ({
  trabajo: {
    id,
    tenantId: m.T,
    clienteId: m.c.id,
    ruc: m.c.ruc,
    tipo: TIPO,
    parametros: { periodo: PERIODO, libro: "compras", objeto },
    intentos: 0,
    creadoPor: m.u,
  },
  conToken: () => Promise.reject(new Error("importar no usa el token SIRE")),
});

/** Mundo, archivo en el almacén falso y un trabajo real en BD (sin worker: se corre el procesador a mano). */
async function preparar(bytes: Uint8Array, o: { almacen?: AlmacenFalso; persistidores?: any } = {}) {
  const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
  const almacen = o.almacen ?? new AlmacenFalso();
  const objeto = rutaObjeto(m.T, m.c.id);
  await almacen.guardar(objeto, bytes);
  const id = await encolar(m, objeto);
  await cancelarEnCola(m);
  const proc = importarPropuesta({ db: dbWorker, storage: almacen, ...(o.persistidores ? { persistidores: o.persistidores } : {}) });
  return { m, id, almacen, objeto, correr: () => proc(ctxDe(m, id, objeto) as never) };
}

const falla = async (p: Promise<unknown>): Promise<any> => {
  try {
    await p;
  } catch (x) {
    return x;
  }
  throw new Error("se esperaba que el trabajo fallara");
};

async function nadaEscrito(m: MundoVentas): Promise<void> {
  expect(await propuestasDe(admin, m.c.id), "propuestas").toHaveLength(0);
  expect(await comprasDe(admin, m.c.id), "compras").toHaveLength(0);
}

describe("T6 · lo que la vista previa acepta, el trabajo también", () => {
  it("ZIP cuyo TXT empieza con una línea vacía (el backend lo da por válido y responde 202): el trabajo lo importa", async () => {
    const zip = new Uint8Array(zipDe("LE20700000002202610.txt", new Uint8Array(Buffer.concat([Buffer.from("\n"), Buffer.from(TXT)]))));
    const i = await preparar(zip);
    try {
      const r = await i.correr();
      expect(r).toMatchObject({ recibidas: FILAS, nuevas: FILAS });
    } finally {
      await cancelarEnCola(i.m);
    }
  });
});

describe("T6 · el archivo y el periodo cambian entre el confirmar y el trabajo", () => {
  it("el periodo pasó a `generado`: el trabajo falla sin escribir y borra el archivo", async () => {
    const i = await preparar(TXT);
    await admin.pool.query(
      "insert into compra_periodo (tenant_id, cliente_id, periodo, estado) values ($1, $2, $3, 'generado') on conflict (tenant_id, cliente_id, periodo) do update set estado = 'generado'",
      [i.m.T, i.m.c.id, PERIODO],
    );
    const x = await falla(i.correr());
    expect(x.clase).toBe("datos");
    await nadaEscrito(i.m);
    expect(i.almacen.objetos.has(i.objeto)).toBe(false);
  });

  it("el archivo desapareció: objeto_no_encontrado, sin escribir", async () => {
    const i = await preparar(TXT);
    await i.almacen.eliminar(i.objeto);
    const x = await falla(i.correr());
    expect(x.detalle).toBe("objeto_no_encontrado");
    await nadaEscrito(i.m);
  });

  it("el archivo cambió por el de otro RUC: archivo_ajeno, sin escribir, y se borra", async () => {
    const i = await preparar(TXT);
    await i.almacen.guardar(i.objeto, new Uint8Array(Buffer.from(Buffer.from(TXT).toString("utf8").replaceAll(RUC_FIXTURE, "20999999995"))));
    const x = await falla(i.correr());
    expect(x.detalle).toBe("archivo_ajeno");
    await nadaEscrito(i.m);
    expect(i.almacen.objetos.has(i.objeto)).toBe(false);
  });

  it("objeto de OTRO estudio con el mismo cliente o con mayúsculas: se rechaza y ese objeto no se lee ni se borra", async () => {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    const almacen = new AlmacenFalso();
    const otroEstudio = `importaciones/${randomUUID()}/${m.c.id}/${randomUUID()}`;
    const mayus = `importaciones/${m.T.toUpperCase()}/${m.c.id.toUpperCase()}/${randomUUID().toUpperCase()}`;
    for (const objeto of [otroEstudio, mayus]) await almacen.guardar(objeto, TXT);
    const id = await encolar(m, rutaObjeto(m.T, m.c.id));
    await cancelarEnCola(m);
    const proc = importarPropuesta({ db: dbWorker, storage: almacen });
    for (const objeto of [otroEstudio, mayus]) {
      const x = await falla(proc(ctxDe(m, id, objeto) as never));
      expect(["objeto_ajeno", "parametros_invalidos"]).toContain(x.detalle);
    }
    expect(almacen.lecturas).toEqual([]);
    expect(almacen.borrados).toEqual([]);
    await nadaEscrito(m);
  });
});

describe("T6 · carreras y fallas a mitad del trabajo", () => {
  it("dos importaciones del mismo cliente y periodo a la vez: ninguna compra duplicada", async () => {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    const almacen = new AlmacenFalso();
    const objetos = [rutaObjeto(m.T, m.c.id), rutaObjeto(m.T, m.c.id)];
    const ids: string[] = [];
    for (const o of objetos) {
      await almacen.guardar(o, TXT);
      ids.push(await encolar(m, o));
    }
    await cancelarEnCola(m);
    const proc = importarPropuesta({ db: dbWorker, storage: almacen });
    const rs = await Promise.allSettled(objetos.map((o, k) => proc(ctxDe(m, ids[k]!, o) as never)));
    expect(rs.map((r) => r.status)).toEqual(["fulfilled", "fulfilled"]);
    const compras = await comprasDe(admin, m.c.id);
    expect(compras).toHaveLength(FILAS);
    expect(new Set(compras.map((c: any) => c.clave)).size).toBe(FILAS);
    expect(almacen.objetos.size).toBe(0);
    await cancelarEnCola(m);
  });

  it("un error transitorio de la BD al persistir: o el trabajo falla sin reintento (clase datos) o el archivo sigue para el reintento", async () => {
    const roto = {
      ...PERSISTIDORES,
      compras: {
        ...PERSISTIDORES.compras,
        leerExistentes: () => Promise.reject(new Error("Connection terminated unexpectedly")),
      },
    };
    const i = await preparar(TXT, { persistidores: roto });
    const x = await falla(i.correr());
    await nadaEscrito(i.m);
    const reintentable = x?.clase !== "datos";
    // El ejecutor clasifica todo error que no es de SUNAT como transitorio y reintenta; el reintento lee el objeto otra vez.
    expect(
      !reintentable || i.almacen.objetos.has(i.objeto),
      "el reintento no tiene archivo: terminará en objeto_no_encontrado aunque el archivo era válido",
    ).toBe(true);
  });

  it("el worker muere a mitad del trabajo y el reconciliador lo da por interrumpido: el archivo temporal se borra (CA-8 «al fallar»)", async () => {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    const almacen = new AlmacenFalso();
    const objeto = rutaObjeto(m.T, m.c.id);
    await almacen.guardar(objeto, TXT);
    const id = await encolar(m, objeto);
    // Lo que deja un worker muerto (kill -9) en su último intento: `ejecutando`, sin latido ni cupo en Redis y con los intentos agotados.
    await admin.pool.query(
      "update job_registro set estado = 'ejecutando', intentos = 3, iniciado_en = now() - interval '1 hour', actualizado_en = now() - interval '1 hour' where id = $1",
      [id],
    );
    const p = await arrancar007b({ prefijo, storage: almacen, antiguedadSeg: 0 } as Parameters<typeof arrancar007b>[0]);
    try {
      const f = (await esperarTerminal(e, id, 60_000)) as { estado: string; motivo: string | null };
      expect([f.estado, f.motivo]).toEqual(["error", "interrumpido"]);
      await new Promise((r) => setTimeout(r, 2000));
      expect(almacen.objetos.has(objeto), "el archivo con las compras del cliente queda huérfano hasta la purga del cliente").toBe(false);
    } finally {
      await p.detener({ esperaMs: 2000 });
      await cancelarEnCola(m);
    }
  });
});
