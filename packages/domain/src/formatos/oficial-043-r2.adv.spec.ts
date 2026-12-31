// Spec 043 · T7 adversarial (ronda 2, dominio): signos de NC en R-5, umbral de 700 en USD, C-2 (46), tipos 91/97/98,
// datos que no aplican al tipo y archivo vacío con la razón social mala. Lo que falla es un hallazgo.
import { describe, expect, it } from "vitest";
import { ArchivoNoPrevalidadoError, generarTxt, prevalidar } from "../index";
import type { FilaReemplazo, FilaReemplazoVenta } from "../index";
import { lineasCrlf } from "../../tests/ayudas/filas-reemplazo";
import { CAB_RCE, CAB_RVIE, CLIENTE_UNO, compra, palotes, registroRce, registroRvie, venta } from "../../tests/ayudas/oficial";
import { POSICIONES as POS_RCE } from "./oficial-rce";
import { POSICIONES as POS_RVIE } from "./oficial-rve";

const OPC_RCE = { permitirProvisional: true, registro: registroRce() } as const;
const OPC_RVIE = { permitirProvisional: true, registro: registroRvie() } as const;
const campo = (l: string, pos: Readonly<Record<number, string>>, n: string): string => {
  const i = Number(Object.entries(pos).find(([, x]) => x === n)?.[0]);
  return l.split("|")[i - 1] as string;
};
const aptoRce = (f: FilaReemplazo) => prevalidar([f], { cabecera: CAB_RCE, registro: registroRce() });
const aptoRvie = (f: FilaReemplazoVenta) => prevalidar([f], { cabecera: CAB_RVIE, registro: registroRvie() });
const MOD_ANT = { fecha: "2026-09-15", tipo: "01", serie: "F001", numero: "5" };

describe("R-5 · NC de periodo anterior con montos POSITIVOS", () => {
  it("una NC 07 con base e IGV positivos no debe escribir un descuento positivo en 16 y 18 sin error", () => {
    const nc = venta(
      { baseGravada: "50.00", igv: "9.00" },
      { tipo: "07", serie: "F001", numero: "1", contraparte: CLIENTE_UNO, datosOficiales: { nombreContraparte: "CLIENTE UNO SAC", modificado: MOD_ANT } },
    );
    let linea: string | null = null;
    try {
      [linea] = lineasCrlf(generarTxt([nc], CAB_RVIE, OPC_RVIE).bytes) as [string];
    } catch {
      return;
    }
    expect(campo(linea as string, POS_RVIE, "descuentoBase").startsWith("-"), `línea: ${linea}`).toBe(true);
  });
});

describe("C-2 y C-4 en el RCE", () => {
  it("46 sin fecha de pago → FALTA_VENCIMIENTO; con pago en el mes siguiente → error; en el periodo → pasa", () => {
    const f = (fv?: string) =>
      compra({ biDg: "100.00", igvDg: "18.00" }, { tipo: "46", serie: "0001", numero: "7", ...(fv === undefined ? {} : { datosOficiales: { fechaVencimiento: fv } }) });
    expect(aptoRce(f()).errores.map((e) => e.codigo)).toContain("FALTA_VENCIMIENTO");
    expect(aptoRce(f("2026-11-01")).apto).toBe(false);
    expect(aptoRce(f("2026-10-31")).apto).toBe(true);
  });

  it.each(["91", "97", "98"])("tipo %s en el reemplazo del RCE → no genera", (tipo) => {
    const f = compra({ biDg: "100.00", igvDg: "18.00" }, { tipo, datosOficiales: { modificado: { ...MOD_ANT } } });
    expect(() => generarTxt([f], CAB_RCE, OPC_RCE)).toThrow(ArchivoNoPrevalidadoError);
  });

  it("documento modificado posterior al periodo → error; dato que no aplica (modificado y DAM en una factura) no se escribe ni corre columnas", () => {
    const nc = compra({ biDg: "-50.00", igvDg: "-9.00" }, { tipo: "07", serie: "F001", numero: "9", datosOficiales: { modificado: { ...MOD_ANT, fecha: "2026-11-01" } } });
    expect(aptoRce(nc).apto).toBe(false);
    const fac = compra({ biDg: "100.00", igvDg: "18.00" }, { datosOficiales: { modificado: { ...MOD_ANT, dam: "118" }, damAnio: "1990", fechaVencimiento: "2099-01-01", car: "X" } });
    const [l] = lineasCrlf(generarTxt([fac], CAB_RCE, OPC_RCE).bytes) as [string];
    expect(palotes(l)).toBe(36);
    for (const n of ["car", "fechaVencimiento", "damAnio", "modFecha", "modTipo", "modSerie", "modDam", "modNumero"]) expect(campo(l, POS_RCE, n), n).toBe("");
  });

  it("modo `car: propuesta` con un CAR guardado que no tiene 27 caracteres → error, nunca un CAR corto en el campo 4", () => {
    const f = compra({ biDg: "100.00", igvDg: "18.00" }, { datosOficiales: { car: "CARPRUEBA1040" } });
    expect(() => generarTxt([f], CAB_RCE, { permitirProvisional: true, registro: registroRce({ car: "propuesta" }) })).toThrow(ArchivoNoPrevalidadoError);
  });
});

describe("RVIE · umbral de 700 en USD y tipo de cambio", () => {
  // 072 (corte 2, R-6): la boleta USD del SIRE trae el total ya en soles; el umbral no lo multiplica otra vez por el TC.
  it("boleta USD con total 700.00 en soles pide cliente; 699.99 no, aunque × 3.500 pase de 700", () => {
    const b = (bg: string) => venta({ baseGravada: bg }, { moneda: "USD", tipoCambio: "3.500" });
    expect(aptoRvie(b("700.00")).errores.map((e) => e.codigo)).toContain("FALTA_NOMBRE_CLIENTE");
    expect(aptoRvie(b("699.99")).errores.map((e) => e.codigo)).not.toContain("FALTA_NOMBRE_CLIENTE");
  });

  it("tipo de cambio con 4 decimales o de 2 enteros → no genera; 3.5 se escribe 3.500", () => {
    const f = (tc: string) =>
      venta({ baseGravada: "10.00", igv: "1.80" }, { tipo: "01", serie: "F001", contraparte: CLIENTE_UNO, moneda: "USD", tipoCambio: tc, datosOficiales: { nombreContraparte: "CLIENTE UNO SAC" } });
    expect(() => generarTxt([f("3.7255")], CAB_RVIE, OPC_RVIE)).toThrow();
    expect(() => generarTxt([f("10.000")], CAB_RVIE, OPC_RVIE)).toThrow();
    const [l] = lineasCrlf(generarTxt([f("3.5")], CAB_RVIE, OPC_RVIE).bytes) as [string];
    expect(campo(l, POS_RVIE, "tipoCambio")).toBe("3.500");
  });
});

describe("R-3 · archivo vacío y la cabecera", () => {
  it("razón social del declarante con «/»: con 0 filas no hay nada que escribir y aun así no genera (caracterización)", () => {
    expect(() => generarTxt([], { ...CAB_RCE, razonSocialDeclarante: "INVERSIONES A/B SAC" }, OPC_RCE)).toThrow(ArchivoNoPrevalidadoError);
    expect(() => generarTxt([], { rucDeclarante: CAB_RCE.rucDeclarante, periodo: CAB_RCE.periodo, libro: "compras" }, OPC_RCE)).toThrow(ArchivoNoPrevalidadoError);
  });
});
