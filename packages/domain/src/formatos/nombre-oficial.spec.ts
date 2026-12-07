// Spec 043 (T2, rojo): nombre oficial del archivo de reemplazo (CA-2, §3 de la investigación).
// Contrato (plan, Contratos y Apéndice A):
//  - `nombre({ ruc, periodo, conInformacion })` del formato oficial devuelve
//    `LE{RUC}{AAAAMM}00{080400|140400}02{O}{I}{M}2.TXT` y su `.zip`; O=1 y M=1 fijos; I=1 con filas, I=0 sin filas.
//  - Lanza NombreArchivoInvalidoError con RUC o periodo fuera de gramática o `conInformacion` que no es booleano.
//  - `validarNombreArchivo` acepta los nombres oficiales y los provisionales; rechaza RUC o periodo inválido,
//    libro distinto de 080400/140400, oportunidad distinta de `02` y todo lo de siempre (`..`, `/`, `\`, controles).
//  - `generarTxt` pone ese nombre en el resultado, con I según haya líneas.
import { describe, expect, it } from "vitest";
import { NombreArchivoInvalidoError, generarTxt, validarNombreArchivo } from "../index";
import {
  CAB_RCE,
  CAB_RVIE,
  CLIENTE_UNO,
  RUC_DECLARANTE,
  compra,
  registroRce,
  registroRvie,
  venta,
} from "../../tests/ayudas/oficial";
import { FORMATO_OFICIAL_RCE } from "./oficial-rce";
import { FORMATO_OFICIAL_RVIE } from "./oficial-rve";
import { REGISTRO_PROVISIONAL, seleccionarFormato } from "./registro";

const RUC = RUC_DECLARANTE;
// LE + RUC(11) + AAAAMM + 00 + libro(6) + 02 + O + I + M + 2
const RCE_CON = `LE${RUC}202610` + "00" + "080400" + "02" + "1" + "1" + "1" + "2";
const RCE_SIN = `LE${RUC}202610` + "00" + "080400" + "02" + "1" + "0" + "1" + "2";
const RVIE_CON = `LE${RUC}202610` + "00" + "140400" + "02" + "1" + "1" + "1" + "2";
const RVIE_SIN = `LE${RUC}202610` + "00" + "140400" + "02" + "1" + "0" + "1" + "2";

describe("CA-2 · nombre() de los formatos oficiales", () => {
  it("RCE con información: LE{RUC}{AAAAMM}0008040002 1 1 1 2.TXT y su .zip", () => {
    const n = FORMATO_OFICIAL_RCE.nombre({ ruc: RUC, periodo: "202610", conInformacion: true });
    expect(n.nombreTxt).toBe("LE2070000000220261000080400021112.TXT");
    expect(n.nombreTxt).toBe(`${RCE_CON}.TXT`);
    expect(n.nombreZip).toBe(`${RCE_CON}.zip`);
  });

  it("RCE sin información: I = 0", () => {
    const n = FORMATO_OFICIAL_RCE.nombre({ ruc: RUC, periodo: "202610", conInformacion: false });
    expect(n.nombreTxt).toBe("LE2070000000220261000080400021012.TXT");
    expect(n.nombreTxt).toBe(`${RCE_SIN}.TXT`);
    expect(n.nombreZip).toBe(`${RCE_SIN}.zip`);
  });

  it("RVIE con información: libro 140400", () => {
    const n = FORMATO_OFICIAL_RVIE.nombre({ ruc: RUC, periodo: "202610", conInformacion: true });
    expect(n.nombreTxt).toBe("LE2070000000220261000140400021112.TXT");
    expect(n.nombreTxt).toBe(`${RVIE_CON}.TXT`);
    expect(n.nombreZip).toBe(`${RVIE_CON}.zip`);
  });

  it("RVIE sin información: I = 0", () => {
    const n = FORMATO_OFICIAL_RVIE.nombre({ ruc: RUC, periodo: "202610", conInformacion: false });
    expect(n.nombreTxt).toBe(`${RVIE_SIN}.TXT`);
    expect(n.nombreTxt).toBe("LE2070000000220261000140400021012.TXT");
  });

  it("el periodo y el RUC van tal cual, y el libro nunca se cruza", () => {
    const rce = FORMATO_OFICIAL_RCE.nombre({ ruc: "10700000007", periodo: "202301", conInformacion: true });
    const rvie = FORMATO_OFICIAL_RVIE.nombre({ ruc: "10700000007", periodo: "202301", conInformacion: true });
    expect(rce.nombreTxt).toBe("LE10700000007202301" + "0008040002" + "1112.TXT");
    expect(rvie.nombreTxt).toBe("LE10700000007202301" + "0014040002" + "1112.TXT");
    expect(rce.nombreTxt).not.toContain("140400");
    expect(rvie.nombreTxt).not.toContain("080400");
  });

  it.each([
    ["RUC de 10 dígitos", { ruc: "2070000000", periodo: "202610", conInformacion: true }],
    ["RUC de 12 dígitos", { ruc: "207000000021", periodo: "202610", conInformacion: true }],
    ["RUC con letras", { ruc: "2070000000A", periodo: "202610", conInformacion: true }],
    ["periodo con mes 13", { ruc: RUC, periodo: "202613", conInformacion: true }],
    ["periodo con mes 00", { ruc: RUC, periodo: "202600", conInformacion: true }],
    ["periodo de 5 dígitos", { ruc: RUC, periodo: "20261", conInformacion: true }],
    ["periodo con guion", { ruc: RUC, periodo: "2026-10", conInformacion: true }],
    ["conInformacion que no es booleano", { ruc: RUC, periodo: "202610", conInformacion: "1" }],
    ["sin conInformacion", { ruc: RUC, periodo: "202610" }],
  ])("lanza NombreArchivoInvalidoError con %s", (_n, c) => {
    expect(() => FORMATO_OFICIAL_RCE.nombre(c as never)).toThrow(NombreArchivoInvalidoError);
    expect(() => FORMATO_OFICIAL_RVIE.nombre(c as never)).toThrow(NombreArchivoInvalidoError);
  });

  it("el nombre no cambia con los otros parámetros del formato (palotFinal, negativo, car)", () => {
    const base = FORMATO_OFICIAL_RCE.nombre({ ruc: RUC, periodo: "202610", conInformacion: true });
    const otro = { ...FORMATO_OFICIAL_RCE, palotFinal: true, negativo: "con-espacio" as const, car: "propuesta" as const };
    expect(otro.nombre({ ruc: RUC, periodo: "202610", conInformacion: true })).toEqual(base);
  });
});

describe("CA-2 · validarNombreArchivo acepta los oficiales y los provisionales", () => {
  it.each([
    ["RCE con información", `${RCE_CON}.TXT`],
    ["RCE sin información", `${RCE_SIN}.TXT`],
    ["RVIE con información", `${RVIE_CON}.TXT`],
    ["RVIE sin información", `${RVIE_SIN}.TXT`],
    ["zip RCE", `${RCE_CON}.zip`],
    ["zip RVIE sin información", `${RVIE_SIN}.zip`],
  ])("acepta el nombre oficial: %s", (_n, nombre) => {
    expect(validarNombreArchivo(nombre)).toBe(true);
  });

  it("acepta lo que produce nombre() de cada formato oficial", () => {
    for (const f of [FORMATO_OFICIAL_RCE, FORMATO_OFICIAL_RVIE]) {
      for (const conInformacion of [true, false]) {
        const n = f.nombre({ ruc: "10700000007", periodo: "209912", conInformacion });
        expect(validarNombreArchivo(n.nombreTxt)).toBe(true);
        expect(validarNombreArchivo(n.nombreZip)).toBe(true);
      }
    }
  });

  it("sigue aceptando los provisionales (los de REGISTRO_PROVISIONAL)", () => {
    for (const libro of ["compras", "ventas"] as const) {
      const f = seleccionarFormato(libro, "202610", REGISTRO_PROVISIONAL);
      const n = f.nombre({ ruc: RUC, periodo: "202610", conInformacion: true });
      expect(validarNombreArchivo(n.nombreTxt)).toBe(true);
      expect(validarNombreArchivo(n.nombreZip)).toBe(true);
    }
    expect(validarNombreArchivo(`CONTAPP-PROVISIONAL-${RUC}-202610-RCE.txt`)).toBe(true);
  });
});

describe("CA-2 · validarNombreArchivo rechaza (devuelve false, no lanza)", () => {
  it.each([
    ["RUC de 10 dígitos", `LE2070000000202610` + "0008040002" + "1112.TXT"],
    ["RUC de 12 dígitos", `LE207000000021202610` + "0008040002" + "1112.TXT"],
    ["RUC con letras", `LE2070000000A202610` + "0008040002" + "1112.TXT"],
    ["periodo 202613", `LE${RUC}202613` + "0008040002" + "1112.TXT"],
    ["periodo 202600", `LE${RUC}202600` + "0014040002" + "1112.TXT"],
    ["periodo de 5 dígitos", `LE${RUC}20261` + "0008040002" + "1112.TXT"],
    ["libro 140100 (otro libro)", `LE${RUC}202610` + "0014010002" + "1112.TXT"],
    ["libro 080500 (otro libro)", `LE${RUC}202610` + "0008050002" + "1112.TXT"],
    ["libro 000000", `LE${RUC}202610` + "0000000002" + "1112.TXT"],
    ["oportunidad 01", `LE${RUC}202610` + "0008040001" + "1112.TXT"],
    ["oportunidad 00", `LE${RUC}202610` + "0014040000" + "1112.TXT"],
    ["oportunidad 03", `LE${RUC}202610` + "0014040003" + "1112.TXT"],
    ["indicador de información 2", `LE${RUC}202610` + "0008040002" + "1212.TXT"],
    ["sin el prefijo LE", `${RUC}202610` + "0008040002" + "1112.TXT"],
    ["prefijo en minúsculas", `le${RUC}202610` + "0008040002" + "1112.TXT"],
    ["con ../ al inicio", `../${RCE_CON}.TXT`],
    ["con barra", `a/${RCE_CON}.TXT`],
    ["con barra invertida", `a\\${RCE_CON}.TXT`],
    ["con salto de línea final", `${RCE_CON}.TXT\n`],
    ["con espacio final", `${RCE_CON}.TXT `],
    ["con NUL", `${RCE_CON}.TXT\u0000`],
    ["doble extensión", `${RCE_CON}.TXT.zip`],
    ["extensión ajena", `${RCE_CON}.exe`],
    ["cadena vacía", ""],
  ])("rechaza un nombre %s", (_n, nombre) => {
    expect(validarNombreArchivo(nombre)).toBe(false);
  });

  it("un valor que no es string da false", () => {
    for (const x of [undefined, null, 5, {}, []]) expect(validarNombreArchivo(x as never)).toBe(false);
  });
});

describe("CA-2 · generarTxt pone el nombre oficial en el resultado", () => {
  it("RCE con una fila: I = 1", () => {
    const r = generarTxt([compra({ biDg: "100.00", igvDg: "18.00" })], CAB_RCE, { permitirProvisional: true, registro: registroRce() });
    expect(r.nombreTxt).toBe(`${RCE_CON}.TXT`);
    expect(r.nombreZip).toBe(`${RCE_CON}.zip`);
  });

  it("RVIE con una fila: I = 1", () => {
    const fila = venta({ baseGravada: "100.00", igv: "18.00" }, { contraparte: CLIENTE_UNO, tipo: "01", serie: "F001", numero: "1", datosOficiales: { nombreContraparte: "CLIENTE UNO SAC" } });
    const r = generarTxt([fila], CAB_RVIE, { permitirProvisional: true, registro: registroRvie() });
    expect(r.nombreTxt).toBe(`${RVIE_CON}.TXT`);
    expect(r.nombreZip).toBe(`${RVIE_CON}.zip`);
  });
});
