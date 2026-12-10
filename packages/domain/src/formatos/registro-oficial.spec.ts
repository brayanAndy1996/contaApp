// Spec 043: registro con los formatos oficiales (CA-8, D-1, D-2, R-1). Contrato (T11, tras el PVSIRE de T10):
//  - `REGISTRO_FORMATOS` tiene solo los oficiales (RCE y RVIE), `vigenteDesde = "202301"`, `oficial: true` y la
//    versión sin `-candidato` (RCE: `anexo11-rs040-2022`; RVIE: `anexo3-rs112-2021`).
//  - `seleccionarFormato` devuelve el oficial desde 202301; un periodo anterior → FormatoNoVigenteError.
//  - Los provisionales pasan a `REGISTRO_PROVISIONAL` (se conservan para pruebas y versiones viejas).
//  - `generarTxt` sin `permitirProvisional` genera con el oficial (`provisional: false`); con el provisional
//    (`oficial: false`) sigue lanzando FormatoProvisionalError (D-2, R-9).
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

describe("CA-8 · seleccionarFormato devuelve el oficial", () => {
  it("compras: RCE oficial (080400), `oficial: true`, vigente desde 202301", () => {
    const f = seleccionarFormato("compras", "202610");
    expect(f.libro).toBe("compras");
    expect(f.codigoLibro).toBe("080400");
    expect(f.vigenteDesde).toBe("202301");
    expect(f.oficial).toBe(true);
    expect(f.version).toBe("anexo11-rs040-2022");
    expect(f.id).not.toBe("RCE-REEMPLAZO");
  });

  it("ventas: RVIE oficial (140400), `oficial: true`, vigente desde 202301", () => {
    const f = seleccionarFormato("ventas", "202610");
    expect(f.libro).toBe("ventas");
    expect(f.codigoLibro).toBe("140400");
    expect(f.vigenteDesde).toBe("202301");
    expect(f.oficial).toBe(true);
    expect(f.version).toBe("anexo3-rs112-2021");
    expect(f.version).not.toMatch(/candidato/);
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

describe("R-1 · el oficial genera sin permitirProvisional; el provisional sigue cerrado (D-2, R-9)", () => {
  it("compras: sin opciones, con `{}` o con `permitirProvisional: false` genera con el oficial y provisional: false", () => {
    expect(seleccionarFormato("compras", "202610").oficial).toBe(true);
    for (const r of [
      generarTxt([filaCompra()], CAB_RCE),
      generarTxt([filaCompra()], CAB_RCE, {}),
      generarTxt([filaCompra()], CAB_RCE, { permitirProvisional: false }),
    ]) {
      expect(r.provisional).toBe(false);
      expect(r.nombreTxt).toBe("LE2070000000220261000080400021112.TXT");
      expect(r.formato).toEqual({ id: "RCE-ANEXO11", version: "anexo11-rs040-2022" });
    }
  });

  it("ventas: sin permitirProvisional genera con el oficial y provisional: false", () => {
    expect(seleccionarFormato("ventas", "202610").oficial).toBe(true);
    for (const r of [generarTxt([filaVenta()], CAB_RVIE), generarTxt([filaVenta()], CAB_RVIE, { permitirProvisional: false })]) {
      expect(r.provisional).toBe(false);
      expect(r.nombreTxt).toBe("LE2070000000220261000140400021112.TXT");
      expect(r.formato).toEqual({ id: "RVIE-ANEXO3", version: "anexo3-rs112-2021" });
    }
  });

  it("con permitirProvisional: true el oficial genera igual (la opción no lo marca provisional)", () => {
    const rce = generarTxt([filaCompra()], CAB_RCE, { permitirProvisional: true });
    expect(rce.provisional).toBe(false);
    expect(rce.formato.version).toBe("anexo11-rs040-2022");
    expect(rce.bytes).toEqual(generarTxt([filaCompra()], CAB_RCE).bytes);
  });

  it("el provisional (`oficial: false`) sigue sin generar sin permitirProvisional: compras y ventas", () => {
    expect(seleccionarFormato("compras", "202610", REGISTRO_PROVISIONAL).oficial).toBe(false);
    expect(seleccionarFormato("ventas", "202610", REGISTRO_PROVISIONAL).oficial).toBe(false);
    for (const op of [{ registro: REGISTRO_PROVISIONAL }, { registro: REGISTRO_PROVISIONAL, permitirProvisional: false }]) {
      expect(() => generarTxt([filaCompra()], CAB_RCE, op)).toThrow(FormatoProvisionalError);
      expect(() => generarTxt([filaVenta()], CAB_RVIE, op)).toThrow(FormatoProvisionalError);
    }
  });

  it("un periodo anterior a 202301 lanza FormatoNoVigenteError antes que cualquier otra cosa", () => {
    expect(() => generarTxt([filaCompra()], { ...CAB_RCE, periodo: "202212" }, { permitirProvisional: true })).toThrow(FormatoNoVigenteError);
  });
});
