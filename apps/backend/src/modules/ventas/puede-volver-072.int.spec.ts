/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 072, corte 2 (B7): `puedeVolverAlOriginal` en cada ruta que devuelve una venta, por HTTP y contra la BD real, y lo que
// `ventas-usd-072.int` no fija: el código al decidir dos veces, el cliente archivado, la auditoría y la marca en la vista de corregir.
// Datos inventados.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { auditoriaCorreccion, componentes, sembrarConNombre } from "../../../test/soporte-correccion.js";
import { abrirBancoVentas, base, fila, PERIODO, type Actor, type BancoVentas, type Estudio, type FilaV } from "../../../test/soporte-ventas.js";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

let v: BancoVentas;
let E: Estudio;
let titular: Actor;
beforeAll(async () => {
  v = await abrirBancoVentas();
  E = await v.estudio();
  titular = E.titular;
});
afterAll(async () => {
  await v?.cerrar();
});

type Cliente = { id: string };
const USD = { moneda: "USD" as const, tipoCambio: "3.750" };
const DOLARES = { baseGravada: "100.00", igv: "18.00", total: "118.00" };
const SOLES = { baseGravada: "375.00", igv: "67.50", total: "442.50" };
const EN_CERO = { baseGravada: "0.00", igv: "0.00", total: "0.00" };
const OTROS = componentes({ baseGravada: "370.00", igv: "66.60" });
const ORIGINALES = componentes({ baseGravada: "375.00", igv: "67.50" });

const nuevo = (o: Record<string, unknown> = {}): Promise<Cliente> => v.cliente(E, o);
const sembrar = async (c: Cliente, f: Partial<FilaV>, origen: "sire" | "manual" = "sire"): Promise<string> =>
  (await sembrarConNombre(v, E.tenantId, c.id, [fila("B001", 291, f)], { usuarioId: titular.id, origen }))[0]!;
const post = (c: Cliente, id: string, accion: string, cuerpo: unknown) => v.llamar(titular, "POST", `${base(c.id)}/${id}/${accion}`, cuerpo);
async function bien(c: Cliente, id: string, accion: string, cuerpo: unknown): Promise<any> {
  const r = await post(c, id, accion, cuerpo);
  expect(r.status, `${accion}: ${r.text.slice(0, 200)}`).toBe(200);
  return r.body;
}
const enGrilla = async (c: Cliente, id: string): Promise<any> => {
  const r = await v.llamar(titular, "GET", `${base(c.id)}?tamano=todas`);
  expect(r.status, r.text).toBe(200);
  return r.body.filas.find((f: any) => f.id === id);
};
/** `[corregida, puedeVolverAlOriginal]` de la respuesta, que es lo mismo que dice después la grilla. */
async function senales(c: Cliente, dto: any): Promise<[boolean, boolean]> {
  const g = await enGrilla(c, dto.id);
  expect([g.corregida, g.puedeVolverAlOriginal]).toEqual([dto.corregida, dto.puedeVolverAlOriginal]);
  return [dto.corregida, dto.puedeVolverAlOriginal];
}

describe("072 · `puedeVolverAlOriginal`", () => {
  it.each(["convertir", "ya_en_soles"])("tras «%s»: no es corregida, pero se puede volver; al volver, ya no", async (decision) => {
    const c = await nuevo();
    const id = await sembrar(c, { ...DOLARES, ...USD }, "manual");
    expect(await senales(c, await enGrilla(c, id))).toEqual([false, false]);
    expect(await senales(c, await bien(c, id, "moneda-montos", { versionBase: 1, decision }))).toEqual([false, true]);
    const datos = await bien(c, id, "datos-sunat", { datosOficiales: { nombreContraparte: "PRUEBA DOS S.A.C." } });
    expect([datos.corregida, datos.puedeVolverAlOriginal]).toEqual([false, true]);
    expect(await senales(c, await bien(c, id, "original", { versionBase: 2 }))).toEqual([false, false]);
  });

  it("convertida y luego corregida o en 0.00: las dos señales", async () => {
    const c = await nuevo();
    const id = await sembrar(c, { ...DOLARES, ...USD }, "manual");
    await bien(c, id, "moneda-montos", { versionBase: 1, decision: "convertir" });
    expect(await senales(c, await bien(c, id, "corregir", { versionBase: 2, montos: OTROS }))).toEqual([true, true]);
    expect(await senales(c, await bien(c, id, "cero", { versionBase: 3 }))).toEqual([true, true]);
    const o = await bien(c, id, "original", { versionBase: 4 });
    expect(o).toMatchObject({ ...DOLARES, estadoMontos: "por_confirmar", corregida: false, puedeVolverAlOriginal: false });
  });

  it("en soles, con los montos del original no hay a qué volver: 400 sin_cambios, como antes", async () => {
    const c = await nuevo();
    const id = await sembrar(c, SOLES);
    expect(await senales(c, await bien(c, id, "corregir", { versionBase: 1, montos: OTROS }))).toEqual([true, true]);
    expect(await senales(c, await bien(c, id, "corregir", { versionBase: 2, montos: ORIGINALES }))).toEqual([false, false]);
    const r = await post(c, id, "original", { versionBase: 3 });
    expect([r.status, r.body]).toEqual([400, { codigo: "sin_cambios" }]);
  });

  it("del SIRE en dólares con los montos del original pero ya marcada: queda la marca, y se puede volver", async () => {
    const c = await nuevo();
    const id = await sembrar(c, { ...SOLES, ...USD });
    await bien(c, id, "corregir", { versionBase: 1, montos: OTROS });
    expect(await senales(c, await bien(c, id, "corregir", { versionBase: 2, montos: ORIGINALES }))).toEqual([false, true]);
    expect(await senales(c, await bien(c, id, "original", { versionBase: 3 }))).toEqual([false, false]);
  });

  it("excluir y restaurar la conservan; un alta nueva en dólares no tiene a qué volver", async () => {
    const c = await nuevo();
    const id = await sembrar(c, { ...SOLES, ...USD });
    await bien(c, id, "corregir", { versionBase: 1, montos: OTROS });
    expect(await senales(c, await bien(c, id, "excluir", { motivo: "Prueba" }))).toEqual([true, true]);
    expect(await senales(c, await bien(c, id, "restaurar", {}))).toEqual([true, true]);
    const alta = await v.llamar(titular, "POST", base(c.id), fila("B001", 292, { ...DOLARES, ...USD }));
    expect(alta.status, alta.text).toBe(201);
    expect(alta.body).toMatchObject({ ...SOLES, corregida: false, puedeVolverAlOriginal: false, estadoMontos: "en_soles" });
  });
});

describe("072 · `moneda-montos`: lo que queda en la BD y los rechazos", () => {
  it.each([["convertir", "convertir"], ["ya_en_soles", "confirmar"]])("«%s» se audita con periodo y acción, sin montos", async (decision, accion) => {
    const c = await nuevo();
    const id = await sembrar(c, { ...DOLARES, ...USD }, "manual");
    await bien(c, id, "moneda-montos", { versionBase: 1, decision });
    const filas = await auditoriaCorreccion(v.b.sql, c.id);
    expect(filas).toHaveLength(1);
    expect(filas[0].datos).toEqual({ periodo: PERIODO, accion });
  });

  it("lo que ya está en soles: 409 montos_ya_confirmados; con la versión vieja, version_obsoleta", async () => {
    const c = await nuevo();
    const id = await sembrar(c, { ...DOLARES, ...USD }, "manual");
    await bien(c, id, "moneda-montos", { versionBase: 1, decision: "convertir" });
    const otra = await post(c, id, "moneda-montos", { versionBase: 2, decision: "convertir" });
    expect([otra.status, otra.body]).toEqual([409, { codigo: "montos_ya_confirmados" }]);
    const vieja = await post(c, id, "moneda-montos", { versionBase: 1, decision: "convertir" });
    expect([vieja.status, vieja.body]).toEqual([409, { codigo: "version_obsoleta" }]);
    expect(await enGrilla(c, id)).toMatchObject({ ...SOLES, version: 2 });
  });

  it("cliente archivado: 409 cliente_archivado y nada escrito", async () => {
    const c = await nuevo({ archivado: true });
    const id = await sembrar(c, { ...DOLARES, ...USD }, "manual");
    const r = await post(c, id, "moneda-montos", { versionBase: 1, decision: "convertir" });
    expect([r.status, r.body]).toEqual([409, { codigo: "cliente_archivado" }]);
    expect(await enGrilla(c, id)).toMatchObject({ ...DOLARES, version: 1, estadoMontos: "por_confirmar" });
  });
});

describe("072 · la vista de corregir valida lo corregido en soles", () => {
  it("una agregada en dólares en 0.00 y sin marca: lo escrito no sale «por confirmar» y guardar deja el previo sin ese error", async () => {
    const c = await nuevo();
    const id = await sembrar(c, { ...EN_CERO, ...USD }, "manual");
    const montos = componentes({ baseGravada: "375.11", igv: "67.59" }); // ±0.07 a 3.750: en soles y con su tolerancia
    const vista = await bien(c, id, "corregir/vista", { montos });
    expect(vista).toMatchObject({ despues: { total: "442.70" }, bloqueos: [] });
    expect(await bien(c, id, "corregir", { versionBase: 1, montos })).toMatchObject({ total: "442.70", estadoMontos: "en_soles", cuadra: true });
  });
});
