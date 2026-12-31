// Spec 059b · C1 (rojo). «Modificadas» de ventas, archivo y huella con montos corregidos o en 0.00 (R-9, R-10; CA-6, CA-8; plan
// «Dominio» y «Huella: igual sin correcciones, distinta con ellas»). Cambia 012b: `modificadas` ya no es 0 fijo.
// Contrato: `resumirCambios` (y `prepararArchivo`) de ventas cuenta en `modificadas` las ventas del SIRE no excluidas cuyos
// 8 montos vigentes difieren de los originales. Una manual es «agregada»; una excluida, «excluida». Sin versiones nuevas en la
// huella: entran los montos vigentes, como hoy.
import { describe, expect, it } from "vitest";
import { canonHuella, generarTxt, notasDeVentas, prepararArchivo, resumirCambios, ventaAFila } from "../index";
import type { ArchivoPreparado, FilaReemplazoVenta, ResumenCambiosVentas, VentaLeidaPlana } from "../index";
import { REGISTRO_PROVISIONAL } from "../formatos/registro";
import { lineasCrlf } from "../../tests/ayudas/filas-reemplazo";
import { CABECERA_VENTAS, comoExcluida, ventaLeida, ventaNum } from "../../tests/ayudas/filas-venta";

const F10 = ventaNum("01", "F001", "10", { montos: { baseGravada: "1000.00", igv: "180.00" } });
const F11 = ventaNum("01", "F001", "11", { montos: { baseGravada: "200.00", igv: "36.00" } });
const F12 = ventaNum("01", "F001", "12", { montos: { baseGravada: "500.00", igv: "90.00" } });
const B20 = ventaNum("03", "B001", "20", { montos: { exonerada: "300.00" } });
const BASE = [F10, F11, F12, B20];

type Parcial = NonNullable<NonNullable<Parameters<typeof ventaNum>[3]>["montos"]>;
/** La misma venta (mismo id y estado) con otros montos, como la deja la última versión. */
const con = (f: FilaReemplazoVenta, montos: Parcial): FilaReemplazoVenta => ({
  ...ventaNum(f.comprobante.tipo, f.comprobante.serie, f.comprobante.numero, { montos }),
  estado: f.estado,
});
const enCero = (f: FilaReemplazoVenta) => con(f, {});
const sustituir = (filas: FilaReemplazoVenta[], ...nuevas: FilaReemplazoVenta[]) => filas.map((f) => nuevas.find((n) => n.id === f.id) ?? f);
const F12_CORREGIDA = con(F12, { baseGravada: "550.00", igv: "99.00" });

const resumir = (o: FilaReemplazoVenta[], v: FilaReemplazoVenta[]): ResumenCambiosVentas => resumirCambios(o, v, CABECERA_VENTAS);
const conteos = (r: { modificadas: number; excluidas: number; agregadas: number }) => [r.modificadas, r.excluidas, r.agregadas];
const preparar = (original: FilaReemplazoVenta[], vigente: FilaReemplazoVenta[]): ArchivoPreparado =>
  prepararArchivo({ registro: REGISTRO_PROVISIONAL, libro: "ventas", cabecera: CABECERA_VENTAS, original, vigente, permitirProvisional: true });

describe("059b · modificadas de ventas", () => {
  it("una corregida del SIRE cuenta 1, con impacto +9.00", () => {
    const r = resumir(BASE, sustituir(BASE, F12_CORREGIDA));
    expect(conteos(r)).toEqual([1, 0, 0]);
    expect(r.impactoIgv.total.toString()).toBe("9.00");
  });

  it("devuelta al original no cuenta: 0 y 0.00", () => {
    const corregida = resumir(BASE, sustituir(BASE, F12_CORREGIDA));
    expect(corregida.modificadas).toBe(1);
    const r = resumir(BASE, sustituir(sustituir(BASE, F12_CORREGIDA), F12));
    expect(conteos(r)).toEqual([0, 0, 0]);
    expect(r.impactoIgv.total.toString()).toBe("0.00");
  });

  it("CA-8: F001-10 en 0.00 cuenta 1 y resta su IGV (−180.00)", () => {
    const r = resumir(BASE, sustituir(BASE, enCero(F10)));
    expect(conteos(r)).toEqual([1, 0, 0]);
    expect(r.impactoIgv.total.toString()).toBe("-180.00");
  });

  it("una manual corregida es «agregada», no «modificada»", () => {
    const manual: FilaReemplazoVenta = { ...ventaNum("03", "B001", "291", { montos: { baseGravada: "50.00", igv: "9.00" } }), estado: "agregada" };
    const r = resumir(BASE, [...sustituir(BASE, F12_CORREGIDA), manual]);
    expect(conteos(r)).toEqual([1, 0, 1]);
    expect(r.impactoIgv.total.toString()).toBe("18.00");
  });

  it("una excluida que estaba corregida cuenta solo como excluida y resta el IGV original", () => {
    const vigente = sustituir(BASE, comoExcluida(con(F11, { baseGravada: "300.00", igv: "54.00" })), F12_CORREGIDA);
    const r = resumir(BASE, vigente);
    expect(conteos(r)).toEqual([1, 1, 0]);
    expect(r.impactoIgv.total.toString()).toBe("-27.00");
  });

  it("varias corregidas cuentan una por venta", () => {
    const r = resumir(BASE, sustituir(BASE, F12_CORREGIDA, enCero(F10), con(B20, { exonerada: "310.00" })));
    expect(r.modificadas).toBe(3);
  });

  it.each([
    ["redistribuida con el mismo total", con(B20, { inafecta: "300.00" })],
    ["solo el IGV un céntimo", con(F12, { baseGravada: "500.00", igv: "90.01" })],
    ["solo el total (no cuadraba y se reenviaron los mismos 7)", con(F12, { baseGravada: "500.00", igv: "90.00", total: "600.00" })],
    ["solo ICBPER", con(F12, { baseGravada: "500.00", igv: "90.00", icbper: "0.50" })],
  ])("cambia un monto (%s): cuenta", (_n, nueva) => {
    expect(resumir(BASE, sustituir(BASE, nueva)).modificadas).toBe(1);
  });

  it("una USD puesta en 0.00 cuenta y resta su IGV en soles (−118.80)", () => {
    // 072 (R-6): la del SIRE trae los montos en soles (200.00 + 36.00 a 3.300 = 660.00 + 118.80); no se convierten otra vez.
    const usd = ventaNum("01", "F002", "1", { moneda: "USD", tipoCambio: "3.300", montos: { baseGravada: "660.00", igv: "118.80" } });
    const cero: FilaReemplazoVenta = { ...ventaNum("01", "F002", "1", { moneda: "USD", tipoCambio: "3.300", montos: {} }) };
    const r = resumir([usd], [cero]);
    expect(r.modificadas).toBe(1);
    expect(r.impactoIgv.total.toString()).toBe("-118.80");
  });

  it("lo que no son montos (los datos para SUNAT) no cuenta", () => {
    const conDatos: FilaReemplazoVenta = { ...F12, datosOficiales: { fechaVencimiento: "2026-10-30" } };
    expect(resumir(BASE, sustituir(BASE, conDatos)).modificadas).toBe(0);
  });

  it("prepararArchivo lleva el mismo conteo en su resumen", () => {
    expect(preparar(BASE, sustituir(BASE, F12_CORREGIDA)).resumen).toMatchObject({ modificadas: 1, excluidas: 0, agregadas: 0 });
  });
});

describe("059b · CA-8: en 0.00 la venta sigue en el archivo", () => {
  it("la línea de F001-10 sigue, con sus montos en 0.00, y el periodo es generable", () => {
    const vigente = sustituir(BASE, enCero(F10));
    const p = preparar(BASE, vigente);
    expect(p).toMatchObject({ generable: true, motivo: null });
    expect(p.resumen).toMatchObject({ modificadas: 1 });
    const lineas = lineasCrlf(generarTxt(vigente, CABECERA_VENTAS, { permitirProvisional: true, registro: REGISTRO_PROVISIONAL }).bytes);
    expect(lineas).toHaveLength(4);
    const f10 = lineas.find((l) => l.includes("|F001|10|"))!;
    expect(f10).toContain("0.00|0.00|0.00");
    expect(f10).not.toContain("1000.00");
    expect(f10).not.toContain("180.00");
  });
});

describe("059b · huella", () => {
  const huella = (original: FilaReemplazoVenta[], vigente: FilaReemplazoVenta[]): string => {
    const p = preparar(original, vigente);
    expect(p.canon).toBe(canonHuella({ cabecera: CABECERA_VENTAS, formato: p.resultado.formato, original, vigente }));
    return p.canon;
  };

  // Regresión (en verde desde antes): sin versiones, la huella es la de hoy; una fila de `db` que gane `version` y `corregida`
  // no la cambia. El literal se tomó del código anterior a la 059b.
  it("sin correcciones es idéntica a la de antes de la 059b", () => {
    const leida: VentaLeidaPlana = ventaLeida({ id: "v1" });
    const conVersion = { ...leida, version: 1, corregida: false } as VentaLeidaPlana;
    const fila = ventaAFila(conVersion);
    expect(fila).toEqual(ventaAFila(leida));
    expect(huella([fila], [fila])).toBe(CANON_SIN_CORRECCIONES);
  });

  it("con una corrección o en 0.00 es distinta; devuelta al original, la misma", () => {
    const sin = huella(BASE, BASE);
    const corregida = huella(BASE, sustituir(BASE, F12_CORREGIDA));
    const cero = huella(BASE, sustituir(BASE, enCero(F12)));
    expect(new Set([sin, corregida, cero]).size).toBe(3);
    expect(huella(BASE, sustituir(sustituir(BASE, F12_CORREGIDA), F12))).toBe(sin);
  });
});

// P-8 (plan 059b, cerrada por el usuario): una nota con todos sus montos vigentes en 0.00 ya no suma y no avisa, ni en el
// diálogo (`notasDeVentas`) ni en el previo. Contrato: `notasDeVentas` acepta `montos` (los de FilaReemplazoVenta) en cada venta.
describe("059b · P-8: una nota puesta en 0.00 ya no avisa", () => {
  const nota: FilaReemplazoVenta = {
    ...ventaNum("07", "FC01", "1", { montos: { baseGravada: "-200.00", igv: "-36.00" } }),
    datosOficiales: { modificado: { fecha: "2026-10-03", tipo: "01", serie: "F001", numero: "11" } },
  };
  const notaEnCero: FilaReemplazoVenta = { ...nota, montos: enCero(nota).montos };
  const filas = [...BASE, nota];
  const avisos = (vigente: FilaReemplazoVenta[]) => preparar(filas, vigente).avisos.filter((a) => (a.codigo as string) === "NOTA_DE_EXCLUIDA");

  it("no empareja; con montos, sí (aunque el total sea 0.00)", () => {
    expect(notasDeVentas(filas)).toEqual([{ notaId: nota.id, ventaId: F11.id }]);
    const compensada: FilaReemplazoVenta = { ...nota, montos: con(nota, { baseGravada: "-200.00", exonerada: "200.00" }).montos };
    expect(notasDeVentas(sustituir(filas, compensada))).toHaveLength(1);
    expect(notasDeVentas(sustituir(filas, notaEnCero))).toEqual([]);
  });

  it("el previo no avisa de la nota en 0.00 de una venta excluida", () => {
    expect(avisos(sustituir(filas, comoExcluida(F11)))).toHaveLength(1);
    expect(avisos(sustituir(filas, comoExcluida(F11), notaEnCero))).toEqual([]);
  });

  it("la venta puesta en 0.00 sigue emparejando con sus notas vigentes (el diálogo las nombra)", () => {
    expect(notasDeVentas(sustituir(filas, enCero(F11)))).toEqual([{ notaId: nota.id, ventaId: F11.id }]);
  });
});

const CANON_SIN_CORRECCIONES = [
  "h2\n",
  '[["20700000002","202610","ventas",null],["RVIE-REEMPLAZO","0-provisional",false],',
  '[["v1","original","03","B001","290",null,"-","2026-10-03","PEN",["100.00","18.00","0.00","0.00","0.00","0.00","0.00","118.00"],null,["","","",["","","","",""],""]]],',
  '[["v1","original","03","B001","290",null,"-","2026-10-03","PEN",["100.00","18.00","0.00","0.00","0.00","0.00","0.00","118.00"],null,["","","",["","","","",""],""]]]]',
].join("");
