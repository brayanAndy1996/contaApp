/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 072, corte 2 · B9 (adversarial, 1 ronda): ventas en dólares por HTTP contra la BD real. Doble conversión, marca perdida, escrituras a la
// vez, SIRE sin tipo de cambio, umbral de 700.00 y tipos de cambio extremos. Datos inventados; RUC de `fixtures/rucs-prueba.json`.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { abrirArchivos, rutaArchivos, type SoporteArchivos } from "../../../test/soporte-archivos.js";
import { componentes, sembrarConNombre } from "../../../test/soporte-correccion.js";
import {
  abrirBancoProrrata, M, montosCompra, rutaVista, VENTANA_M, type BancoProrrata, type Estudio,
} from "../../../test/soporte-prorrata.js";
import { base, fila, type FilaV } from "../../../test/soporte-ventas.js";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

let v: BancoProrrata;
let A: SoporteArchivos;
let E: Estudio;
beforeAll(async () => {
  v = await abrirBancoProrrata();
  A = await abrirArchivos(v);
  E = await v.estudio();
});
afterAll(async () => {
  await A?.cerrar();
  await v?.cerrar();
});

type Cliente = { id: string };
const USD = { moneda: "USD" as const, tipoCambio: "3.750" };
const DOLARES = { baseGravada: "100.00", igv: "18.00", total: "118.00" };
const SOLES = { baseGravada: "375.00", igv: "67.50", total: "442.50" };

const nuevo = (): Promise<Cliente> => v.cliente(E, {});
const sembrar = (c: Cliente, filas: FilaV[], origen: "sire" | "manual" = "sire"): Promise<string[]> =>
  sembrarConNombre(v, E.tenantId, c.id, filas, { usuarioId: E.titular.id, origen });
const antigua = async (c: Cliente, o: Partial<FilaV> = {}): Promise<string> =>
  (await sembrar(c, [fila("B001", 291, { ...DOLARES, ...USD, ...o })], "manual"))[0]!;
const post = (c: Cliente, resto: string, cuerpo: unknown) => v.llamar(E.titular, "POST", `${base(c.id)}${resto}`, cuerpo);
async function bien(c: Cliente, resto: string, cuerpo: unknown): Promise<any> {
  const r = await post(c, resto, cuerpo);
  expect(r.status, `${resto}: ${r.text.slice(0, 300)}`).toBe(200);
  return r.body;
}
async function leer(ruta: string): Promise<any> {
  const r = await v.llamar(E.titular, "GET", ruta);
  expect(r.status, `${ruta}: ${r.text.slice(0, 300)}`).toBe(200);
  return r.body;
}
const resumen = (c: Cliente) => leer(`${base(c.id)}/resumen`);
const previo = (c: Cliente) => leer(`${rutaArchivos(c.id, M, "ventas")}/previo`);
const generar = async (c: Cliente) =>
  v.llamar(E.titular, "POST", rutaArchivos(c.id, M, "ventas"), { estadoVisto: "abierto", huella: (await previo(c)).huella });
const erroresDe = (p: any, comprobante: string): string[] =>
  (p.errores as any[]).filter((e) => e.comprobante === comprobante).map((e) => e.codigo);
const versionesBd = (id: string): Promise<any[]> =>
  v.b.sql("select n::int as n, accion, moneda_montos, total::text as total from venta_version where venta_id = $1 order by n", [id]);
/** Once meses a mano en 0.00 y compras de M cargadas: hay coeficiente e IGV estimado. */
async function conVentana(c: Cliente): Promise<void> {
  for (const periodo of VENTANA_M.filter((p) => p !== M)) {
    await v.sembrarManual(E.tenantId, c.id, { periodo, gravadas: "0.00", exportaciones: "0.00", noGravadas: "0.00", autor: E.titular.id });
  }
  const propuestaId = await v.sembrarPropuesta(E.tenantId, c.id, { periodo: M, libro: "compras", nuevas: 1, usuarioId: E.titular.id });
  await v.sembrarCompra(E.tenantId, c.id, {
    periodo: M, serie: "F010", numero: "1", doc: "20700000096", propuestaId, usuarioId: E.titular.id, montos: montosCompra("DG", "100.00", "18.00"),
  });
}

describe("B9 · la señal «corregida» en una agregada antigua", () => {
  it("H-B9-1 · convertida y luego corregida escribiendo los dólares como soles: tiene que salir «corregida»", async () => {
    const c = await nuevo();
    const id = await antigua(c);
    expect(await bien(c, `/${id}/moneda-montos`, { versionBase: 1, decision: "convertir" })).toMatchObject({ ...SOLES, corregida: false });
    // S/ 442.50 pasan a S/ 118.00: la corrección es real, aunque los números sean los del original en dólares.
    const r = await bien(c, `/${id}/corregir`, { versionBase: 2, montos: componentes({ baseGravada: "100.00", igv: "18.00" }) });
    expect(r).toMatchObject({ ...DOLARES, estadoMontos: "en_soles", version: 3 });
    expect((await resumen(c)).total.total).toBe("118.00");
    expect(r.corregida).toBe(true);
  });
});

describe("B9 · ninguna ruta convierte dos veces ni pierde la marca", () => {
  it("por confirmar → 0.00 → original → convertir → corregir → 0.00 → original: la marca y los montos de cada paso", async () => {
    const c = await nuevo();
    const id = await antigua(c);
    expect(await bien(c, `/${id}/cero`, { versionBase: 1 })).toMatchObject({ total: "0.00", estadoMontos: "en_soles" });
    expect((await previo(c)).apto).toBe(true);
    expect(await bien(c, `/${id}/original`, { versionBase: 2 })).toMatchObject({ ...DOLARES, estadoMontos: "por_confirmar" });
    expect(erroresDe(await previo(c), "B001-291")).toEqual(["MONTOS_POR_CONFIRMAR"]);
    expect(await bien(c, `/${id}/moneda-montos`, { versionBase: 3, decision: "convertir" })).toMatchObject(SOLES);
    const otra = await post(c, `/${id}/moneda-montos`, { versionBase: 4, decision: "convertir" });
    expect([otra.status, otra.body]).toEqual([409, { codigo: "montos_ya_confirmados" }]);
    await bien(c, `/${id}/corregir`, { versionBase: 4, montos: componentes({ baseGravada: "370.00", igv: "66.60" }) });
    await bien(c, `/${id}/cero`, { versionBase: 5 });
    expect(await bien(c, `/${id}/original`, { versionBase: 6 })).toMatchObject({ ...DOLARES, estadoMontos: "por_confirmar", version: 7 });
    expect((await versionesBd(id)).map((x) => [x.accion, x.moneda_montos, x.total])).toEqual([
      ["cero", "PEN", "0.00"], ["original", null, "118.00"], ["convertir", "PEN", "442.50"], ["corregir", "PEN", "436.60"],
      ["cero", "PEN", "0.00"], ["original", null, "118.00"],
    ]);
  });

  it("convertir, confirmar, corregir, poner en 0.00 y quitar a la vez: una sola gana, nada se convierte dos veces y nunca 500", async () => {
    for (let ronda = 0; ronda < 4; ronda++) {
      const c = await nuevo();
      const id = await antigua(c);
      const r = await Promise.all([
        post(c, `/${id}/moneda-montos`, { versionBase: 1, decision: "convertir" }),
        post(c, `/${id}/moneda-montos`, { versionBase: 1, decision: "convertir" }),
        post(c, `/${id}/moneda-montos`, { versionBase: 1, decision: "ya_en_soles" }),
        post(c, `/${id}/corregir`, { versionBase: 1, montos: componentes({ baseGravada: "370.00", igv: "66.60" }) }),
        post(c, `/${id}/cero`, { versionBase: 1 }),
        ...(ronda % 2 === 0 ? [] : [v.llamar(E.titular, "DELETE", `${base(c.id)}/${id}`)]),
      ]);
      const estados = r.map((x) => x.status);
      expect(estados.every((s) => [200, 204, 404, 409].includes(s)), estados.join()).toBe(true);
      expect(estados.slice(0, 5).filter((s) => s === 200).length, estados.join()).toBeLessThanOrEqual(1);
      for (const x of await versionesBd(id)) expect([x.n, x.moneda_montos, ["442.50", "118.00", "0.00"].includes(x.total)]).toEqual([2, "PEN", true]);
    }
  });
});

describe("B9 · salidas de una antigua que no se puede confirmar", () => {
  it("H-B9-3 · con el total descuadrado: ninguna respuesta es 500 y «Convertir» o quitarla desbloquean el periodo", async () => {
    const c = await nuevo();
    const id = await antigua(c, { total: "118.01" });
    expect((await previo(c)).apto).toBe(false);
    const confirmar = await post(c, `/${id}/moneda-montos`, { versionBase: 1, decision: "ya_en_soles" });
    expect(await bien(c, `/${id}/moneda-montos`, { versionBase: 1, decision: "convertir" })).toMatchObject({ ...SOLES, cuadra: true });
    expect((await previo(c)).apto).toBe(true);
    expect(confirmar.status, confirmar.text).toBeLessThan(500);
  });

  it("sin tipo de cambio: tras «Ya están en soles» el previo sigue bloqueando por USD_SIN_TC, y quitarla lo libera", async () => {
    const c = await nuevo();
    const id = await antigua(c, { tipoCambio: undefined });
    expect(await bien(c, `/${id}/moneda-montos`, { versionBase: 1, decision: "ya_en_soles" })).toMatchObject({ estadoMontos: "en_soles" });
    expect(erroresDe(await previo(c), "B001-291")).toEqual(["USD_SIN_TC"]);
    expect((await v.llamar(E.titular, "DELETE", `${base(c.id)}/${id}`)).status).toBe(204);
    expect((await previo(c)).errores).toEqual([]);
  });
});

describe("B9 · venta del SIRE en dólares sin tipo de cambio", () => {
  it("no llega en dólares a ningún total ni archivo: avisan resumen, prorrata e IGV; no se genera, corrige ni convierte", async () => {
    const c = await nuevo();
    await conVentana(c);
    const [sinTc] = (await sembrar(c, [
      fila("B001", 1, { ...DOLARES, moneda: "USD" }),
      fila("B001", 2, { ...SOLES, ...USD }),
    ])) as [string, string];
    expect(await resumen(c)).toMatchObject({ total: { cantidad: 1, ...SOLES }, avisos: ["usd_sin_tipo_cambio"], porConfirmar: 0 });
    const vista = await leer(rutaVista(c.id, M));
    const mes = vista.ventana.find((x: any) => x.periodo === M);
    expect([mes.gravadas, mes.avisos.includes("usd_sin_tipo_cambio")]).toEqual(["375.00", true]);
    expect(vista.igvEstimado).toMatchObject({ igvVentas: "67.50", avisos: ["ventas_usd_sin_tipo_cambio"] });
    const p = await previo(c);
    expect([p.apto, erroresDe(p, "B001-1"), erroresDe(p, "B001-2")]).toEqual([false, ["USD_SIN_TC"], []]);
    expect((await generar(c)).body.codigo).toBe("prevalidacion_fallida");
    expect(await A.trabajosArchivo(c.id)).toEqual([]);
    const intentos = [
      await post(c, `/${sinTc}/moneda-montos`, { versionBase: 1, decision: "ya_en_soles" }),
      await post(c, `/${sinTc}/corregir`, { versionBase: 1, montos: componentes({ baseGravada: "1.00" }) }),
    ];
    expect(intentos.map((r) => [r.status, r.body.codigo])).toEqual([[409, "montos_ya_confirmados"], [409, "venta_sin_tipo_cambio"]]);
    // Puesta en 0.00 tampoco se corrige (la BD exige el tipo de cambio) y el previo sigue bloqueando; excluida, no.
    await bien(c, `/${sinTc}/cero`, { versionBase: 1 });
    const enCero = await post(c, `/${sinTc}/corregir`, { versionBase: 2, montos: componentes({ baseGravada: "1.00" }) });
    expect([enCero.status, enCero.body.codigo]).toEqual([409, "venta_sin_tipo_cambio"]);
    expect(erroresDe(await previo(c), "B001-1")).toEqual(["USD_SIN_TC"]);
    await bien(c, `/${sinTc}/excluir`, { motivo: "Sin tipo de cambio" });
    expect((await previo(c)).apto).toBe(true);
  });
});

describe("B9 · alta en dólares: umbral, notas y tipos de cambio extremos", () => {
  it("el umbral de 700.00 mira la suma de los soles guardados: 699.98 y 699.99 no piden cliente; 700.02, sí", async () => {
    const c = await nuevo();
    const alta = (numero: number, o: Record<string, string>) => post(c, "", fila("B001", numero, { ...o, ...USD }));
    // 93.33 × 3.750 = 349.9875 → 349.99; dos suman 699.98.
    const dos = await alta(1, { baseGravada: "0.00", igv: "0.00", exonerada: "93.33", inafecta: "93.33", total: "186.66" });
    expect([dos.status, dos.body.exonerada, dos.body.total]).toEqual([201, "349.99", "699.98"]);
    // 62.22 × 3.750 = 233.325 → 233.33; tres suman 699.99. 62.22 + 62.22 + 62.23 → 233.33 + 233.33 + 233.36 = 700.02.
    const tres = await alta(2, { baseGravada: "0.00", igv: "0.00", exonerada: "62.22", inafecta: "62.22", otros: "62.22", total: "186.66" });
    expect(tres.body.total).toBe("699.99");
    const pasa = await alta(3, { baseGravada: "0.00", igv: "0.00", exonerada: "62.22", inafecta: "62.22", otros: "62.23", total: "186.67" });
    expect(pasa.body.total).toBe("700.02");
    const p = await previo(c);
    expect([1, 2, 3].map((n) => erroresDe(p, `B001-${n}`).includes("FALTA_NOMBRE_CLIENTE"))).toEqual([false, false, true]);
  });

  it("nota de un periodo anterior con base y descuento: US$ −100.03 − 0.05 e IGV −18.01 − 0.01 no da error de IGV y suma igual en todas partes", async () => {
    const c = await nuevo();
    await conVentana(c);
    const r = await post(c, "", {
      ...fila("B001", 5, {
        tipo: "07", ...USD, baseGravada: "-100.03", descuentoBase: "-0.05", igv: "-18.01", descuentoIgv: "-0.01", total: "-118.10",
      }),
      datosOficiales: { modificado: { fecha: "2026-08-10", tipo: "03", serie: "B001", numero: "1" }, nombreContraparte: "PRUEBA CLIENTE S.A.C." },
    });
    expect(r.status, r.text).toBe(201);
    // 375.1125, 0.1875, 67.5375 y 0.0375.
    expect(r.body).toMatchObject({ baseGravada: "-375.11", descuentoBase: "-0.19", igv: "-67.54", descuentoIgv: "-0.04", total: "-442.88" });
    const p = await previo(c);
    expect(erroresDe(p, "B001-5")).not.toContain("IGV");
    expect(p.resumen.impactoIgv.total).toBe("-67.58");
    expect((await resumen(c)).total).toMatchObject({ baseGravada: "-375.11", descuentoBase: "-0.19", total: "-442.88" });
    expect((await leer(rutaVista(c.id, M))).ventana.find((x: any) => x.periodo === M).gravadas).toBe("-375.30");
  });

  it("un tipo de cambio tan bajo que todo queda en 0.00: convertir y volver no pierden los dólares ni dejan el periodo bloqueado", async () => {
    const c = await nuevo();
    const id = await antigua(c, { baseGravada: "4.00", igv: "0.72", total: "4.72", tipoCambio: "0.001" });
    const r = await bien(c, `/${id}/moneda-montos`, { versionBase: 1, decision: "convertir" });
    expect(r).toMatchObject({ total: "0.00", estadoMontos: "en_soles", puedeVolverAlOriginal: true });
    expect((await previo(c)).apto).toBe(true);
    expect(await bien(c, `/${id}/original`, { versionBase: 2 })).toMatchObject({ total: "4.72", estadoMontos: "por_confirmar" });
  });

  it("por confirmar cuyos soles no caben: resumen y prorrata responden 422 controlado, el previo bloquea y quitarla lo arregla", async () => {
    const c = await nuevo();
    await conVentana(c);
    const id = await antigua(c, { baseGravada: "900000000.00", igv: "162000000.00", total: "1062000000.00", tipoCambio: "9999.999" });
    const r = await v.llamar(E.titular, "GET", `${base(c.id)}/resumen`);
    expect([r.status, r.body.codigo]).toEqual([422, "resumen_fuera_de_rango"]);
    expect((await v.llamar(E.titular, "GET", rutaVista(c.id, M))).status).toBeLessThan(500);
    expect(erroresDe(await previo(c), "B001-291")).toContain("MONTOS_POR_CONFIRMAR");
    expect((await v.llamar(E.titular, "DELETE", `${base(c.id)}/${id}`)).status).toBe(204);
    expect((await resumen(c)).total.total).toBe("0.00");
  });
});
