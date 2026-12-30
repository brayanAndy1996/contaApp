/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 072, corte 2 · B6 (rojo): ventas en dólares por HTTP contra la BD real (CA-10 a CA-15 y CA-17; redondeo USD y boleta 291).
// Lo guardado son soles; `moneda` y el tipo de cambio son del documento. Contrato de `plan-corte2.md`, «HTTP».
// Datos inventados; RUC de `fixtures/rucs-prueba.json`. Cifras calculadas a mano.
import { readFileSync } from "node:fs";
import { detalleVentaSchema, versionesVentaSchema } from "@contapp/shared";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { abrirArchivos, rutaArchivos, type SoporteArchivos } from "../../../test/soporte-archivos.js";
import { centimosDeCelda, leerLibroXlsx, type HojaXlsx } from "../../../test/soporte-compras.js";
import { componentes, sembrarConNombre } from "../../../test/soporte-correccion.js";
import { abrirBancoCruce, emitido } from "../../../test/soporte-cruce.js";
import {
  abrirBancoProrrata,
  declaracionesCA1,
  M,
  montosCompra,
  rutaVista,
  VENTANA_M,
  type Actor,
  type BancoProrrata,
  type Estudio,
} from "../../../test/soporte-prorrata.js";
import { fixtureSire, RUC_FIXTURE } from "../../../test/soporte-sire-archivo.js";
import { base, centavos, fila, type FilaV } from "../../../test/soporte-ventas.js";
import { bytes, cambiar, pedirXml, prepararStorage, xmlDe, type StoragePrueba } from "../../../test/soporte-xml.js";

vi.setConfig({ testTimeout: 240_000, hookTimeout: 120_000 });

let st: StoragePrueba;
let v: BancoProrrata;
let A: SoporteArchivos;
let E: Estudio;
let contador: Actor;
let asistente: Actor;
let lectura: Actor;

beforeAll(async () => {
  st = prepararStorage();
  v = await abrirBancoProrrata();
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
  st?.restaurar();
});

// --- Datos -------------------------------------------------------------------------------------------------------------
type Cliente = { id: string; ruc: string };
type Trece = Record<string, string>;
const CERO: Trece = {
  baseGravada: "0.00", descuentoBase: "0.00", igv: "0.00", descuentoIgv: "0.00", exportacion: "0.00", exonerada: "0.00",
  inafecta: "0.00", isc: "0.00", baseIvap: "0.00", ivap: "0.00", icbper: "0.00", otros: "0.00", total: "0.00",
};
const trece = (o: Trece = {}): Trece => ({ ...CERO, ...o });
const montosDe = (f: Record<string, unknown>): Trece => Object.fromEntries(Object.keys(CERO).map((k) => [k, f[k] as string]));

/** US$ 100.00 + 18.00 con TC 3.750: en dólares (antigua agregada) y en soles (como lo trae el SIRE). */
const DOLARES = trece({ baseGravada: "100.00", igv: "18.00", total: "118.00" });
const SOLES = trece({ baseGravada: "375.00", igv: "67.50", total: "442.50" });
/** CA-11: US$ 100.03 + 18.01 con TC 3.750. */
const ALTA_USD = { baseGravada: "100.03", igv: "18.01", total: "118.04" };
const ALTA_SOLES = trece({ baseGravada: "375.11", igv: "67.54", total: "442.65" });

const USD = { moneda: "USD" as const, tipoCambio: "3.750" };
const RUC_CLIENTE_VENTA = { tipo: "01", tipoDocContraparte: "6", docContraparte: "20700000061" };
const boleta = (numero: number, montos: Trece, extra: Partial<FilaV> = {}): FilaV =>
  fila("B001", numero, { ...montos, ...extra });
const factura = (numero: number, montos: Trece, extra: Partial<FilaV> = {}): FilaV =>
  fila("F001", numero, { ...RUC_CLIENTE_VENTA, ...montos, ...extra });

const nuevo = (o: Record<string, unknown> = {}): Promise<Cliente> =>
  v.cliente(E, { responsable: contador.id, colaboradores: [asistente.id, lectura.id], ...o });
const sembrar = (c: Cliente, filas: FilaV[], origen: "sire" | "manual" = "sire"): Promise<string[]> =>
  sembrarConNombre(v, E.tenantId, c.id, filas, { usuarioId: E.titular.id, origen });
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

// --- HTTP --------------------------------------------------------------------------------------------------------------
const post = (a: Actor, c: Cliente, resto: string, cuerpo: unknown) => v.llamar(a, "POST", `${base(c.id)}${resto}`, cuerpo);
async function leer(ruta: string): Promise<any> {
  const r = await v.llamar(contador, "GET", ruta);
  expect(r.status, `${ruta}: ${r.text.slice(0, 300)}`).toBe(200);
  return r.body;
}
async function bien(c: Cliente, resto: string, cuerpo: unknown, a: Actor = contador): Promise<any> {
  const r = await post(a, c, resto, cuerpo);
  expect(r.status, `${resto}: ${r.text.slice(0, 300)}`).toBe(200);
  return r.body;
}
const resumen = (c: Cliente) => leer(`${base(c.id)}/resumen`);
const grilla = async (c: Cliente): Promise<any[]> => (await leer(`${base(c.id)}?tamano=todas`)).filas;
const enGrilla = async (c: Cliente, id: string): Promise<any> => (await grilla(c)).find((f) => f.id === id);
const versiones = (c: Cliente, id: string) => leer(`${base(c.id)}/${id}/versiones`);
const previo = (c: Cliente) => leer(`${rutaArchivos(c.id, M, "ventas")}/previo`);
const prorrata = (c: Cliente) => leer(rutaVista(c.id, M));
const mesM = (vista: any) => vista.ventana.find((x: any) => x.periodo === M);
const lupa = (c: Cliente, id: string) => leer(`${base(c.id)}/${id}/detalle`);
const columnaLupa = (d: any, columna: string) => (d.comparacion as any[]).find((f) => f.columna === columna);
const moneda = (c: Cliente, id: string, versionBase: number, decision: "convertir" | "ya_en_soles", a: Actor = contador) =>
  post(a, c, `/${id}/moneda-montos`, { versionBase, decision });
const agregar = (c: Cliente, cuerpo: unknown, a: Actor = contador) => post(a, c, "", cuerpo);
const vistaSoles = (c: Cliente, cuerpo: unknown, a: Actor = contador) => post(a, c, "/vista-soles", cuerpo);

const ventasBd = (c: Cliente): Promise<any[]> =>
  v.b.sql(
    `select id, origen, serie, numero, moneda, tipo_cambio::text as tipo_cambio, moneda_montos, base_gravada::text as "baseGravada",
            igv::text as igv, total::text as total from venta where cliente_id = $1 order by serie, numero`,
    [c.id],
  );
const versionesBd = async (c: Cliente): Promise<number> =>
  (await v.b.sql("select count(*)::int as n from venta_version where cliente_id = $1", [c.id]))[0].n as number;

async function excel(c: Cliente): Promise<HojaXlsx> {
  const r = await v.bin(contador, "GET", `${base(c.id)}/exportar.xlsx`);
  expect(r.status, r.texto.slice(0, 200)).toBe(200);
  return leerLibroXlsx(new Uint8Array(r.bytes))[0]!;
}
/** Texto de la columna `titulo` en cada fila de datos. */
function columna(h: HojaXlsx, titulo: string): string[] {
  const i = h.filas[0]!.findIndex((x) => x?.valor === titulo);
  expect(i, titulo).toBeGreaterThanOrEqual(0);
  return h.filas.slice(1).map((f) => f[i]?.valor ?? "");
}
const sumaExcel = (h: HojaXlsx, titulo: string): bigint => columna(h, titulo).reduce((s, x) => s + centimosDeCelda(x), 0n);
/** La celda `titulo` de la fila `serie-numero`. */
const celdaExcel = (h: HojaXlsx, serie: string, numero: number, titulo: string): string | undefined => {
  const series = columna(h, "Serie");
  const numeros = columna(h, "Número");
  return columna(h, titulo)[series.findIndex((s, i) => s === serie && numeros[i] === String(numero))];
};
const erroresDe = (p: any, comprobante: string): string[] =>
  (p.errores as any[]).filter((e) => e.comprobante === comprobante).map((e) => e.codigo);

// =====================================================================================================================
describe("CA-10 · venta del SIRE en dólares: sus montos ya son soles", () => {
  it("resumen 375.00 / 67.50 / 442.50, IGV estimado 67.50, coeficiente 75.00 %, Excel y lupa; excluirla da −67.50", async () => {
    const c = await nuevo();
    await conVentana(c);
    const [usd] = (await sembrar(c, [
      boleta(10, SOLES, USD),
      boleta(11, trece({ exonerada: "125.00", total: "125.00" })),
    ])) as [string, string];

    const r = await resumen(c);
    expect(r.total).toMatchObject({ cantidad: 2, baseGravada: "375.00", igv: "67.50", exonerada: "125.00", total: "567.50" });
    expect(r).toMatchObject({ avisos: [], porConfirmar: 0, sinConvertir: [] });
    const vista = await prorrata(c);
    expect(mesM(vista)).toMatchObject({ gravadas: "375.00", noGravadas: "125.00", avisos: ["sire_sin_exportaciones"] });
    expect(vista.coeficiente).toMatchObject({ estado: "calculado", porcentaje: "75.00" });
    expect(vista.igvEstimado).toMatchObject({ estado: "calculado", igvVentas: "67.50", avisos: [] });
    expect(await enGrilla(c, usd)).toMatchObject({ ...SOLES, moneda: "USD", tipoCambio: "3.750", estadoMontos: "en_soles", cuadra: true });
    const hoja = await excel(c);
    expect([sumaExcel(hoja, "Base gravada"), sumaExcel(hoja, "IGV"), sumaExcel(hoja, "Total")]).toEqual([37500n, 6750n, 56750n]);
    expect(celdaExcel(hoja, "B001", 10, "Moneda de los montos")).toBe("Soles");
    const d = await lupa(c, usd);
    expect([columnaLupa(d, "bi").sire, columnaLupa(d, "igv").sire, columnaLupa(d, "total").sire]).toEqual(["375.00", "67.50", "442.50"]);

    const antes = await previo(c);
    expect(antes).toMatchObject({ apto: true, resumen: { impactoIgv: { total: "0.00" } } });
    expect((await bien(c, `/${usd}/excluir`, { motivo: "Emitida por error" })).estadoMontos).toBe("en_soles");
    expect((await previo(c)).resumen.impactoIgv.total).toBe("-67.50");
    expect((await bien(c, `/${usd}/restaurar`, {})).estadoMontos).toBe("en_soles");
  });

  it("boletas en dólares: 442.50 y 699.99 no exigen cliente; 700.00, sí (sin multiplicar otra vez por el tipo de cambio)", async () => {
    const c = await nuevo();
    await sembrar(c, [
      boleta(1, SOLES, USD),
      boleta(2, trece({ exonerada: "699.99", total: "699.99" }), USD),
      boleta(3, trece({ exonerada: "700.00", total: "700.00" }), USD),
    ]);
    const p = await previo(c);
    expect([erroresDe(p, "B001-1"), erroresDe(p, "B001-2")]).toEqual([[], []]);
    expect(erroresDe(p, "B001-3")).toContain("FALTA_NOMBRE_CLIENTE");
  });

  it("CA-17: el mes declarado y el ingresado a mano no cambian; el que sale del SIRE cuenta en soles", async () => {
    const c = await nuevo();
    await v.sembrarDeclaraciones(E.tenantId, c.id, declaracionesCA1().filter((d) => d.periodo === "202605"));
    await v.sembrarManual(E.tenantId, c.id, { periodo: "202609", gravadas: "1000.00", exportaciones: "0.00", noGravadas: "10.00", autor: E.titular.id });
    await v.sembrarVentasSire(E.tenantId, c.id, "202605", [boleta(1, SOLES, USD)], E.titular.id);
    await v.sembrarVentasSire(E.tenantId, c.id, "202609", [boleta(2, SOLES, USD)], E.titular.id);
    await sembrar(c, [boleta(3, SOLES, USD)]);
    const vista = await prorrata(c);
    const mes = (p: string) => vista.ventana.find((x: any) => x.periodo === p);
    expect(mes("202605")).toMatchObject({ origen: "declarado", gravadas: "100000.00" });
    expect(mes("202609")).toMatchObject({ origen: "manual", gravadas: "1000.00", noGravadas: "10.00" });
    expect(mes(M)).toMatchObject({ origen: "sire", gravadas: "375.00" });
  });
});

// =====================================================================================================================
describe("CA-11 · vista en soles antes de guardar (`POST …/ventas/vista-soles`)", () => {
  const cuerpo = { moneda: "USD", tipoCambio: "3.750", montos: { baseGravada: "100.03", igv: "18.01" } };

  it("devuelve los 13 montos en soles, con el total como suma, y no escribe nada", async () => {
    const c = await nuevo();
    const r = await vistaSoles(c, cuerpo);
    expect(r.status, r.text).toBe(200);
    expect(r.body).toEqual({ montos: ALTA_SOLES });
    const exportacion = await vistaSoles(c, { ...cuerpo, montos: { exportacion: "533.33" } });
    expect(exportacion.body).toEqual({ montos: trece({ exportacion: "1999.99", total: "1999.99" }) });
    const nota = await vistaSoles(c, { ...cuerpo, montos: { baseGravada: "-20.00", igv: "-3.60" } });
    expect(nota.body).toEqual({ montos: trece({ baseGravada: "-75.00", igv: "-13.50", total: "-88.50" }) });
    expect(await ventasBd(c)).toEqual([]);
  });

  it.each([
    ["en soles", { ...cuerpo, moneda: "PEN" }],
    ["sin tipo de cambio", { moneda: "USD", montos: cuerpo.montos }],
    ["con tipo de cambio 0", { ...cuerpo, tipoCambio: "0.000" }],
    ["con montos que no caben en soles", { ...cuerpo, montos: { baseGravada: "999999999999.99" } }],
  ])("%s: 400 solicitud_invalida, nunca 500", async (_n, malo) => {
    const c = await nuevo();
    const r = await vistaSoles(c, malo);
    expect(r.status, r.text).toBe(400);
    expect(r.body).toEqual({ codigo: "solicitud_invalida" });
  });

  it("pide `sire.clasificar` y el alcance del cliente", async () => {
    const c = await nuevo();
    const sinPermiso = await vistaSoles(c, cuerpo, lectura);
    expect([sinPermiso.status, sinPermiso.body]).toEqual([403, { codigo: "permiso_denegado" }]);
    const sinAsignar = await vistaSoles(await v.cliente(E, {}), cuerpo, asistente);
    expect([sinAsignar.status, sinAsignar.body]).toEqual([404, { codigo: "no_encontrado" }]);
    const otro = await v.estudio();
    const ajeno = await vistaSoles(await v.cliente(otro, {}), cuerpo);
    expect([ajeno.status, ajeno.body]).toEqual([404, { codigo: "no_encontrado" }]);
  });
});

describe("CA-11 · alta de una venta en dólares: se guardan los soles", () => {
  it("boleta B001-291 de US$ 100.03 + 18.01: guarda 375.11 / 67.54 / 442.65 (nunca los dólares) y todo dice lo mismo", async () => {
    const c = await nuevo();
    await conVentana(c);
    const r = await agregar(c, fila("B001", 291, { ...ALTA_USD, ...USD }));
    expect(r.status, r.text).toBe(201);
    expect(r.body).toMatchObject({
      ...ALTA_SOLES, moneda: "USD", tipoCambio: "3.750", estadoMontos: "en_soles", origen: "manual", cuadra: true, corregida: false, version: 1,
    });
    expect(await ventasBd(c)).toEqual([
      expect.objectContaining({
        moneda: "USD", tipo_cambio: "3.750", moneda_montos: "PEN", baseGravada: "375.11", igv: "67.54", total: "442.65",
      }),
    ]);
    const res = await resumen(c);
    expect(res.total).toMatchObject({ baseGravada: "375.11", igv: "67.54", total: "442.65" });
    expect(res).toMatchObject({ porConfirmar: 0, avisos: [] });
    const p = await previo(c);
    expect(p).toMatchObject({ apto: true, errores: [], resumen: { agregadas: 1, impactoIgv: { total: "67.54" } } });
    const vista = await prorrata(c);
    expect(mesM(vista)).toMatchObject({ gravadas: "375.11" });
    expect(vista.igvEstimado).toMatchObject({ igvVentas: "67.54", avisos: [] });
    const hoja = await excel(c);
    expect([sumaExcel(hoja, "Base gravada"), sumaExcel(hoja, "IGV"), sumaExcel(hoja, "Total")]).toEqual([37511n, 6754n, 44265n]);
    expect(celdaExcel(hoja, "B001", 291, "Moneda de los montos")).toBe("Soles");
    expect(columnaLupa(await lupa(c, r.body.id), "total").sire).toBe("442.65");
    expect((await versiones(c, r.body.id)).versiones.map((x: any) => [x.monedaMontos, x.montos.total])).toEqual([["PEN", "442.65"]]);
  });

  it("exportación de US$ 533.33 → 1999.99; nota de −20.00 − 3.60 → −75.00 − 13.50; redondeo 0.15 + 0.03 a 3.300 → 0.60", async () => {
    const c = await nuevo();
    const exportacion = await agregar(c, factura(1, trece({ exportacion: "533.33", total: "533.33" }), USD));
    expect(exportacion.status, exportacion.text).toBe(201);
    expect(montosDe(exportacion.body)).toEqual(trece({ exportacion: "1999.99", total: "1999.99" }));
    const nota = await agregar(c, factura(2, trece({ baseGravada: "-20.00", igv: "-3.60", total: "-23.60" }), { ...USD, tipo: "07", serie: "FC01" }));
    expect(nota.status, nota.text).toBe(201);
    expect(montosDe(nota.body)).toEqual(trece({ baseGravada: "-75.00", igv: "-13.50", total: "-88.50" }));
    const redondeo = await agregar(c, boleta(3, trece({ baseGravada: "0.15", igv: "0.03", total: "0.18" }), { moneda: "USD", tipoCambio: "3.300" }));
    expect(redondeo.status, redondeo.text).toBe(201);
    expect(montosDe(redondeo.body)).toEqual(trece({ baseGravada: "0.50", igv: "0.10", total: "0.60" }));
  });

  it.each([
    ["sin tipo de cambio", { ...ALTA_USD, moneda: "USD" }, "solicitud_invalida"],
    ["con tipo de cambio 0", { ...ALTA_USD, moneda: "USD", tipoCambio: "0" }, "solicitud_invalida"],
    ["cuyos soles no caben en NUMERIC(14,2)", { ...USD, baseGravada: "999999999999.99", igv: "0.00", total: "999999999999.99" }, "solicitud_invalida"],
    ["que no cuadra en dólares", { ...USD, baseGravada: "100.03", igv: "18.01", total: "118.00" }, "venta_descuadrada"],
  ])("%s: 400 y no se escribe nada", async (_n, extra, codigo) => {
    const c = await nuevo();
    const r = await agregar(c, fila("B001", 291, extra as Partial<FilaV>));
    expect(r.status, r.text).toBe(400);
    expect(r.body).toEqual({ codigo });
    expect(await ventasBd(c)).toEqual([]);
  });

  it("desde el cruce SOL (el mismo cuerpo que arma la tarjeta) también guarda soles y la boleta deja de faltar", async () => {
    const X = await abrirBancoCruce();
    try {
      const estudio = await X.v.estudio();
      const c = await X.v.cliente(estudio, {});
      await X.sembrarCruce(estudio.tenantId, c.id, [
        emitido({ numero: "291", ...ALTA_USD, moneda: "USD", tipoCambio: "3.750" }),
      ]);
      const cruce = () => X.v.llamar(estudio.titular, "GET", `${base(c.id)}/cruce-sol`);
      const antes = await cruce();
      expect(antes.status, antes.text).toBe(200);
      const falta = antes.body.faltantes[0];
      expect(falta).toMatchObject({ moneda: "USD", total: "118.04" });
      const r = await X.v.llamar(estudio.titular, "POST", base(c.id), X.ventaDesde(falta));
      expect(r.status, r.text).toBe(201);
      expect(r.body).toMatchObject({ ...ALTA_SOLES, moneda: "USD", tipoCambio: "3.750", estadoMontos: "en_soles" });
      expect((await cruce()).body.faltantes).toEqual([]);
    } finally {
      await X.cerrar();
    }
  });
});

// =====================================================================================================================
describe("`estadoMontos`, `porConfirmar` y `monedaMontos` vienen siempre", () => {
  it("listado, resumen y versiones de cada clase de venta", async () => {
    const c = await nuevo();
    const [sireUsd, sinTc, penSire] = (await sembrar(c, [
      boleta(1, SOLES, USD),
      boleta(2, DOLARES, { moneda: "USD" }),
      boleta(3, DOLARES),
    ])) as [string, string, string];
    const [antigua, enCero, penManual] = (await sembrar(c, [boleta(4, DOLARES, USD), boleta(5, trece(), USD), boleta(6, DOLARES)], "manual")) as [
      string,
      string,
      string,
    ];
    const filas = await grilla(c);
    const esperado: [string, string, string][] = [
      [sireUsd, "en_soles", "PEN"],
      [sinTc, "en_soles", "USD"],
      [penSire, "en_soles", "PEN"],
      [antigua, "por_confirmar", "USD"],
      [enCero, "en_soles", "USD"],
      [penManual, "en_soles", "PEN"],
    ];
    for (const [id, estadoMontos, monedaMontos] of esperado) {
      expect(filas.find((f) => f.id === id), id).toMatchObject({ estadoMontos });
      const h = await versiones(c, id);
      expect(versionesVentaSchema.safeParse(h).success).toBe(true);
      expect(h.versiones.map((x: any) => x.monedaMontos), id).toEqual([monedaMontos]);
    }
    const r = await resumen(c);
    expect(r.porConfirmar).toBe(1);
    expect([...r.avisos].sort()).toEqual(["usd_por_confirmar", "usd_sin_tipo_cambio"]);
  });

  it("un periodo sin ventas: `porConfirmar` 0", async () => {
    expect((await resumen(await nuevo())).porConfirmar).toBe(0);
  });

  it("cada escritura que devuelve una venta lo trae: datos para SUNAT, 0.00, volver al original", async () => {
    const c = await nuevo();
    const [id] = (await sembrar(c, [boleta(4, DOLARES, USD)], "manual")) as [string];
    const datos = await bien(c, `/${id}/datos-sunat`, { datosOficiales: { nombreContraparte: "PRUEBA CLIENTE S.A.C." } });
    expect(datos.estadoMontos).toBe("por_confirmar");
    expect((await bien(c, `/${id}/cero`, { versionBase: 1 })).estadoMontos).toBe("en_soles");
    expect((await resumen(c)).porConfirmar).toBe(0);
    expect((await bien(c, `/${id}/original`, { versionBase: 2 })).estadoMontos).toBe("por_confirmar");
    expect((await versiones(c, id)).versiones.map((x: any) => x.monedaMontos)).toEqual(["USD", "PEN", "USD"]);
  });
});

// =====================================================================================================================
describe("CA-12 · agregadas en dólares de antes: «por confirmar»", () => {
  async function conAntigua(): Promise<{ c: Cliente; id: string }> {
    const c = await nuevo();
    await conVentana(c);
    const [id] = (await sembrar(c, [boleta(291, DOLARES, USD)], "manual")) as [string];
    return { c, id };
  }

  it("por confirmar: resumen y prorrata la convierten y avisan; el previo no es apto y no se puede generar", async () => {
    const { c } = await conAntigua();
    const r = await resumen(c);
    expect(r).toMatchObject({ porConfirmar: 1, avisos: ["usd_por_confirmar"], total: { baseGravada: "375.00", igv: "67.50", total: "442.50" } });
    const vista = await prorrata(c);
    expect(mesM(vista).avisos).toContain("usd_por_confirmar");
    expect(vista.igvEstimado).toMatchObject({ igvVentas: "67.50", avisos: ["ventas_usd_por_confirmar"] });
    const p = await previo(c);
    expect([p.apto, erroresDe(p, "B001-291")]).toEqual([false, ["MONTOS_POR_CONFIRMAR"]]);
    const generar = await v.llamar(contador, "POST", rutaArchivos(c.id, M, "ventas"), { estadoVisto: "abierto", huella: p.huella });
    expect([generar.status, generar.body.codigo]).toEqual([422, "prevalidacion_fallida"]);
    expect(await A.trabajosArchivo(c.id)).toEqual([]);
    expect(columna(await excel(c), "Moneda de los montos")).toEqual(["Por confirmar"]);
  });

  it("«Convertir a soles»: 375.00 + 67.50 en una versión nueva; la venta guardada no cambia; volver al original la marca de nuevo", async () => {
    const { c, id } = await conAntigua();
    const huella = (await previo(c)).huella;
    const r = await moneda(c, id, 1, "convertir");
    expect(r.status, r.text).toBe(200);
    // Como en compras: convertir no la hace «corregida».
    expect(r.body).toMatchObject({ ...SOLES, id, moneda: "USD", tipoCambio: "3.750", estadoMontos: "en_soles", version: 2, corregida: false });
    expect(await enGrilla(c, id)).toMatchObject({ ...SOLES, estadoMontos: "en_soles", corregida: false });
    expect((await lupa(c, id)).cabecera.corregida).toBe(false);
    expect((await ventasBd(c))[0]).toMatchObject({ total: "118.00", moneda_montos: null });
    const h = await versiones(c, id);
    expect(h.versiones.map((x: any) => [x.accion, x.monedaMontos, x.montos.total])).toEqual([
      ["original", "USD", "118.00"],
      ["convertir", "PEN", "442.50"],
    ]);
    expect(await resumen(c)).toMatchObject({ porConfirmar: 0, avisos: [], total: { total: "442.50" } });
    const p = await previo(c);
    expect(p).toMatchObject({ apto: true, resumen: { modificadas: 0, agregadas: 1, impactoIgv: { total: "67.50" } } });
    expect(p.huella).not.toBe(huella);
    expect((await prorrata(c)).igvEstimado.avisos).toEqual([]);
    expect(columna(await excel(c), "Moneda de los montos")).toEqual(["Soles"]);

    const o = await bien(c, `/${id}/original`, { versionBase: 2 });
    expect(o).toMatchObject({ ...DOLARES, estadoMontos: "por_confirmar", version: 3, corregida: false });
    expect((await previo(c)).apto).toBe(false);
  });

  it("«Ya están en soles»: 100.00 + 18.00 sin cambiar montos, y también se puede volver atrás", async () => {
    const { c, id } = await conAntigua();
    const antes = (await previo(c)).huella;
    const r = await moneda(c, id, 1, "ya_en_soles");
    expect(r.status, r.text).toBe(200);
    expect(r.body).toMatchObject({ ...DOLARES, estadoMontos: "en_soles", version: 2, corregida: false });
    expect(await resumen(c)).toMatchObject({ porConfirmar: 0, avisos: [], total: { baseGravada: "100.00", igv: "18.00", total: "118.00" } });
    const p = await previo(c);
    expect(p).toMatchObject({ apto: true, resumen: { impactoIgv: { total: "18.00" } } });
    // La huella que se vio con la venta por confirmar ya no sirve: el contador revisa de nuevo.
    const viejo = await v.llamar(contador, "POST", rutaArchivos(c.id, M, "ventas"), { estadoVisto: "abierto", huella: antes });
    expect([viejo.status, viejo.body.codigo]).toEqual([409, "resumen_cambiado"]);
    expect((await versiones(c, id)).versiones.map((x: any) => [x.accion, x.monedaMontos])).toEqual([
      ["original", "USD"],
      ["confirmar", "PEN"],
    ]);
    const o = await bien(c, `/${id}/original`, { versionBase: 2 });
    expect(o).toMatchObject({ ...DOLARES, estadoMontos: "por_confirmar", version: 3 });
    const otra = await post(contador, c, `/${id}/original`, { versionBase: 3 });
    expect([otra.status, otra.body]).toEqual([400, { codigo: "sin_cambios" }]);
  });

  it("en 0.00 no bloquea ni se convierte; con tipo de cambio se corrige y lo escrito ya son soles", async () => {
    const c = await nuevo();
    const [id] = (await sembrar(c, [boleta(291, trece(), USD)], "manual")) as [string];
    expect(await resumen(c)).toMatchObject({ porConfirmar: 0, avisos: [] });
    expect((await previo(c)).errores.map((e: any) => e.codigo)).not.toContain("MONTOS_POR_CONFIRMAR");
    for (const decision of ["convertir", "ya_en_soles"] as const) {
      const r = await moneda(c, id, 1, decision);
      expect([400, 409], r.text).toContain(r.status);
      expect(typeof r.body.codigo).toBe("string");
    }
    expect(await versionesBd(c)).toBe(0);
    const r = await bien(c, `/${id}/corregir`, { versionBase: 1, montos: componentes({ baseGravada: "10.00", igv: "1.80" }) });
    expect(montosDe(r)).toEqual(trece({ baseGravada: "10.00", igv: "1.80", total: "11.80" }));
    expect(r).toMatchObject({ estadoMontos: "en_soles", moneda: "USD" });
  });
});

// =====================================================================================================================
describe("`POST …/ventas/:id/moneda-montos`: rechazos (nada escrito)", () => {
  async function conAntigua(o: Partial<FilaV> = USD): Promise<{ c: Cliente; id: string }> {
    const c = await nuevo();
    const [id] = (await sembrar(c, [boleta(1, DOLARES, o)], "manual")) as [string];
    return { c, id };
  }

  it("versión obsoleta: 409 version_obsoleta", async () => {
    const { c, id } = await conAntigua();
    const r = await moneda(c, id, 7, "convertir");
    expect([r.status, r.body]).toEqual([409, { codigo: "version_obsoleta" }]);
    expect(await versionesBd(c)).toBe(0);
  });

  it("dos a la vez sobre la misma versión: una entra y la otra es 409", async () => {
    const { c, id } = await conAntigua();
    const r = await Promise.all([moneda(c, id, 1, "convertir"), moneda(c, id, 1, "ya_en_soles")]);
    expect(r.map((x) => x.status).sort(), r.map((x) => x.text).join(" | ")).toEqual([200, 409]);
    expect(await versionesBd(c)).toBe(1);
  });

  it.each([
    ["decisión desconocida", { versionBase: 1, decision: "otra" }],
    ["sin versión", { decision: "convertir" }],
    ["sin decisión", { versionBase: 1 }],
    ["con un campo de más", { versionBase: 1, decision: "convertir", montos: SOLES }],
  ])("cuerpo %s: 400 solicitud_invalida", async (_n, cuerpo) => {
    const { c, id } = await conAntigua();
    const r = await post(contador, c, `/${id}/moneda-montos`, cuerpo);
    expect([r.status, r.body]).toEqual([400, { codigo: "solicitud_invalida" }]);
    expect(await versionesBd(c)).toBe(0);
  });

  it("sin `sire.clasificar`: 403; venta, cliente o periodo ajenos: 404", async () => {
    const { c, id } = await conAntigua();
    const otroCliente = await nuevo();
    const otroEstudio = await v.estudio();
    const sinPermiso = await moneda(c, id, 1, "convertir", lectura);
    expect([sinPermiso.status, sinPermiso.body]).toEqual([403, { codigo: "permiso_denegado" }]);
    const rutas = [
      `${base(otroCliente.id)}/${id}/moneda-montos`,
      `${base((await v.cliente(otroEstudio, {})).id)}/${id}/moneda-montos`,
      `${base(c.id, "202609")}/${id}/moneda-montos`,
      `${base(c.id)}/no-es-un-uuid/moneda-montos`,
    ];
    for (const ruta of rutas) {
      const r = await v.llamar(contador, "POST", ruta, { versionBase: 1, decision: "convertir" });
      expect([r.status, r.body], ruta).toEqual([404, { codigo: "no_encontrado" }]);
    }
    expect(await versionesBd(c)).toBe(0);
  });

  it("periodo generado: 409; revisado: 403 sin `sire.aprobar_generar` y 200 con él", async () => {
    const { c, id } = await conAntigua();
    await A.estadoVentas(E.tenantId, c.id, M, "generado", contador.id);
    const generado = await moneda(c, id, 1, "convertir");
    expect([generado.status, generado.body]).toEqual([409, { codigo: "periodo_generado" }]);
    await A.estadoVentas(E.tenantId, c.id, M, "revisado", contador.id);
    const revisado = await moneda(c, id, 1, "convertir", asistente);
    expect([revisado.status, revisado.body]).toEqual([403, { codigo: "periodo_revisado" }]);
    expect(await versionesBd(c)).toBe(0);
    expect((await moneda(c, id, 1, "convertir")).status).toBe(200);
  });

  it("cliente archivado: 409 cliente_archivado", async () => {
    const { c, id } = await conAntigua();
    await v.b.sql("update cliente set archivado_en = now() where id = $1", [c.id]);
    const r = await moneda(c, id, 1, "convertir");
    expect([r.status, r.body]).toEqual([409, { codigo: "cliente_archivado" }]);
  });

  it("lo que no está por confirmar (SIRE, ya convertida, en soles) no se convierte otra vez", async () => {
    const { c, id } = await conAntigua();
    const [sire, pen] = (await sembrar(c, [boleta(2, SOLES, USD), boleta(3, DOLARES)])) as [string, string];
    expect((await moneda(c, id, 1, "convertir")).status).toBe(200);
    for (const [venta, version] of [[id, 2], [sire, 1], [pen, 1]] as const) {
      for (const decision of ["convertir", "ya_en_soles"] as const) {
        const r = await moneda(c, venta, version, decision);
        expect([400, 409], r.text).toContain(r.status);
        expect(typeof r.body.codigo).toBe("string");
      }
    }
    expect(await versionesBd(c)).toBe(1);
    expect(await enGrilla(c, id)).toMatchObject({ ...SOLES, version: 2 });
  });

  it("sin tipo de cambio: «Convertir» es 409 venta_sin_tipo_cambio; «Ya están en soles» sí se puede", async () => {
    const { c, id } = await conAntigua({ moneda: "USD" });
    const r = await moneda(c, id, 1, "convertir");
    expect([r.status, r.body]).toEqual([409, { codigo: "venta_sin_tipo_cambio" }]);
    expect(await versionesBd(c)).toBe(0);
    const ok = await moneda(c, id, 1, "ya_en_soles");
    expect(ok.status, ok.text).toBe(200);
    expect(ok.body).toMatchObject({ ...DOLARES, estadoMontos: "en_soles" });
  });

  it("si los soles no caben en NUMERIC(14,2): 400 solicitud_invalida, nunca 500", async () => {
    const c = await nuevo();
    const [id] = (await sembrar(c, [boleta(1, trece({ exonerada: "999999999999.99", total: "999999999999.99" }), USD)], "manual")) as [string];
    const r = await moneda(c, id, 1, "convertir");
    expect([r.status, r.body]).toEqual([400, { codigo: "solicitud_invalida" }]);
    expect(await versionesBd(c)).toBe(0);
  });
});

// =====================================================================================================================
describe("CA-13 · corregir una venta en dólares (en soles)", () => {
  const CORREGIDA = componentes({ baseGravada: "370.00", igv: "66.60" });

  it("375.00 + 67.50 → 370.00 + 66.60: 436.60, USD 3.750, 1 modificada, impacto −0.90; volver → 375.00 + 67.50", async () => {
    const c = await nuevo();
    const [id] = (await sembrar(c, [boleta(1, SOLES, USD)])) as [string];
    const vista = await bien(c, `/${id}/corregir/vista`, { montos: CORREGIDA });
    expect(vista).toMatchObject({ antes: SOLES, despues: { total: "436.60" }, bloqueos: [] });
    const r = await bien(c, `/${id}/corregir`, { versionBase: 1, montos: CORREGIDA });
    expect(r).toMatchObject({
      baseGravada: "370.00", igv: "66.60", total: "436.60", moneda: "USD", tipoCambio: "3.750", estadoMontos: "en_soles", version: 2,
      corregida: true,
    });
    expect((await previo(c)).resumen).toMatchObject({ modificadas: 1, impactoIgv: { total: "-0.90" } });
    expect((await resumen(c)).total.total).toBe("436.60");
    const o = await bien(c, `/${id}/original`, { versionBase: 2 });
    expect(o).toMatchObject({ ...SOLES, estadoMontos: "en_soles", version: 3, corregida: false });
    expect((await previo(c)).resumen).toMatchObject({ modificadas: 0 });
  });

  it("una antigua convertida ya se corrige, sin convertir otra vez lo escrito", async () => {
    const c = await nuevo();
    const [id] = (await sembrar(c, [boleta(1, DOLARES, USD)], "manual")) as [string];
    expect((await moneda(c, id, 1, "convertir")).status).toBe(200);
    const r = await bien(c, `/${id}/corregir`, { versionBase: 2, montos: CORREGIDA });
    expect(r).toMatchObject({ total: "436.60", estadoMontos: "en_soles", version: 3 });
    const o = await bien(c, `/${id}/original`, { versionBase: 3 });
    expect(o).toMatchObject({ ...DOLARES, estadoMontos: "por_confirmar" });
  });

  it.each([
    ["por confirmar", "manual", USD, "montos_sin_confirmar"],
    ["por confirmar y sin tipo de cambio", "manual", { moneda: "USD" }, "montos_sin_confirmar"],
    ["del SIRE sin tipo de cambio", "sire", { moneda: "USD" }, "venta_sin_tipo_cambio"],
  ] as const)("%s: 409 al corregir y en la vista, sin escribir", async (_n, origen, extra, codigo) => {
    const c = await nuevo();
    const [id] = (await sembrar(c, [boleta(1, DOLARES, extra)], origen)) as [string];
    for (const [resto, cuerpo] of [
      ["corregir", { versionBase: 1, montos: CORREGIDA }],
      ["corregir/vista", { montos: CORREGIDA }],
    ] as const) {
      const r = await post(contador, c, `/${id}/${resto}`, cuerpo);
      expect([r.status, r.body], resto).toEqual([409, { codigo }]);
    }
    expect(await versionesBd(c)).toBe(0);
  });

  it("versión obsoleta de una en dólares: 409 version_obsoleta", async () => {
    const c = await nuevo();
    const [id] = (await sembrar(c, [boleta(1, SOLES, USD)])) as [string];
    const r = await post(contador, c, `/${id}/corregir`, { versionBase: 7, montos: CORREGIDA });
    expect([r.status, r.body]).toEqual([409, { codigo: "version_obsoleta" }]);
    expect(await versionesBd(c)).toBe(0);
  });
});

// =====================================================================================================================
describe("CA-14 · redondeo del IGV en dólares", () => {
  const conIgv = (n: number, igv: string, total: string, extra: Partial<FilaV> = USD): FilaV =>
    boleta(n, trece({ baseGravada: "375.11", igv, total }), extra);

  it("375.11: IGV de 67.45 a 67.59 sin error; 67.44 y 67.60, error; en soles sigue ±0.01", async () => {
    const c = await nuevo();
    await sembrar(c, [
      conIgv(1, "67.45", "442.56"),
      conIgv(2, "67.59", "442.70"),
      conIgv(3, "67.44", "442.55"),
      conIgv(4, "67.60", "442.71"),
      conIgv(5, "67.53", "442.64", {}),
      conIgv(6, "67.54", "442.65", {}),
    ]);
    const p = await previo(c);
    const igv = [1, 2, 3, 4, 5, 6].map((n) => erroresDe(p, `B001-${n}`).includes("IGV"));
    expect(igv).toEqual([false, false, true, true, false, true]);
  });

  it("0.50 + 0.10 con total 0.59 no cuadra; corregirla con los mismos montos la deja en 0.60", async () => {
    const c = await nuevo();
    const [id] = (await sembrar(c, [boleta(1, trece({ baseGravada: "0.50", igv: "0.10", total: "0.59" }), { moneda: "USD", tipoCambio: "3.300" })])) as [
      string,
    ];
    expect(await enGrilla(c, id)).toMatchObject({ cuadra: false });
    const r = await bien(c, `/${id}/corregir`, { versionBase: 1, montos: componentes({ baseGravada: "0.50", igv: "0.10" }) });
    expect(r).toMatchObject({ total: "0.60", cuadra: true, estadoMontos: "en_soles" });
    expect((await previo(c)).apto).toBe(true);
  });
});

// =====================================================================================================================
describe("una sola cifra en todas partes", () => {
  it("del SIRE, agregada, antigua convertida y corregida, todas en dólares: grilla = resumen = previo = prorrata = IGV = Excel = lupa", async () => {
    const c = await nuevo();
    await conVentana(c);
    const [, corregida] = (await sembrar(c, [boleta(1, SOLES, USD), boleta(2, SOLES, USD)])) as [string, string];
    const [antigua] = (await sembrar(c, [boleta(3, DOLARES, USD)], "manual")) as [string];
    expect((await agregar(c, fila("B001", 291, { ...ALTA_USD, ...USD }))).status).toBe(201);
    expect((await moneda(c, antigua, 1, "convertir")).status).toBe(200);
    await bien(c, `/${corregida}/corregir`, { versionBase: 1, montos: componentes({ baseGravada: "370.00", igv: "66.60" }) });

    // Base 375.00 + 370.00 + 375.00 + 375.11; IGV 67.50 + 66.60 + 67.50 + 67.54.
    const total = { baseGravada: "1495.11", igv: "269.14", total: "1764.25" };
    expect((await resumen(c)).total).toMatchObject({ cantidad: 4, ...total });
    const filas = await grilla(c);
    for (const k of Object.keys(total) as (keyof typeof total)[]) {
      expect(filas.reduce((s, f) => s + centavos(f[k]), 0n), `grilla ${k}`).toBe(centavos(total[k]));
    }
    expect(filas.map((f) => f.estadoMontos)).toEqual(["en_soles", "en_soles", "en_soles", "en_soles"]);
    // Impacto: corregida −0.90, antigua +67.50, agregada +67.54.
    expect((await previo(c)).resumen).toMatchObject({ modificadas: 1, excluidas: 0, agregadas: 2, impactoIgv: { total: "134.14" } });
    const vista = await prorrata(c);
    expect(mesM(vista).gravadas).toBe("1495.11");
    expect(vista.igvEstimado.igvVentas).toBe("269.14");
    const hoja = await excel(c);
    expect([sumaExcel(hoja, "Base gravada"), sumaExcel(hoja, "IGV"), sumaExcel(hoja, "Total")]).toEqual([149511n, 26914n, 176425n]);
    expect(new Set(columna(hoja, "Moneda de los montos"))).toEqual(new Set(["Soles"]));
    expect(columnaLupa(await lupa(c, corregida), "total").sire).toBe("436.60");
  });

  it("Excel: dice en qué moneda están los montos de cada venta", async () => {
    const c = await nuevo();
    await sembrar(c, [boleta(1, SOLES, USD), boleta(2, DOLARES, { moneda: "USD" }), boleta(3, DOLARES)]);
    await sembrar(c, [boleta(4, DOLARES, USD)], "manual");
    const hoja = await excel(c);
    expect([1, 2, 3, 4].map((n) => celdaExcel(hoja, "B001", n, "Moneda de los montos"))).toEqual([
      "Soles",
      "Dólares (sin tipo de cambio)",
      "Soles",
      "Por confirmar",
    ]);
  });
});

// =====================================================================================================================
describe("CA-15 · lupa: un XML en dólares subido por HTTP se compara en soles", () => {
  /** El XML de la F001-2056 (8.97 + 1.61 + 12.51 = 23.09) en dólares y con el cliente como emisor. */
  const xmlUsd = (c: Cliente): string => {
    let xml = cambiar(xmlDe("2056", "20700000099"), "20700000045", c.ruc);
    xml = cambiar(xml, 'currencyID="PEN"', 'currencyID="USD"');
    return cambiar(xml, ">PEN</cbc:DocumentCurrencyCode>", ">USD</cbc:DocumentCurrencyCode>");
  };
  const subir = (c: Cliente, id: string, xml: string) => pedirXml(v, contador, "POST", `${base(c.id)}/${id}/xml`, bytes(xml));

  it("la venta en soles (33.64 + 6.04 + 46.91 = 86.59 a 3.750) no difiere y muestra los dólares", async () => {
    const c = await nuevo();
    const [id] = (await sembrar(c, [
      fila("F001", 2056, {
        tipo: "01", tipoDocContraparte: "6", docContraparte: "20700000099", ...USD,
        ...trece({ baseGravada: "33.64", igv: "6.04", exonerada: "46.91", total: "86.59" }),
      }),
    ])) as [string];
    const r = await subir(c, id, xmlUsd(c));
    expect(r.status, r.texto).toBe(200);
    const d = await lupa(c, id);
    expect(detalleVentaSchema.safeParse(d).success).toBe(true);
    expect(d.comparable).toBe(true);
    expect((d.comparacion as any[]).filter((f) => f.difiere)).toEqual([]);
    expect(columnaLupa(d, "bi")).toMatchObject({ sire: "33.64", xml: "33.64", xmlOriginal: "8.97" });
    expect(columnaLupa(d, "noGravado")).toMatchObject({ sire: "46.91", xml: "46.91", xmlOriginal: "12.51" });
    expect(columnaLupa(d, "total")).toMatchObject({ sire: "86.59", xml: "86.59", xmlOriginal: "23.09" });
  });
});

// =====================================================================================================================
describe("CA-17 · datos y rendimiento", () => {
  it("volver a importar la propuesta con la F002-1 en soles: 0 nuevas y 0 distintas; ni las ventas ni las cifras cambian", async () => {
    const e = await v.estudio();
    const c = await v.cliente(e, { ruc: RUC_FIXTURE });
    const txt = fixtureSire("ventas-propuesta-202610.txt");
    const confirmar = async () => {
      const r = await v.bin(e.titular, "POST", `${base(c.id)}/importar/confirmar`, txt);
      expect(r.status, r.texto.slice(0, 300)).toBe(201);
      return r.json.propuesta;
    };
    expect(await confirmar()).toMatchObject({ filasNuevas: 8 });
    const antes = await ventasBd(c);
    expect(await confirmar()).toMatchObject({ filasNuevas: 0, filasIguales: 8, filasDistintas: 0 });
    expect(await ventasBd(c)).toEqual(antes);
    const filas = (await v.llamar(e.titular, "GET", `${base(c.id)}?tamano=todas`)).body.filas as any[];
    const usd = filas.find((f) => f.serie === "F002" && f.numero === "1");
    expect(usd).toMatchObject({ baseGravada: "660.00", igv: "118.80", total: "778.80", moneda: "USD", estadoMontos: "en_soles" });
    const res = (await v.llamar(e.titular, "GET", `${base(c.id)}/resumen`)).body;
    expect(res.total.total).toBe(
      (() => {
        const c2 = filas.reduce((s, f) => s + centavos(f.total), 0n).toString().padStart(3, "0");
        return `${c2.slice(0, -2)}.${c2.slice(-2)}`;
      })(),
    );
  });

  it("el fixture JSON del SIRE (mock) trae la F002-1 en soles", () => {
    const ruta = new URL("../../../../../fixtures/sire/20700000002-ventas-202610.json", import.meta.url);
    const { filas } = JSON.parse(readFileSync(ruta, "utf8")) as { filas: FilaV[] };
    expect(filas.find((f) => f.serie === "F002" && f.numero === "1")).toMatchObject({ ...USD, tipoCambio: "3.300", total: "778.80" });
  });

  it("5.000 ventas en dólares: resumen y grilla completa en menos de 2 s cada uno", async () => {
    const c = await nuevo();
    const propuestaId = await v.sembrarPropuesta(E.tenantId, c.id, { nuevas: 5000, usuarioId: E.titular.id });
    await v.b.sql(
      `insert into venta (tenant_id, cliente_id, periodo, propuesta_id, origen, clave, tipo, serie, numero, numero_n, fecha,
              tipo_doc_contraparte, doc_contraparte, moneda, tipo_cambio, base_gravada, igv, exonerada, inafecta, isc, icbper, otros, total)
       select $1, $2, $3, $4, 'sire', '03|S001|' || g, '03', 'S001', g::text, g, '2026-10-05', '0', '-', 'USD', 3.750,
              375, 67.50, 0, 0, 0, 0, 0, 442.50 from generate_series(1, 5000) g`,
      [E.tenantId, c.id, M, propuestaId],
    );
    let t = performance.now();
    const r = await resumen(c);
    expect(performance.now() - t).toBeLessThan(2000);
    expect(r.total).toMatchObject({ cantidad: 5000, baseGravada: "1875000.00", igv: "337500.00", total: "2212500.00" });
    t = performance.now();
    expect(await grilla(c)).toHaveLength(5000);
    expect(performance.now() - t).toBeLessThan(2000);
  });
});
