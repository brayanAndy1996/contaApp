// Spec 072 · T13 (H-072-4 y H-072-5): con qué versión de una agregada en dólares compara la descarga repetida. Datos sintéticos.
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { abrirAdmin, exportado } from "./auth-soporte";
import { PERIODO, type OpcionesCompra, type OpcionesVersion } from "./compras-soporte";
import { EscenarioXml } from "./compras-xml-soporte";
import type { ContappDb, Tx } from "./soporte";
import { crearDb } from "./trabajos-soporte";

const leerExistentesCompras = (tx: Tx, c: string, p: string) =>
  exportado<(tx: Tx, c: string, p: string) => Promise<{ campos: Record<string, string> }[]>>("leerExistentesCompras")(tx, c, p);

let admin: Pool;
let ec: EscenarioXml;
let worker: ContappDb;
let X: string;
beforeAll(async () => {
  admin = abrirAdmin(4);
  ec = new EscenarioXml(admin);
  X = (await ec.estudio()).id;
  worker = crearDb("contapp_worker", 2);
});
afterAll(async () => {
  await ec?.limpiar();
  await worker?.close().catch(() => undefined);
  await admin?.end();
});

const DOLARES = { biDg: "100.00", igvDg: "18.00" };
const SOLES = { biDg: "375.00", igvDg: "67.50" };
const EDITADA = { biDg: "380.00", igvDg: "68.40" };
const CONVERTIR: OpcionesVersion = { accion: "convertir_soles", montos: SOLES, monedaMontos: "PEN" };
const CONFIRMAR: OpcionesVersion = { accion: "confirmar_soles", montos: DOLARES, monedaMontos: "PEN" };
const DESHACER: OpcionesVersion = { accion: "deshacer", montos: DOLARES, monedaMontos: null };

describe("H-072-4 y H-072-5 · leerExistentesCompras con una agregada en dólares anterior a la 072", () => {
  it.each([
    ["sin convertir: la versión 1", {}, [], "118.00"],
    ["convertida: esa conversión", {}, [CONVERTIR], "442.50"],
    ["convertida y luego editada: la conversión, no la edición (D-18)", {}, [CONVERTIR, { accion: "editar", montos: EDITADA, monedaMontos: "PEN" }], "442.50"],
    ["con la conversión deshecha: otra vez la versión 1", {}, [CONVERTIR, DESHACER], "118.00"],
    ["convertida, deshecha y dada por soles: la última decisión", {}, [CONVERTIR, DESHACER, { accion: "confirmar_soles", montos: DOLARES, monedaMontos: "PEN" }], "118.00"],
    ["deshecha y rehecha: la conversión", {}, [CONVERTIR, DESHACER, { accion: "rehacer", montos: SOLES, monedaMontos: "PEN" }], "442.50"],
    ["convertida, deshecha, confirmada por otra persona, deshecha y rehecha la primera: la conversión (H-072-5)", {}, [CONVERTIR, DESHACER, CONFIRMAR, DESHACER, { accion: "rehacer", montos: SOLES, monedaMontos: "PEN" }], "442.50"],
    ["confirmada, deshecha, convertida por otra persona, deshecha y rehecha la primera, y luego editada: la confirmación (H-072-5)", {}, [CONFIRMAR, DESHACER, CONVERTIR, DESHACER, { accion: "rehacer", montos: DOLARES, monedaMontos: "PEN" }, { accion: "editar", montos: EDITADA, monedaMontos: "PEN" }], "118.00"],
    ["fila del SIRE editada y confirmada en soles: sigue la versión 1", { origen: "sire", montos: SOLES }, [{ accion: "editar", montos: EDITADA }, { accion: "confirmar_soles", montos: EDITADA, monedaMontos: "PEN" }], "442.50"],
  ] as [string, Partial<OpcionesCompra>, OpcionesVersion[], string][])("%s", async (_n, o, versiones, total) => {
    const c = await ec.cliente(X);
    const k = await ec.compra(X, c, { moneda: "USD", tipoCambio: "3.750", origen: "agregada", montos: DOLARES, ...o });
    for (const [i, v] of versiones.entries()) await ec.version(X, k.id, i + 2, v);
    const r = await worker.withTenant({ tenantId: X }, (tx) => leerExistentesCompras(tx, c.id, PERIODO));
    expect(r.map((e) => e.campos.total)).toEqual([total]);
  });
});
