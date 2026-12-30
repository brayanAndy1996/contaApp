/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 060a · T14, ronda adversarial 2 (adversario), lado de la API: desbordes que el total compensa, las mismas cifras en grilla, resumen,
// previo, prorrata, Excel y lupa, la lectura rápida de montos (T13) por el camino real de importar y volver a importar, cuerpos hostiles, ids
// ajenos, carreras y montos en logs. Cifras calculadas con enteros en la prueba. Datos inventados; RUC de `fixtures/rucs-prueba.json`.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CERO_13, DISTINTOS, DOCE, montosDe, trece, VENTAS_060, ventasBd, versionesBd, type Trece } from "../../../test/soporte-060.js";
import { rutaArchivos } from "../../../test/soporte-archivos.js";
import { centimosDeCelda, leerLibroXlsx } from "../../../test/soporte-compras.js";
import { auditoriaCorreccion, componentes, sembrarConNombre } from "../../../test/soporte-correccion.js";
import { csv } from "../../../test/soporte-importacion.js";
import { abrirBancoProrrata, M, montosCompra, rutaVista, VENTANA_M, type Actor, type BancoProrrata, type Estudio } from "../../../test/soporte-prorrata.js";
import { fixtureSire, RUC_FIXTURE } from "../../../test/soporte-sire-archivo.js";
import { capturarLogs } from "../../../test/soporte.js";
import { base, CABECERA_VENTAS, centavos, celdasDe, fila, type FilaV } from "../../../test/soporte-ventas.js";

vi.setConfig({ testTimeout: 240_000, hookTimeout: 120_000 });

let v: BancoProrrata;
let E: Estudio;
let contador: Actor;

beforeAll(async () => {
  v = await abrirBancoProrrata();
  E = await v.estudio();
  contador = await v.b.c.p.b.miembro(E.tenantId, "contador");
});
afterAll(async () => {
  await v?.cerrar();
});

type Cliente = { id: string; ruc: string };
const nuevo = (): Promise<Cliente> => v.cliente(E, { responsable: contador.id });
/** Un estudio nuevo con el RUC del archivo del SIRE. */
async function fresco(): Promise<{ c: Cliente; a: Actor }> {
  const e = await v.estudio();
  return { c: await v.cliente(e, { ruc: RUC_FIXTURE }), a: e.titular };
}
const GENERICO = { tipoDocContraparte: "6", docContraparte: "20700000096" };
const factura = (numero: number, m: Partial<Trece>, extra: Partial<FilaV> = {}): FilaV =>
  fila("F001", numero, { tipo: "01", ...GENERICO, ...CERO_13, ...m, ...extra });
const get = (c: Cliente, resto: string, a: Actor = contador) => v.llamar(a, "GET", `${base(c.id)}${resto}`);
const post = (c: Cliente, resto: string, cuerpo: unknown, a: Actor = contador) => v.llamar(a, "POST", `${base(c.id)}${resto}`, cuerpo);
async function leer(ruta: string, a: Actor = contador): Promise<any> {
  const r = await v.llamar(a, "GET", ruta);
  expect(r.status, `${ruta}: ${r.text.slice(0, 300)}`).toBe(200);
  return r.body;
}
const enTexto = (c: bigint): string => {
  const s = (c < 0n ? -c : c).toString().padStart(3, "0");
  return `${c < 0n ? "-" : ""}${s.slice(0, -2)}.${s.slice(-2)}`;
};
const rutaPrevio = (c: Cliente) => `${rutaArchivos(c.id, M, "ventas")}/previo`;
async function importar(paso: "vista-previa" | "confirmar", a: Actor, c: Cliente, bytes: Uint8Array) {
  return v.bin(a, "POST", `${base(c.id)}/importar/${paso}`, bytes);
}
async function confirmado(a: Actor, c: Cliente, bytes: Uint8Array): Promise<any> {
  const r = await importar("confirmar", a, c, bytes);
  expect(r.status, r.texto.slice(0, 300)).toBe(201);
  return r.json.propuesta;
}
/** Once meses a mano y compras de M: el coeficiente y el IGV estimado se calculan. */
async function conVentana(c: Cliente): Promise<void> {
  for (const periodo of VENTANA_M.filter((p) => p !== M)) {
    await v.sembrarManual(E.tenantId, c.id, { periodo, gravadas: "0.00", exportaciones: "0.00", noGravadas: "0.00", autor: E.titular.id });
  }
  const propuestaId = await v.sembrarPropuesta(E.tenantId, c.id, { periodo: M, libro: "compras", nuevas: 1, usuarioId: E.titular.id });
  await v.sembrarCompra(E.tenantId, c.id, {
    periodo: M, serie: "F010", numero: "1", doc: "20700000096", propuestaId, usuarioId: E.titular.id, montos: montosCompra("DG", "100.00", "18.00"),
  });
}

const TOPE = "999999999999.99";

// ---------------------------------------------------------------------------------------------------------------------
describe("060 adv 2 · sumas de dos columnas que no caben aunque el total sí", () => {
  it.each<[string, Partial<Trece>]>([
    ["base y su descuento", { baseGravada: TOPE, descuentoBase: "0.01", otros: "-0.01" }],
    ["IGV y su descuento", { igv: TOPE, descuentoIgv: "0.01", otros: "-0.01" }],
    ["base y su descuento, en negativo", { baseGravada: `-${TOPE}`, descuentoBase: "-0.01", exportacion: "0.01" }],
    ["exonerada e inafecta", { exonerada: TOPE, inafecta: "0.01", otros: "-0.01" }],
  ])("%s: el alta la acepta, así que la lupa y el previo la muestran o la rechazan con un error propio, nunca 500", async (_n, m) => {
    const c = await nuevo();
    const total = m.baseGravada === `-${TOPE}` ? `-${TOPE}` : TOPE;
    const alta = await post(c, "", factura(1, { ...m, total }));
    expect(alta.status, alta.text).toBe(201);
    const estados: Record<string, number> = {};
    for (const ruta of ["?tamano=todas", "/resumen", "/correlatividad"]) estados[ruta] = (await get(c, ruta)).status;
    estados["previo"] = (await v.llamar(contador, "GET", rutaPrevio(c))).status;
    estados["excel"] = (await v.bin(contador, "GET", `${base(c.id)}/exportar.xlsx`)).status;
    estados["lupa"] = (await get(c, `/${alta.body.id}/detalle`)).status;
    expect(Object.entries(estados).filter(([, s]) => s >= 500)).toEqual([]);
  });

  const MITAD = "600000000000.00";
  it.each<[string, FilaV[]]>([
    ["la base pasa del tope y su descuento la devuelve", [
      factura(1, { baseGravada: MITAD, descuentoBase: `-${MITAD}`, total: "0.00" }),
      factura(2, { baseGravada: MITAD, total: MITAD }),
    ]],
    ["el IGV pasa del tope y su descuento lo devuelve", [
      factura(1, { baseGravada: "1000.00", igv: MITAD, descuentoIgv: `-${MITAD}`, total: "1000.00" }),
      factura(2, { igv: MITAD, total: MITAD }),
    ]],
  ])("prorrata de M: %s; con el coeficiente calculado, nunca 500", async (_n, ventas) => {
    const c = await nuevo();
    await conVentana(c);
    await sembrarConNombre(v, E.tenantId, c.id, ventas, { usuarioId: E.titular.id });
    const r = await v.llamar(contador, "GET", rutaVista(c.id, M));
    expect(r.status, r.text.slice(0, 200)).toBeLessThan(500);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("060 adv 2 · una sola cifra en todas partes", () => {
  it("doce componentes con USD, nota anterior, excluida, manual, corregida y en 0.00: grilla = resumen = previo = prorrata = Excel = lupa", async () => {
    const c = await nuevo();
    await conVentana(c);
    const nota = { descuentoBase: "-100.00", descuentoIgv: "-18.00", total: "-118.00" };
    const [f1, f2, f3, , nc, , fuera] = (await sembrarConNombre(v, E.tenantId, c.id, [
      factura(1, { baseGravada: "1000.00", igv: "180.00", descuentoBase: "-200.00", descuentoIgv: "-36.00", total: "944.00" }),
      factura(2, { exportacion: "2000.00", total: "2000.00" }),
      factura(3, { baseIvap: "500.00", ivap: "20.00", total: "520.00" }),
      factura(4, { baseGravada: "50.00", igv: "9.00", isc: "3.00", icbper: "0.50", otros: "2.00", exonerada: "30.00", inafecta: "7.00", total: "101.50" }),
      factura(5, nota, { tipo: "07", serie: "FC01" }),
      factura(6, { baseGravada: "375.00", igv: "67.50", descuentoBase: "-37.50", descuentoIgv: "-6.75", exportacion: "150.00", total: "548.25" }, { moneda: "USD", tipoCambio: "3.750" }),
      factura(7, { exportacion: "900.00", descuentoIgv: "-5.00", total: "895.00" }),
    ], { usuarioId: E.titular.id })) as string[];
    await v.b.sql("update venta set mod_fecha = '2026-09-15', mod_tipo = '01', mod_serie = 'F002', mod_numero = '5' where id = $1", [nc]);
    const manual = await post(c, "", { ...fila("B009", 1), ...CERO_13, exportacion: "11.00", total: "11.00" });
    expect(manual.status, manual.text).toBe(201);
    const ok = async (r: Promise<{ status: number; text: string }>) => expect((await r).status, (await r).text).toBe(200);
    await ok(post(c, `/${f2}/corregir`, { versionBase: 1, montos: componentes({ exportacion: "2500.00" }) }));
    await ok(post(c, `/${f3}/cero`, { versionBase: 1 }));
    await ok(post(c, `/${f1}/corregir`, { versionBase: 1, montos: componentes({ baseGravada: "1000.00", igv: "180.00", descuentoBase: "-300.00", descuentoIgv: "-54.00" }) }));
    await ok(post(c, `/${fuera}/excluir`, { motivo: "Emitida por error" }));

    // 072 (R-6): la USD del SIRE ya viene en soles (US$ × 3.75): 375.00, 67.50, -37.50, -6.75, 150.00 = 548.25.
    const esperado = trece({
      baseGravada: "1425.00", descuentoBase: "-437.50", igv: "256.50", descuentoIgv: "-78.75", exportacion: "2661.00", exonerada: "30.00",
      inafecta: "7.00", isc: "3.00", icbper: "0.50", otros: "2.00", total: "3868.75",
    });
    const resumen = await leer(`${base(c.id)}/resumen`);
    expect(resumen.total).toEqual({ cantidad: 7, ...esperado });
    expect(resumen.columnasEnUso).toEqual(["exportacion", "descuentoBase", "descuentoIgv"]);

    const filas = (await leer(`${base(c.id)}?tamano=todas`)).filas as any[];
    const cuentan = filas.filter((f) => f.exclusion === null);
    const r = await v.bin(contador, "GET", `${base(c.id)}/exportar.xlsx`);
    const [hoja] = leerLibroXlsx(new Uint8Array(r.bytes));
    const titulos = {
      baseGravada: "Base gravada", descuentoBase: "Dscto. base", igv: "IGV", descuentoIgv: "Dscto. IGV", exportacion: "Exportación", exonerada: "Exonerada",
      inafecta: "Inafecta", isc: "ISC", baseIvap: "Base IVAP", ivap: "IVAP", icbper: "ICBPER", otros: "Otros", total: "Total",
    } as const;
    for (const [k, titulo] of Object.entries(titulos)) {
      const i = hoja!.filas[0]!.findIndex((x) => x?.valor === titulo);
      const enExcel = hoja!.filas.slice(1).reduce((s, f) => s + centimosDeCelda(f[i]!.valor), 0n);
      expect(enExcel, titulo).toBe(cuentan.reduce((s, f) => s + centavos(f[k]), 0n));
      // 072 (corte 2): la grilla ya trae la USD en soles; no se multiplica por el tipo de cambio.
      const enSoles = cuentan.reduce((s, f) => s + centavos(f[k]), 0n);
      expect(enTexto(enSoles), `grilla ${k}`).toBe((esperado as Record<string, string>)[k]);
    }
    // Original del SIRE: 144 + 9 − 18 + 60.75 − 5 = 190.75; vigente 256.50 − 78.75 = 177.75.
    const p = await leer(rutaPrevio(c));
    expect(p.resumen).toMatchObject({ modificadas: 3, excluidas: 1, agregadas: 1, impactoIgv: { total: "-13.00" } });
    const pro = await leer(rutaVista(c.id, M));
    expect(pro.ventana.find((x: any) => x.periodo === M)).toMatchObject({ gravadas: "987.50", noGravadas: "37.00", exportaciones: "0.00" });
    expect(pro.igvEstimado).toMatchObject({ estado: "calculado", igvVentas: "177.75" });
    const lupa = Object.fromEntries((await leer(`${base(c.id)}/${f1}/detalle`)).comparacion.map((x: any) => [x.columna, x.sire]));
    expect(lupa).toMatchObject({ bi: "700.00", igv: "126.00", total: "826.00", exportacion: "0.00" });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
const COLUMNA_SIRE: Record<keyof Trece, string> = {
  baseGravada: "BI Gravada", descuentoBase: "Dscto BI", igv: "IGV / IPM", descuentoIgv: "Dscto IGV / IPM", exportacion: "Valor Facturado Exportación",
  exonerada: "Mto Exonerado", inafecta: "Mto Inafecto", isc: "ISC", baseIvap: "BI Grav IVAP", ivap: "IVAP", icbper: "ICBPER", otros: "Otros Tributos", total: "Total CP",
};
const OPCIONALES: readonly string[] = ["descuentoBase", "descuentoIgv", "exportacion", "baseIvap", "ivap"];
/** Un TXT del SIRE con la cabecera del fixture y las filas dadas (celdas por nombre de columna, sobre la F001-1 del fixture). */
function txt(filas: readonly Record<string, string>[]): Uint8Array {
  const [cabecera, modelo] = Buffer.from(fixtureSire(VENTAS_060)).toString("utf8").split("\n").map((l) => l.split("|")) as [string[], string[]];
  const titulos = cabecera.map((t) => t.replace("\ufeff", ""));
  const lineas = filas.map((f) => titulos.map((t, i) => f[t] ?? modelo[i]!).join("|"));
  return new Uint8Array(Buffer.from([cabecera.join("|"), ...lineas].join("\n") + "\n", "utf8"));
}
/** Azar reproducible. */
function dado(semilla: number): (n: number) => number {
  let s = semilla;
  return (n) => {
    s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
    return (s >>> 8) % n;
  };
}
/** Una de las formas en que un archivo puede escribir ese monto. */
function escrito(c: bigint, azar: (n: number) => number, puedeVacia: boolean): string {
  const t = enTexto(c);
  const formas = [t];
  if (t.endsWith("0")) formas.push(t.slice(0, -1));
  if (t.endsWith("00")) formas.push(t.slice(0, -3));
  if (c === 0n) formas.push("-0", "-0.0", "-0.00", " 0.00\t", ...(puedeVacia ? ["", " "] : []));
  return formas[azar(formas.length)]!;
}

describe("060 adv 2 · la lectura rápida de montos (T13) al importar y volver a importar", () => {
  it("400 ventas PEN y USD con cada monto escrito de varias formas: montos, cuadre y advertencias exactos; reescritas de otra forma, 0 distintas", async () => {
    const { c, a } = await fresco();
    const azar = dado(60);
    const ventas = Array.from({ length: 400 }, (_, i) => {
      const m = Object.fromEntries(DOCE.map((k) => [k, azar(3) > 0 ? 0n : BigInt(azar(4) === 0 ? azar(9) : azar(5_000_000)) * (azar(3) === 0 ? -1n : 1n)]));
      const suma = Object.values(m).reduce((s, x) => s + x, 0n);
      const cuadra = azar(4) > 0;
      return { numero: String(i + 1), usd: azar(4) === 0, m: { ...m, total: cuadra ? suma : suma + (azar(2) === 0 ? 1n : -1n) } as Record<keyof Trece, bigint>, cuadra };
    });
    const archivo = (semilla: number) => {
      const z = dado(semilla);
      return txt(
        ventas.map((x) => ({
          "Nro CP o Doc. Nro Inicial (Rango)": x.numero,
          Moneda: x.usd ? "USD" : "PEN",
          "Tipo Cambio": x.usd ? "3.700" : "1.000",
          ...Object.fromEntries(Object.entries(COLUMNA_SIRE).map(([k, t]) => [t, escrito(x.m[k as keyof Trece], z, OPCIONALES.includes(k))])),
        })),
      );
    };
    const previa = await importar("vista-previa", a, c, archivo(1));
    expect(previa.status, previa.texto.slice(0, 300)).toBe(200);
    expect(previa.json).toMatchObject({ validas: 400, conError: 0 });
    expect(previa.json.filas.map((f: any) => f.advertencias.includes("descuadre"))).toEqual(ventas.map((x) => !x.cuadra));
    expect(await confirmado(a, c, archivo(2))).toMatchObject({ filasNuevas: 400, filasDistintas: 0 });

    const bd = await ventasBd(v, c.id);
    for (const x of ventas) {
      const esperado = Object.fromEntries(Object.entries(x.m).map(([k, n]) => [k, enTexto(n)]));
      expect(montosDe(bd.get(`01|F001|${x.numero}`)!), x.numero).toEqual(esperado);
    }
    const grilla = (await leer(`${base(c.id)}?tamano=todas`, a)).filas as any[];
    const cuadra = new Map(grilla.map((f) => [f.numero, f.cuadra]));
    expect(ventas.filter((x) => cuadra.get(x.numero) !== x.cuadra).map((x) => x.numero)).toEqual([]);
    for (const s of [3, 4]) expect(await confirmado(a, c, archivo(s))).toMatchObject({ filasNuevas: 0, filasIguales: 400, filasDistintas: 0 });
    expect(await ventasBd(v, c.id)).toEqual(bd);
    // Un céntimo de más en una sola columna sale distinta solo en esa.
    const [x] = ventas.filter((y) => y.m.exportacion === 0n);
    x!.m.exportacion = 1n;
    const p = await confirmado(a, c, archivo(5));
    expect(p).toMatchObject({ filasIguales: 399, filasDistintas: 1 });
    const [d] = await leer(`${base(c.id)}/propuestas/${p.id}/diferencias`, a);
    expect([d.numero, d.campos, d.valoresSire]).toEqual([x!.numero, ["exportacion"], { exportacion: "0.01" }]);
  });

  it("montos ilegibles o fuera de rango junto a muchos 0.00: el TXT se rechaza entero; el layout provisional da los motivos en orden; nada guardado", async () => {
    const { c, a } = await fresco();
    for (const malo of ["0.000", "00.00", "0.", ".00", "+0.00", "-", "--0.00", "0,00", "1000000000000.00", "007.00", "1.234", "0.00-", "NaN", "\u00a00.00"]) {
      for (const k of ["descuentoIgv", "total"] as const) {
        const r = await importar("confirmar", a, c, txt([{ [COLUMNA_SIRE[k]]: malo }]));
        expect([r.status, r.json?.codigo], `${k} «${malo}»`).toEqual([422, "filas_con_errores"]);
      }
    }
    const cabecera = [...CABECERA_VENTAS, "exportacion", "ivap"];
    const con = (n: number, extra: Partial<FilaV>, exportacion = "", ivap = "0.00") => [...celdasDe(fila("B001", n, extra)), exportacion, ivap];
    const r = await importar("vista-previa", a, c, csv([
      cabecera,
      con(1, {}),
      con(2, { igv: "" , total: "1.234" }),
      con(3, { moneda: "EUR" as never, baseGravada: "0.00", total: "00.00" }),
      con(4, { moneda: "EUR" as never }, "x"),
      con(5, { total: "118.01" }),
      con(6, { total: "120.5" }, "2.5"),
      con(7, { moneda: "USD" }, "0", "-0.00"),
    ]));
    expect(r.status, r.texto.slice(0, 300)).toBe(200);
    expect(r.json.filas.map((f: any) => [f.motivos, f.advertencias])).toEqual([
      [[], []],
      [["campo_obligatorio", "monto_invalido"], []],
      [["moneda_invalida", "monto_invalido"], []],
      [["moneda_invalida", "monto_invalido"], []],
      [[], ["descuadre"]],
      [[], []],
      [[], ["tipo_cambio_requerido"]],
    ]);
    expect(await ventasBd(v, c.id)).toEqual(new Map());
  });

  it("volver a importar tras corregir una exportación: el SIRE se compara con lo que trajo, la corrección queda y volver la deja como llegó", async () => {
    const { c, a } = await fresco();
    await confirmado(a, c, txt([{ "BI Gravada": "0", "IGV / IPM": "0", "Valor Facturado Exportación": "2000", "Total CP": "2000" }]));
    const id = (await ventasBd(v, c.id)).get("01|F001|1")!.id;
    expect((await post(c, `/${id}/corregir`, { versionBase: 1, montos: componentes({ exportacion: "2500.00" }) }, a)).status).toBe(200);
    const con = (exportacion: string) => txt([{ "BI Gravada": "0.00", "IGV / IPM": "0.0", "Valor Facturado Exportación": exportacion, "Total CP": exportacion }]);
    expect(await confirmado(a, c, con("2000.0"))).toMatchObject({ filasIguales: 1, filasDistintas: 0 });
    // Llega justo lo que puso el contador: es distinto de lo que trajo la primera vez y se avisa.
    const p = await confirmado(a, c, con("2500"));
    expect(p).toMatchObject({ filasIguales: 0, filasDistintas: 1 });
    const [d] = await leer(`${base(c.id)}/propuestas/${p.id}/diferencias`, a);
    expect([[...d.campos].sort(), d.valoresSire]).toEqual([["exportacion", "total"], { exportacion: "2500.00", total: "2500.00" }]);
    expect((await leer(`${base(c.id)}?tamano=todas`, a)).filas[0]).toMatchObject({ exportacion: "2500.00", total: "2500.00", version: 2, corregida: true });
    const r = await post(c, `/${id}/original`, { versionBase: 2 }, a);
    expect(r.body).toMatchObject({ exportacion: "2000.00", total: "2000.00", version: 3, corregida: false });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("060 adv 2 · cuerpos hostiles, ids ajenos y carreras", () => {
  it("las cinco nuevas con nulos, números, formas raras o claves de más: 400 en el alta, al corregir y en la vista, sin escribir nada", async () => {
    const c = await nuevo();
    const [id] = (await sembrarConNombre(v, E.tenantId, c.id, [factura(1, DISTINTOS)], { usuarioId: E.titular.id })) as [string];
    const raros: unknown[] = [null, 2000, 0, true, "", " 0.00", "0.00 ", "1e3", "2,000.00", "+5", "２.00", "1.234", "1000000000000.00", "NaN", ["1.00"], { a: 1 }];
    for (const k of OPCIONALES) {
      for (const x of raros) {
        const montos = { ...componentes({ baseGravada: "1.00" }), [k]: x };
        for (const [ruta, cuerpo] of [
          ["", { ...factura(9, { baseGravada: "1.00", total: "1.00" }), [k]: x }],
          [`/${id}/corregir`, { versionBase: 1, montos }],
          [`/${id}/corregir/vista`, { montos }],
        ] as const) {
          const r = await post(c, ruta, cuerpo);
          expect([r.status, r.body], `${ruta} ${k} ${JSON.stringify(x)}`).toEqual([400, { codigo: "solicitud_invalida" }]);
        }
      }
    }
    for (const extra of [{ total: "1.00" }, { valorFob: "1.00" }, { opGratuitas: "0.00" }, { descuento_base: "0.00" }, { exportación: "1.00" }]) {
      const r = await post(c, `/${id}/corregir`, { versionBase: 1, montos: { ...componentes({ baseGravada: "1.00" }), ...extra } });
      expect(r.status, JSON.stringify(extra)).toBe(400);
    }
    // En el alta una clave mal escrita se ignora: el cuadre exacto impide perder el monto.
    const mal = await post(c, "", { ...factura(9, { baseGravada: "1.00", total: "6.00" }), descuento_base: "5.00", Exportacion: "5.00" });
    expect([mal.status, mal.body]).toEqual([400, { codigo: "venta_descuadrada" }]);
    expect(await versionesBd(v, c.id)).toEqual([]);
    expect((await ventasBd(v, c.id)).size).toBe(1);
  });

  it("una exportación de otro cliente, otro periodo u otro estudio: 404 en todas las rutas y ninguna versión", async () => {
    const [c, otro] = [await nuevo(), await nuevo()];
    const ajeno = await v.estudio();
    const cAjeno = await v.cliente(ajeno);
    const f = factura(1, { exportacion: "2000.00", total: "2000.00" });
    const [id] = (await v.sembrarVentas(E.tenantId, c.id, [f], { usuarioId: E.titular.id })) as [string];
    const [idAjeno] = (await v.sembrarVentas(ajeno.tenantId, cAjeno.id, [f], { usuarioId: ajeno.titular.id })) as [string];
    const montos = componentes({ exportacion: "1.00" });
    const casos: [string, Actor, string, string][] = [
      ["otro cliente", contador, base(otro.id), id],
      ["otro periodo", contador, base(c.id, "202609"), id],
      ["venta de otro estudio en un cliente propio", contador, base(c.id), idAjeno],
      ["cliente de otro estudio", contador, base(cAjeno.id), idAjeno],
      ["desde el otro estudio", ajeno.titular, base(c.id), id],
      ["desde el otro estudio con su cliente", ajeno.titular, base(cAjeno.id), id],
    ];
    for (const [nombre, a, ruta, venta] of casos) {
      const respuestas = [
        await v.llamar(a, "POST", `${ruta}/${venta}/corregir`, { versionBase: 1, montos }),
        await v.llamar(a, "POST", `${ruta}/${venta}/corregir/vista`, { montos }),
        await v.llamar(a, "POST", `${ruta}/${venta}/cero`, { versionBase: 1 }),
        await v.llamar(a, "POST", `${ruta}/${venta}/original`, { versionBase: 1 }),
        await v.llamar(a, "GET", `${ruta}/${venta}/versiones`),
        await v.llamar(a, "GET", `${ruta}/${venta}/detalle`),
      ];
      expect(respuestas.map((r) => [r.status, r.body]), nombre).toEqual(Array(6).fill([404, { codigo: "no_encontrado" }]));
    }
    for (const x of [c, otro, cAjeno]) expect(await versionesBd(v, x.id)).toEqual([]);
  });

  it("corregir, poner en 0.00 e importar a la vez (8 rondas): gana una sola versión y lo importado se compara siempre con el original", async () => {
    const { c, a } = await fresco();
    const archivo = (n: number) => txt(Array.from({ length: n }, (_, i) => ({
      "Nro CP o Doc. Nro Inicial (Rango)": String(i + 1), "BI Gravada": "0", "IGV / IPM": "0", "Valor Facturado Exportación": "2000", "Total CP": "2000",
    })));
    await confirmado(a, c, archivo(1));
    for (let i = 1; i <= 8; i++) {
      const id = (await ventasBd(v, c.id)).get(`01|F001|${i}`)!.id;
      const [corregir, cero, p] = await Promise.all([
        post(c, `/${id}/corregir`, { versionBase: 1, montos: componentes({ exportacion: "2500.00" }) }, a),
        post(c, `/${id}/cero`, { versionBase: 1 }, a),
        confirmado(a, c, archivo(i + 1)),
      ]);
      expect([corregir.status, cero.status].sort(), `${corregir.text} ${cero.text}`).toEqual([200, 409]);
      expect(p).toMatchObject({ filasNuevas: 1, filasIguales: i, filasDistintas: 0 });
    }
    expect((await versionesBd(v, c.id)).map((x) => x.n)).toEqual(Array(8).fill(2));
  });

  it("ni los logs, ni los errores, ni la auditoría llevan los montos nuevos", async () => {
    const c = await nuevo();
    const [id] = (await sembrarConNombre(v, E.tenantId, c.id, [factura(1, { exportacion: "2000.00", total: "2000.00" })], { usuarioId: E.titular.id })) as [string];
    const canarios = ["7654321.17", "-4567.89", "-822.21", "31415.92", "1256.63"] as const;
    const [exportacion, descuentoBase, descuentoIgv, baseIvap, ivap] = canarios;
    const nuevas = { exportacion, descuentoBase, descuentoIgv, baseIvap, ivap };
    const total = enTexto(canarios.reduce((s, x) => s + centavos(x), 0n));
    const { resultado, logs } = await capturarLogs(async () => [
      await post(c, "", factura(2, { ...nuevas, total })),
      await post(c, "", factura(2, { ...nuevas, total })), // duplicada
      await post(c, "", factura(3, { ...nuevas, total: exportacion })), // descuadrada
      await post(c, `/${id}/corregir`, { versionBase: 1, montos: componentes(nuevas) }),
      await post(c, `/${id}/corregir`, { versionBase: 1, montos: componentes(nuevas) }), // versión vieja
      await post(c, `/${id}/corregir`, { versionBase: 2, montos: { ...componentes(nuevas), ivap: `${ivap}1` } }),
      await importar("confirmar", contador, c, txt([{ Ruc: c.ruc, "Valor Facturado Exportación": exportacion, "Dscto BI": `${descuentoBase}x` }])),
    ]);
    expect(resultado.map((r) => r.status)).toEqual([201, 409, 400, 200, 409, 400, 422]);
    const auditoria = JSON.stringify([
      await auditoriaCorreccion(v.b.sql, c.id),
      await v.b.sql("select accion, datos from auditoria where cliente_id = $1", [c.id]),
    ]);
    expect(auditoria).toContain("venta.corregida");
    const errores = resultado.filter((r) => r.status >= 400).map((r) => ("text" in r ? r.text : r.texto)).join("\n");
    for (const x of [...canarios, total]) {
      const sinSigno = x.replace("-", "");
      expect(logs, "logs").not.toContain(sinSigno);
      expect(errores, "errores").not.toContain(sinSigno);
      expect(auditoria, "auditoría").not.toContain(sinSigno);
    }
  });
});
