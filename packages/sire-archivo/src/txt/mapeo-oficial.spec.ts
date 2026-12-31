import { describe, expect, it } from "vitest";
import type { FilaPropuestaSire, FilaVentaSire } from "../filas.js";
import { fixture } from "../pruebas/ayudas-http.js";
import { conCelda, sinColumna } from "../pruebas/ayudas-txt.js";
import { leerTxt } from "./leer-txt.js";
import { mapearCompras } from "./mapeo-compras.js";
import { mapearVentas } from "./mapeo-ventas.js";

// Spec 043 (T4; CA-7, CA-12; plan D-6 y apéndice A.4). El mapeo lee columnas NUEVAS de la propuesta por nombre y son OPCIONALES:
//  - Sin esas columnas (o sin su valor), las filas son EXACTAMENTE las de hoy (041 y 044): CA-12. Estas pruebas fijan el resultado
//    actual y ya pasan en verde; deben seguir verdes tras T5.
//  - Con ellas, cada fila trae además `datosOficiales` (CONTRATO que fija T4; mismo tipo que `DatosOficiales` del dominio):
//      { car?, fechaVencimiento? (AAAA-MM-DD), damAnio? (TEXTO "2026", nunca number),
//        modificado?: { fecha (AAAA-MM-DD), tipo, serie, numero, dam? }, nombreContraparte? }
//    La propiedad `datosOficiales` no existe si la fila no trae ninguno de los datos (no `{}`). El documento modificado solo
//    existe si trae alguno de sus datos; `dam` solo si la columna `COD. DAM O DSI` trae valor. Compras: CAR, vencimiento, DAM,
//    modificado (con `dam`). Ventas: vencimiento, modificado (sin `dam`), `nombreContraparte`; NUNCA `car` ni `damAnio`.
//  - Encabezados (apéndice A.4): `CAR SUNAT`, `Fecha Vcto/Pago`, `Año` (solo compras), `Fecha Emisión Doc Modificado`,
//    `Tipo CP Modificado`, `Serie CP Modificado`, `COD. DAM O DSI` (solo compras), `Nro CP Modificado` y, en ventas, el nombre del
//    cliente es `Apellidos Nombres/ Razón Social` (col. 13), NUNCA `Razon Social` (col. 2, el declarante).
//  - Fechas del export `DD/MM/AAAA` [I: valor confirmado con una propuesta real, A.6 punto 9].
// NOTA PARA T5: los fixtures de 041 YA traen `CAR SUNAT` y el documento modificado de las notas, así que `toEqual(ESPERADAS)` de
// `mapeo-compras.spec.ts` y `mapeo-ventas.spec.ts` y el «todo es string» de compras dejan de valer tal cual: T5 las ajusta
// (la fila gana `datosOficiales`). Aquí se compara SIN `datosOficiales` para fijar que el resto de la fila no cambia.
const ESPERADO = { ruc: "20700000002", periodo: "202610" } as const;
const COMPRAS = fixture("compras-propuesta-202610.txt");
const VENTAS = fixture("ventas-propuesta-202610.txt");

type Datos = Record<string, unknown>;
type ConDatos<T> = T & { datosOficiales?: Datos };

const compras = (b: Uint8Array): ConDatos<FilaPropuestaSire>[] => mapearCompras(leerTxt(b), ESPERADO);
/** 060a: FOB y gratuitas «sin dato» pueden llegar como `null`; se quitan antes de comparar (ausente = sin dato). */
const ventas = (b: Uint8Array): ConDatos<FilaVentaSire>[] =>
  mapearVentas(leerTxt(b), ESPERADO).map(
    (f) => Object.fromEntries(Object.entries(f).filter(([, v]) => v !== null)) as unknown as ConDatos<FilaVentaSire>,
  );
/** La fila sin los datos nuevos: lo que 041 y 044 devuelven hoy. */
const sinDatos = <T extends object>(filas: readonly ConDatos<T>[]): T[] =>
  filas.map((f) => {
    const { datosOficiales: _quitada, ...resto } = f as ConDatos<T> & { datosOficiales?: unknown };
    void _quitada;
    return resto as unknown as T;
  });

const CERO = "0.00";
function filaC(p: Partial<FilaPropuestaSire> & Pick<FilaPropuestaSire, "serie" | "numero" | "rucContraparte" | "razonSocialContraparte" | "fechaEmision" | "total">): FilaPropuestaSire {
  return { tipo: "01", tipoDocContraparte: "6", moneda: "PEN", biDg: CERO, igvDg: CERO, biDgng: CERO, igvDgng: CERO, biDng: CERO, igvDng: CERO, noGravado: CERO, isc: CERO, icbper: CERO, otros: CERO, ...p };
}
/** Las 9 filas de compras de HOY (copia de `mapeo-compras.spec.ts`): la línea base de CA-12. */
const COMPRAS_HOY: FilaPropuestaSire[] = [
  filaC({ serie: "F001", numero: "1040", rucContraparte: "20700000011", razonSocialContraparte: "PRUEBA PROVEEDOR ISC S.A.C.", fechaEmision: "2026-10-05", biDg: "770.00", total: "770.00" }),
  filaC({ serie: "F001", numero: "2056", rucContraparte: "20700000045", razonSocialContraparte: "PRUEBA PROVEEDOR MIXTO S.A.C.", fechaEmision: "2026-10-06", biDg: "21.48", igvDg: "1.61", total: "23.09" }),
  filaC({ serie: "F001", numero: "3064", rucContraparte: "20700000053", razonSocialContraparte: "PRUEBA PROVEEDOR BOLSAS S.A.C.", fechaEmision: "2026-10-07", biDg: "100.00", igvDg: "18.00", icbper: "1.50", total: "119.50" }),
  filaC({ serie: "F001", numero: "4062", rucContraparte: "20700000061", razonSocialContraparte: "PRUEBA PROVEEDOR USD S.A.C.", fechaEmision: "2026-10-08", moneda: "USD", tipoCambio: "3.300", biDg: "0.50", igvDg: "0.10", total: "0.60" }),
  filaC({ serie: "F001", numero: "5070", rucContraparte: "20700000070", razonSocialContraparte: "PRUEBA PROVEEDOR CALZADO S.A.C.", fechaEmision: "2026-10-09", biDg: "150.00", igvDg: "27.00", total: "177.00" }),
  filaC({ tipo: "07", serie: "F001", numero: "6", rucContraparte: "20700000096", razonSocialContraparte: "PRUEBA PROVEEDOR GENERICO S.A.C.", fechaEmision: "2026-10-12", biDg: "-50.00", igvDg: "-9.00", total: "-59.00" }),
  filaC({ serie: "F003", numero: "20", rucContraparte: "20700000045", razonSocialContraparte: "PRUEBA PROVEEDOR MIXTO S.A.C.", fechaEmision: "2026-10-13", biDg: "100.00", igvDg: "18.00", biDgng: "50.00", igvDgng: "9.00", total: "177.00" }),
  filaC({ serie: "F002", numero: "10", rucContraparte: "20700000096", razonSocialContraparte: "PRUEBA PROVEEDOR GENERICO S.A.C.", fechaEmision: "2026-10-14", noGravado: "120.00", total: "120.00" }),
  filaC({ serie: "F002", numero: "11", rucContraparte: "20700000096", razonSocialContraparte: "PRUEBA PROVEEDOR GENERICO S.A.C.", fechaEmision: "2026-10-15", noGravado: "80.00", total: "80.00" }),
];

// 060a: el lector trae además exportación, descuentos e IVAP, en 0.00 en este fixture.
const NUEVAS_060 = { exportacion: CERO, descuentoBase: CERO, descuentoIgv: CERO, baseIvap: CERO, ivap: CERO };
function filaV(p: Partial<FilaVentaSire> & Pick<FilaVentaSire, "serie" | "numero" | "fechaEmision" | "total" | "docContraparte">): FilaVentaSire {
  return { tipo: "01", moneda: "PEN", baseGravada: CERO, igv: CERO, exonerada: CERO, inafecta: CERO, isc: CERO, icbper: CERO, otros: CERO, ...NUEVAS_060, ...p };
}
/** Las 8 filas de ventas de HOY (copia de `mapeo-ventas.spec.ts`). */
const VENTAS_HOY: FilaVentaSire[] = [
  filaV({ serie: "F001", numero: "10", tipoDocContraparte: "6", docContraparte: "20700000096", fechaEmision: "2026-10-02", baseGravada: "500.00", igv: "90.00", total: "590.00" }),
  filaV({ serie: "F001", numero: "11", tipoDocContraparte: "6", docContraparte: "20700000045", fechaEmision: "2026-10-03", baseGravada: "1837.50", igv: "330.75", total: "2168.25" }),
  filaV({ tipo: "03", serie: "B001", numero: "290", docContraparte: "-", fechaEmision: "2026-10-04", baseGravada: "100.00", igv: "18.00", total: "118.00" }),
  filaV({ tipo: "03", serie: "B001", numero: "292", docContraparte: "-", fechaEmision: "2026-10-04", baseGravada: "50.00", igv: "9.00", icbper: "0.50", total: "59.50" }),
  filaV({ tipo: "07", serie: "F001", numero: "1", tipoDocContraparte: "6", docContraparte: "20700000096", fechaEmision: "2026-10-10", baseGravada: "-50.00", igv: "-9.00", total: "-59.00" }),
  filaV({ serie: "F002", numero: "1", tipoDocContraparte: "6", docContraparte: "20700000061", fechaEmision: "2026-10-11", moneda: "USD", tipoCambio: "3.300", baseGravada: "660.00", igv: "118.80", total: "778.80" }), // 072: en soles (US$ 236.00 a 3.300)
  filaV({ serie: "F001", numero: "12", tipoDocContraparte: "6", docContraparte: "20700000100", fechaEmision: "2026-10-12", exonerada: "150.00", total: "150.00" }),
  filaV({ serie: "F001", numero: "13", tipoDocContraparte: "6", docContraparte: "20700000045", fechaEmision: "2026-10-13", inafecta: "80.00", total: "80.00" }),
];

/** Todas las columnas nuevas del export de compras / ventas (apéndice A.4). */
const COLUMNAS_NUEVAS_COMPRAS = ["CAR SUNAT", "Fecha Vcto/Pago", "Año", "Fecha Emisión Doc Modificado", "Tipo CP Modificado", "Serie CP Modificado", "COD. DAM O DSI", "Nro CP Modificado"] as const;
const COLUMNAS_NUEVAS_VENTAS = ["CAR SUNAT", "Fecha Vcto/Pago", "Fecha Emisión Doc Modificado", "Tipo CP Modificado", "Serie CP Modificado", "Nro CP Modificado", "Apellidos Nombres/ Razón Social"] as const;
const sinNuevas = (b: Uint8Array, columnas: readonly string[]): Uint8Array => columnas.reduce((acc, c) => sinColumna(acc, c), b);

// =================================================================================================
describe("mapeo de compras · CA-12 sin regresiones", () => {
  it("fixture base: sin los datos nuevos, las 9 filas son exactamente las de hoy", () => {
    expect(sinDatos(compras(COMPRAS))).toEqual(COMPRAS_HOY);
  });

  it("export SIN ninguna de las columnas nuevas: las mismas 9 filas y ninguna trae `datosOficiales`", () => {
    const filas = compras(sinNuevas(COMPRAS, COLUMNAS_NUEVAS_COMPRAS));
    expect(filas).toEqual(COMPRAS_HOY);
    for (const f of filas) expect(f).not.toHaveProperty("datosOficiales");
  });

  it("cada columna nueva es opcional por separado: quitar una cualquiera no rompe ni cambia el resto de la fila", () => {
    for (const c of COLUMNAS_NUEVAS_COMPRAS) {
      expect(sinDatos(compras(sinColumna(COMPRAS, c))), `sin ${c}`).toEqual(COMPRAS_HOY);
    }
  });

  it("columnas permutadas y columna extra: las mismas filas de hoy (sin los datos nuevos)", () => {
    expect(sinDatos(compras(fixture("compras-propuesta-202610-permutado.txt")))).toEqual(COMPRAS_HOY);
    expect(sinDatos(compras(fixture("compras-propuesta-202610-columna-extra.txt")))).toEqual(COMPRAS_HOY);
  });
});

describe("mapeo de compras · CA-7 datos nuevos cuando vienen", () => {
  it("fixture base: el CAR de cada fila y el documento modificado de la nota de crédito, en `datosOficiales`", () => {
    const cars = ["CARPRUEBA1040", "CARPRUEBA2056", "CARPRUEBA3064", "CARPRUEBA4062", "CARPRUEBA5070", "CARPRUEBA6", "CARPRUEBA20", "CARPRUEBA10", "CARPRUEBA11"];
    const esperados = cars.map((car) => ({ car }) as Datos);
    esperados[5] = { car: "CARPRUEBA6", modificado: { fecha: "2026-10-05", tipo: "01", serie: "F001", numero: "1040" } };
    expect(compras(COMPRAS).map((f) => f.datosOficiales)).toEqual(esperados);
  });

  it("la fila sin documento modificado no trae `modificado` (ni un objeto con cadenas vacías), y sin DAM no trae `dam`", () => {
    const filas = compras(COMPRAS);
    for (const [i, f] of filas.entries()) {
      if (i === 5) continue;
      expect(f.datosOficiales, `fila ${i}`).not.toHaveProperty("modificado");
    }
    expect(filas[5]!.datosOficiales!.modificado).not.toHaveProperty("dam");
  });

  it("fecha de vencimiento DD/MM/AAAA -> AAAA-MM-DD", () => {
    const f = compras(conCelda(COMPRAS, 1, "Fecha Vcto/Pago", "20/11/2026"))[0]!;
    expect(f.datosOficiales).toEqual({ car: "CARPRUEBA1040", fechaVencimiento: "2026-11-20" });
  });

  it("DAM: año como TEXTO y documento modificado con su código de aduana", () => {
    let b = conCelda(COMPRAS, 2, "Tipo CP/Doc.", "50");
    b = conCelda(b, 2, "Año", "2026");
    b = conCelda(b, 6, "Tipo CP Modificado", "50");
    b = conCelda(b, 6, "COD. DAM O DSI", "118");
    const filas = compras(b);
    expect(filas[1]!.datosOficiales).toEqual({ car: "CARPRUEBA2056", damAnio: "2026" });
    expect(typeof filas[1]!.datosOficiales!.damAnio).toBe("string");
    expect(filas[5]!.datosOficiales).toEqual({
      car: "CARPRUEBA6",
      modificado: { fecha: "2026-10-05", tipo: "50", serie: "F001", dam: "118", numero: "1040" },
    });
  });

  it("el resto de la fila no cambia por traer los datos nuevos (montos, fechas, proveedor)", () => {
    let b = conCelda(COMPRAS, 1, "Fecha Vcto/Pago", "20/11/2026");
    b = conCelda(b, 2, "Año", "2026");
    expect(sinDatos(compras(b))).toEqual(COMPRAS_HOY);
  });

  it("sin el CAR en una fila (celda vacía) la fila no trae `car`", () => {
    const f = compras(conCelda(COMPRAS, 1, "CAR SUNAT", ""))[0]!;
    expect(f).not.toHaveProperty("datosOficiales");
  });
});

// =================================================================================================
describe("mapeo de ventas · CA-12 sin regresiones", () => {
  it("fixture base: sin los datos nuevos, las 8 filas son exactamente las de hoy", () => {
    expect(sinDatos(ventas(VENTAS))).toEqual(VENTAS_HOY);
  });

  it("export SIN ninguna de las columnas nuevas: las mismas 8 filas y ninguna trae `datosOficiales`", () => {
    const filas = ventas(sinNuevas(VENTAS, COLUMNAS_NUEVAS_VENTAS));
    expect(filas).toEqual(VENTAS_HOY);
    for (const f of filas) expect(f).not.toHaveProperty("datosOficiales");
  });

  it("cada columna nueva es opcional por separado", () => {
    for (const c of COLUMNAS_NUEVAS_VENTAS) {
      expect(sinDatos(ventas(sinColumna(VENTAS, c))), `sin ${c}`).toEqual(VENTAS_HOY);
    }
  });

  it("columnas permutadas y columna extra: las mismas filas de hoy (sin los datos nuevos)", () => {
    expect(sinDatos(ventas(fixture("ventas-propuesta-202610-permutado.txt")))).toEqual(VENTAS_HOY);
    expect(sinDatos(ventas(fixture("ventas-propuesta-202610-columna-extra.txt")))).toEqual(VENTAS_HOY);
  });
});

describe("mapeo de ventas · CA-7 datos nuevos cuando vienen", () => {
  it("fixture base: nombre del cliente (columna 13, no el declarante) y documento modificado de la nota de crédito", () => {
    const esperados: (Datos | undefined)[] = [
      { nombreContraparte: "PRUEBA PROVEEDOR GENERICO S.A.C." },
      { nombreContraparte: "PRUEBA PROVEEDOR MIXTO S.A.C." },
      undefined, // boleta a consumidor final: sin nombre
      undefined,
      { nombreContraparte: "PRUEBA PROVEEDOR GENERICO S.A.C.", modificado: { fecha: "2026-10-05", tipo: "01", serie: "F001", numero: "10" } },
      { nombreContraparte: "PRUEBA PROVEEDOR USD S.A.C." },
      { nombreContraparte: "PRUEBA CONTRIBUYENTE HUANUCO S.A.C." },
      { nombreContraparte: "PRUEBA PROVEEDOR MIXTO S.A.C." },
    ];
    const filas = ventas(VENTAS);
    expect(filas.map((f) => f.datosOficiales)).toEqual(esperados);
    for (const f of filas) expect(f.datosOficiales?.nombreContraparte).not.toBe("PRUEBA CONTRIBUYENTE S.A.C."); // el declarante
  });

  it("ventas nunca guarda `car` ni `damAnio` aunque el export traiga CAR SUNAT", () => {
    for (const f of ventas(VENTAS)) {
      expect(f.datosOficiales ?? {}).not.toHaveProperty("car");
      expect(f.datosOficiales ?? {}).not.toHaveProperty("damAnio");
      expect(f.datosOficiales?.modificado ?? {}).not.toHaveProperty("dam");
    }
  });

  it("fecha de vencimiento (tipo 14) DD/MM/AAAA -> AAAA-MM-DD", () => {
    let b = conCelda(VENTAS, 1, "Tipo CP/Doc.", "14");
    b = conCelda(b, 1, "Fecha Vcto/Pago", "15/11/2026");
    expect(ventas(b)[0]!.datosOficiales).toEqual({ nombreContraparte: "PRUEBA PROVEEDOR GENERICO S.A.C.", fechaVencimiento: "2026-11-15" });
  });

  it("el resto de la fila no cambia por traer los datos nuevos", () => {
    const b = conCelda(VENTAS, 1, "Fecha Vcto/Pago", "15/11/2026");
    expect(sinDatos(ventas(b))).toEqual(VENTAS_HOY);
  });
});
