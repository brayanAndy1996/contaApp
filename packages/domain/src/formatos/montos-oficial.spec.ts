// Spec 043 (T2, rojo): montos y tipo de cambio de los formatos oficiales (CA-3, R-2, D-3). Contrato:
//  - Cada monto sale de `Money.toFixed(2)`: 2 decimales, sin separador de miles, `0.00` cuando no hay dato.
//  - El negativo se compone según el parámetro `negativo`: `pegado` → `-12.34` (inicial); `con-espacio` → `- 12.34`.
//    Nunca `-0.00`. Largo máximo 17 (signo, espacio, 12 enteros, punto y 2 decimales).
//  - El tope de 12 enteros: el patrón del campo (MON) acepta `999999999999.99` y rechaza 13 enteros. `Money` ya
//    no admite más de 12 enteros, así que `MONTO_FUERA_DE_RANGO` no se alcanza desde una fila válida (ver informe de T2).
//  - Tipo de cambio con 3 decimales solo en USD; en PEN, vacío.
import { describe, expect, it } from "vitest";
import { generarTxt, validarCampo } from "../index";
import type { FilaReemplazo, FilaReemplazoVenta } from "../index";
import { lineasCrlf } from "../../tests/ayudas/filas-reemplazo";
import {
  CAB_RCE,
  CAB_RVIE,
  CLIENTE_UNO,
  compra,
  registroRce,
  registroRvie,
  venta,
} from "../../tests/ayudas/oficial";
import { FORMATO_OFICIAL_RCE } from "./oficial-rce";
import { FORMATO_OFICIAL_RVIE } from "./oficial-rve";

const genRce = (filas: readonly FilaReemplazo[], over: Record<string, unknown> = {}) =>
  generarTxt(filas, CAB_RCE, { permitirProvisional: true, registro: registroRce(over) });
const genRvie = (filas: readonly FilaReemplazoVenta[], over: Record<string, unknown> = {}) =>
  generarTxt(filas, CAB_RVIE, { permitirProvisional: true, registro: registroRvie(over) });
const camposRce = (fila: FilaReemplazo, over: Record<string, unknown> = {}): string[] =>
  (lineasCrlf(genRce([fila], over).bytes)[0] as string).split("|");
const camposRvie = (fila: FilaReemplazoVenta, over: Record<string, unknown> = {}): string[] =>
  (lineasCrlf(genRvie([fila], over).bytes)[0] as string).split("|");

const NC_RCE = (columnas: Parameters<typeof compra>[0]): FilaReemplazo =>
  compra(columnas, {
    tipo: "07", serie: "F001", numero: "55", fecha: "2026-10-14",
    datosOficiales: { modificado: { fecha: "2026-10-01", tipo: "01", serie: "F001", numero: "9" } },
  });

describe("CA-3 · RCE: montos con 2 decimales y sin miles", () => {
  it("0.00 cuando no hay dato en las columnas que la fila no trae", () => {
    const c = camposRce(compra({ biDg: "100.00", igvDg: "18.00" }));
    expect(c.slice(14, 25)).toEqual(["100.00", "18.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "118.00"]);
    expect(c[35]).toBe("0.00"); // 36 IMB
  });

  it("completa los decimales: 100 → 100.00 y 0.5 → 0.50", () => {
    const c = camposRce(compra({ biDg: "100", igvDg: "18", icbper: "0.5" }));
    expect(c.slice(14, 16)).toEqual(["100.00", "18.00"]);
    expect(c[22]).toBe("0.50");
    expect(c[24]).toBe("118.50");
  });

  it("no usa separador de miles ni notación científica", () => {
    const c = camposRce(compra({ biDg: "1234567.80", igvDg: "222222.20" }));
    expect(c.slice(14, 16)).toEqual(["1234567.80", "222222.20"]);
    expect(c[24]).toBe("1456790.00");
  });

  it("el máximo de 12 enteros (999999999999.99) sale completo", () => {
    const c = camposRce(compra({ noGravado: "999999999999.99" }));
    expect(c[20]).toBe("999999999999.99");
    expect(c[24]).toBe("999999999999.99");
  });

  it("negativo `pegado` (valor inicial): -12.34, también en el límite de 12 enteros", () => {
    const c = camposRce(NC_RCE({ biDg: "-100.00", igvDg: "-18.00" }));
    expect(c.slice(14, 16)).toEqual(["-100.00", "-18.00"]);
    expect(c[24]).toBe("-118.00");
    expect(camposRce(NC_RCE({ noGravado: "-999999999999.99" }))[20]).toBe("-999999999999.99");
  });

  it("negativo `con-espacio`: signo, espacio y monto, de 17 caracteres como máximo", () => {
    const c = camposRce(NC_RCE({ biDg: "-100.00", igvDg: "-18.00" }), { negativo: "con-espacio" });
    expect(c.slice(14, 16)).toEqual(["- 100.00", "- 18.00"]);
    expect(c[24]).toBe("- 118.00");
    const maximo = camposRce(NC_RCE({ noGravado: "-999999999999.99" }), { negativo: "con-espacio" });
    expect(maximo[20]).toBe("- 999999999999.99");
    expect((maximo[20] as string).length).toBe(17);
  });

  it("los positivos y el cero no cambian con `con-espacio`, y nunca sale -0.00", () => {
    const c = camposRce(NC_RCE({ biDg: "-100.00", igvDg: "-18.00" }), { negativo: "con-espacio" });
    expect(c.slice(16, 24).every((m) => m === "0.00")).toBe(true);
    const todos = lineasCrlf(genRce([NC_RCE({ biDg: "-100.00", igvDg: "-18.00" })]).bytes).join("|");
    expect(todos).not.toContain("-0.00");
  });

  it("tipo de cambio con 3 decimales solo en USD; en PEN va vacío", () => {
    const usd = (tc: string) => camposRce(compra({ biDg: "0.15", igvDg: "0.03" }, { moneda: "USD", tipoCambio: tc }));
    expect(usd("3")[26]).toBe("3.000");
    expect(usd("3.3")[26]).toBe("3.300");
    expect(usd("3.25")[26]).toBe("3.250");
    expect(usd("3.456")[26]).toBe("3.456");
    expect(usd("3.3").slice(25, 27)).toEqual(["USD", "3.300"]);
    expect(camposRce(compra({ biDg: "100.00", igvDg: "18.00" })).slice(25, 27)).toEqual(["PEN", ""]);
  });
});

describe("CA-3 · RVIE: montos con 2 decimales y sin miles", () => {
  const nc = (m: Parameters<typeof venta>[0], anterior = false): FilaReemplazoVenta =>
    venta(m, {
      tipo: "07", serie: "F001", numero: "1", fecha: "2026-10-12", contraparte: CLIENTE_UNO,
      datosOficiales: {
        nombreContraparte: "CLIENTE UNO SAC",
        modificado: { fecha: anterior ? "2026-09-10" : "2026-10-01", tipo: "01", serie: "F001", numero: "10" },
      },
    });

  it("0.00 cuando no hay dato (14, 22 y 23 siempre en 0.00 por el alcance)", () => {
    const c = camposRvie(venta({ baseGravada: "100.00", igv: "18.00" }));
    expect(c.slice(13, 26)).toEqual([
      "0.00", "100.00", "0.00", "18.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "0.00", "118.00",
    ]);
  });

  it("completa decimales y no usa miles", () => {
    const c = camposRvie(venta({ baseGravada: "1234567.80", igv: "222222.20", icbper: "0.5" }, { tipo: "01", serie: "F001", numero: "7", contraparte: CLIENTE_UNO, datosOficiales: { nombreContraparte: "CLIENTE UNO SAC" } }));
    expect(c[14]).toBe("1234567.80");
    expect(c[16]).toBe("222222.20");
    expect(c[23]).toBe("0.50");
    expect(c[25]).toBe("1456790.50");
  });

  it("negativo `pegado` en NC del periodo (15 y 17) y de periodo anterior (16 y 18)", () => {
    expect(camposRvie(nc({ baseGravada: "-50.00", igv: "-9.00" })).slice(14, 18)).toEqual(["-50.00", "0.00", "-9.00", "0.00"]);
    expect(camposRvie(nc({ baseGravada: "-50.00", igv: "-9.00" }, true)).slice(14, 18)).toEqual(["0.00", "-50.00", "0.00", "-9.00"]);
  });

  it("negativo `con-espacio` en los mismos campos y en el total", () => {
    const c = camposRvie(nc({ baseGravada: "-50.00", igv: "-9.00" }, true), { negativo: "con-espacio" });
    expect(c.slice(14, 18)).toEqual(["0.00", "- 50.00", "0.00", "- 9.00"]);
    expect(c[25]).toBe("- 59.00");
  });

  it("el máximo de 12 enteros, con y sin signo", () => {
    const c = camposRvie(nc({ otros: "-999999999999.99" }));
    expect(c[24]).toBe("-999999999999.99");
    expect(c[25]).toBe("-999999999999.99");
    expect(camposRvie(nc({ otros: "-999999999999.99" }), { negativo: "con-espacio" })[24]).toBe("- 999999999999.99");
  });

  it("tipo de cambio con 3 decimales solo en USD; en PEN va vacío", () => {
    const usd = (tc: string) =>
      camposRvie(venta({ baseGravada: "200.00", igv: "36.00" }, { tipo: "01", serie: "F002", numero: "1", contraparte: CLIENTE_UNO, moneda: "USD", tipoCambio: tc, datosOficiales: { nombreContraparte: "CLIENTE UNO SAC" } }));
    expect(usd("3")[27]).toBe("3.000");
    expect(usd("3.3")[27]).toBe("3.300");
    expect(usd("3.456")[27]).toBe("3.456");
    expect(camposRvie(venta({ baseGravada: "100.00", igv: "18.00" })).slice(26, 28)).toEqual(["PEN", ""]);
  });
});

describe("CA-3 · el patrón de los campos de monto (12 enteros, 2 decimales, signo según `negativo`)", () => {
  const camposMonto = (formato: typeof FORMATO_OFICIAL_RCE) => formato.campos.filter((c) => c.tipo === "monto");
  const campoRce = (nombre: string) => {
    const campo = FORMATO_OFICIAL_RCE.campos.find((c) => c.nombre === nombre);
    if (campo === undefined) throw new Error(`el formato RCE no define ${nombre}`);
    return campo;
  };

  it("RCE: 12 campos de monto (15 a 25 y 36); RVIE: 13 (14 a 26), todos de largo 17", () => {
    expect(camposMonto(FORMATO_OFICIAL_RCE)).toHaveLength(12);
    expect(camposMonto(FORMATO_OFICIAL_RVIE)).toHaveLength(13);
    for (const c of [...camposMonto(FORMATO_OFICIAL_RCE), ...camposMonto(FORMATO_OFICIAL_RVIE)]) expect(c.longitudMax).toBe(17);
  });

  it.each([
    ["0.00", true],
    ["12.34", true],
    ["-12.34", true],
    ["999999999999.99", true],
    ["-999999999999.99", true],
    ["- 12.34", false], // `pegado` es el valor inicial: con espacio no vale
    ["-0.00", false],
    ["12.3", false],
    ["12", false],
    ["12.345", false],
    ["1,234.00", false],
    ["1000000000000.00", false], // 13 enteros
    ["-1000000000000.00", false],
    ["+12.34", false],
    [".50", false],
  ])("el valor %s en un campo de monto es válido: %s", (valor, valido) => {
    expect(validarCampo(valor, campoRce("biDg"), FORMATO_OFICIAL_RCE) === null).toBe(valido);
  });

  it("el tipo de cambio acepta 1 entero y 3 decimales", () => {
    const campo = campoRce("tipoCambio");
    expect(validarCampo("3.300", campo, FORMATO_OFICIAL_RCE)).toBeNull();
    expect(validarCampo("3.3", campo, FORMATO_OFICIAL_RCE)).not.toBeNull();
    expect(validarCampo("13.300", campo, FORMATO_OFICIAL_RCE)).not.toBeNull();
    expect(validarCampo("3.3000", campo, FORMATO_OFICIAL_RCE)).not.toBeNull();
  });
});
