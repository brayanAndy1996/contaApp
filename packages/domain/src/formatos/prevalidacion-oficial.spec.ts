// Spec 043 (T2, rojo): condicionales de los formatos oficiales en la prevalidación (CA-5, R-4, C-2 a C-4).
// Contrato (plan, Contratos y Apéndice A; códigos nuevos en CodigoError):
//  - `prevalidar(filas, { cabecera, registro })` con un formato oficial devuelve `apto: false` y un error por cada
//    condicional que falta, con su `codigo` y el nombre de campo del anexo (`campo`); `generarTxt` no genera.
//  - FALTA_VENCIMIENTO (campo `fechaVencimiento`): tipo 14 en los dos libros; en el RCE también 46 y 50 a 54.
//  - FALTA_DOC_MODIFICADO (campos `modFecha`, `modTipo`, `modSerie`, `modNumero`): NC/ND 07, 08, 87, 88, un error
//    por cada dato del documento modificado que falta o viene vacío.
//  - RCE: los tipos 91, 97 y 98 no se admiten en el reemplazo (error en `tipoComprobante`; el código lo elige T3).
//  - DAM_ANIO (campo `damAnio`): tipos 50 a 54 sin año válido (> 1981 y ≤ año del periodo).
//  - RVIE: FALTA_NOMBRE_CLIENTE (campo `nombreContraparte`) en facturas sin cliente y en boletas 03/12 de 700.00 o más.
//    NC/ND y los demás tipos exceptuados no lo exigen.
//  - Texto con `|`, `/` o `\`: CARACTER_NO_PERMITIDO en el campo de texto.
//  - `MONTO_FUERA_DE_RANGO` (más de 12 enteros) no se alcanza con filas válidas: `Money` ya limita a 12 enteros.
import { describe, expect, it } from "vitest";
import { ArchivoNoPrevalidadoError, generarTxt, prevalidar } from "../index";
import type { FilaReemplazo, FilaReemplazoVenta, ResultadoPrevalidacion } from "../index";
import {
  CAB_RCE,
  CAB_RVIE,
  CLIENTE_UNO,
  CONSUMIDOR_FINAL,
  PROV_ADUANAS,
  PROV_UNO,
  compra,
  registroRce,
  registroRvie,
  venta,
} from "../../tests/ayudas/oficial";

const rce = (filas: readonly FilaReemplazo[], cabecera = CAB_RCE): ResultadoPrevalidacion =>
  prevalidar(filas, { cabecera, registro: registroRce() });
const rvie = (filas: readonly FilaReemplazoVenta[]): ResultadoPrevalidacion =>
  prevalidar(filas, { cabecera: CAB_RVIE, registro: registroRvie() });
/** `codigo:campo` de cada error, ordenado, para comparar sin depender del orden de salida. */
const claves = (r: ResultadoPrevalidacion): string[] => r.errores.map((e) => `${e.codigo}:${e.campo}`).sort();
const MOD = { fecha: "2026-10-01", tipo: "01", serie: "F001", numero: "9" } as const;
const CAMPOS_MOD = ["modFecha", "modNumero", "modSerie", "modTipo"];

// ---------------------------------------------------------------- RCE
describe("CA-5 · RCE: vencimiento o fecha de pago (C-2)", () => {
  const con = (tipo: string, datos: object = {}) =>
    compra({ biDg: "100.00", igvDg: "18.00" }, {
      tipo, serie: tipo === "14" || tipo === "46" ? "0001" : "118", numero: "1234",
      proveedor: tipo === "14" || tipo === "46" ? PROV_UNO : PROV_ADUANAS,
      datosOficiales: { damAnio: "2026", ...datos },
    });

  it("el tipo 14 sin fecha de vencimiento no es apto: FALTA_VENCIMIENTO en fechaVencimiento", () => {
    const r = rce([con("14")]);
    expect(r.apto).toBe(false);
    expect(claves(r)).toContain("FALTA_VENCIMIENTO:fechaVencimiento");
  });

  it.each(["46", "50", "51", "52", "53", "54"])("el tipo %s sin fecha de pago no es apto", (tipo) => {
    const r = rce([con(tipo)]);
    expect(r.apto).toBe(false);
    expect(claves(r)).toContain("FALTA_VENCIMIENTO:fechaVencimiento");
  });

  it.each(["14", "46", "50", "51", "52", "53", "54"])("el tipo %s con fecha sí es apto", (tipo) => {
    const r = rce([con(tipo, { fechaVencimiento: "2026-10-06" })]);
    expect(claves(r)).not.toContain("FALTA_VENCIMIENTO:fechaVencimiento");
    expect(r.apto).toBe(true);
  });

  it.each(["01", "03", "12"])("el tipo %s no necesita fecha de vencimiento", (tipo) => {
    const r = rce([compra({ biDg: "100.00", igvDg: "18.00" }, { tipo })]);
    expect(r.apto).toBe(true);
  });

  it("generarTxt no genera: lanza ArchivoNoPrevalidadoError con el código", () => {
    let error: unknown;
    try {
      generarTxt([con("14")], CAB_RCE, { permitirProvisional: true, registro: registroRce() });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ArchivoNoPrevalidadoError);
    expect(claves((error as ArchivoNoPrevalidadoError).resultado)).toContain("FALTA_VENCIMIENTO:fechaVencimiento");
  });
});

describe("CA-5 · RCE: documento modificado de NC y ND", () => {
  const nota = (tipo: string, modificado?: object) =>
    compra(
      tipo === "08" || tipo === "88" ? { biDg: "20.00", igvDg: "3.60" } : { biDg: "-100.00", igvDg: "-18.00" },
      { tipo, serie: "F001", numero: "55", ...(modificado === undefined ? {} : { datosOficiales: { modificado: modificado as never } }) },
    );

  it.each(["07", "08", "87", "88"])("el tipo %s sin documento modificado: un FALTA_DOC_MODIFICADO por cada dato", (tipo) => {
    const r = rce([nota(tipo)]);
    expect(r.apto).toBe(false);
    expect(r.errores.filter((e) => e.codigo === "FALTA_DOC_MODIFICADO").map((e) => e.campo).sort()).toEqual(CAMPOS_MOD);
  });

  it.each(["07", "08", "87", "88"])("el tipo %s con documento modificado completo es apto", (tipo) => {
    expect(rce([nota(tipo, MOD)]).apto).toBe(true);
  });

  it.each([
    ["fecha", "modFecha"],
    ["tipo", "modTipo"],
    ["serie", "modSerie"],
    ["numero", "modNumero"],
  ])("sin %s del documento modificado: solo falta %s", (dato, campo) => {
    const r = rce([nota("07", { ...MOD, [dato]: "" })]);
    expect(r.apto).toBe(false);
    expect(claves(r)).toEqual([`FALTA_DOC_MODIFICADO:${campo}`]);
  });

  it("una factura 01 no exige documento modificado", () => {
    expect(rce([compra({ biDg: "100.00", igvDg: "18.00" })]).apto).toBe(true);
  });
});

describe("CA-5 · RCE: tipos 91, 97 y 98 no se admiten en el reemplazo (C-4)", () => {
  it.each(["91", "97", "98"])("el tipo %s da un error en tipoComprobante", (tipo) => {
    const f = compra({ biDg: "-100.00", igvDg: "-18.00" }, {
      tipo, serie: "F001", numero: "7", datosOficiales: { modificado: MOD },
    });
    const r = rce([f]);
    expect(r.apto).toBe(false);
    expect(r.errores.some((e) => e.campo === "tipoComprobante")).toBe(true);
  });
});

describe("CA-5 · RCE: año de la DAM (DAM_ANIO)", () => {
  const dam = (damAnio?: string, tipo = "50") =>
    compra({ biDg: "1000.00", igvDg: "180.00" }, {
      tipo, serie: "118", numero: "123456", fecha: "2026-10-06", proveedor: PROV_ADUANAS,
      datosOficiales: { fechaVencimiento: "2026-10-06", ...(damAnio === undefined ? {} : { damAnio }) },
    });

  it.each(["50", "51", "52", "53", "54"])("el tipo %s sin año de DAM: DAM_ANIO en damAnio", (tipo) => {
    const r = rce([dam(undefined, tipo)]);
    expect(r.apto).toBe(false);
    expect(claves(r)).toEqual(["DAM_ANIO:damAnio"]);
  });

  it.each(["1981", "1900", "0000", "2027", "20260", "26"])("el año %s no es válido", (anio) => {
    const r = rce([dam(anio)]);
    expect(r.apto).toBe(false);
    expect(r.errores.some((e) => e.campo === "damAnio")).toBe(true);
  });

  it.each(["1982", "2020", "2026"])("el año %s es válido (mayor que 1981 y no mayor que el año del periodo)", (anio) => {
    expect(rce([dam(anio)]).apto).toBe(true);
  });
});

describe("CA-5 · RCE: texto con `|`, `/` o `\\`", () => {
  const CAMBIA = ["A|B SAC", "A/B SAC", "A\\B SAC"];

  it.each(CAMBIA)("la razón social del proveedor %s es CARACTER_NO_PERMITIDO en razonSocial", (texto) => {
    const f = compra({ biDg: "100.00", igvDg: "18.00" }, { proveedor: { ...PROV_UNO, razonSocial: texto } });
    const r = rce([f]);
    expect(r.apto).toBe(false);
    expect(claves(r)).toEqual(["CARACTER_NO_PERMITIDO:razonSocial"]);
  });

  it.each(CAMBIA)("la razón social del declarante %s es CARACTER_NO_PERMITIDO en razonSocialDeclarante", (texto) => {
    const r = rce([compra({ biDg: "100.00", igvDg: "18.00" })], { ...CAB_RCE, razonSocialDeclarante: texto });
    expect(r.apto).toBe(false);
    expect(claves(r)).toContain("CARACTER_NO_PERMITIDO:razonSocialDeclarante");
  });

  it("la razón social del declarante es obligatoria con el formato oficial", () => {
    const sinRazon = { rucDeclarante: CAB_RCE.rucDeclarante, periodo: CAB_RCE.periodo, libro: CAB_RCE.libro };
    const r = rce([compra({ biDg: "100.00", igvDg: "18.00" })], sinRazon);
    expect(r.apto).toBe(false);
    expect(claves(r)).toContain("CAMPO_OBLIGATORIO:razonSocialDeclarante");
  });

  it("una serie con `/` no pasa el patrón de la serie", () => {
    const r = rce([compra({ biDg: "100.00", igvDg: "18.00" }, { serie: "F/01", id: "serie-con-barra" })]);
    expect(r.apto).toBe(false);
    expect(r.errores.some((e) => e.campo === "serie")).toBe(true);
  });
});

// ---------------------------------------------------------------- RVIE
describe("CA-5 · RVIE: vencimiento del tipo 14", () => {
  const f14 = (datos: object = {}) =>
    venta({ baseGravada: "100.00", igv: "18.00" }, {
      tipo: "14", serie: "0001", numero: "4455", fecha: "2026-10-10", contraparte: CONSUMIDOR_FINAL,
      ...(Object.keys(datos).length === 0 ? {} : { datosOficiales: datos }),
    });

  it("el tipo 14 sin fecha de vencimiento no es apto: FALTA_VENCIMIENTO en fechaVencimiento", () => {
    const r = rvie([f14()]);
    expect(r.apto).toBe(false);
    expect(claves(r)).toEqual(["FALTA_VENCIMIENTO:fechaVencimiento"]);
  });

  it("con fecha de vencimiento es apto (el cliente es opcional en el 14)", () => {
    expect(rvie([f14({ fechaVencimiento: "2026-11-05" })]).apto).toBe(true);
  });

  it("una factura 01 no necesita fecha de vencimiento", () => {
    const f = venta({ baseGravada: "100.00", igv: "18.00" }, { tipo: "01", serie: "F001", numero: "1", contraparte: CLIENTE_UNO, datosOficiales: { nombreContraparte: "CLIENTE UNO SAC" } });
    expect(claves(rvie([f]))).not.toContain("FALTA_VENCIMIENTO:fechaVencimiento");
  });
});

describe("CA-5 · RVIE: documento modificado de NC y ND", () => {
  const nota = (tipo: string, modificado?: object) =>
    venta(
      tipo === "08" || tipo === "88" ? { baseGravada: "20.00", igv: "3.60" } : { baseGravada: "-50.00", igv: "-9.00" },
      { tipo, serie: "F001", numero: "1", fecha: "2026-10-12", contraparte: CLIENTE_UNO, datosOficiales: { nombreContraparte: "CLIENTE UNO SAC", ...(modificado === undefined ? {} : { modificado: modificado as never }) } },
    );

  it.each(["07", "08", "87", "88"])("el tipo %s sin documento modificado: un FALTA_DOC_MODIFICADO por cada dato", (tipo) => {
    const r = rvie([nota(tipo)]);
    expect(r.apto).toBe(false);
    expect(r.errores.filter((e) => e.codigo === "FALTA_DOC_MODIFICADO").map((e) => e.campo).sort()).toEqual(CAMPOS_MOD);
  });

  it.each(["07", "08", "87", "88"])("el tipo %s con documento modificado completo es apto", (tipo) => {
    expect(rvie([nota(tipo, MOD)]).apto).toBe(true);
  });

  it.each([
    ["fecha", "modFecha"],
    ["tipo", "modTipo"],
    ["serie", "modSerie"],
    ["numero", "modNumero"],
  ])("sin %s del documento modificado: solo falta %s", (dato, campo) => {
    const r = rvie([nota("07", { ...MOD, [dato]: "" })]);
    expect(r.apto).toBe(false);
    expect(claves(r)).toEqual([`FALTA_DOC_MODIFICADO:${campo}`]);
  });

  it("una NC al consumidor final no necesita cliente (tipo exceptuado)", () => {
    const f = venta({ baseGravada: "-50.00", igv: "-9.00" }, {
      tipo: "07", serie: "F001", numero: "1", fecha: "2026-10-12", contraparte: CONSUMIDOR_FINAL,
      datosOficiales: { modificado: MOD },
    });
    expect(rvie([f]).apto).toBe(true);
  });
});

describe("CA-5 · RVIE: cliente obligatorio en facturas y en boletas de 700.00 o más (C-3)", () => {
  const factura = (contraparte: FilaReemplazoVenta["contraparte"], nombre?: string) =>
    venta({ baseGravada: "200.00", igv: "36.00" }, {
      tipo: "01", serie: "F001", numero: "10", fecha: "2026-10-01", contraparte,
      ...(nombre === undefined ? {} : { datosOficiales: { nombreContraparte: nombre } }),
    });
  const boleta = (tipo: "03" | "12", montos: { baseGravada: string; igv: string }, contraparte: FilaReemplazoVenta["contraparte"] = CONSUMIDOR_FINAL, nombre?: string) =>
    venta(montos, {
      tipo, serie: "B001", numero: "291", fecha: "2026-10-04", contraparte,
      ...(nombre === undefined ? {} : { datosOficiales: { nombreContraparte: nombre } }),
    });
  const DE_700 = { baseGravada: "593.22", igv: "106.78" }; // total 700.00
  const DE_699 = { baseGravada: "593.21", igv: "106.78" }; // total 699.99

  it("factura con documento pero sin nombre: FALTA_NOMBRE_CLIENTE en nombreContraparte", () => {
    const r = rvie([factura(CLIENTE_UNO)]);
    expect(r.apto).toBe(false);
    expect(claves(r)).toEqual(["FALTA_NOMBRE_CLIENTE:nombreContraparte"]);
  });

  it("factura al consumidor final (sin documento ni nombre): no es apta y pide el nombre", () => {
    const r = rvie([factura(CONSUMIDOR_FINAL)]);
    expect(r.apto).toBe(false);
    expect(claves(r)).toContain("FALTA_NOMBRE_CLIENTE:nombreContraparte");
  });

  it("factura con nombre pero sin documento: no es apta", () => {
    const r = rvie([factura(CONSUMIDOR_FINAL, "CLIENTE UNO SAC")]);
    expect(r.apto).toBe(false);
    expect(r.errores.some((e) => e.campo === "tipoDocContraparte" || e.campo === "docContraparte")).toBe(true);
  });

  it("factura completa es apta", () => {
    expect(rvie([factura(CLIENTE_UNO, "CLIENTE UNO SAC")]).apto).toBe(true);
  });

  it.each(["03", "12"] as const)("boleta %s de 700.00 al consumidor final no es apta", (tipo) => {
    const r = rvie([boleta(tipo, DE_700)]);
    expect(r.apto).toBe(false);
    expect(claves(r)).toContain("FALTA_NOMBRE_CLIENTE:nombreContraparte");
  });

  it.each(["03", "12"] as const)("boleta %s de 699.99 al consumidor final sí es apta", (tipo) => {
    expect(rvie([boleta(tipo, DE_699)]).apto).toBe(true);
  });

  it("boleta de 700.00 con DNI y nombre es apta", () => {
    expect(rvie([boleta("03", DE_700, { tipo: "1", numero: "11223344" }, "CLIENTE PERSONA UNO")]).apto).toBe(true);
  });

  it("boleta de 700.00 con DNI pero sin nombre no es apta", () => {
    const r = rvie([boleta("03", DE_700, { tipo: "1", numero: "11223344" })]);
    expect(r.apto).toBe(false);
    expect(claves(r)).toEqual(["FALTA_NOMBRE_CLIENTE:nombreContraparte"]);
  });
});

describe("CA-5 · RVIE: texto con `|`, `/` o `\\` en el nombre del cliente", () => {
  it.each(["A|B SAC", "A/B SAC", "A\\B SAC"])("el nombre %s es CARACTER_NO_PERMITIDO en nombreContraparte", (texto) => {
    const f = venta({ baseGravada: "200.00", igv: "36.00" }, {
      tipo: "01", serie: "F001", numero: "10", fecha: "2026-10-01", contraparte: CLIENTE_UNO,
      datosOficiales: { nombreContraparte: texto },
    });
    const r = rvie([f]);
    expect(r.apto).toBe(false);
    expect(claves(r)).toEqual(["CARACTER_NO_PERMITIDO:nombreContraparte"]);
  });
});
