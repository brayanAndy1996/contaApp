/* eslint-disable @typescript-eslint/no-explicit-any -- filas de BD dinámicas en pruebas */
// Spec 059a · T5, ronda adversarial (adversario): el TXT que sale de verdad del worker, con el formato oficial, suma lo mismo que el resumen
// y la prorrata sobre las MISMAS ventas (nota de crédito, 0.00, agregada a mano, serie en minúsculas); con todas excluidas sale vacío y
// restaurar las devuelve; una descarga repetida no revive ni duplica una excluida. Cifras esperadas calculadas a mano. Solo pruebas.
import {
  bloquearPeriodoLibro,
  excluirVenta,
  leerEstadoPeriodoVentas,
  leerFilasReemplazoVentas,
  leerFilasVentas,
  leerTotalesVentasProrrata,
  restaurarVenta,
  type ContappDb,
} from "@contapp/db";
import { planificarComplemento, prepararArchivo, resumirVentas, ventaAFila } from "@contapp/domain";
import type { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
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
  ventaFactura,
  versionesDe,
  type ParametrosGenerar,
} from "../../../test/archivos.js";
import { conectarRedis, crearDbAdmin, crearDbRol, Escenario, limpiarPrefijo, nuevoPrefijo } from "../../../test/trabajos.js";
import { fila, limpiarVentas, mundoVentas, PERIODO, RUC_FIXTURE, sembrarManual, sembrarPropuesta, type FilaVenta, type MundoVentas } from "../../../test/ventas.js";
import { persistidorVentas } from "../persistidores/ventas.js";
import { ErrorArchivo, generarArchivo } from "./generar-archivo.js";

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
  await limpiarArchivos(admin, e?.estudios ?? []).catch(() => undefined);
  await limpiarVentas(admin, e?.estudios ?? []).catch(() => undefined);
  await e?.limpiar();
  await limpiarPrefijo(redis, prefijo).catch(() => undefined);
  redis?.disconnect();
  await Promise.all([backend?.close(), dbWorker?.close(), admin?.close()]);
});

const montos = (baseGravada: string, igv: string, total: string, exonerada = "0.00") => ({ baseGravada, igv, exonerada, total });

async function sembrar(filas: FilaVenta[]): Promise<{ m: MundoVentas; ids: string[] }> {
  const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
  const prop = await sembrarPropuesta(admin, m, { filas: filas.length });
  const ids: string[] = [];
  for (const f of filas) ids.push(await sembrarVentaSire(admin, m, prop, f));
  await admin.pool.query("update venta set nombre_contraparte = 'PRUEBA CLIENTE S.A.C.' where cliente_id = $1 and tipo <> '03'", [m.c.id]);
  await admin.pool.query(
    "update venta set mod_fecha = '2026-10-01', mod_tipo = '01', mod_serie = 'F001', mod_numero = '1' where cliente_id = $1 and tipo = '07'",
    [m.c.id],
  );
  return { m, ids };
}

/** Excluir o restaurar como el servicio del backend: advisory del libro, estado del periodo compartido y la fila. */
const mover = (m: MundoVentas, ventaId: string, que: "excluir" | "restaurar") =>
  backend.withTenant({ tenantId: m.T, userId: m.u }, async (tx) => {
    await bloquearPeriodoLibro(tx, m.c.id, PERIODO, "ventas");
    const { estado } = await leerEstadoPeriodoVentas(tx, m.c.id, PERIODO, { compartido: true });
    expect(estado).toBe("abierto");
    if (que === "restaurar") return expect(await restaurarVenta(tx, ventaId, m.u)).toBe(true);
    expect(await excluirVenta(tx, { clienteId: m.c.id, periodo: PERIODO, ventaId, motivo: "Emitida por error", usuarioId: m.u })).not.toBeNull();
  });

/** La huella del previo del backend: la misma lectura y composición, con el formato oficial. */
async function huella(m: MundoVentas): Promise<string> {
  const razonSocialDeclarante = (await admin.pool.query("select razon_social from cliente where id = $1", [m.c.id])).rows[0].razon_social as string;
  const f = await backend.withTenant({ tenantId: m.T, userId: m.u }, (tx) =>
    leerFilasReemplazoVentas(tx, m.c.id, PERIODO, (v) => ventaAFila({ ...v, excluida: v.exclusion !== null } as any)),
  );
  const p = prepararArchivo({
    libro: "ventas",
    cabecera: { rucDeclarante: m.c.ruc, periodo: PERIODO, libro: "ventas", razonSocialDeclarante },
    original: f.original,
    vigente: f.vigente,
    saltos: [],
    permitirProvisional: false,
  });
  expect(p.resultado.errores).toEqual([]);
  return sha256Hex(p.canon);
}

async function generar(m: MundoVentas, almacen: AlmacenEspia, h: string) {
  const p: ParametrosGenerar = { periodo: PERIODO, libro: "ventas", estadoVisto: "abierto", huella: h };
  const id = await encolarGenerar(admin, backend, redis, prefijo, m, p);
  return generarArchivo({ db: dbWorker, storage: almacen, nodeEnv: "production" })(ctxDe(m, id, p));
}
/** Las líneas de la última versión, partidas en campos (campo n = índice n - 1). */
async function ultimaVersion(m: MundoVentas, almacen: AlmacenEspia) {
  const v = (await versionesDe(admin, m.c.id, { libro: "ventas" })).at(-1)!;
  return { v, lineas: lineasDeTxt(leerZipUnico(await almacen.leer(v.ruta)).contenido).map((l) => l.split("|")) };
}
const centimos = (s: string): bigint => BigInt(s.replace(".", ""));
/** Suma de unos campos del RVIE: base = 15 + 16, IGV = 17 + 18, exonerada = 19, total = 26. */
const suma = (lineas: string[][], ...campos: number[]): bigint => lineas.reduce((s, l) => campos.reduce((x, n) => x + centimos(l[n - 1]!), s), 0n);

describe("ADV-059-9 · el archivo real contra resumen y prorrata", () => {
  it("nota de crédito, 0.00, agregada a mano y dos excluidas: 4 líneas que suman lo mismo que el resumen y la prorrata", async () => {
    const { m, ids } = await sembrar([
      ventaFactura("F001", "1", montos("1000.00", "180.00", "1180.00")),
      ventaFactura("F001", "0002", montos("0.00", "0.00", "0.00")),
      ventaFactura("F001", "3", montos("200.00", "36.00", "236.00")), // excluida
      ventaFactura("FC01", "1", { tipo: "07", ...montos("-100.00", "-18.00", "-118.00") }),
      ventaFactura("FC01", "2", { tipo: "07", ...montos("-40.00", "-7.20", "-47.20") }), // excluida
    ]);
    const manual = await sembrarManual(admin, m, fila("B009", "1", montos("0.00", "0.00", "300.00", "300.00")) as any);
    expect(manual).toBeTruthy();
    await mover(m, ids[2]!, "excluir");
    await mover(m, ids[4]!, "excluir");
    const almacen = new AlmacenEspia();
    await generar(m, almacen, await huella(m));

    const { v, lineas } = await ultimaVersion(m, almacen);
    expect(lineas.map((l) => `${l[6]} ${l[7]}-${Number(l[8])}`).sort()).toEqual(["01 F001-1", "01 F001-2", "03 B009-1", "07 FC01-1"]);
    expect(v).toMatchObject({ lineas: 4, excluidas: 2, agregadas: 1, impacto_total: "-28.80" }); // -36.00 + 7.20
    expect([suma(lineas, 15, 16), suma(lineas, 17, 18), suma(lineas, 19), suma(lineas, 26)]).toEqual([90000n, 16200n, 30000n, 136200n]);

    const { filas, totales } = await backend.withTenant({ tenantId: m.T, userId: m.u }, async (tx) => ({
      filas: await leerFilasVentas(tx, m.c.id, PERIODO),
      totales: await leerTotalesVentasProrrata(tx, m.c.id, [PERIODO]),
    }));
    expect(resumirVentas(filas.filter((f) => f.exclusion === null)).total).toMatchObject({
      cantidad: 4,
      baseGravada: "900.00",
      igv: "162.00",
      exonerada: "300.00",
      total: "1362.00",
    });
    expect(totales[0]).toMatchObject({ cargado: true, pen: { baseGravada: "900.00", igv: "162.00", exonerada: "300.00", inafecta: "0.00" }, usd: [] });
  });

  it("todas excluidas: TXT de 0 líneas; reabrir y restaurar una da otra versión con esa línea; una exclusión después del previo no genera", async () => {
    const { m, ids } = await sembrar([ventaFactura("F001", "1"), ventaFactura("F001", "2")]);
    const almacen = new AlmacenEspia();
    const viejo = await huella(m);
    for (const id of ids) await mover(m, id, "excluir");
    // El trabajo que se encoló con el previo de antes: no genera y el periodo sigue abierto.
    const fallo = await generar(m, almacen, viejo).catch((err: unknown) => err);
    expect(fallo).toBeInstanceOf(ErrorArchivo);
    expect((fallo as ErrorArchivo).detalle).toBe("resumen_cambiado");
    expect((await estadoDe(admin, "ventas", m.c.id))?.estado ?? "abierto").toBe("abierto");
    expect(almacen.rutas()).toEqual([]);

    await generar(m, almacen, await huella(m));
    const vacia = await ultimaVersion(m, almacen);
    expect(vacia.v).toMatchObject({ lineas: 0, excluidas: 2, impacto_total: "-36.00" });
    expect(vacia.lineas).toEqual([]);

    await fijarEstado(admin, "ventas", m, "abierto");
    await mover(m, ids[1]!, "restaurar");
    await generar(m, almacen, await huella(m));
    const versiones = await versionesDe(admin, m.c.id, { libro: "ventas" });
    expect(versiones.map((x) => [x.lineas, x.excluidas]).sort()).toEqual([
      [0, 2],
      [1, 1],
    ]);
    const conUna = versiones.find((x) => x.lineas === 1)!;
    const [linea] = lineasDeTxt(leerZipUnico(await almacen.leer(conUna.ruta)).contenido);
    expect(linea!.split("|").slice(6, 9)).toEqual(["01", "F001", "2"]);
  });

  it("la descarga del worker vuelve a traer la excluida en minúsculas y con ceros: ni nueva ni distinta, y sigue fuera", async () => {
    const { m, ids } = await sembrar([ventaFactura("F001", "10"), ventaFactura("F001", "11")]);
    await mover(m, ids[1]!, "excluir");
    const antes = await huella(m);
    const recibidas = persistidorVentas.preparar([ventaFactura("F001", "10"), ventaFactura("f001", "00011")]);
    const plan = await dbWorker.withTenant({ tenantId: m.T }, async (tx) => {
      const existentes = await persistidorVentas.leerExistentes(tx as any, { clienteId: m.c.id, periodo: PERIODO } as any);
      return planificarComplemento(existentes as any, recibidas as any);
    });
    expect(plan).toEqual({ nuevas: [], iguales: 2, distintas: [] });
    expect(await huella(m)).toBe(antes);
  });
});
