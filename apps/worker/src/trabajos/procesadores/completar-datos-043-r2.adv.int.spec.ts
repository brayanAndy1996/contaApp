/* eslint-disable @typescript-eslint/no-explicit-any -- filas de BD y contextos de trabajo dinámicos en pruebas */
// Spec 043 · T7 ronda 2 (adversario): re-descarga (R-8) con claves repetidas en la misma propuesta. Datos sintéticos de los fixtures de
// 041 (R-7). Una prueba que falla señala un defecto; las que pasan caracterizan un límite.
import type { ContappDb } from "@contapp/db";
import { leerTxt, mapearVentas } from "@contapp/sire-archivo";
import type { Redis } from "ioredis";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { conCelda, sinColumna } from "../../../test/sire-archivo.js";
import { leerFixture } from "../../../test/sire-http.js";
import { conectarRedis, crearDbAdmin, crearDbRol, Escenario, fijarConfig, limpiarPrefijo, nuevoPrefijo, restaurarConfig } from "../../../test/trabajos.js";
import { encolarDescarga, limpiarVentas, mundoVentas, PERIODO, RUC_FIXTURE, type MundoVentas } from "../../../test/ventas.js";
import { descargarPropuesta } from "./descargar-propuesta.js";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

const VENTAS = new Uint8Array(leerFixture("ventas-propuesta-202610.txt"));
const NOMBRE_COL = "Apellidos Nombres/ Razón Social";

/** Repite la fila `n` (desde 1) al final del TXT, tal cual. */
function repetirFila(bytes: Uint8Array, n: number): Uint8Array {
  const t = Buffer.from(bytes).toString("utf8");
  const lineas = t.split("\n");
  const fin = lineas[lineas.length - 1] === "" ? lineas.pop() : undefined;
  lineas.push(lineas[n]!);
  return new Uint8Array(Buffer.from(lineas.join("\n") + (fin === undefined ? "" : "\n"), "utf8"));
}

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
  await limpiarVentas(admin, e?.estudios ?? []).catch(() => undefined);
  await e?.limpiar();
  for (const x of prefijos) await limpiarPrefijo(redis, x).catch(() => undefined);
  redis?.disconnect();
  await Promise.all([dbWorker?.close(), backend?.close(), admin?.close()]);
});

const ctx = (m: MundoVentas, id: string) =>
  ({
    trabajo: { id, tenantId: m.T, clienteId: m.c.id, ruc: m.c.ruc, tipo: "sire.propuesta.descargar", parametros: { periodo: PERIODO, libro: "ventas" }, intentos: 0, creadoPor: m.u },
    conToken: <T>(usar: (t: string) => Promise<T>): Promise<T> => usar("token-de-prueba"),
  }) as never;

async function descargar(m: MundoVentas, bytes: Uint8Array): Promise<any> {
  const id = await encolarDescarga(backend, redis, prefijo, m, { libro: "ventas" });
  await admin.pool
    .query("update job_registro set estado = 'cancelado', motivo = 'cancelado_usuario', terminado_en = now(), actualizado_en = now() where cliente_id = $1 and estado = 'en_cola'", [m.c.id])
    .catch(() => undefined);
  const filas = mapearVentas(leerTxt(bytes), { ruc: RUC_FIXTURE, periodo: PERIODO });
  const sireApi = { descargarPropuesta: async () => ({ libro: "ventas", periodo: PERIODO, filas }) };
  return descargarPropuesta({ db: dbWorker, sireApi: sireApi as never })(ctx(m, id));
}
const nombreDe = async (m: MundoVentas, clave: string): Promise<unknown> =>
  (await admin.pool.query("select nombre_contraparte from venta where cliente_id = $1 and clave = $2", [m.c.id, clave])).rows[0]?.nombre_contraparte;

describe("R-8 · claves repetidas en la propuesta al volver a descargar", () => {
  it("la primera aparición sin nombre y la segunda con nombre (montos iguales): el nombre se completa", async () => {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    await descargar(m, sinColumna(VENTAS, NOMBRE_COL));
    expect(await nombreDe(m, "01|F001|10")).toBeNull();
    // Fila 1 repetida al final; la primera copia queda sin nombre, la repetida conserva el del fixture.
    const conRepetida = conCelda(repetirFila(VENTAS, 1), 1, NOMBRE_COL, "");
    const r = await descargar(m, conRepetida);
    expect(r).toMatchObject({ nuevas: 0, distintas: 0 });
    expect(await nombreDe(m, "01|F001|10")).toBe("PRUEBA PROVEEDOR GENERICO S.A.C.");
  });

  it("dos apariciones con nombres distintos: no se elige uno en silencio (queda en NULL o como diferencia)", async () => {
    const m = await mundoVentas(e, backend, { ruc: RUC_FIXTURE });
    await descargar(m, sinColumna(VENTAS, NOMBRE_COL));
    const dos = conCelda(repetirFila(VENTAS, 1), 1, NOMBRE_COL, "OTRO NOMBRE SINTETICO SAC");
    await descargar(m, dos);
    expect(await nombreDe(m, "01|F001|10")).toBeNull();
  });
});
