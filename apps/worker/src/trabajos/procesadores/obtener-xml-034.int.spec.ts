import { randomUUID } from "node:crypto";
import type { ContappDb } from "@contapp/db";
import { guardarDocumentoXml } from "@contapp/db";
import { rutaXml } from "@contapp/storage";
import type { Redis } from "ioredis";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { esperarTerminal } from "../../../test/procesadores-007b.js";
import {
  RUC_FIXTURE,
  limpiarCompras,
  mundoVentas,
  sembrarCompra,
  filaCompra,
  type MundoVentas,
} from "../../../test/compras.js";
import {
  Escenario,
  conectarRedis,
  crearDbAdmin,
  crearDbRol,
  esperarHasta,
  fijarConfig,
  limpiarPrefijo,
  nuevoPrefijo,
  restaurarConfig,
} from "../../../test/trabajos.js";
import {
  EMISORES,
  RESULTADO_CERO,
  arrancarXml,
  documentosDe,
  encolarXml,
  evaluacionesDe,
  fixtureXml,
  limpiarXml,
  puertosXml,
  type PuertosXml,
} from "../../../test/xml.js";

// Spec 034, T8 (CA-9, D-7): una compra en «Pendiente» admite «Subir XML» (backend, P-6) y lo subido sigue vigente aunque el
// trabajo `xml.obtener` termine después. Dos caminos del worker: (a) el XML subido ya está cuando el trabajo lee (se omite sin
// pedir al proveedor) y (b) se sube mientras el proveedor responde (el guardado del worker da `existente_no_simulado`: se omite,
// se borra su archivo sobrante y no se re-evalúa).

vi.setConfig({ testTimeout: 180_000, hookTimeout: 60_000 });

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
  await fijarConfig(admin, "xml", { global: 4, tenant: 2, espera: 0, reintentos: 1, base: 100 });
});

afterAll(async () => {
  await restaurarConfig(admin).catch(() => undefined);
  await limpiarXml(admin, e?.estudios ?? []).catch(() => undefined);
  await limpiarCompras(admin, e?.estudios ?? []).catch(() => undefined);
  await e?.limpiar();
  for (const x of prefijos) await limpiarPrefijo(redis, x).catch(() => undefined);
  redis?.disconnect();
  await Promise.all([backend?.close(), admin?.close()]);
});

const NUMERO = "2056";

/** Lo que hace `POST xml` de compras (rol backend): el archivo a storage y la fila `subido`. */
async function subirComoBackend(m: MundoVentas, p: PuertosXml): Promise<string> {
  const bytes = Buffer.from(fixtureXml(NUMERO), "utf8");
  const ruta = rutaXml(m.T, m.c.id, randomUUID());
  await p.almacen.guardar(ruta, bytes);
  const r = await backend.withTenant({ tenantId: m.T }, (tx) =>
    guardarDocumentoXml(tx, {
      clienteId: m.c.id,
      rucEmisor: EMISORES[NUMERO]!,
      tipo: "01",
      serie: "F001",
      numero: NUMERO,
      origen: "subido",
      ruta,
      sha256: new Uint8Array(32),
      tamano: bytes.length,
      detalle: {},
      subidoPor: m.u,
    }),
  );
  expect(r).not.toBe("existente_no_simulado");
  return ruta;
}

describe("CA-9 (servidor): lo subido en «Pendiente» sigue vigente aunque el trabajo termine después", () => {
  it("subido antes de que el trabajo lea: se omite, no se pide al proveedor y el XML subido queda como único vigente", async () => {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    const id = await sembrarCompra(admin, m, filaCompra(NUMERO, { rucContraparte: EMISORES[NUMERO]! }));
    const p = puertosXml();
    const ruta = await subirComoBackend(m, p);
    const antes = (await evaluacionesDe(admin, id)).length;
    const w = await arrancarXml(prefijo, p, { simuladoEnReglas: true });
    try {
      const j = await encolarXml(backend, redis, prefijo, m, [id]);
      const f = await esperarTerminal(e, j, 30_000);
      expect([f.estado, f.motivo]).toEqual(["completado", null]);
      expect((f as { resultado?: unknown }).resultado).toEqual({ ...RESULTADO_CERO, omitidos: 1 });
    } finally {
      await w.detener({ esperaMs: 2000 });
    }
    expect(p.xml.llamadas, "el proveedor no se llama").toHaveLength(0);
    const docs = await documentosDe(admin, m.c.id);
    expect(docs.map((d) => [d.numero, d.n, d.origen, d.ruta])).toEqual([[NUMERO, 1, "subido", ruta]]);
    expect((await evaluacionesDe(admin, id)).length, "sin re-evaluación").toBe(antes);
  });

  it("subido mientras el proveedor responde: el guardado del worker da existente_no_simulado, se borra su archivo y el subido sigue vigente", async () => {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    const id = await sembrarCompra(admin, m, filaCompra(NUMERO, { rucContraparte: EMISORES[NUMERO]! }));
    const p = puertosXml();
    p.xml.pausar();
    const antes = (await evaluacionesDe(admin, id)).length;
    const w = await arrancarXml(prefijo, p, { simuladoEnReglas: true });
    let ruta = "";
    try {
      const j = await encolarXml(backend, redis, prefijo, m, [id]);
      await esperarHasta(() => p.xml.llamadas.length === 1, "el worker pidió el XML al proveedor");
      ruta = await subirComoBackend(m, p); // el contador sube en «Pendiente»
      p.xml.abrir(); // y el trabajo termina después
      const f = await esperarTerminal(e, j, 30_000);
      expect([f.estado, f.motivo]).toEqual(["completado", null]);
      expect((f as { resultado?: unknown }).resultado).toEqual({ ...RESULTADO_CERO, omitidos: 1 });
    } finally {
      p.xml.abrir();
      await w.detener({ esperaMs: 2000 });
    }
    const docs = await documentosDe(admin, m.c.id);
    expect(docs.map((d) => [d.numero, d.n, d.origen, d.ruta])).toEqual([[NUMERO, 1, "subido", ruta]]);
    expect(p.almacen.rutas(), "queda solo el archivo subido; el del worker se borró").toEqual([ruta]);
    expect(p.almacen.eliminados).toHaveLength(1);
    expect((await evaluacionesDe(admin, id)).length, "sin re-evaluación").toBe(antes);
  });
});
