/* eslint-disable @typescript-eslint/no-explicit-any -- filas de BD dinámicas en pruebas */
// Spec 060a · T14, ronda adversarial 2 (adversario), lado del worker: el TXT contra el resumen con las doce columnas, y dos repartos de una nota de
// periodo anterior que dan la misma línea (R-3) frente a la reutilización de la última versión del archivo. Cifras a mano. Datos inventados.
import {
  bloquearPeriodoLibro,
  corregirVenta,
  leerFilasReemplazoVentas,
  leerFilasVentas,
  leerFilaVenta,
  ponerVentaEnCero,
  volverVentaAlOriginal,
  type ContappDb,
} from "@contapp/db";
import { prepararArchivo, resumirVentas, ventaAFila } from "@contapp/domain";
import type { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  AlmacenEspia,
  ctxDe,
  encolarGenerar,
  fijarEstado,
  leerZipUnico,
  limpiarArchivos,
  lineasDeTxt,
  sembrarExclusion,
  sembrarVentaSire,
  sha256Hex,
  ventaFactura,
  versionesDe,
  type ParametrosGenerar,
} from "../../../test/archivos.js";
import { ColaEspia, ctxEnvio, EscrituraControlada, envioDe, fijarBandera, limpiarEnvios, sembrarEnvio, TIPO_ACEPTAR } from "../../../test/envios.js";
import { conectarRedis, crearDbAdmin, crearDbRol, Escenario, limpiarPrefijo, nuevoPrefijo } from "../../../test/trabajos.js";
import { limpiarVentas, mundoVentas, PERIODO, RUC_FIXTURE, sembrarPropuesta, type FilaVenta, type MundoVentas } from "../../../test/ventas.js";
import { aceptarPropuesta } from "./aceptar-propuesta.js";
import { generarArchivo } from "./generar-archivo.js";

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
  await limpiarVentas(admin, e?.estudios ?? []).catch(() => undefined);
  await e?.limpiar();
  await limpiarPrefijo(redis, prefijo).catch(() => undefined);
  redis?.disconnect();
  await Promise.all([backend?.close(), dbWorker?.close(), admin?.close()]);
});

const CERO = {
  baseGravada: "0.00", igv: "0.00", exonerada: "0.00", inafecta: "0.00", isc: "0.00", icbper: "0.00", otros: "0.00", exportacion: "0.00",
  descuentoBase: "0.00", descuentoIgv: "0.00", baseIvap: "0.00", ivap: "0.00", total: "0.00",
};
type Montos = Partial<typeof CERO>;
const leer = <T>(m: MundoVentas, fn: (tx: any) => Promise<T>): Promise<T> => backend.withTenant({ tenantId: m.T, userId: m.u }, fn);
/** Escribe la versión siguiente como el servicio del backend. */
const cambiar = (m: MundoVentas, ventaId: string, que: "cero" | "original" | Montos): Promise<void> =>
  leer(m, async (tx) => {
    await bloquearPeriodoLibro(tx, m.c.id, PERIODO, "ventas");
    const venta = (await leerFilaVenta(tx, m.c.id, PERIODO, ventaId))!;
    const d = { clienteId: m.c.id, periodo: PERIODO, ventaId, versionBase: venta.version, usuarioId: m.u };
    if (que === "cero") await ponerVentaEnCero(tx, d);
    else if (que === "original") await volverVentaAlOriginal(tx, d);
    else await corregirVenta(tx, { ...d, montos: { ...CERO, ...que } });
  });

async function sembrar(filas: FilaVenta[]): Promise<{ m: MundoVentas; ids: string[] }> {
  const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
  const prop = await sembrarPropuesta(admin, m, { filas: filas.length });
  const ids: string[] = [];
  for (const f of filas) ids.push(await sembrarVentaSire(admin, m, prop, f));
  await admin.pool.query("update venta set nombre_contraparte = 'PRUEBA CLIENTE S.A.C.' where cliente_id = $1", [m.c.id]);
  await admin.pool.query(
    "update venta set mod_fecha = '2026-09-15', mod_tipo = '01', mod_serie = 'F002', mod_numero = '5' where cliente_id = $1 and tipo = '07'",
    [m.c.id],
  );
  return { m, ids };
}
/** El previo del backend: la misma lectura y composición, con el formato oficial. */
async function previo(m: MundoVentas) {
  const razonSocialDeclarante = (await admin.pool.query("select razon_social from cliente where id = $1", [m.c.id])).rows[0].razon_social as string;
  const f = await leer(m, (tx) => leerFilasReemplazoVentas(tx, m.c.id, PERIODO, (v) => ventaAFila({ ...v, excluida: v.exclusion !== null } as any)));
  return prepararArchivo({
    libro: "ventas",
    cabecera: { rucDeclarante: m.c.ruc, periodo: PERIODO, libro: "ventas", razonSocialDeclarante },
    original: f.original,
    vigente: f.vigente,
    saltos: [],
    permitirProvisional: false,
  });
}
async function generar(m: MundoVentas, almacen: AlmacenEspia): Promise<any> {
  const p: ParametrosGenerar = { periodo: PERIODO, libro: "ventas", estadoVisto: "abierto", huella: sha256Hex((await previo(m)).canon) };
  const id = await encolarGenerar(admin, backend, redis, prefijo, m, p);
  return generarArchivo({ db: dbWorker, storage: almacen, nodeEnv: "production" })(ctxDe(m, id, p));
}
async function aceptar(m: MundoVentas, almacen: AlmacenEspia): Promise<string> {
  await fijarBandera(admin, m.T, true);
  const envioId = await sembrarEnvio(admin, m, { libro: "ventas", periodo: PERIODO, operacion: "aceptar", estado: "pendiente" });
  const deps = { db: dbWorker, storage: almacen, sireEscritura: new EscrituraControlada(), encolar: new ColaEspia().encolar };
  await aceptarPropuesta(deps)(ctxEnvio(m, envioId, TIPO_ACEPTAR));
  return (await envioDe(admin, envioId)).estado as string;
}
const centimos = (s: string): bigint => BigInt(s.replace(".", ""));

describe("060 adv 2 · el TXT y el resumen suman lo mismo en las doce columnas", () => {
  it("corregidas, excluida y nota de periodo anterior repartida: campos 14 a 26 = resumen, y cada línea cuadra", async () => {
    const { m, ids } = await sembrar([
      ventaFactura("F001", "1", { ...CERO, baseGravada: "1000.00", igv: "180.00", descuentoBase: "-200.00", descuentoIgv: "-36.00", total: "944.00" }),
      ventaFactura("F001", "2", { ...CERO, exportacion: "2000.00", total: "2000.00" }),
      ventaFactura("F001", "3", { ...CERO, baseIvap: "500.00", ivap: "20.00", total: "520.00" }),
      ventaFactura("F001", "4", { ...CERO, exonerada: "30.00", inafecta: "7.00", isc: "3.00", icbper: "0.50", otros: "2.00", total: "42.50" }),
      ventaFactura("FC01", "1", { ...CERO, tipo: "07", descuentoBase: "-100.00", descuentoIgv: "-18.00", total: "-118.00" }),
      ventaFactura("F001", "5", { ...CERO, exportacion: "900.00", total: "900.00" }),
    ]);
    await cambiar(m, ids[1]!, { exportacion: "2500.00", total: "2500.00" });
    await cambiar(m, ids[2]!, { baseIvap: "600.00", ivap: "24.00", total: "624.00" });
    // La nota, repartida entre base y descuento: en el archivo van sumados.
    await cambiar(m, ids[4]!, { baseGravada: "-50.00", igv: "-9.00", descuentoBase: "-30.00", descuentoIgv: "-5.40", exportacion: "-10.00", total: "-104.40" });
    await sembrarExclusion(admin, m, ids[5]!, "Emitida por error");
    const almacen = new AlmacenEspia();
    await generar(m, almacen);
    const [ver] = await versionesDe(admin, m.c.id, { libro: "ventas" });
    // El descuento no compensa el IGV de otra: vigente 180 − 36 − 9 − 5.40 = 129.60; original 180 − 36 − 18 = 126.00.
    expect(ver).toMatchObject({ lineas: 5, modificadas: 3, excluidas: 1, agregadas: 0, impacto_total: "3.60" });
    const lineas = lineasDeTxt(leerZipUnico(await almacen.leer(ver!.ruta)).contenido).map((l) => l.split("|"));
    const suma = (...campos: number[]) => lineas.reduce((s, l) => campos.reduce((x, n) => x + centimos(l[n - 1]!), s), 0n);
    for (const l of lineas) {
      expect(l.slice(13, 25).reduce((s, x) => s + centimos(x), 0n), `${l[7]}-${l[8]}`).toBe(centimos(l[25]!));
    }
    expect(lineas.find((l) => l[7] === "FC01")!.slice(13, 18)).toEqual(["-10.00", "0.00", "-80.00", "0.00", "-14.40"]);
    const vigentes = await leer(m, (tx) => leerFilasVentas(tx, m.c.id, PERIODO));
    const t = resumirVentas(vigentes.filter((f) => f.exclusion === null)).total;
    expect([suma(14), suma(15, 16), suma(17, 18), suma(19), suma(20), suma(21), suma(22), suma(23), suma(24), suma(25), suma(26)]).toEqual([
      centimos(t.exportacion), centimos(t.baseGravada) + centimos(t.descuentoBase), centimos(t.igv) + centimos(t.descuentoIgv), centimos(t.exonerada),
      centimos(t.inafecta), centimos(t.isc), centimos(t.baseIvap), centimos(t.ivap), centimos(t.icbper), centimos(t.otros), centimos(t.total),
    ]);
    expect([t.exportacion, t.total]).toEqual(["2490.00", "4006.10"]);
  });
});

describe("060 adv 2 · dos repartos de la misma nota dan el mismo TXT (R-3)", () => {
  const NOTA = { ...CERO, tipo: "07", descuentoBase: "-100.00", descuentoIgv: "-18.00", total: "-118.00" };
  const EN_BASE = { baseGravada: "-100.00", igv: "-18.00", total: "-118.00" };

  // `descargada` va en descuentos; la línea del TXT es la misma con la nota en base. Sea cual sea la cuenta que valga, el previo, la versión
  // vigente y «Aceptar propuesta» (solo con 0 cambios, 032 CA-9) tienen que decir lo mismo.
  it.each([
    ["corregida, generada, reabierta y devuelta al original", [EN_BASE, "original"]],
    ["generada como vino, reabierta y corregida", [null, EN_BASE]],
  ] as const)("%s: el previo, la versión vigente y «Aceptar propuesta» coinciden en si hay cambios", async (_n, [antes, despues]) => {
    const { m, ids } = await sembrar([ventaFactura("FC01", "1", NOTA), ventaFactura("F001", "1")]);
    const almacen = new AlmacenEspia();
    if (antes !== null) await cambiar(m, ids[0]!, antes);
    await generar(m, almacen);
    await fijarEstado(admin, "ventas", m, "abierto");
    await cambiar(m, ids[0]!, despues);
    const delPrevio = (await previo(m)).resumen.modificadas;
    await generar(m, almacen);
    const version = (await versionesDe(admin, m.c.id)).at(-1)!.modificadas;
    expect({ version, aceptar: await aceptar(m, almacen) }).toEqual({ version: delPrevio, aceptar: delPrevio === 0 ? "en_proceso" : "cancelado" });
  });
});
