// Spec 053 · T6, ronda adversarial 1 (integración con PostgreSQL y Redis): volver a descargar la propuesta completa el documento
// modificado de una nota sobre la versión vigente (043, R-8) sin crear versión. Desde la 053 esa fecha decide las tasas (R-3): lo que
// muestra la grilla (R-MIX guardado) debe coincidir con lo que dirá la prevalidación (R-4, CA-9). Datos sintéticos de 041.
import type { ContappDb } from "@contapp/db";
import { leerTxt, mapearCompras } from "@contapp/sire-archivo";
import type { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { limpiarCompras } from "../../../test/compras.js";
import { conCelda } from "../../../test/sire-archivo.js";
import { leerFixture } from "../../../test/sire-http.js";
import { conectarRedis, crearDbAdmin, crearDbRol, Escenario, fijarConfig, limpiarPrefijo, nuevoPrefijo, restaurarConfig } from "../../../test/trabajos.js";
import { encolarDescarga, limpiarVentas, mundoVentas, PERIODO, RUC_FIXTURE, type MundoVentas } from "../../../test/ventas.js";
import { descargarPropuesta } from "./descargar-propuesta.js";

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

/** La propuesta con la nota a base -100.00 e IGV `igv`, con o sin su documento modificado (factura del 2026-10-05). */
function propuesta(igv: string, conModificado: boolean): Uint8Array {
  let b: Uint8Array = new Uint8Array(leerFixture("compras-propuesta-202610.txt"));
  const lineas = Buffer.from(b).toString("utf8").replace(/^\ufeff/, "").split("\n").map((l) => l.split("|"));
  const encabezado = lineas[0]!;
  const n = lineas.findIndex((l, i) => i > 0 && l.includes("07") && l.includes("20700000096"));
  expect(n).toBeGreaterThan(0);
  // BI e IGV gravado (DG) y total: las dos primeras columnas de monto y «Total CP».
  const [bi, igvCol] = [encabezado.find((c) => /^BI Gravado DG$/i.test(c))!, encabezado.find((c) => /^IGV \/ IPM DG$/i.test(c))!];
  b = conCelda(b, n, bi, "-100.00");
  b = conCelda(b, n, igvCol, `-${igv}`);
  b = conCelda(b, n, "Total CP", `-1${igv}`);
  if (!conModificado) for (const c of COLUMNAS_MODIFICADO) b = conCelda(b, n, c, "");
  return b;
}

async function descargar(m: MundoVentas, bytes: Uint8Array): Promise<unknown> {
  const id = await encolarDescarga(backend, redis, prefijo, m, { libro: "compras" });
  await admin.pool.query(
    "update job_registro set estado = 'cancelado', motivo = 'cancelado_usuario', terminado_en = now(), actualizado_en = now() where cliente_id = $1 and estado = 'en_cola'",
    [m.c.id],
  );
  const filas = mapearCompras(leerTxt(bytes), { ruc: RUC_FIXTURE, periodo: PERIODO });
  const sireApi = { descargarPropuesta: async () => ({ libro: "compras", periodo: PERIODO, filas }) };
  return descargarPropuesta({ db: dbWorker, sireApi: sireApi as never })({
    trabajo: { id, tenantId: m.T, clienteId: m.c.id, ruc: m.c.ruc, tipo: "sire.propuesta.descargar", parametros: { periodo: PERIODO, libro: "compras" }, intentos: 0, creadoPor: m.u },
    conToken: <T>(usar: (t: string) => Promise<T>): Promise<T> => usar("token-de-prueba"),
  } as never);
}

/** Fecha del documento modificado y reglas de la última evaluación de la nota (lo que muestra la grilla). */
async function nota(m: MundoVentas): Promise<{ modificado: string | null; mix: boolean }> {
  const r = await admin.pool.query(
    `select v.mod_fecha::text as modificado,
            exists (select 1 from compra_hallazgo h where h.compra_id = c.id and h.version_n = c.version_vigente and h.regla = 'R-MIX'
                      and h.evaluacion_n = (select max(x.n) from compra_evaluacion x where x.compra_id = c.id and x.version_n = c.version_vigente)) as mix
       from compra c join compra_version v on v.compra_id = c.id and v.n = c.version_vigente
      where c.cliente_id = $1 and c.clave = $2`,
    [m.c.id, NOTA],
  );
  return r.rows[0] as { modificado: string | null; mix: boolean };
}

describe("nota de 2026 con IGV a 10 % sobre una factura de 2026-10-05 (allí solo valen 18 % y 10.5 %)", () => {
  it("control: si el documento modificado viene en la primera descarga, la nota tiene R-MIX; sin él, no (P-3)", async () => {
    const con = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    await descargar(con, propuesta("10.00", true));
    expect(await nota(con)).toEqual({ modificado: "2026-10-05", mix: true });

    const sin = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    await descargar(sin, propuesta("10.00", false));
    expect(await nota(sin)).toEqual({ modificado: null, mix: false });
  });

  it("H-053-2: si llega en la segunda descarga, la nota también queda con R-MIX", async () => {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    await descargar(m, propuesta("10.00", false));
    const r = await descargar(m, propuesta("10.00", true));
    expect(r).toMatchObject({ nuevas: 0, distintas: 0 });
    expect(await nota(m)).toEqual({ modificado: "2026-10-05", mix: true });
  });
});
