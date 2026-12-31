import { fijarLecturaCompleta, type ContappDb } from "@contapp/db";
import type { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { arrancar007b, esperarTerminal, guardarCredencial } from "../../../test/procesadores-007b.js";
import { EscenarioBuzon, PortalControlado, buzonBase, descifradosDe, encolarRevisar, mensajesDe } from "../../../test/buzon.js";
import { asignarResponsable, limpiarFilas017 } from "../../../test/notificaciones.js";
import { canario } from "../../../test/soporte.js";
import {
  conectarRedis,
  crearDbAdmin,
  crearDbRol,
  fijarConfig,
  limpiarPrefijo,
  nuevoPrefijo,
  restaurarConfig,
} from "../../../test/trabajos.js";

// Spec 075 · T15 (CA-1, CA-4) con PostgreSQL, Redis y BullMQ reales y un doble de `SolPortal`: la casilla la enciende el rol backend
// y la revisión, con el rol worker, lee los candidatos, abre y guarda bajo RLS y los permisos de columna de 0117.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

let admin: ContappDb;
let backend: ContappDb;
let redis: Redis;
let e: EscenarioBuzon;
const prefijo = nuevoPrefijo();
let entornoAnterior: string | undefined;

beforeAll(async () => {
  entornoAnterior = process.env.BUZON_PROGRAMADOR;
  process.env.BUZON_PROGRAMADOR = "off";
  admin = crearDbAdmin();
  backend = crearDbRol("contapp_backend");
  redis = conectarRedis();
  e = new EscenarioBuzon(admin);
  await fijarConfig(admin, "sol", { global: 4, tenant: 2, espera: 0, reintentos: 2, base: 100 });
});

afterAll(async () => {
  if (entornoAnterior === undefined) delete process.env.BUZON_PROGRAMADOR;
  else process.env.BUZON_PROGRAMADOR = entornoAnterior;
  await restaurarConfig(admin).catch(() => undefined);
  await limpiarFilas017(admin, e.estudios).catch(() => undefined);
  await e.limpiar().catch(() => undefined);
  await limpiarPrefijo(redis, prefijo).catch(() => undefined);
  redis.disconnect();
  await backend.close().catch(() => undefined);
  await admin.close().catch(() => undefined);
});

async function mundo() {
  const T = await e.estudio();
  const D = await e.usuario(T, "dueno");
  const u = await e.usuario(T, "contador");
  const c = await e.cliente(T);
  await asignarResponsable(admin, T, c.id, u);
  await guardarCredencial(backend, T, c.id, "sol", { usuario: canario("usuario_sol"), clave: canario("clave_sol") });
  return { T, D, u, c };
}

type Mundo = Awaited<ReturnType<typeof mundo>>;

async function correr(portal: PortalControlado, m: Mundo): Promise<Record<string, unknown>> {
  const w = await arrancar007b({ prefijo, solPortal: portal } as Parameters<typeof arrancar007b>[0]);
  try {
    const id = await encolarRevisar(backend, redis, prefijo, m);
    const f = await esperarTerminal(e, id, 40_000);
    expect([f.estado, f.motivo]).toEqual(["completado", null]);
    return (f as { resultado?: Record<string, unknown> }).resultado ?? {};
  } finally {
    await w.detener({ esperaMs: 2000 });
  }
}

const estado = async (clienteId: string) =>
  (
    await admin.pool.query(
      `select id_sunat, leido_sunat, contenido_ruta is not null as contenido
         from buzon_mensaje where cliente_id = $1 order by fecha desc, id desc`,
      [clienteId],
    )
  ).rows as { id_sunat: string; leido_sunat: boolean; contenido: boolean }[];

describe("075 · revisión con BD real", () => {
  it("CA-1: casilla apagada (por omisión), la revisión no abre nada", async () => {
    const m = await mundo();
    const portal = new PortalControlado().buzon(m.c.ruc, buzonBase());
    expect(await correr(portal, m)).toMatchObject({ nuevos: 12, aperturas: 0, aperturasFallidas: 0 });
    expect(portal.llamadasObtener()).toBe(0);
    expect((await estado(m.c.id)).filter((x) => x.contenido || x.leido_sunat)).toEqual([]);
  });

  it("CA-4: casilla encendida, abre 10 (los más recientes) con contenido y leídos; la siguiente revisión, los 2 restantes", async () => {
    const m = await mundo();
    await backend.withTenant({ tenantId: m.T, userId: m.D }, (tx) => fijarLecturaCompleta(tx, m.c.id, true));
    const portal = new PortalControlado().buzon(m.c.ruc, buzonBase());

    expect(await correr(portal, m)).toMatchObject({ nuevos: 12, aperturas: 10, aperturasFallidas: 0 });
    expect(portal.llamadasObtener()).toBe(10);
    let filas = await estado(m.c.id);
    expect(filas.map((x) => x.contenido)).toEqual([...Array<boolean>(10).fill(true), false, false]);
    expect(filas.map((x) => x.leido_sunat)).toEqual([...Array<boolean>(10).fill(true), false, false]);
    expect(await mensajesDe(admin, m.c.id)).toHaveLength(12);
    expect(await descifradosDe(admin, m.c.id)).toHaveLength(1);
    const auditadas = await admin.pool.query(
      "select count(*)::int as n from auditoria where tenant_id = $1 and accion = 'buzon.contenido_obtenido'",
      [m.T],
    );
    expect(auditadas.rows[0].n).toBe(10);

    expect(await correr(portal, m)).toMatchObject({ nuevos: 0, aperturas: 2, aperturasFallidas: 0 });
    filas = await estado(m.c.id);
    expect(filas.filter((x) => !x.contenido || !x.leido_sunat)).toEqual([]);
  });
});
