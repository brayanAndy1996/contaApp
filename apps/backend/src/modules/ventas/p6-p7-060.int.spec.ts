/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON dinámicos en pruebas */
// Spec 060a · T24 (rojo): P-6 y P-7 por HTTP. Corregir (vista, guardado y `igvNoCuadra` de la grilla) decide igual que la prevalidación:
// en una nota de crédito de un periodo anterior se valida la suma del IGV; en lo demás, cada parte. Un descuento de base sin descuento
// de IGV avisa (`descuento_sin_igv` / `DESCUENTO_SIN_IGV`) y no bloquea. Datos inventados.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { completarDatos, DOCE, filasCA1, trece, type Componente, type Trece } from "../../../test/soporte-060.js";
import { rutaArchivos } from "../../../test/soporte-archivos.js";
import { abrirBancoCompras, type Actor, type BancoCompras, type Estudio } from "../../../test/soporte-compras.js";
import { base, type FilaV } from "../../../test/soporte-ventas.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

let v: BancoCompras;
let E: Estudio;
let contador: Actor;

beforeAll(async () => {
  v = await abrirBancoCompras();
  E = await v.estudio();
  contador = await v.b.c.p.b.miembro(E.tenantId, "contador");
});
afterAll(async () => {
  await v?.cerrar();
});

type Cliente = { id: string; ruc: string };

/** Una venta del SIRE sola en un cliente nuevo; si es nota, modifica un comprobante de `modFecha`. */
async function con(f: FilaV, modFecha = "2026-09-15"): Promise<{ c: Cliente; id: string }> {
  const c = await v.cliente(E, { responsable: contador.id });
  const [id] = await v.sembrarVentas(E.tenantId, c.id, [f], { usuarioId: E.titular.id });
  await completarDatos(v, c.id, { modFecha });
  return { c, id: id! };
}
const componentes = (o: Partial<Trece>): Record<Componente, string> => {
  const t = trece(o) as Record<string, string>;
  return Object.fromEntries(DOCE.map((k) => [k, t[k]])) as Record<Componente, string>;
};
async function post(c: Cliente, resto: string, cuerpo: unknown): Promise<any> {
  const r = await v.llamar(contador, "POST", `${base(c.id)}${resto}`, cuerpo);
  expect(r.status, r.text).toBe(200);
  return r.body;
}
async function get(url: string): Promise<any> {
  const r = await v.llamar(contador, "GET", url);
  expect(r.status, r.text).toBe(200);
  return r.body;
}
const previo = (c: Cliente): Promise<any> => get(`${rutaArchivos(c.id, "202610", "ventas")}/previo`);

/** Corrige la venta y devuelve lo que dicen la vista previa, el guardado, la grilla y la prevalidación del archivo. */
async function corregida(c: Cliente, id: string, montos: Partial<Trece>) {
  const cuerpo = componentes(montos);
  const vista = await post(c, `/${id}/corregir/vista`, { montos: cuerpo });
  const guardada = await post(c, `/${id}/corregir`, { versionBase: 1, montos: cuerpo });
  const grilla = await get(base(c.id));
  const p = await previo(c);
  return {
    bloqueos: (vista.bloqueos as any[]).map((b) => `${b.codigo}:${b.campo}`).sort(),
    avisos: vista.avisos as string[],
    guardada: guardada.igvNoCuadra === true,
    grilla: grilla.filas[0].igvNoCuadra === true,
    previo: (p.errores as any[]).map((e) => `${e.codigo}:${e.campo}`).sort(),
    avisosPrevio: (p.avisos as any[]).map((a) => a.codigo as string),
  };
}
const cuadra = { bloqueos: [], guardada: false, grilla: false, previo: [] };
const noCuadra = (...e: string[]) => ({ bloqueos: e, guardada: true, grilla: true, previo: e });

describe("060 P-6 · corregir una nota de un periodo anterior decide por la suma, igual que la prevalidación", () => {
  it.each<[string, Partial<Trece>]>([
    ["en base e IGV", { baseGravada: "-200.00", igv: "-36.00" }],
    ["base a mano e IGV en el descuento", { baseGravada: "-200.00", descuentoIgv: "-36.00" }],
    ["partes que no cuadran y suma que sí", { baseGravada: "-100.00", igv: "-10.00", descuentoBase: "-100.00", descuentoIgv: "-26.00" }],
  ])("%s: sin bloqueo ni señal", async (_n, montos) => {
    const { c, id } = await con(filasCA1().nc);
    expect(await corregida(c, id, montos)).toMatchObject(cuadra);
  });

  it("cada parte cuadra (±0.01) y la suma no: bloquea y queda señalada", async () => {
    const { c, id } = await con(filasCA1().nc);
    const montos = { baseGravada: "-100.00", igv: "-18.01", descuentoBase: "-100.00", descuentoIgv: "-18.01" };
    expect(await corregida(c, id, montos)).toMatchObject(noCuadra("IGV:igv"));
  });

  it("nota del mismo periodo: por partes (guarda)", async () => {
    const { c, id } = await con(filasCA1().nc, "2026-10-01");
    const montos = { baseGravada: "-100.00", igv: "-10.00", descuentoBase: "-100.00", descuentoIgv: "-26.00" };
    expect(await corregida(c, id, montos)).toMatchObject(noCuadra("IGV:descuentoIgv", "IGV:igv"));
  });
});

describe("060 P-7 · descuento de base sin descuento de IGV: avisa y no bloquea", () => {
  const SIN_IGV = { baseGravada: "1000.00", igv: "180.00", descuentoBase: "-100.00" };

  it("factura: la vista y el previo avisan", async () => {
    const { c, id } = await con(filasCA1().f1);
    const r = await corregida(c, id, SIN_IGV);
    expect(r).toMatchObject({ ...cuadra, avisos: ["descuento_sin_igv"] });
    expect(r.avisosPrevio).toContain("DESCUENTO_SIN_IGV");
  });

  it("nota de un periodo anterior sin IGV en ninguna columna: avisa", async () => {
    const { c, id } = await con(filasCA1().nc);
    const r = await corregida(c, id, { descuentoBase: "-100.00" });
    expect(r).toMatchObject({ ...cuadra, avisos: ["descuento_sin_igv"] });
    expect(r.avisosPrevio).toContain("DESCUENTO_SIN_IGV");
  });

  it("nota de un periodo anterior con el IGV en su columna propia: la suma lo lleva, sin aviso", async () => {
    const { c, id } = await con(filasCA1().nc);
    const r = await corregida(c, id, { baseGravada: "-100.00", igv: "-36.00", descuentoBase: "-100.00" });
    expect(r).toMatchObject({ ...cuadra, avisos: [] });
    expect(r.avisosPrevio).not.toContain("DESCUENTO_SIN_IGV");
  });
});
