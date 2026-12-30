import { leerMarcasProveedores, type ContappDb } from "@contapp/db";
import type { FilaPropuestaSire } from "@contapp/sunat";
import type { Redis } from "ioredis";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PERIODO,
  AlmacenEspia,
  ctxDe,
  encolarGenerar,
  limpiarArchivos,
  previoDe,
  versionesDe,
  type ParametrosGenerar,
  REGISTRO_PROVISIONAL,
} from "../../../test/archivos.js";
import {
  RUC_AMBOS,
  RUC_ICB,
  RUC_ICBPER_FIXTURE,
  RUC_INACTIVO,
  RUC_ISC,
  RUC_LIBRE,
  RUC_OTRO_MARCADO,
  RUC_SAN_JUAN,
  RUCS_033,
  cambiarMarca,
  limpiarMarcas,
  sembrarMarca,
} from "../../../test/catalogo-033.js";
import {
  RUC_FIXTURE,
  SireApiControlado,
  comprasDe,
  encolarDescarga,
  filaCompra,
  limpiarCompras,
  mundoVentas,
  sembrarCompra,
  versionesDe as versionesCompraDe,
  type MundoVentas,
} from "../../../test/compras.js";
import { esperarTerminal } from "../../../test/procesadores-007b.js";
import { ctxReevaluar, cancelarPendientes, encolarReevaluar } from "../../../test/gastos.js";
import { loggerEspia, volcado } from "../../../test/soporte.js";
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
  type ProcesoWorker,
} from "../../../test/trabajos.js";
import {
  arrancarXml,
  esperarLotesXml,
  evaluacionesDe,
  hallazgosEvaluadosDe,
  limpiarXml,
  puertosXml,
  type PuertosXml,
} from "../../../test/xml.js";
import { generarArchivo, type ResultadoGenerarArchivo } from "../procesadores/generar-archivo.js";
import { reevaluarPeriodo } from "../procesadores/reevaluar-periodo.js";

// Spec 033, T4 (rojo; integración con PostgreSQL y Redis reales, BullMQ real, `MockXmlProvider` y el mock de SireApiClient): las
// marcas del catálogo global (`proveedor_global`: emisor de ISC o de ICBPER) llegan a TODA evaluación del worker (D-1, D-6, D-8;
// CA-3, CA-8, CA-10).
//
// CONTRATO que fija (T11, con `leerMarcasProveedores` de T10 en `packages/db/src/catalogo/marcas.ts`):
// - Cada llamador que ya lee `leerReglasMotor` en su `withTenant()` (descarga: `persistidorCompras.insertar`; `compras.reevaluar`;
//   `xml.obtener`; `archivo.generar`) lee en esa misma transacción las marcas de los proveedores que evalúa y las pasa a
//   `crearEvaluarCompras` / al contexto de reglas como `proveedoresIsc` y `proveedoresIcbper`.
// - `leerMarcasProveedores(tx, rucs)` devuelve `{ proveedoresIsc, proveedoresIcbper }` (cada uno `{ tipo: "6", numero }[]`) con
//   solo los RUC 20 válidos y activos del catálogo; con el rol del worker lee solo `ruc`, `emisor_isc`, `emisor_icbper` y
//   `activa` (grant por columna, sin tenant): razón social y nota dan 42501 (D-1).
// - Una marca ISC (IGV ≠ 0 que cuadra) da R-ISC en la evaluación de la descarga, de la re-evaluación, del XML y del previo del
//   archivo; una marca ICBPER da R-ICB. Sin marca, marca inactiva o marca de otro RUC: ningún hallazgo (CA-3).
// - Rige desde la siguiente evaluación (D-6): lo guardado no cambia; las versiones de la compra no se tocan.
// - Ningún log ni `resultado` lleva el RUC del catálogo, la razón social, la nota ni los montos (D-8, CA-8).
//
// Hasta T9–T11 falla por ausencia: la tabla `proveedor_global` y `leerMarcasProveedores` no existen.

vi.setConfig({ testTimeout: 240_000, hookTimeout: 60_000 });

let admin: ContappDb;
let backend: ContappDb;
let dbWorker: ContappDb;
let redis: Redis;
let e: Escenario;
// Un prefijo de Redis por prueba: así no sobreviven arriendos del líder ni jobs de BullMQ de la prueba anterior.
let prefijo = nuevoPrefijo();
const prefijos = [prefijo];
beforeEach(() => {
  prefijo = nuevoPrefijo();
  prefijos.push(prefijo);
});

const MARCADOS = [...RUCS_033, RUC_SAN_JUAN, RUC_ICBPER_FIXTURE];
// Las marcas son globales (sin tenant): cada prueba las deja como las encontró aunque falle.
afterEach(async () => {
  await limpiarMarcas(admin, MARCADOS);
  await cancelarPendientes(admin, e?.estudios ?? []);
});

beforeAll(async () => {
  admin = crearDbAdmin();
  backend = crearDbRol("contapp_backend");
  dbWorker = crearDbRol("contapp_worker", 8);
  redis = conectarRedis();
  e = new Escenario(admin);
  await fijarConfig(admin, "sire", { global: 4, tenant: 2, espera: 0, reintentos: 1, base: 100 });
  await fijarConfig(admin, "xml", { global: 4, tenant: 2, espera: 0, reintentos: 1, base: 100 });
  await fijarConfig(admin, "archivos", { global: 4, tenant: 2, espera: 0, reintentos: 1, base: 100 });
});

afterAll(async () => {
  await limpiarMarcas(admin, MARCADOS).catch(() => undefined);
  await restaurarConfig(admin).catch(() => undefined);
  await limpiarArchivos(admin, e?.estudios ?? []).catch(() => undefined);
  await limpiarXml(admin, e?.estudios ?? []).catch(() => undefined);
  await limpiarCompras(admin, e?.estudios ?? []).catch(() => undefined);
  await e?.limpiar();
  for (const x of prefijos) await limpiarPrefijo(redis, x).catch(() => undefined);
  redis?.disconnect();
  await Promise.all([backend?.close(), dbWorker?.close(), admin?.close()]);
});

// ---------------------------------------------------------------------------------------------------------------
// Soporte local
// ---------------------------------------------------------------------------------------------------------------

/** Factura que cuadra con IGV 18 % (BI 100.00, IGV 18.00): el caso de «emisor marcado con IGV ≠ 0» de R-ISC y R-ICB. */
const f = (numero: string, ruc: string, extra: Partial<FilaPropuestaSire> = {}): FilaPropuestaSire =>
  filaCompra(numero, { rucContraparte: ruc, ...extra });

const responder = (api: SireApiControlado, filas: FilaPropuestaSire[]) => api.responder(filas as never);

/** Arranca el worker con los puertos de la prueba (SIRE y XML), corre `fn` y lo detiene. */
async function conWorker<T>(
  api: SireApiControlado,
  p: PuertosXml,
  simuladoEnReglas: boolean,
  fn: (w: ProcesoWorker) => Promise<T>,
  extra: Record<string, unknown> = {},
): Promise<T> {
  const w = await arrancarXml(prefijo, p, { simuladoEnReglas, sireApi: api, ...extra });
  api.contarTx = () => w.dbEstado.envolventes;
  try {
    return await fn(w);
  } finally {
    await w.detener({ esperaMs: 2000 });
  }
}

/** Encola una descarga de compras y espera su fin y el de los lotes de XML que encola (el worker ya debe estar en marcha). */
async function descargar(m: MundoVentas) {
  const id = await encolarDescarga(backend, redis, prefijo, m, { libro: "compras" });
  const fila = await esperarTerminal(e, id, 90_000);
  expect(fila.estado, "la descarga debe completarse").toBe("completado");
  await esperarLotesXml(admin, m.c.id, 1, esperarHasta, 30_000);
  return { id, resultado: (fila as { resultado?: unknown }).resultado };
}

/** Descarga sin XML (el proveedor no encuentra ninguno): cada compra queda con su evaluación 1 sin XML. */
async function descargarSinXml(m: MundoVentas, filas: FilaPropuestaSire[], extra: Record<string, unknown> = {}) {
  const api = new SireApiControlado();
  responder(api, filas);
  const p = puertosXml();
  p.xml.mock.fallar("no_encontrado");
  return conWorker(api, p, true, () => descargar(m), extra);
}

const porNumero = async (m: MundoVentas) => new Map((await comprasDe(admin, m.c.id)).map((c) => [c.numero, c]));

/** Reglas de la última evaluación guardada de la compra (o de la evaluación `n` si se da). */
async function reglasEn(compraId: string, n?: number): Promise<string[]> {
  const hs = await hallazgosEvaluadosDe(admin, compraId);
  const ultima = n ?? Math.max(...hs.map((h) => h.evaluacion_n), 1);
  return hs.filter((h) => h.evaluacion_n === ultima).map((h) => h.regla);
}

interface ResultadoReevaluar {
  revisadas: number;
  cambiadas: number;
  detenido: boolean;
}

/** Encola `compras.reevaluar` y corre el procesador directo con el rol del worker. */
async function reevaluar(m: MundoVentas, logger?: unknown): Promise<ResultadoReevaluar> {
  const { id } = await encolarReevaluar(admin, backend, redis, prefijo, m, PERIODO, { liberar: true });
  const proc = reevaluarPeriodo({ db: dbWorker, ...(logger === undefined ? {} : { logger: logger as never }) });
  return (await proc(ctxReevaluar(m, id, { periodo: PERIODO }))) as ResultadoReevaluar;
}

const nuevoMundo = () => mundoVentas(e, backend, { ruc: RUC_FIXTURE });

// ---------------------------------------------------------------------------------------------------------------
describe("CA-3 / D-6 · la descarga lee las marcas del catálogo", () => {
  it("marca ISC da R-ISC, marca ICBPER da R-ICB, ambas dan las dos; sin marca, inactiva o de otro RUC no hay hallazgo", async () => {
    await sembrarMarca(admin, RUC_ISC, { isc: true });
    await sembrarMarca(admin, RUC_ICB, { icbper: true });
    await sembrarMarca(admin, RUC_AMBOS, { isc: true, icbper: true });
    await sembrarMarca(admin, RUC_INACTIVO, { isc: true, icbper: true, activa: false });
    await sembrarMarca(admin, RUC_OTRO_MARCADO, { isc: true, icbper: true }); // marcado, pero ninguna compra es suya
    const m = await nuevoMundo();
    await descargarSinXml(m, [
      f("1", RUC_ISC),
      f("2", RUC_ICB),
      f("3", RUC_AMBOS),
      f("4", RUC_LIBRE),
      f("5", RUC_INACTIVO),
    ]);

    const c = await porNumero(m);
    const reglas = async (n: string) => (await reglasEn(c.get(n)!.id)).filter((r) => r === "R-ISC" || r === "R-ICB").sort();
    expect(await reglas("1"), "ISC marcado").toEqual(["R-ISC"]);
    expect(await reglas("2"), "ICBPER marcado").toEqual(["R-ICB"]);
    expect(await reglas("3"), "ambas marcas").toEqual(["R-ICB", "R-ISC"]);
    expect(await reglas("4"), "sin marca").toEqual([]);
    expect(await reglas("5"), "marca inactiva").toEqual([]);

    // Sin XML el hallazgo es un aviso: sin sugerencia ni cambio de lo guardado (la versión 1 queda tal cual llegó).
    for (const n of ["1", "2", "3", "4", "5"]) {
      expect(c.get(n)!.version_vigente, `F001-${n}: versión vigente`).toBe(1);
      expect((await versionesCompraDe(admin, c.get(n)!.id)).map((v) => v.n)).toEqual([1]);
    }
    const hs = await hallazgosEvaluadosDe(admin, c.get("1")!.id);
    const isc = hs.find((h) => h.regla === "R-ISC")!;
    expect(isc.sugerencia, "marcado y sin XML: informativo").toBeNull();
  });

  it("control: sin ninguna marca en el catálogo, la descarga no da R-ISC ni R-ICB (el contexto sigue como en 011)", async () => {
    const m = await nuevoMundo();
    await descargarSinXml(m, [f("1", RUC_ISC), f("2", RUC_ICB), f("3", RUC_LIBRE)]);
    for (const compra of (await comprasDe(admin, m.c.id))) {
      const reglas = await reglasEn(compra.id);
      expect(reglas.filter((r) => r === "R-ISC" || r === "R-ICB"), `F001-${compra.numero}`).toEqual([]);
    }
  });

  it("la marca de un proveedor no cambia a otro proveedor del mismo lote ni la ISC da R-ICB (cada marca, su regla)", async () => {
    await sembrarMarca(admin, RUC_ISC, { isc: true });
    const m = await nuevoMundo();
    await descargarSinXml(m, [f("1", RUC_ISC), f("2", RUC_ICB)]);
    const c = await porNumero(m);
    expect(await reglasEn(c.get("1")!.id)).toContain("R-ISC");
    expect(await reglasEn(c.get("1")!.id), "solo ISC: sin R-ICB").not.toContain("R-ICB");
    expect(await reglasEn(c.get("2")!.id), "otro RUC sin marca").not.toContain("R-ISC");
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("CA-3 / D-6 · la re-evaluación (`compras.reevaluar`) lee las marcas y rige desde la siguiente evaluación", () => {
  it("marcar después de la descarga: la re-evaluación agrega la evaluación 2 con R-ISC y R-ICB; lo guardado no cambia", async () => {
    const m = await nuevoMundo();
    await descargarSinXml(m, [f("1", RUC_ISC), f("2", RUC_ICB), f("3", RUC_LIBRE)]);
    const antes = await porNumero(m);
    for (const n of ["1", "2", "3"]) expect(await reglasEn(antes.get(n)!.id), `F001-${n} al descargar`).not.toContain("R-ISC");

    await sembrarMarca(admin, RUC_ISC, { isc: true });
    await sembrarMarca(admin, RUC_ICB, { icbper: true });
    // Lo guardado no cambia solo (R-8): hasta que alguien re-evalúe, las evaluaciones siguen siendo la 1.
    expect(await reglasEn(antes.get("1")!.id)).not.toContain("R-ISC");

    const r = await reevaluar(m);
    expect(r).toEqual({ revisadas: 3, cambiadas: 2, detenido: false });
    const c = await porNumero(m);
    expect(await reglasEn(c.get("1")!.id, 2)).toContain("R-ISC");
    expect(await reglasEn(c.get("2")!.id, 2)).toContain("R-ICB");
    expect((await evaluacionesDe(admin, c.get("3")!.id)).map((x) => [x.version_n, x.n]), "sin marca: no cambia").toEqual([[1, 1]]);
    // La evaluación 1 guardada sigue sin el hallazgo y la compra no tiene versión nueva (D-6).
    expect(await reglasEn(c.get("1")!.id, 1)).not.toContain("R-ISC");
    for (const n of ["1", "2", "3"]) {
      expect(c.get(n)!.version_vigente, `F001-${n}`).toBe(1);
      expect((await versionesCompraDe(admin, c.get(n)!.id)).map((v) => v.n)).toEqual([1]);
    }
    // Repetirla sin tocar el catálogo no agrega nada.
    expect(await reevaluar(m)).toEqual({ revisadas: 3, cambiadas: 0, detenido: false });
  });

  it("desactivar o quitar la marca: la siguiente evaluación ya no da el hallazgo y la anterior lo conserva", async () => {
    await sembrarMarca(admin, RUC_ISC, { isc: true });
    await sembrarMarca(admin, RUC_ICB, { icbper: true });
    const m = await nuevoMundo();
    await descargarSinXml(m, [f("1", RUC_ISC), f("2", RUC_ICB)]);
    const c = await porNumero(m);
    expect(await reglasEn(c.get("1")!.id, 1)).toContain("R-ISC");
    expect(await reglasEn(c.get("2")!.id, 1)).toContain("R-ICB");

    await cambiarMarca(admin, RUC_ISC, { activa: false }); // «desactivar» la fila del catálogo
    await cambiarMarca(admin, RUC_ICB, { icbper: false }); // «quitar» la marca
    expect(await reevaluar(m)).toEqual({ revisadas: 2, cambiadas: 2, detenido: false });
    for (const [n, regla] of [["1", "R-ISC"], ["2", "R-ICB"]] as const) {
      const id = c.get(n)!.id;
      expect((await evaluacionesDe(admin, id)).map((x) => x.n), `F001-${n}`).toEqual([1, 2]);
      expect(await reglasEn(id, 1), `F001-${n}: lo guardado conserva ${regla}`).toContain(regla);
      expect(await reglasEn(id, 2), `F001-${n}: la siguiente ya no`).not.toContain(regla);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("CA-3 · la evaluación con XML (`xml.obtener`) lee las marcas", () => {
  it("San Juan marcado (ISC) y bolsas marcado (ICBPER): la evaluación 2 con XML trae R-ISC y R-ICB; R-ICB sugiere mover 1.50", async () => {
    await sembrarMarca(admin, RUC_SAN_JUAN, { isc: true });
    await sembrarMarca(admin, RUC_ICBPER_FIXTURE, { icbper: true });
    const m = await nuevoMundo();
    const api = new SireApiControlado();
    // F001-1040 (San Juan, ISC 770.00 en el XML) con IGV 18 %; F001-3064 (ICBPER 1.50 en otros tributos, 119.50).
    responder(api, [
      f("1040", RUC_SAN_JUAN),
      f("3064", RUC_ICBPER_FIXTURE, { otros: "1.50", total: "119.50" }),
    ]);
    await conWorker(api, puertosXml(), true, () => descargar(m));

    const c = await porNumero(m);
    for (const n of ["1040", "3064"]) {
      expect((await evaluacionesDe(admin, c.get(n)!.id)).map((x) => [x.version_n, x.n]), `F001-${n}`).toEqual([[1, 1], [1, 2]]);
    }
    const sj = await hallazgosEvaluadosDe(admin, c.get("1040")!.id);
    expect(sj.filter((h) => h.regla === "R-ISC" && h.evaluacion_n === 2), "R-ISC con el XML (evaluación 2)").toHaveLength(1);
    const icb = (await hallazgosEvaluadosDe(admin, c.get("3064")!.id)).filter((h) => h.regla === "R-ICB" && h.evaluacion_n === 2);
    expect(icb, "R-ICB con el XML (evaluación 2)").toHaveLength(1);
    expect(icb[0]!.requiere_confirmacion).toBe(false);
    expect(icb[0]!.sugerencia).toMatchObject({ tipo: "mover", origen: "otrosTributos", destino: "icbper", monto: "1.50" });
    expect(c.get("3064")!.version_vigente, "lo guardado no cambia").toBe(1);
  });

  it("control: sin marcas y sin diferencia de ICBPER, el XML no produce R-ISC ni R-ICB en la evaluación 2", async () => {
    const m = await nuevoMundo();
    const api = new SireApiControlado();
    // F001-3064 ya trae el ICBPER del XML (1.50) en su columna ICBPER: `dif = xml.icbper − icbper = 0`, y el emisor no está marcado.
    responder(api, [f("1040", RUC_SAN_JUAN), f("3064", RUC_ICBPER_FIXTURE, { icbper: "1.50", total: "119.50" })]);
    await conWorker(api, puertosXml(), true, () => descargar(m));
    const c = await porNumero(m);
    expect((await evaluacionesDe(admin, c.get("1040")!.id)).map((x) => x.n)).toEqual([1, 2]);
    expect((await evaluacionesDe(admin, c.get("3064")!.id)).map((x) => x.n)).toEqual([1, 2]);
    expect(await reglasEn(c.get("1040")!.id, 2)).not.toContain("R-ISC");
    expect(await reglasEn(c.get("3064")!.id, 2)).not.toContain("R-ICB");
  });

  it("D-2: con XML que respalda, R-ICB dispara por la diferencia xml.icbper − icbper ≠ 0 aunque el emisor NO esté marcado", async () => {
    const m = await nuevoMundo();
    const api = new SireApiControlado();
    // F001-3064 con el ICBPER (1.50) en otros tributos y sin marca alguna: el XML lo respalda y la diferencia es 1.50.
    responder(api, [f("3064", RUC_ICBPER_FIXTURE, { otros: "1.50", total: "119.50" })]);
    await conWorker(api, puertosXml(), true, () => descargar(m));
    const c = await porNumero(m);
    const icb = (await hallazgosEvaluadosDe(admin, c.get("3064")!.id)).filter((h) => h.regla === "R-ICB" && h.evaluacion_n === 2);
    expect(icb, "R-ICB con el XML (evaluación 2), sin marca").toHaveLength(1);
    expect(icb[0]!.sugerencia).toMatchObject({ tipo: "mover", origen: "otrosTributos", destino: "icbper", monto: "1.50" });
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("CA-3 · el previo del archivo (`archivo.generar`) lee las marcas", () => {
  async function generar(m: MundoVentas, almacen: AlmacenEspia, logger?: unknown) {
    const previo = await previoDe(admin, m, "compras");
    expect(previo.resultado.apto, "el periodo sembrado debe ser apto").toBe(true);
    const p: ParametrosGenerar = { periodo: PERIODO, libro: "compras", estadoVisto: "abierto", huella: previo.huella };
    const id = await encolarGenerar(admin, backend, redis, prefijo, m, p);
    const proc = generarArchivo({ db: dbWorker, storage: almacen, registro: REGISTRO_PROVISIONAL, ...(logger === undefined ? {} : { logger: logger as never }) });
    const resultado = (await proc(ctxDe(m, id, p))) as ResultadoGenerarArchivo;
    const [v] = await versionesDe(admin, m.c.id);
    return { resultado, v: v! };
  }
  const sembrar = async (m: MundoVentas) => {
    await sembrarCompra(admin, m, f("1", RUC_ISC), { periodo: PERIODO });
    await sembrarCompra(admin, m, f("2", RUC_ICB), { periodo: PERIODO });
    await sembrarCompra(admin, m, f("3", RUC_LIBRE), { periodo: PERIODO });
  };

  it("con marcas, `archivo_generado.avisos` cuenta R-ISC y R-ICB una vez cada uno; el TXT sigue con 3 líneas", async () => {
    await sembrarMarca(admin, RUC_ISC, { isc: true });
    await sembrarMarca(admin, RUC_ICB, { icbper: true });
    const m = await nuevoMundo();
    await sembrar(m);
    const { v } = await generar(m, new AlmacenEspia());
    expect(v.avisos["R-ISC"], "R-ISC del proveedor marcado").toBe(1);
    expect(v.avisos["R-ICB"], "R-ICB del proveedor marcado").toBe(1);
    expect(v.lineas, "un aviso nunca bloquea ni quita líneas").toBe(3);
  });

  it("sin marca (o con la marca inactiva) el archivo no cuenta avisos de R-ISC ni R-ICB", async () => {
    await sembrarMarca(admin, RUC_ISC, { isc: true, activa: false });
    const m = await nuevoMundo();
    await sembrar(m);
    const { v } = await generar(m, new AlmacenEspia());
    expect(v.avisos["R-ISC"]).toBeUndefined();
    expect(v.avisos["R-ICB"]).toBeUndefined();
    expect(v.lineas).toBe(3);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("D-1 · el rol del worker lee el catálogo en `withTenant()` solo por columnas con grant", () => {
  it("`leerMarcasProveedores` devuelve solo los RUC 20 activos con marca, por separado ISC e ICBPER, sin repetir", async () => {
    await sembrarMarca(admin, RUC_ISC, { isc: true });
    await sembrarMarca(admin, RUC_ICB, { icbper: true });
    await sembrarMarca(admin, RUC_AMBOS, { isc: true, icbper: true });
    await sembrarMarca(admin, RUC_INACTIVO, { isc: true, icbper: true, activa: false });
    await sembrarMarca(admin, RUC_OTRO_MARCADO, { isc: true });
    const m = await nuevoMundo();
    // Se piden 7 RUC (uno repetido, uno de 10, uno que no es RUC): el otro marcado no se pide y no debe volver.
    const pedidos = [RUC_ISC, RUC_ISC, RUC_ICB, RUC_AMBOS, RUC_LIBRE, RUC_INACTIVO, "10123456789", "no-es-un-ruc"];
    const r = await dbWorker.withTenant({ tenantId: m.T }, (tx) => leerMarcasProveedores(tx, pedidos));
    const numeros = (l: readonly { tipo: string; numero: string }[]) => l.map((x) => x.numero).sort();
    expect(numeros(r.proveedoresIsc)).toEqual([RUC_AMBOS, RUC_ISC].sort());
    expect(numeros(r.proveedoresIcbper)).toEqual([RUC_AMBOS, RUC_ICB].sort());
    expect([...r.proveedoresIsc, ...r.proveedoresIcbper].every((x) => x.tipo === "6")).toBe(true);
    // Sin RUC que pedir no hay consulta ni marcas.
    expect(await dbWorker.withTenant({ tenantId: m.T }, (tx) => leerMarcasProveedores(tx, []))).toEqual({
      proveedoresIsc: [],
      proveedoresIcbper: [],
    });
  });

  it("la lectura no depende del estudio: otro estudio ve las mismas marcas (catálogo global, sin tenant)", async () => {
    await sembrarMarca(admin, RUC_ISC, { isc: true });
    const a = await nuevoMundo();
    const b = await nuevoMundo();
    const de = (m: MundoVentas) => dbWorker.withTenant({ tenantId: m.T }, (tx) => leerMarcasProveedores(tx, [RUC_ISC]));
    expect(await de(a)).toEqual(await de(b));
    expect((await de(a)).proveedoresIsc).toEqual([{ tipo: "6", numero: RUC_ISC }]);
  });

  it("razón social y nota no se pueden leer con el rol del worker (42501), ni existe `tenant_id`, ni se puede escribir", async () => {
    await sembrarMarca(admin, RUC_ISC, { isc: true, razonSocial: "RAZON PRIVADA", nota: "NOTA PRIVADA" });
    const m = await nuevoMundo();
    const intentar = async (sql: string) => {
      try {
        await dbWorker.withTenant({ tenantId: m.T }, (tx) => tx.query(sql));
      } catch (error) {
        return (error as { code?: string }).code;
      }
      return "sin error";
    };
    expect(await intentar("select ruc, emisor_isc, emisor_icbper, activa from proveedor_global")).toBe("sin error");
    expect(await intentar("select razon_social from proveedor_global")).toBe("42501");
    expect(await intentar("select nota from proveedor_global")).toBe("42501");
    expect(await intentar("select tenant_id from proveedor_global")).toBe("42703");
    expect(await intentar("insert into proveedor_global (ruc) values ('20999999991')")).toBe("42501");
    expect(await intentar("update proveedor_global set emisor_isc = false")).toBe("42501");
    expect(await intentar("select 1 from proveedor_global_historial")).toBe("42501");
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("D-8 · CA-8: ni logs ni `resultado` llevan el RUC del catálogo, la razón social, la nota ni los montos", () => {
  it("descarga, re-evaluación y archivo con la marca canario: nada de eso aparece en logs, jobs ni resultados", async () => {
    const razon = `CANARIO-RAZON-033-${Date.now()}`;
    const nota = `CANARIO-NOTA-033-${Date.now()}`;
    await sembrarMarca(admin, RUC_ISC, { isc: true, razonSocial: razon, nota });
    await sembrarMarca(admin, RUC_ICB, { icbper: true, razonSocial: razon, nota });
    const m = await nuevoMundo();
    // Montos que no salen de ningún fixture: BI 4137295.00 + IGV 744713.10 = 4882008.10.
    const montos = { biDg: "4137295.00", igvDg: "744713.10", total: "4882008.10" };
    const canarios = [razon, nota, "4137295", "744713.10", "4882008.10"];
    const espia = loggerEspia();

    const descarga = await descargarSinXml(m, [f("1", RUC_ISC, montos), f("2", RUC_ICB, montos)], { logger: espia.logger });
    const c = await porNumero(m);
    // Es la marca la que produjo el hallazgo (si no, la prueba no probaría nada).
    expect(await reglasEn(c.get("1")!.id)).toContain("R-ISC");
    expect(await reglasEn(c.get("2")!.id)).toContain("R-ICB");

    // Re-evaluación con la marca cambiada (hay evaluación nueva) y archivo del periodo, con el mismo logger espía.
    await cambiarMarca(admin, RUC_ISC, { isc: false, icbper: true });
    const r = await reevaluar(m, espia.logger);
    expect(r.cambiadas).toBeGreaterThanOrEqual(1);
    const { logger } = espia;
    const previo = await previoDe(admin, m, "compras");
    const p: ParametrosGenerar = { periodo: PERIODO, libro: "compras", estadoVisto: "abierto", huella: previo.huella };
    const idArchivo = await encolarGenerar(admin, backend, redis, prefijo, m, p);
    const archivo = (await generarArchivo({ db: dbWorker, storage: new AlmacenEspia(), registro: REGISTRO_PROVISIONAL, logger: logger as never })(
      ctxDe(m, idArchivo, p),
    )) as ResultadoGenerarArchivo;

    const resultados = volcado([r, archivo]);
    const logs = volcado(espia.llamadas);
    const jobs = await e.volcarJobs();
    for (const canario of canarios) {
      for (const [donde, texto] of [["logs", logs], ["jobs", jobs], ["resultados", resultados]] as const) {
        expect(texto, `${donde} no debe llevar «${canario}»`).not.toContain(canario);
      }
    }
    // El RUC del catálogo tampoco sale en logs ni en el resultado de la re-evaluación y del archivo
    // (el `resultado` de la descarga lista las claves de las filas recibidas: ahí el RUC es de la propuesta, no del catálogo).
    for (const ruc of [RUC_ISC, RUC_ICB]) {
      expect(logs, `logs sin el RUC ${ruc}`).not.toContain(ruc);
      expect(resultados, `resultados sin el RUC ${ruc}`).not.toContain(ruc);
    }
    expect(Object.keys(r).sort()).toEqual(["cambiadas", "detenido", "revisadas"]);
    expect(descarga.resultado, "la descarga conserva su resultado de 014").toBeDefined();
  });
});
