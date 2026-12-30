/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 072, corte 2 (B10): «corregida» cuando el original está en dólares (H-B9-1) y las rutas de versiones con una agregada cuyo total no es
// la suma (H-B9-3). Por HTTP y contra la BD real. Datos inventados.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { componentes, sembrarConNombre } from "../../../test/soporte-correccion.js";
import { abrirBancoVentas, base, fila, type BancoVentas, type Estudio, type FilaV } from "../../../test/soporte-ventas.js";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

let v: BancoVentas;
let E: Estudio;
beforeAll(async () => {
  v = await abrirBancoVentas();
  E = await v.estudio();
});
afterAll(async () => {
  await v?.cerrar();
});

type Cliente = { id: string };
const DOLARES = { baseGravada: "100.00", igv: "18.00", total: "118.00" };
const SOLES = { baseGravada: "375.00", igv: "67.50", total: "442.50" };
const EN_CERO = { baseGravada: "0.00", igv: "0.00", total: "0.00" };
const m = (x: { baseGravada: string; igv: string }) => componentes({ baseGravada: x.baseGravada, igv: x.igv });
const OTROS = m({ baseGravada: "370.00", igv: "66.60" });

const nuevo = (): Promise<Cliente> => v.cliente(E, {});
const antigua = async (c: Cliente, o: Partial<FilaV> = {}): Promise<string> =>
  (
    await sembrarConNombre(v, E.tenantId, c.id, [fila("B001", 291, { ...DOLARES, moneda: "USD", tipoCambio: "3.750", ...o })], {
      usuarioId: E.titular.id,
      origen: "manual",
    })
  )[0]!;
const post = (c: Cliente, id: string, accion: string, cuerpo: unknown) =>
  v.llamar(E.titular, "POST", `${base(c.id)}/${id}/${accion}`, cuerpo);
const versiones = async (id: string): Promise<number> =>
  Number((await v.b.sql("select count(*)::int as n from venta_version where venta_id = $1", [id]))[0].n);

/** Aplica los pasos en orden, cada uno sobre la versión que dejó el anterior, y devuelve `[corregida, puedeVolverAlOriginal]` de cada uno. */
async function pasos(c: Cliente, id: string, lista: readonly (readonly [string, object])[]): Promise<[boolean, boolean][]> {
  const senales: [boolean, boolean][] = [];
  for (const [i, [accion, cuerpo]] of lista.entries()) {
    const r = await post(c, id, accion, { versionBase: i + 1, ...cuerpo });
    expect(r.status, `${accion}: ${r.text.slice(0, 200)}`).toBe(200);
    senales.push([(r.body as any).corregida, (r.body as any).puedeVolverAlOriginal]);
  }
  return senales;
}
const CONVERTIR = ["moneda-montos", { decision: "convertir" }] as const;
const CONFIRMAR = ["moneda-montos", { decision: "ya_en_soles" }] as const;
const CERO = ["cero", {}] as const;
const ORIGINAL = ["original", {}] as const;
const corregir = (montos: object) => ["corregir", { montos }] as const;
const SI = [true, true];
const DECIDIDA = [false, true];
const COMO_LLEGO = [false, false];

describe("072 · «corregida» se mide contra lo que dejó la decisión, no contra los dólares", () => {
  it("convertida: los números de los dólares, otros montos y 0.00 la corrigen; devolverla a lo convertido, no", async () => {
    const c = await nuevo();
    const id = await antigua(c);
    expect(await pasos(c, id, [CONVERTIR, corregir(m(DOLARES)), corregir(OTROS), CERO, corregir(m(SOLES)), ORIGINAL])).toEqual([
      DECIDIDA, SI, SI, SI, DECIDIDA, COMO_LLEGO,
    ]);
  });

  it("confirmada: corregirla cuenta y devolverla a lo confirmado, no", async () => {
    const c = await nuevo();
    const id = await antigua(c);
    expect(await pasos(c, id, [CONFIRMAR, corregir(OTROS), corregir(m(DOLARES))])).toEqual([DECIDIDA, SI, DECIDIDA]);
  });

  it("una decisión deshecha no cuenta, y sin decisión (desde 0.00) escribir los mismos números es una corrección", async () => {
    const c = await nuevo();
    const id = await antigua(c);
    expect(await pasos(c, id, [CONFIRMAR, ORIGINAL, CERO, corregir(m(DOLARES))])).toEqual([DECIDIDA, COMO_LLEGO, SI, SI]);
  });

  it("agregada en dólares en 0.00: no había nada en dólares; corregida solo mientras no vuelve a 0.00", async () => {
    const c = await nuevo();
    const id = await antigua(c, EN_CERO);
    expect(await pasos(c, id, [corregir(OTROS), CERO])).toEqual([SI, DECIDIDA]);
  });
});

describe("072 · agregada en dólares cuyo total no es la suma", () => {
  it("«Ya están en soles»: 400 solicitud_invalida y nada escrito; la versión vieja y la ya decidida siguen siendo 409", async () => {
    const c = await nuevo();
    const id = await antigua(c, { total: "118.01" });
    const r = await post(c, id, "moneda-montos", { versionBase: 1, decision: "ya_en_soles" });
    expect([r.status, r.body]).toEqual([400, { codigo: "solicitud_invalida" }]);
    expect(await versiones(id)).toBe(0);
    const vieja = await post(c, id, "moneda-montos", { versionBase: 2, decision: "ya_en_soles" });
    expect([vieja.status, vieja.body]).toEqual([409, { codigo: "version_obsoleta" }]);
    expect(await pasos(c, id, [CONVERTIR])).toEqual([DECIDIDA]);
    const otra = await post(c, id, "moneda-montos", { versionBase: 2, decision: "ya_en_soles" });
    expect([otra.status, otra.body]).toEqual([409, { codigo: "montos_ya_confirmados" }]);
  });

  it("0.00, volver al original (con su total de siempre) y corregir: ninguna da 500", async () => {
    const c = await nuevo();
    const id = await antigua(c, { total: "118.01" });
    const directa = await post(c, id, "corregir", { versionBase: 1, montos: OTROS });
    expect([directa.status, directa.body]).toEqual([409, { codigo: "montos_sin_confirmar" }]);
    expect(await pasos(c, id, [CERO, ORIGINAL])).toEqual([SI, COMO_LLEGO]);
    const r = await v.llamar(E.titular, "GET", `${base(c.id)}?tamano=todas`);
    expect((r.body as any).filas[0]).toMatchObject({ ...DOLARES, total: "118.01", cuadra: false, estadoMontos: "por_confirmar" });
    const repetida = await post(c, id, "original", { versionBase: 3 });
    expect([repetida.status, repetida.body]).toEqual([400, { codigo: "sin_cambios" }]);
    expect(await versiones(id)).toBe(2);
  });
});
