/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 072 · corte 2 (A1, rojo): CA-15 y CA-16 por HTTP. Con el XML en dólares subido sobre una fila en soles de un comprobante en
// dólares, la lupa compara en soles y la sugerencia que sale del XML se guarda convertida: se lee igual, pide confirmación, no
// entra en lote y, al aceptarla, la fila queda en soles. Datos sintéticos; cifras inventadas.
import { detalleLupaSchema } from "@contapp/shared";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  abrirBancoCompras,
  base,
  type Actor,
  type BancoCompras,
  type Estudio,
  type OpcionesCompra,
} from "../../../test/soporte-compras.js";
import { bytes, cambiar, pedirXml, prepararStorage, xmlDe, type StoragePrueba } from "../../../test/soporte-xml.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

let st: StoragePrueba;
let v: BancoCompras;
let E: Estudio;
let contador: Actor;

beforeAll(async () => {
  st = prepararStorage();
  v = await abrirBancoCompras();
  E = await v.estudio();
  contador = await v.b.c.p.b.miembro(E.tenantId, "contador");
});
afterAll(async () => {
  await v?.cerrar();
  st?.restaurar();
});

type Cliente = { id: string; ruc: string };
const nuevoCliente = () => v.cliente(E, { responsable: contador.id });
const post = (c: Cliente, ruta: string, cuerpo?: unknown) => v.llamar(contador, "POST", `${base(c.id)}${ruta}`, cuerpo);
const sembrar = (c: Cliente, numero: string, doc: string, o: Partial<OpcionesCompra>): Promise<string> =>
  v.sembrarCompra(E.tenantId, c.id, { serie: "F001", numero, doc, usuarioId: E.titular.id, moneda: "USD", tipoCambio: "3.750", ...o });

const enUsd = (xml: string) =>
  cambiar(cambiar(xml, 'currencyID="PEN"', 'currencyID="USD"'), ">PEN</cbc:DocumentCurrencyCode>", ">USD</cbc:DocumentCurrencyCode>");
const subir = async (c: Cliente, id: string, xml: string): Promise<void> => {
  const r = await pedirXml(v, contador, "POST", `${base(c.id)}/${id}/xml`, bytes(xml));
  expect(r.status, r.texto).toBe(200);
};
const fila = async (c: Cliente, id: string): Promise<any> => {
  const r = await v.llamar(contador, "GET", base(c.id));
  expect(r.status, r.text).toBe(200);
  return (r.body.filas as any[]).find((x) => x.id === id);
};
const lupa = async (c: Cliente, id: string): Promise<any> => {
  const r = await v.llamar(contador, "GET", `${base(c.id)}/${id}/detalle`);
  expect(r.status, r.text).toBe(200);
  expect(detalleLupaSchema.safeParse(r.body).success).toBe(true);
  return r.body;
};
const versiones = async (id: string): Promise<any[]> =>
  v.b.sql(
    'select n::int as n, moneda_montos as marca, bi_dg::text as "biDg", isc::text, no_gravado::text as "noGravado", total::text from compra_version where compra_id = $1 order by n',
    [id],
  ) as Promise<any[]>;
const aceptar = (c: Cliente, id: string, regla: string, confirmar: boolean) =>
  post(c, `/${id}/sugerencias/aceptar`, { versionBase: 1, regla, confirmar });
const masiva = (c: Cliente, id: string, regla: string) => post(c, "/masivas/aceptar", { items: [{ compraId: id, versionBase: 1 }], regla });

/** No entra en lote y sin confirmar no se escribe. */
async function soloConConfirmacion(c: Cliente, id: string, regla: string): Promise<void> {
  const lote = await masiva(c, id, regla);
  expect(lote.status, lote.text).toBe(200);
  expect(lote.body).toMatchObject({ aplicadas: 0, rechazadas: [{ compraId: id, codigo: "no_masiva" }] });
  const sin = await aceptar(c, id, regla, false);
  expect(sin.status, sin.text).toBe(422);
  expect(await versiones(id)).toHaveLength(1);
}

describe("CA-16 · R-ISC con el XML en dólares", () => {
  async function sanJuan() {
    const c = await nuevoCliente();
    const id = await sembrar(c, "1040", "20700000011", { montos: { biDg: "1000.00" } });
    await subir(c, id, enUsd(cambiar(xmlDe("1040", c.ruc), ">770.00<", ">50.00<")));
    return { c, id };
  }

  it("sugiere mover 187.50 (nunca 50.00), con confirmación, y la explicación dice dólares, TC y soles", async () => {
    const { c, id } = await sanJuan();
    const h = ((await fila(c, id)).hallazgos as any[]).find((x) => x.regla === "R-ISC");
    expect(h).toMatchObject({ sugerencia: { monto: "187.50" }, requiereConfirmacion: true, masiva: false });
    for (const cifra of ["50.00", "3.750", "187.50"]) expect(h.explicacion).toContain(cifra);
    const d = await lupa(c, id);
    expect(d.comparable).toBe(true);
    expect((d.comparacion as any[]).find((x) => x.columna === "isc")).toMatchObject({ sire: "0.00", xml: "187.50", xmlOriginal: "50.00", difiere: true });
  });

  it("no entra en lote ni sin confirmar; confirmada, queda 812.50 + 187.50 en soles y no «por revisar»", async () => {
    const { c, id } = await sanJuan();
    await soloConConfirmacion(c, id, "R-ISC");
    const r = await aceptar(c, id, "R-ISC", true);
    expect(r.status, r.text).toBe(200);
    expect((await versiones(id)).at(-1)).toMatchObject({ n: 2, marca: "PEN", biDg: "812.50", isc: "187.50", total: "1000.00" });
    expect(await fila(c, id)).toMatchObject({ estadoMontos: "en_soles" });
  });
});

describe("R-MIX: caso real mixta en dólares", () => {
  it("el gravado del XML convertido (33.64) se acepta confirmando, nunca en lote", async () => {
    const c = await nuevoCliente();
    const id = await sembrar(c, "2056", "20700000045", { montos: { biDg: "80.55", igvDg: "6.04" } });
    await subir(c, id, enUsd(xmlDe("2056", c.ruc)));
    const h = ((await fila(c, id)).hallazgos as any[]).find((x) => x.regla === "R-MIX");
    expect(h).toMatchObject({ sugerencia: { exacto: "33.64" }, requiereConfirmacion: true, masiva: false, dato: null });
    await soloConConfirmacion(c, id, "R-MIX");
    const r = await aceptar(c, id, "R-MIX", true);
    expect(r.status, r.text).toBe(200);
    expect((await versiones(id)).at(-1)).toMatchObject({ n: 2, biDg: "33.64", noGravado: "46.91", total: "86.59" });
  });
});

describe("CA-15 · lupa con US$ 100.03 + 18.01 y TC 3.750", () => {
  it("la fila 375.11 + 67.54 = 442.65 no difiere y muestra los dos montos", async () => {
    const c = await nuevoCliente();
    const id = await sembrar(c, "4062", "20700000061", { montos: { biDg: "375.11", igvDg: "67.54" } });
    let xml = xmlDe("4062", c.ruc);
    xml = cambiar(xml, ">0.15<", ">100.03<");
    xml = cambiar(xml, ">0.03<", ">18.01<");
    xml = cambiar(xml, ">0.18<", ">118.04<");
    await subir(c, id, xml);
    const d = await lupa(c, id);
    expect(d.comparable).toBe(true);
    expect((d.comparacion as any[]).filter((x) => x.difiere)).toEqual([]);
    expect((d.comparacion as any[]).find((x) => x.columna === "total")).toMatchObject({ sire: "442.65", xml: "442.65", xmlOriginal: "118.04" });
    expect(((await fila(c, id)).hallazgos as any[]).map((x) => x.regla)).not.toContain("R-RED");
  });
});
