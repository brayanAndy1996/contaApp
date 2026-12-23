// Spec 053 · T7 (H-053-2; integración con PostgreSQL y Redis). Al completar la fecha del documento modificado de una nota, por
// descarga o por importación del archivo, la versión vigente se vuelve a evaluar: sin versión nueva, sobre lo que dejó el contador y
// solo si esa fecha llegó en ese momento. Datos sintéticos de los fixtures de 041.
import { randomUUID } from "node:crypto";
import type { ContappDb } from "@contapp/db";
import { leerTxt, mapearCompras } from "@contapp/sire-archivo";
import type { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { comprasDe, limpiarCompras, nuevaVersion, versionesDe } from "../../../test/compras.js";
import { AlmacenFalso, conCelda } from "../../../test/sire-archivo.js";
import { leerFixture } from "../../../test/sire-http.js";
import { conectarRedis, crearDbAdmin, crearDbRol, Escenario, fijarConfig, limpiarPrefijo, nuevoPrefijo, restaurarConfig } from "../../../test/trabajos.js";
import { encolarDescarga, limpiarVentas, mundoVentas, PERIODO, RUC_FIXTURE, type MundoVentas } from "../../../test/ventas.js";
import { descargarPropuesta } from "./descargar-propuesta.js";
import { importarPropuesta } from "./importar-propuesta.js";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

const NOTA = "07|F001|6|6|20700000096";
const COLUMNAS_MODIFICADO = ["Fecha Emisión Doc Modificado", "Tipo CP Modificado", "Serie CP Modificado", "Nro CP Modificado"];
const prefijo = nuevoPrefijo();

let admin: ContappDb;
let backend: ContappDb;
let dbWorker: ContappDb;
let redis: Redis;
let e: Escenario;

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
  await limpiarPrefijo(redis, prefijo).catch(() => undefined);
  redis?.disconnect();
  await Promise.all([dbWorker?.close(), backend?.close(), admin?.close()]);
});

/** La propuesta con la nota a 10 % (-100.00 / -10.00), con o sin su documento modificado (factura del 2026-10-05). */
function propuesta(conModificado: boolean): Uint8Array {
  let b: Uint8Array = new Uint8Array(leerFixture("compras-propuesta-202610.txt"));
  const lineas = Buffer.from(b).toString("utf8").replace(/^\ufeff/, "").split("\n").map((l) => l.split("|"));
  const n = lineas.findIndex((l, i) => i > 0 && l.includes("07") && l.includes("20700000096"));
  expect(n).toBeGreaterThan(0);
  const columna = (re: RegExp) => lineas[0]!.find((c) => re.test(c))!;
  b = conCelda(b, n, columna(/^BI Gravado DG$/i), "-100.00");
  b = conCelda(b, n, columna(/^IGV \/ IPM DG$/i), "-10.00");
  b = conCelda(b, n, "Total CP", "-110.00");
  if (!conModificado) for (const c of COLUMNAS_MODIFICADO) b = conCelda(b, n, c, "");
  return b;
}

async function trabajo(m: MundoVentas, tipo: string, parametros: Record<string, unknown>) {
  const id = await encolarDescarga(backend, redis, prefijo, m, { libro: "compras" });
  await admin.pool.query(
    "update job_registro set estado = 'cancelado', motivo = 'cancelado_usuario', terminado_en = now(), actualizado_en = now() where cliente_id = $1 and estado = 'en_cola'",
    [m.c.id],
  );
  return {
    trabajo: { id, tenantId: m.T, clienteId: m.c.id, ruc: m.c.ruc, tipo, parametros: { periodo: PERIODO, libro: "compras", ...parametros }, intentos: 0, creadoPor: m.u },
    conToken: <T>(usar: (t: string) => Promise<T>): Promise<T> => usar("token-de-prueba"),
  } as never;
}
async function descargar(m: MundoVentas, bytes: Uint8Array): Promise<unknown> {
  const filas = mapearCompras(leerTxt(bytes), { ruc: RUC_FIXTURE, periodo: PERIODO });
  const sireApi = { descargarPropuesta: async () => ({ libro: "compras", periodo: PERIODO, filas }) };
  return descargarPropuesta({ db: dbWorker, sireApi: sireApi as never })(await trabajo(m, "sire.propuesta.descargar", {}));
}
async function importar(m: MundoVentas, bytes: Uint8Array): Promise<unknown> {
  const almacen = new AlmacenFalso();
  const objeto = `importaciones/${m.T}/${m.c.id}/${randomUUID()}`;
  await almacen.guardar(objeto, bytes);
  return importarPropuesta({ db: dbWorker, storage: almacen })(await trabajo(m, "sire.propuesta.importar", { objeto }));
}

const idNota = async (m: MundoVentas): Promise<string> => (await comprasDe(admin, m.c.id)).find((c) => c.clave === NOTA)!.id;

/** Evaluaciones de todas las compras del cliente: `clave#version` → cuántas. */
async function evaluaciones(m: MundoVentas): Promise<Record<string, number>> {
  const r = await admin.pool.query(
    `select c.clave || '#' || x.version_n as k, count(*)::int as n from compra_evaluacion x join compra c on c.id = x.compra_id
      where c.cliente_id = $1 group by 1`,
    [m.c.id],
  );
  return Object.fromEntries((r.rows as { k: string; n: number }[]).map((x) => [x.k, x.n]));
}
/** ¿La última evaluación de la versión vigente de la nota tiene R-MIX? */
async function conMix(id: string): Promise<boolean> {
  const r = await admin.pool.query(
    `select exists (select 1 from compra c join compra_hallazgo h on h.compra_id = c.id and h.version_n = c.version_vigente
        where c.id = $1 and h.regla = 'R-MIX' and h.evaluacion_n =
          (select max(x.n) from compra_evaluacion x where x.compra_id = c.id and x.version_n = c.version_vigente)) as mix`,
    [id],
  );
  return r.rows[0].mix as boolean;
}

describe("H-053-2 · la fecha del documento modificado llega en la segunda carga", () => {
  it.each([
    ["descarga", descargar],
    ["importación del archivo", importar],
  ])("%s: solo la nota gana una evaluación con R-MIX, sin versión nueva; repetirla no agrega otra", async (_nombre, cargar) => {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    await cargar(m, propuesta(false));
    const id = await idNota(m);
    const [versiones, antes] = [await versionesDe(admin, id), await evaluaciones(m)];
    expect(await conMix(id)).toBe(false);

    await cargar(m, propuesta(true));
    expect(await conMix(id)).toBe(true);
    expect(await versionesDe(admin, id)).toEqual(versiones);
    const despues = await evaluaciones(m);
    expect(despues).toEqual({ ...antes, [`${NOTA}#1`]: antes[`${NOTA}#1`]! + 1 });

    await cargar(m, propuesta(true));
    expect(await evaluaciones(m)).toEqual(despues);
  });

  it("con la nota corregida por el contador se evalúa su versión y sus montos no cambian", async () => {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    await descargar(m, propuesta(false));
    const id = await idNota(m);
    // Corrige el IGV a 10.5 %, que vale el 2026-10-05: la nota no debe ganar el R-MIX de los montos originales.
    await nuevaVersion(admin, m, id, { montos: { igvDg: "-10.50", total: "-110.50" } });
    const versiones = await versionesDe(admin, id);

    const r = await descargar(m, propuesta(true));
    expect(r).toMatchObject({ nuevas: 0, distintas: 0 });
    expect(await versionesDe(admin, id)).toEqual(versiones);
    expect(await conMix(id)).toBe(false);
    const fecha = await admin.pool.query("select mod_fecha::text as f from compra_version where compra_id = $1 and n = 2", [id]);
    expect(fecha.rows[0].f).toBe("2026-10-05");
  });
});
