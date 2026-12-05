// Spec 043 (T2, rojo): registro con los formatos oficiales candidatos (CA-8, D-1, D-2, R-1). Contrato:
//  - `REGISTRO_FORMATOS` tiene solo los oficiales (RCE y RVIE), `vigenteDesde = "202301"`, `oficial: false` y una
//    versión que termina en `-candidato` (RCE: `anexo11-rs040-2022-candidato`) hasta que T11 cierre R-1.
//  - `seleccionarFormato` devuelve el oficial desde 202301; un periodo anterior → FormatoNoVigenteError.
//  - Los provisionales pasan a `REGISTRO_PROVISIONAL` (se conservan para pruebas y versiones viejas).
//  - `generarTxt` sin `permitirProvisional` lanza FormatoProvisionalError con el candidato; con la opción, genera
//    con nombre oficial y `provisional: true`.
import { describe, expect, it } from "vitest";
import {
  FormatoNoVigenteError,
  FormatoProvisionalError,
  REGISTRO_FORMATOS,
  generarTxt,
  seleccionarFormato,
  validarNombreArchivo,
} from "../index";
import { CAB_RCE, CAB_RVIE, CLIENTE_UNO, compra, venta } from "../../tests/ayudas/oficial";
import { REGISTRO_PROVISIONAL } from "./registro";

const filaCompra = () => compra({ biDg: "100.00", igvDg: "18.00" });
const filaVenta = () =>
  venta({ baseGravada: "200.00", igv: "36.00" }, {
    tipo: "01", serie: "F001", numero: "10", contraparte: CLIENTE_UNO, datosOficiales: { nombreContraparte: "CLIENTE UNO SAC" },
  });

describe("CA-8 · seleccionarFormato devuelve el oficial candidato", () => {
  it("compras: RCE oficial (080400), candidato, vigente desde 202301", () => {
    const f = seleccionarFormato("compras", "202610");
    expect(f.libro).toBe("compras");
    expect(f.codigoLibro).toBe("080400");
    expect(f.vigenteDesde).toBe("202301");
    expect(f.oficial).toBe(false);
    expect(f.version).toBe("anexo11-rs040-2022-candidato");
    expect(f.id).not.toBe("RCE-REEMPLAZO");
  });

  it("ventas: RVIE oficial (140400), candidato, vigente desde 202301", () => {
    const f = seleccionarFormato("ventas", "202610");
    expect(f.libro).toBe("ventas");
    expect(f.codigoLibro).toBe("140400");
    expect(f.vigenteDesde).toBe("202301");
    expect(f.oficial).toBe(false);
    expect(f.version).toMatch(/-candidato$/);
    expect(f.id).not.toBe("RVIE-REEMPLAZO");
  });

  it.each(["202301", "202302", "202312", "202601", "202610", "203512"])("el periodo %s elige el mismo oficial en los dos libros", (periodo) => {
    expect(seleccionarFormato("compras", periodo).codigoLibro).toBe("080400");
    expect(seleccionarFormato("ventas", periodo).codigoLibro).toBe("140400");
    expect(seleccionarFormato("compras", periodo).version).toBe(seleccionarFormato("compras", "202610").version);
  });

  it.each(["202212", "202201", "202112", "200001"])("un periodo anterior a 202301 (%s) lanza FormatoNoVigenteError", (periodo) => {
    expect(() => seleccionarFormato("compras", periodo)).toThrow(FormatoNoVigenteError);
    expect(() => seleccionarFormato("ventas", periodo)).toThrow(FormatoNoVigenteError);
  });

  it("un periodo con forma inválida sigue lanzando FormatoNoVigenteError", () => {
    for (const p of ["2023-01", "20230", "202313", "", "abcdef"]) {
      expect(() => seleccionarFormato("compras", p)).toThrow(FormatoNoVigenteError);
    }
  });

  it("REGISTRO_FORMATOS no tiene provisionales: ningún periodo devuelve RCE-REEMPLAZO ni RVIE-REEMPLAZO", () => {
    for (const periodo of ["202301", "202601", "202610"]) {
      for (const libro of ["compras", "ventas"] as const) {
        const f = seleccionarFormato(libro, periodo, REGISTRO_FORMATOS);
        expect(["RCE-REEMPLAZO", "RVIE-REEMPLAZO"]).not.toContain(f.id);
        expect(f.version).not.toBe("0-provisional");
      }
    }
  });
});

describe("D-1 · REGISTRO_PROVISIONAL conserva los provisionales", () => {
  it("compras: RCE-REEMPLAZO 0-provisional, oficial: false, desde 202601", () => {
    const f = seleccionarFormato("compras", "202610", REGISTRO_PROVISIONAL);
    expect(f).toMatchObject({ id: "RCE-REEMPLAZO", version: "0-provisional", oficial: false, vigenteDesde: "202601", libro: "compras" });
  });

  it("ventas: RVIE-REEMPLAZO 0-provisional, oficial: false, desde 202601", () => {
    const f = seleccionarFormato("ventas", "202610", REGISTRO_PROVISIONAL);
    expect(f).toMatchObject({ id: "RVIE-REEMPLAZO", version: "0-provisional", oficial: false, vigenteDesde: "202601", libro: "ventas" });
  });

  it("antes de 202601 el provisional no rige (como hoy)", () => {
    expect(() => seleccionarFormato("compras", "202512", REGISTRO_PROVISIONAL)).toThrow(FormatoNoVigenteError);
    expect(() => seleccionarFormato("ventas", "202512", REGISTRO_PROVISIONAL)).toThrow(FormatoNoVigenteError);
  });

  it("genera con su nombre provisional de siempre", () => {
    const r = generarTxt([filaCompra()], CAB_RCE, { permitirProvisional: true, registro: REGISTRO_PROVISIONAL });
    expect(r.nombreTxt).toBe("CONTAPP-PROVISIONAL-20700000002-202610-RCE.txt");
    expect(r.formato).toEqual({ id: "RCE-REEMPLAZO", version: "0-provisional" });
    expect(validarNombreArchivo(r.nombreTxt)).toBe(true);
  });
});

describe("D-2 · el candidato no sale sin permitirProvisional", () => {
  it("compras: sin opciones, con `{}` o con `permitirProvisional: false` lanza FormatoProvisionalError", () => {
    expect(seleccionarFormato("compras", "202610").oficial).toBe(false);
    expect(() => generarTxt([filaCompra()], CAB_RCE)).toThrow(FormatoProvisionalError);
    expect(() => generarTxt([filaCompra()], CAB_RCE, {})).toThrow(FormatoProvisionalError);
    expect(() => generarTxt([filaCompra()], CAB_RCE, { permitirProvisional: false })).toThrow(FormatoProvisionalError);
  });

  it("ventas: sin permitirProvisional lanza FormatoProvisionalError", () => {
    expect(seleccionarFormato("ventas", "202610").oficial).toBe(false);
    expect(() => generarTxt([filaVenta()], CAB_RVIE)).toThrow(FormatoProvisionalError);
    expect(() => generarTxt([filaVenta()], CAB_RVIE, { permitirProvisional: false })).toThrow(FormatoProvisionalError);
  });

  it("con permitirProvisional genera con el registro por defecto: nombre oficial y provisional: true", () => {
    const rce = generarTxt([filaCompra()], CAB_RCE, { permitirProvisional: true });
    expect(rce.provisional).toBe(true);
    expect(rce.nombreTxt).toBe("LE2070000000220261000080400021112.TXT");
    expect(rce.formato.version).toBe("anexo11-rs040-2022-candidato");
    const rvie = generarTxt([filaVenta()], CAB_RVIE, { permitirProvisional: true });
    expect(rvie.provisional).toBe(true);
    expect(rvie.nombreTxt).toBe("LE2070000000220261000140400021112.TXT");
  });

  it("un periodo anterior a 202301 lanza FormatoNoVigenteError antes que cualquier otra cosa", () => {
    expect(() => generarTxt([filaCompra()], { ...CAB_RCE, periodo: "202212" }, { permitirProvisional: true })).toThrow(FormatoNoVigenteError);
  });
});
