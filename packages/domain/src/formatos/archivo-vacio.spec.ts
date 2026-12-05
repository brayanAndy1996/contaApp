// Spec 043 (T2, rojo): archivo sin operaciones (CA-6, R-3, D-7). Contrato:
//  - Con el formato oficial (`permiteVacio: true`), 0 filas generables → TXT de 0 bytes, `lineas = 0` y nombre con
//    I = 0; no es un error y `prevalidar` da `apto: true` (sin SIN_FILAS).
//  - Con `permiteVacio: false`, o con el formato provisional, sigue siendo SIN_FILAS (ArchivoNoPrevalidadoError).
//  - Las filas excluidas no cuentan como generables.
import { describe, expect, it } from "vitest";
import { ArchivoNoPrevalidadoError, generarTxt, prevalidar } from "../index";
import { compra, CAB_RCE, CAB_RVIE, CLIENTE_UNO, registroRce, registroRvie, venta } from "../../tests/ayudas/oficial";
import { REGISTRO_PROVISIONAL } from "./registro";

const RCE_SIN = "LE2070000000220261000080400021012.TXT";
const RCE_CON = "LE2070000000220261000080400021112.TXT";
const RVIE_SIN = "LE2070000000220261000140400021012.TXT";
const RVIE_CON = "LE2070000000220261000140400021112.TXT";

const OPC_RCE = { permitirProvisional: true, registro: registroRce() } as const;
const OPC_RVIE = { permitirProvisional: true, registro: registroRvie() } as const;

describe("CA-6 · RCE sin filas", () => {
  it("genera un TXT de 0 bytes, 0 líneas y nombre con I = 0", () => {
    const r = generarTxt([], CAB_RCE, OPC_RCE);
    expect(r.bytes).toBeInstanceOf(Uint8Array);
    expect(r.bytes.byteLength).toBe(0);
    expect(r.lineas).toBe(0);
    expect(r.nombreTxt).toBe(RCE_SIN);
    expect(r.nombreZip).toBe(RCE_SIN.replace(".TXT", ".zip"));
  });

  it("con todas las filas excluidas también es vacío, con I = 0", () => {
    const excluida = compra({ biDg: "100.00", igvDg: "18.00" }, { estado: "excluida" });
    const r = generarTxt([excluida], CAB_RCE, OPC_RCE);
    expect(r.bytes.byteLength).toBe(0);
    expect(r.lineas).toBe(0);
    expect(r.nombreTxt).toBe(RCE_SIN);
  });

  it("con una fila generable ya no es vacío y el nombre lleva I = 1", () => {
    const r = generarTxt([compra({ biDg: "100.00", igvDg: "18.00" })], CAB_RCE, OPC_RCE);
    expect(r.bytes.byteLength).toBeGreaterThan(0);
    expect(r.lineas).toBe(1);
    expect(r.nombreTxt).toBe(RCE_CON);
  });

  it("una fila excluida junto a una generable no cuenta: I = 1 y una sola línea", () => {
    const filas = [
      compra({ biDg: "100.00", igvDg: "18.00" }, { numero: "1" }),
      compra({ biDg: "50.00", igvDg: "9.00" }, { numero: "2", estado: "excluida" }),
    ];
    const r = generarTxt(filas, CAB_RCE, OPC_RCE);
    expect(r.lineas).toBe(1);
    expect(r.nombreTxt).toBe(RCE_CON);
  });

  it("prevalidar da apto, sin errores y sin SIN_FILAS", () => {
    const r = prevalidar([], { cabecera: CAB_RCE, registro: registroRce() });
    expect(r.apto).toBe(true);
    expect(r.errores).toEqual([]);
  });

  it("el resultado sigue marcando el formato candidato como provisional", () => {
    const r = generarTxt([], CAB_RCE, OPC_RCE);
    expect(r.provisional).toBe(true);
  });
});

describe("CA-6 · RVIE sin filas", () => {
  it("genera un TXT de 0 bytes, 0 líneas y nombre con I = 0", () => {
    const r = generarTxt([], CAB_RVIE, OPC_RVIE);
    expect(r.bytes.byteLength).toBe(0);
    expect(r.lineas).toBe(0);
    expect(r.nombreTxt).toBe(RVIE_SIN);
    expect(r.nombreZip).toBe(RVIE_SIN.replace(".TXT", ".zip"));
  });

  it("con una venta generable, I = 1", () => {
    const f = venta({ baseGravada: "200.00", igv: "36.00" }, {
      tipo: "01", serie: "F001", numero: "10", contraparte: CLIENTE_UNO, datosOficiales: { nombreContraparte: "CLIENTE UNO SAC" },
    });
    const r = generarTxt([f], CAB_RVIE, OPC_RVIE);
    expect(r.lineas).toBe(1);
    expect(r.nombreTxt).toBe(RVIE_CON);
  });

  it("prevalidar da apto con 0 filas", () => {
    const r = prevalidar([], { cabecera: CAB_RVIE, registro: registroRvie() });
    expect(r.apto).toBe(true);
    expect(r.errores).toEqual([]);
  });
});

describe("CA-6 · fuera del formato oficial el vacío sigue siendo SIN_FILAS", () => {
  const codigos = (f: () => unknown): string[] => {
    try {
      f();
    } catch (e) {
      expect(e).toBeInstanceOf(ArchivoNoPrevalidadoError);
      return (e as ArchivoNoPrevalidadoError).resultado.errores.map((x) => x.codigo);
    }
    return [];
  };

  it("`permiteVacio: false` en el oficial", () => {
    expect(codigos(() => generarTxt([], CAB_RCE, { permitirProvisional: true, registro: registroRce({ permiteVacio: false }) }))).toEqual(["SIN_FILAS"]);
    expect(codigos(() => generarTxt([], CAB_RVIE, { permitirProvisional: true, registro: registroRvie({ permiteVacio: false }) }))).toEqual(["SIN_FILAS"]);
  });

  it("el provisional RCE y el RVIE (REGISTRO_PROVISIONAL) mantienen SIN_FILAS", () => {
    const opciones = { permitirProvisional: true, registro: REGISTRO_PROVISIONAL } as const;
    expect(codigos(() => generarTxt([], CAB_RCE, opciones))).toEqual(["SIN_FILAS"]);
    expect(codigos(() => generarTxt([], CAB_RVIE, opciones))).toEqual(["SIN_FILAS"]);
  });

  it("prevalidar con el provisional da SIN_FILAS", () => {
    const r = prevalidar([], { cabecera: CAB_RCE, registro: REGISTRO_PROVISIONAL });
    expect(r.apto).toBe(false);
    expect(r.errores.map((e) => e.codigo)).toEqual(["SIN_FILAS"]);
  });
});
