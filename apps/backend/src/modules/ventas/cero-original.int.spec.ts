/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 059b · C5 (rojo): «Poner en 0.00», «Volver al original» y `GET …/versiones` (R-9, R-10, R-11; CA-8, CA-9). Contrato en
// `test/soporte-correccion.ts`. Datos inventados.
import { versionesVentaSchema } from "@contapp/shared";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { abrirArchivos, type SoporteArchivos } from "../../../test/soporte-archivos.js";
import {
  CERO,
  componentes,
  F001_10,
  F001_12,
  F001_12_CORREGIDA,
  montos8,
  rutaCero,
  rutaCorregir,
  rutaOriginal,
  rutaVersiones,
  sembrarConNombre,
  soloComponentes,
  versionesVentaBd,
  type Montos8,
} from "../../../test/soporte-correccion.js";
import { abrirBancoVentas, base, csvVentas, cuerpoVenta, fila, type Actor, type BancoVentas, type Estudio, type FilaV } from "../../../test/soporte-ventas.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

let v: BancoVentas;
let A: SoporteArchivos;
let E: Estudio;
let contador: Actor;
let asistente: Actor;
let lectura: Actor;

beforeAll(async () => {
  v = await abrirBancoVentas();
  A = await abrirArchivos(v);
  E = await v.estudio();
  const p = v.b.c.p.b;
  contador = await p.miembro(E.tenantId, "contador");
  asistente = await p.miembro(E.tenantId, "asistente");
  lectura = await p.miembro(E.tenantId, "lectura");
});
afterAll(async () => {
  await A?.cerrar();
  await v?.cerrar();
});

type Cliente = { id: string; ruc: string };
const factura = (numero: number, m: Montos8, extra: Partial<FilaV> = {}): FilaV =>
  fila("F001", numero, { tipo: "01", tipoDocContraparte: "6", docContraparte: "20700000011", ...m, ...extra });
const nuevoCliente = (): Promise<Cliente> => v.cliente(E, { responsable: contador.id, colaboradores: [asistente.id, lectura.id] });
async function con(filas: FilaV[], o: { origen?: "sire" | "manual" } = {}): Promise<{ c: Cliente; ids: string[] }> {
  const c = await nuevoCliente();
  const ids = await sembrarConNombre(v, E.tenantId, c.id, filas, { usuarioId: E.titular.id, ...o });
  return { c, ids };
}
const ok = async <T extends { status: number; text: string }>(r: Promise<T>): Promise<T> => {
  const x = await r;
  expect(x.status, x.text).toBe(200);
  return x;
};
const cero = (a: Actor, c: Cliente, id: string, versionBase = 1) => v.llamar(a, "POST", rutaCero(c.id, id), { versionBase });
const original = (a: Actor, c: Cliente, id: string, versionBase: number) => v.llamar(a, "POST", rutaOriginal(c.id, id), { versionBase });
const versiones = async (c: Cliente, id: string, a: Actor = contador): Promise<any> => {
  const r = await ok(v.llamar(a, "GET", rutaVersiones(c.id, id)));
  expect(versionesVentaSchema.safeParse(r.body).success, r.text).toBe(true);
  return r.body;
};

describe("059 CA-8 · F001-10 en 0.00 y de vuelta al original", () => {
  it("0.00 → versión 2 con los 8 montos en 0.00; volver → 1180.00 y 3 versiones; `venta` no cambia", async () => {
    const { c, ids } = await con([factura(10, F001_10)]);
    const id = ids[0]!;
    const antes = await v.ventas(c.id);

    const z = await ok(cero(contador, c, id));
    expect(z.body).toMatchObject({ id, ...CERO, version: 2, corregida: true, cuadra: true });
    expect(z.body).not.toHaveProperty("igvNoCuadra");

    const o = await ok(original(asistente, c, id, 2));
    expect(o.body).toMatchObject({ id, ...F001_10, version: 3, corregida: false, cuadra: true });
    expect(o.body).not.toHaveProperty("igvNoCuadra");
    expect(await v.ventas(c.id)).toEqual(antes);

    const h = await versiones(c, id);
    expect(h.version).toBe(3);
    expect(h.versiones.map((x: any) => [x.n, x.accion, x.montos])).toEqual([
      [1, "original", F001_10],
      [2, "cero", CERO],
      [3, "original", F001_10],
    ]);
    expect(h.versiones[0].autor, "la 1 de una venta del SIRE no tiene autor").toBeNull();
    expect(h.versiones[1].autor).toMatchObject({ id: contador.id, activo: true });
    expect(h.versiones[2].autor).toMatchObject({ id: asistente.id });
  });

  it("cadena larga corregir → 0.00 → corregir → volver: n sin huecos y vigente la última", async () => {
    const { c, ids } = await con([factura(12, F001_12)]);
    const id = ids[0]!;
    await ok(v.llamar(contador, "POST", rutaCorregir(c.id, id), { versionBase: 1, montos: soloComponentes(F001_12_CORREGIDA) }));
    await ok(cero(contador, c, id, 2));
    await ok(v.llamar(contador, "POST", rutaCorregir(c.id, id), { versionBase: 3, montos: componentes({ baseGravada: "600.00", igv: "108.00" }) }));
    const o = await ok(original(contador, c, id, 4));
    expect(o.body).toMatchObject({ ...F001_12, version: 5, corregida: false });
    expect((await versiones(c, id)).versiones.map((x: any) => x.accion)).toEqual(["original", "corregir", "cero", "corregir", "original"]);
  });

  it("volver al original es exacto aunque su total no cuadrara", async () => {
    const descuadrada = montos8("119.00", { baseGravada: "100.00", igv: "18.00" });
    const { c, ids } = await con([factura(1, descuadrada)]);
    await ok(cero(contador, c, ids[0]!));
    const o = await ok(original(contador, c, ids[0]!, 2));
    expect(o.body).toMatchObject({ ...descuadrada, cuadra: false, corregida: false, version: 3 });
  });
});

describe("059 · historial", () => {
  it("sin correcciones es solo la 1; en una agregada a mano, con quién la agregó", async () => {
    const sire = await con([factura(10, F001_10)]);
    expect(await versiones(sire.c, sire.ids[0]!)).toMatchObject({ version: 1, versiones: [{ n: 1, accion: "original", autor: null, montos: F001_10 }] });

    const c = await nuevoCliente();
    const alta = await v.llamar(asistente, "POST", base(c.id), cuerpoVenta("B001", 291));
    expect(alta.status, alta.text).toBe(201);
    expect(alta.body).toMatchObject({ version: 1, corregida: false });
    const h = await versiones(c, alta.body.id);
    expect(h.versiones).toHaveLength(1);
    expect(h.versiones[0].autor).toMatchObject({ id: asistente.id, activo: true });
  });

  it("lo ven lectura y el periodo en cualquier estado, también con la venta excluida y corregida", async () => {
    const { c, ids } = await con([factura(10, F001_10)]);
    await ok(cero(contador, c, ids[0]!));
    await A.sembrarExclusion(E.tenantId, c.id, ids[0]!, { usuarioId: contador.id });
    for (const estado of ["revisado", "generado", "enviado"] as const) {
      await A.estadoVentas(E.tenantId, c.id, "202610", estado, contador.id);
      expect((await versiones(c, ids[0]!, lectura)).version, estado).toBe(2);
    }
  });
});

describe("059 · dólares, manuales y excluidas", () => {
  it("redondeo USD (P-7): una venta en USD sí se pone en 0.00 y vuelve al original", async () => {
    const usd = montos8("118.00", { baseGravada: "100.00", igv: "18.00" });
    const { c, ids } = await con([factura(1, usd, { moneda: "USD", tipoCambio: "3.750" })]);
    const z = await ok(cero(contador, c, ids[0]!));
    expect(z.body).toMatchObject({ ...CERO, moneda: "USD", tipoCambio: "3.750", version: 2 });
    const o = await ok(original(contador, c, ids[0]!, 2));
    expect(o.body).toMatchObject({ ...usd, version: 3, corregida: false });
  });

  it("boleta 291 agregada a mano y puesta en 0.00: quitarla borra también sus versiones", async () => {
    const { c, ids } = await con([fila("B001", 291)], { origen: "manual" });
    await ok(cero(contador, c, ids[0]!));
    const r = await v.llamar(contador, "DELETE", `${base(c.id)}/${ids[0]}`);
    expect(r.status, r.text).toBe(204);
    expect(await v.ventas(c.id)).toEqual([]);
    expect(await versionesVentaBd(v.b.sql, c.id)).toEqual([]);
  });

  it("una del SIRE corregida sigue sin poder quitarse y conserva sus versiones", async () => {
    const { c, ids } = await con([factura(10, F001_10)]);
    await ok(cero(contador, c, ids[0]!));
    const r = await v.llamar(contador, "DELETE", `${base(c.id)}/${ids[0]}`);
    expect(r.status, r.text).toBe(409);
    expect(await versionesVentaBd(v.b.sql, c.id)).toHaveLength(1);
  });

  it("corregida, excluida y restaurada: vuelve con sus montos corregidos", async () => {
    const { c, ids } = await con([factura(12, F001_12)]);
    const id = ids[0]!;
    await ok(v.llamar(contador, "POST", rutaCorregir(c.id, id), { versionBase: 1, montos: soloComponentes(F001_12_CORREGIDA) }));
    const x = await ok(v.llamar(contador, "POST", `${base(c.id)}/${id}/excluir`, { motivo: "Emitida por error" }));
    expect(x.body).toMatchObject({ ...F001_12_CORREGIDA, version: 2, corregida: true });
    const r = await ok(v.llamar(contador, "POST", `${base(c.id)}/${id}/restaurar`, {}));
    expect(r.body).toMatchObject({ ...F001_12_CORREGIDA, version: 2, corregida: true, exclusion: null });
  });
});

describe("059 CA-9 · importar de nuevo tras corregir", () => {
  it("0 nuevas y 0 distintas, `venta` no cambia y la corrección sigue", async () => {
    const filas = [
      factura(10, F001_10),
      factura(11, montos8("236.00", { baseGravada: "200.00", igv: "36.00" })),
      factura(12, F001_12),
      fila("B001", 20, { tipoDocContraparte: "0", ...montos8("300.00", { exonerada: "300.00" }) }),
    ];
    const c = await nuevoCliente();
    const archivo = csvVentas(filas);
    const importar = async () => {
      const r = await v.bin(contador, "POST", `${base(c.id)}/importar/confirmar`, archivo);
      expect(r.status, r.texto).toBe(201);
      return JSON.parse(r.texto).propuesta as Record<string, number>;
    };
    expect(await importar()).toMatchObject({ filasNuevas: 4, filasDistintas: 0 });
    const lista = await ok(v.llamar(contador, "GET", `${base(c.id)}?tamano=todas`));
    const id = (numero: string) => (lista.body.filas as any[]).find((f) => f.numero === numero).id as string;
    const antes = await v.ventas(c.id);

    await ok(v.llamar(contador, "POST", rutaCorregir(c.id, id("12")), { versionBase: 1, montos: soloComponentes(F001_12_CORREGIDA) }));
    await ok(cero(contador, c, id("10")));

    expect(await importar()).toMatchObject({ filasNuevas: 0, filasIguales: 4, filasDistintas: 0 });
    expect(await v.ventas(c.id)).toEqual(antes);
    expect(await versionesVentaBd(v.b.sql, c.id)).toHaveLength(2);
    const despues = await ok(v.llamar(contador, "GET", `${base(c.id)}?tamano=todas`));
    const de = (numero: string) => (despues.body.filas as any[]).find((f) => f.numero === numero);
    expect(de("12")).toMatchObject({ ...F001_12_CORREGIDA, version: 2 });
    expect(de("10")).toMatchObject({ ...CERO, version: 2 });
  });
});
