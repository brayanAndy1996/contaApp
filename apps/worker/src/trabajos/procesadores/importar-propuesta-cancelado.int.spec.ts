// Spec 044 (T4; CA-8, decisión del usuario 2026-12-03 en lugar de la caducidad de 24 h): un `sire.propuesta.importar` que el
// despachador cancela antes de correr (acceso retirado, 008 D17) borra su archivo temporal; uno cuya ruta es de otro cliente no
// se toca. Worker real con BullMQ, PostgreSQL y Redis.
import { randomUUID } from "node:crypto";
import type { ContappDb } from "@contapp/db";
import type { Redis } from "ioredis";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { arrancar007b, esperarTerminal } from "../../../test/procesadores-007b.js";
import { AlmacenFalso } from "../../../test/sire-archivo.js";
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

const TXT = new Uint8Array(leerFixture("compras-propuesta-202610.txt"));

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
  await limpiarVentas(admin, e?.estudios ?? []).catch(() => undefined);
  await e?.limpiar();
  for (const x of prefijos) await limpiarPrefijo(redis, x).catch(() => undefined);
  redis?.disconnect();
  await Promise.all([backend?.close(), admin?.close()]);
});

const encolar = async (m: MundoVentas, objeto: string): Promise<string> =>
  (
    await encolarYPublicar(backend, redis, prefijo, m.T, {
      tipo: "sire.propuesta.importar",
      clienteId: m.c.id,
      parametros: { periodo: PERIODO, libro: "compras", objeto },
      prioridad: "interactivo",
      creadoPor: m.u,
    })
  ).trabajo.id as string;

const desactivar = (m: MundoVentas) =>
  admin.pool.query("update membresia set desactivada_en = now() where tenant_id = $1 and usuario_id = $2", [m.T, m.u]);

describe("CA-8 · sire.propuesta.importar cancelado antes de correr", () => {
  it("acceso retirado: cancelado/acceso_retirado y el objeto del cliente se borra sin leerlo", async () => {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    const almacen = new AlmacenFalso();
    const objeto = `importaciones/${m.T}/${m.c.id}/${randomUUID()}`;
    await almacen.guardar(objeto, TXT);
    const id = await encolar(m, objeto);
    await desactivar(m);
    const p = await arrancar007b({ prefijo, storage: almacen } as Parameters<typeof arrancar007b>[0]);
    try {
      const f = (await esperarTerminal(e, id, 60_000)) as { estado: string; motivo: string | null };
      expect([f.estado, f.motivo]).toEqual(["cancelado", "acceso_retirado"]);
      await vi.waitFor(() => expect(almacen.objetos.has(objeto)).toBe(false), { timeout: 5000 });
      expect(almacen.lecturas).toEqual([]);
    } finally {
      await p.detener({ esperaMs: 2000 });
    }
  });

  it("una ruta de OTRO cliente en los parámetros: se cancela igual y ese objeto no se toca", async () => {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    const otro = await e.cliente(m.T);
    const almacen = new AlmacenFalso();
    const ajeno = `importaciones/${m.T}/${otro.id}/${randomUUID()}`;
    await almacen.guardar(ajeno, TXT);
    const id = await encolar(m, ajeno);
    await desactivar(m);
    const p = await arrancar007b({ prefijo, storage: almacen } as Parameters<typeof arrancar007b>[0]);
    try {
      const f = (await esperarTerminal(e, id, 60_000)) as { estado: string; motivo: string | null };
      expect([f.estado, f.motivo]).toEqual(["cancelado", "acceso_retirado"]);
      expect(almacen.objetos.has(ajeno)).toBe(true);
      expect(almacen.borrados).toEqual([]);
    } finally {
      await p.detener({ esperaMs: 2000 });
    }
  });
});
