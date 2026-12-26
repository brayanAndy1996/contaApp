/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON dinámicos en pruebas */
// Spec 043 (T12b): con el formato OFICIAL (registro de producción, sin el mock del provisional), excluir sigue siendo la salida de
// una venta del SIRE con error de su propia fila (012b D12; desde 059a, de cualquier venta del SIRE), también cuando el error es una condicional nueva de R-4 (nombre del
// cliente, documento modificado) o cuando la fila tiene varios errores. Una fila con dos errores sale dos veces en `errores` del
// previo, pero se excluye una sola vez: el segundo intento es `ya_excluida`, no `no_excluible`.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { abrirBancoCompras, PERIODO, type BancoCompras, type Estudio } from "../../../test/soporte-compras.js";
import { abrirArchivos, rutaArchivos, usdSinTc, type SoporteArchivos } from "../../../test/soporte-archivos.js";
import { base, boletas290y292, fila } from "../../../test/soporte-ventas.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

let v: BancoCompras;
let A: SoporteArchivos;
let E: Estudio;

beforeAll(async () => {
  v = await abrirBancoCompras();
  A = await abrirArchivos(v);
  E = await v.estudio();
});
afterAll(async () => {
  await A?.cerrar();
  await v?.cerrar();
});

const MOTIVO = "Se corrige en facturación";
/** Factura del SIRE con cliente con RUC pero sin nombre (R-4, C-3: FALTA_NOMBRE_CLIENTE). */
const facturaSinNombre = fila("F001", 10, { tipo: "01", tipoDocContraparte: "6", docContraparte: "20700000011" });
/** Nota de crédito sin nombre ni documento modificado (R-4, C-3 y C-4). */
const notaSinModificado = fila("F001", 1, {
  tipo: "07",
  tipoDocContraparte: "6",
  docContraparte: "20700000011",
  baseGravada: "-50.00",
  igv: "-9.00",
  total: "-59.00",
});

/** ids: 0 y 1 boletas limpias, 2 factura sin nombre, 3 USD sin TC y sin nombre, 4 NC sin documento modificado. */
async function conVentas(): Promise<{ c: { id: string }; ids: string[] }> {
  const c = await v.cliente(E, {});
  const ids = await v.sembrarVentas(E.tenantId, c.id, [...boletas290y292(), facturaSinNombre, usdSinTc("U001", 1), notaSinModificado], {
    usuarioId: E.titular.id,
  });
  return { c, ids };
}
const excluir = (c: { id: string }, ventaId: string) =>
  v.llamar(E.titular, "POST", `${base(c.id)}/${ventaId}/excluir`, { motivo: MOTIVO });
const previo = async (c: { id: string }): Promise<any> => {
  const r = await v.llamar(E.titular, "GET", `${rutaArchivos(c.id, PERIODO, "ventas")}/previo`);
  expect(r.status, r.text).toBe(200);
  return r.body;
};

describe("043 · excluir una venta del SIRE con errores del formato oficial", () => {
  it("cada fila con error de R-4 (sola o junto a otro) es excluible; el previo queda apto", async () => {
    const { c, ids } = await conVentas();
    const antes = await previo(c);
    expect(antes).toMatchObject({ apto: false });
    const porFila = new Map<string, string[]>();
    for (const e of antes.errores as any[]) {
      expect(e.excluible, `${e.filaId} ${e.codigo}`).toBe(true);
      porFila.set(e.filaId, [...(porFila.get(e.filaId) ?? []), e.codigo]);
    }
    expect([...porFila.keys()].sort()).toEqual([ids[2], ids[3], ids[4]].sort());
    expect(porFila.get(ids[2]!)).toEqual(["FALTA_NOMBRE_CLIENTE"]);
    expect([...porFila.get(ids[3]!)!].sort()).toEqual(["FALTA_NOMBRE_CLIENTE", "USD_SIN_TC"]);
    expect(porFila.get(ids[4]!)).toContain("FALTA_DOC_MODIFICADO");

    for (const id of [ids[2]!, ids[3]!, ids[4]!]) {
      const r = await excluir(c, id);
      expect(r.status, r.text).toBe(200);
      expect(r.body.exclusion).toMatchObject({ motivo: MOTIVO });
    }
    const despues = await previo(c);
    expect(despues).toMatchObject({ apto: true, errores: [] });
    expect(despues.resumen.excluidas).toBe(3);
  });

  it("una fila con dos errores se excluye una sola vez: el segundo intento es 409 ya_excluida", async () => {
    const { c, ids } = await conVentas();
    expect((await excluir(c, ids[3]!)).status).toBe(200);
    const r = await excluir(c, ids[3]!);
    expect(r.status, r.text).toBe(409);
    expect(r.body).toEqual({ codigo: "ya_excluida" });
    expect(await A.exclusiones(c.id)).toHaveLength(1);
  });

  // Cambiada por 059a (R-1, P-1 aprobada): fijaba «solo con error» (012b D12) y esperaba 409 `no_excluible`.
  it("una boleta sin error también es excluible: 200", async () => {
    const { c, ids } = await conVentas();
    const r = await excluir(c, ids[0]!);
    expect(r.status, r.text).toBe(200);
    expect(r.body.exclusion).toMatchObject({ motivo: MOTIVO });
    expect(await A.exclusiones(c.id)).toEqual([expect.objectContaining({ venta_id: ids[0], restaurada: false })]);
  });
});
