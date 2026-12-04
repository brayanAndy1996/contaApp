/* eslint-disable @typescript-eslint/no-explicit-any -- filas de BD dinámicas en pruebas */
// Spec 044 · T6 (ronda adversarial 2): ataques a las correcciones de T7 (6f466ae9) en el worker: el archivo sobrevive al reintento de
// un error transitorio (H-044-1-4), el gancho `alTerminarConError` del ejecutor y el `alInterrumpir` del reconciliador (H-044-1-3) solo
// borran lo del trabajo que terminó. Worker real (`arrancar`), PostgreSQL y Redis reales. Cada prueba que falla es un hallazgo
// H-044-2-n (`docs/specs/044-importar-archivo-sire/resultados.md`). Solo pruebas.
import { randomUUID } from "node:crypto";
import type { ContappDb } from "@contapp/db";
import type { Redis } from "ioredis";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { arrancar007b, esperarTerminal } from "../../../test/procesadores-007b.js";
import { comprasDe, limpiarCompras } from "../../../test/compras.js";
import { AlmacenFalso, filasDeDatos } from "../../../test/sire-archivo.js";
import { leerFixture } from "../../../test/sire-http.js";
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
import { limpiarVentas, mundoVentas, PERIODO, RUC_FIXTURE, type MundoVentas } from "../../../test/ventas.js";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

const TIPO = "sire.propuesta.importar";
const TXT = new Uint8Array(leerFixture("compras-propuesta-202610.txt"));
const FILAS = filasDeDatos(TXT);

let admin: ContappDb;
let backend: ContappDb;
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
  await Promise.all([backend?.close(), admin?.close()]);
});

const rutaObjeto = (tenantId: string, clienteId: string): string => `importaciones/${tenantId}/${clienteId}/${randomUUID()}`;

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

/** Almacén cuyo `leer` falla con un error de red (transitorio para el ejecutor) las primeras `fallas` veces. */
class AlmacenInestable extends AlmacenFalso {
  constructor(private fallas: number) {
    super();
  }
  override leer(ruta: string): Promise<Uint8Array> {
    if (this.fallas > 0) {
      this.fallas--;
      this.lecturas.push(ruta);
      return Promise.reject(new Error("read ECONNRESET"));
    }
    return super.leer(ruta);
  }
}

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("T6 r2 · un error transitorio no se lleva el archivo (H-044-1-4) y el último intento sí (alTerminarConError)", () => {
  it("falla transitoria en el primer intento: el reintento encuentra el archivo, importa todo y luego lo borra", async () => {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    const almacen = new AlmacenInestable(1);
    const objeto = rutaObjeto(m.T, m.c.id);
    await almacen.guardar(objeto, TXT);
    const p = await arrancar007b({ prefijo, storage: almacen } as Parameters<typeof arrancar007b>[0]);
    try {
      const id = await encolar(m, objeto);
      const f = await esperarTerminal(e, id, 60_000);
      expect([f.estado, f.motivo, f.intentos]).toEqual(["completado", null, 1]);
      expect(await comprasDe(admin, m.c.id)).toHaveLength(FILAS);
      expect(almacen.objetos.has(objeto)).toBe(false);
    } finally {
      await p.detener({ esperaMs: 2000 });
    }
  });

  it("falla transitoria en TODOS los intentos: error tras el último y el gancho del ejecutor borra el archivo", async () => {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    const almacen = new AlmacenInestable(Number.POSITIVE_INFINITY);
    const objeto = rutaObjeto(m.T, m.c.id);
    await almacen.guardar(objeto, TXT);
    const p = await arrancar007b({ prefijo, storage: almacen } as Parameters<typeof arrancar007b>[0]);
    try {
      const id = await encolar(m, objeto);
      const f = await esperarTerminal(e, id, 60_000);
      expect([f.estado, f.intentos]).toEqual(["error", 3]);
      await esperar(1000);
      expect(almacen.lecturas.filter((r) => r === objeto)).toHaveLength(4);
      expect(almacen.objetos.has(objeto), "el archivo queda huérfano tras el último intento").toBe(false);
      expect(await comprasDe(admin, m.c.id)).toHaveLength(0);
    } finally {
      await p.detener({ esperaMs: 2000 });
    }
  });
});

describe("T6 r2 · reconciliador (alInterrumpir) y archivos de otros", () => {
  /** Lo que deja un worker muerto: `ejecutando`, sin latido ni cupo en Redis. */
  const muerto = (id: string, intentos: number) =>
    admin.pool.query(
      "update job_registro set estado = 'ejecutando', intentos = $2, iniciado_en = now() - interval '1 hour', actualizado_en = now() - interval '1 hour' where id = $1",
      [id, intentos],
    );

  it("worker muerto en un intento que NO es el último: se re-encola, el archivo sigue y el reintento importa todo", async () => {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    const almacen = new AlmacenFalso();
    const objeto = rutaObjeto(m.T, m.c.id);
    await almacen.guardar(objeto, TXT);
    const id = await encolar(m, objeto);
    await muerto(id, 0);
    const p = await arrancar007b({ prefijo, storage: almacen, antiguedadSeg: 0 } as Parameters<typeof arrancar007b>[0]);
    try {
      const f = await esperarTerminal(e, id, 60_000);
      expect([f.estado, f.motivo]).toEqual(["completado", null]);
      expect(f.intentos).toBeGreaterThanOrEqual(1);
      expect(await comprasDe(admin, m.c.id)).toHaveLength(FILAS);
      expect(almacen.objetos.has(objeto)).toBe(false);
    } finally {
      await p.detener({ esperaMs: 2000 });
    }
  });

  it("worker muerto en el último intento con un `objeto` forjado de OTRO cliente del estudio o de OTRO estudio: ninguno se borra", async () => {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    const otroCliente = await e.cliente(m.T);
    const almacen = new AlmacenFalso();
    const propio = rutaObjeto(m.T, m.c.id);
    const ajenos = [rutaObjeto(m.T, otroCliente.id), `importaciones/${randomUUID()}/${m.c.id}/${randomUUID()}`];
    for (const o of [propio, ...ajenos]) await almacen.guardar(o, TXT);
    const ids: string[] = [];
    for (const o of ajenos) {
      const id = await encolar(m, rutaObjeto(m.T, m.c.id));
      // Forjado después del encolado (el catálogo valida la gramática, no el dueño).
      await admin.pool.query("update job_registro set parametros = jsonb_set(parametros, '{objeto}', to_jsonb($2::text)) where id = $1", [
        id,
        o,
      ]);
      await muerto(id, 3);
      ids.push(id);
    }
    const p = await arrancar007b({ prefijo, storage: almacen, antiguedadSeg: 0 } as Parameters<typeof arrancar007b>[0]);
    try {
      for (const id of ids) {
        const f = await esperarTerminal(e, id, 60_000);
        expect([f.estado, f.motivo]).toEqual(["error", "interrumpido"]);
      }
      await esperar(2000);
      for (const o of ajenos) expect(almacen.objetos.has(o), o).toBe(true);
      expect(almacen.borrados.filter((b) => ajenos.includes(b))).toEqual([]);
    } finally {
      await p.detener({ esperaMs: 2000 });
    }
  });
});
