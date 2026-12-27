// Spec 058b · B1 (rojo). Efectos de la corrección (R-10; CA-6, CA-7, CA-9) en los dos resúmenes y en el previo y el archivo:
// una fila del SIRE cuyo original no convierte y cuya vigente sí suma solo en lo vigente; `prepararArchivo` avisa
// FECHA_CORREGIDA y TC_CORREGIDO por fila del SIRE no excluida que difiera del original, antes que los demás avisos, sin
// bloquear ni entrar en la huella. Las cifras están calculadas a mano.
import { describe, expect, it } from "vitest";
import * as Publico from "../index";
import { canonHuella, generarTxt, prepararArchivo, resumirCambios, resumirCompras, REGISTRO_PROVISIONAL } from "../index";
import type { ArchivoPreparado, CabeceraTxt, CompraResumen, FilaReemplazo, MontosComprobante } from "../index";
import { CABECERA, ctxBase, filaReemplazo, filaSanJuan, latin1, montosDe } from "../../tests/ayudas/filas-reemplazo";

const ENERO: CabeceraTxt = { ...CABECERA, periodo: "202701" };
const SIN_TC: ReadonlyMap<string, string> = new Map();

/** Fila del SIRE en dólares, TC 3.700, montos en soles 370.00 + 66.60. */
const propuesta = (over: Parameters<typeof filaReemplazo>[1] = {}): FilaReemplazo =>
  filaReemplazo({ biDg: "370.00", igvDg: "66.60" }, { id: "u1", moneda: "USD", tipoCambio: "3.700", ...over });
/** La misma, corregida a 3.750: 375.00 + 67.50. */
const corregida = (over: Parameters<typeof filaReemplazo>[1] = {}): FilaReemplazo =>
  filaReemplazo({ biDg: "375.00", igvDg: "67.50" }, { id: "u1", estado: "modificada", moneda: "USD", tipoCambio: "3.750", ...over });
/** La del SIRE sin TC: 100.00 + 18.00 en dólares. */
const propuestaSinTc = (): FilaReemplazo =>
  filaReemplazo({ biDg: "100.00", igvDg: "18.00" }, { id: "s1", moneda: "USD", tipoCambio: null });
const sinTcConvertida = (over: Parameters<typeof filaReemplazo>[1] = {}): FilaReemplazo =>
  filaReemplazo({ biDg: "375.00", igvDg: "67.50" }, { id: "s1", estado: "modificada", moneda: "USD", tipoCambio: "3.750", ...over });

const preparar = (cabecera: CabeceraTxt, original: FilaReemplazo[], vigente: FilaReemplazo[], conReglas = false): ArchivoPreparado =>
  prepararArchivo({
    registro: REGISTRO_PROVISIONAL,
    libro: "compras",
    cabecera,
    original,
    vigente,
    ...(conReglas ? { reglas: ctxBase({ proveedoresConocidos: [{ tipo: "6", numero: "20100070970" }] }) } : {}),
    permitirProvisional: true,
  });

const deCorreccion = (p: ArchivoPreparado) =>
  p.avisos.filter((a) => ["FECHA_CORREGIDA", "TC_CORREGIDO"].includes(a.codigo as string));
const codigos = (p: ArchivoPreparado): string[] => p.avisos.map((a) => a.codigo as string);

/** Lo que devuelve `corregirCompra` (ver corregir.spec.ts). */
function corregir(c: object, cambios: object): { ok: boolean; fecha: string; tipoCambio: string | null; montos: MontosComprobante } {
  const f = (Publico as Record<string, unknown>)["corregirCompra"];
  if (typeof f !== "function") throw new Error("@contapp/domain aun no exporta corregirCompra (implementacion pendiente, B2)");
  return (f as (a: object, b: object) => ReturnType<typeof corregir>)(c, cambios);
}

describe("resumirCompras con filas corregidas (R-10)", () => {
  const fila = (over: Partial<CompraResumen> = {}): CompraResumen => ({
    id: "s1",
    origen: "sire",
    excluida: false,
    descartada: false,
    original: montosDe("USD", { biDg: "100.00", igvDg: "18.00" }),
    vigente: montosDe("PEN", { biDg: "375.00", igvDg: "67.50" }),
    ...over,
  });

  it("sin TC original, suma solo en «Vigente» y no sale en filasSinConvertir", () => {
    const r = resumirCompras([fila()], SIN_TC);
    expect(r.casilleros.original.total.toString()).toBe("0.00");
    expect(r.casilleros.vigente.total.toString()).toBe("442.50");
    expect(r.casilleros.vigente.igvDg.toString()).toBe("67.50");
    expect(r.casilleros.diferencia.total.toString()).toBe("442.50");
    expect([r.conIgv.n, r.sinIgv.n]).toEqual([1, 0]);
    expect(r.filasSinConvertir).toEqual([]);
  });

  it("excluida y sin TC original sigue en filasSinConvertir: no hay vigente que sumar", () => {
    const r = resumirCompras([fila({ excluida: true })], SIN_TC);
    expect(r.casilleros.vigente.total.toString()).toBe("0.00");
    expect(r.filasSinConvertir).toEqual(["s1"]);
  });

  it("CA-6: con el TC corregido, original 436.60, vigente 442.50 y diferencia 5.90", () => {
    const montos = { ...montosDe("PEN", {}).toJSON().columnas, biDg: "370.00", igvDg: "66.60", total: "436.60" };
    const c = {
      origen: "sire", periodo: "202610", tipoDoc: "01", fecha: "2026-10-05", moneda: "USD", tipoCambio: "3.700",
      monedaMontos: null, montos, estadoMontos: "en_soles", totalReferencia: "436.60",
    };
    const nueva = corregir(c, { tipoCambio: "3.750" });
    const original = montosDe("PEN", { biDg: "370.00", igvDg: "66.60" });
    const r = resumirCompras([fila({ original, vigente: nueva.montos })], new Map([["s1", "3.700"]]));
    expect(r.casilleros.original.total.toString()).toBe("436.60");
    expect(r.casilleros.vigente.total.toString()).toBe("442.50");
    expect(r.casilleros.diferencia.total.toString()).toBe("5.90");
  });
});

describe("resumirCambios con filas corregidas (R-10)", () => {
  it("sin TC original: el impacto es el IGV vigente y la fila no sale en filasSinConvertir", () => {
    const r = resumirCambios([propuestaSinTc()], [sinTcConvertida()]);
    expect(r.modificadas).toBe(1);
    expect(r.impactoIgv.DG.toString()).toBe("67.50");
    expect(r.impactoIgv.total.toString()).toBe("67.50");
    expect(r.filasSinConvertir).toEqual([]);
  });

  it("excluida y sin TC original sigue en filasSinConvertir", () => {
    const r = resumirCambios([propuestaSinTc()], [{ ...propuestaSinTc(), estado: "excluida" }]);
    expect(r.impactoIgv.total.toString()).toBe("0.00");
    expect(r.filasSinConvertir).toEqual(["s1"]);
  });

  it("con TC original, el impacto es la diferencia: 67.50 − 66.60 = 0.90", () => {
    expect(resumirCambios([propuesta()], [corregida()]).impactoIgv.total.toString()).toBe("0.90");
  });
});

describe("prepararArchivo: avisos de fecha y TC distintos de la propuesta (P-2)", () => {
  it("CA-6: TC corregido avisa con los dos valores, sin bloquear", () => {
    const p = preparar(CABECERA, [propuesta()], [corregida()]);
    expect(deCorreccion(p)).toHaveLength(1);
    const a = deCorreccion(p)[0]!;
    expect(a).toMatchObject({ codigo: "TC_CORREGIDO", filaId: "u1" });
    expect(Object.keys(a).sort()).toEqual(["codigo", "explicacion", "filaId"]);
    expect(a.explicacion).toMatch(/3\.700.*3\.750/);
    expect(p).toMatchObject({ generable: true, motivo: null });
  });

  it("CA-9: fecha corregida, «El SIRE propone 05/01/2027 y se enviará 28/12/2026.»", () => {
    const original = filaReemplazo({ biDg: "100.00", igvDg: "10.50" }, { id: "f9", fechaEmision: "2027-01-05" });
    const vigente: FilaReemplazo = { ...original, estado: "modificada", fechaEmision: "2026-12-28" };
    const p = preparar(ENERO, [original], [vigente]);
    expect(deCorreccion(p)).toEqual([
      { codigo: "FECHA_CORREGIDA", filaId: "f9", explicacion: "El SIRE propone 05/01/2027 y se enviará 28/12/2026." },
    ]);
  });

  it("fecha y TC distintos en la misma fila: un aviso de cada uno", () => {
    const p = preparar(CABECERA, [propuesta()], [corregida({ fechaEmision: "2026-10-06" })]);
    expect(codigos(p).sort()).toEqual(["FECHA_CORREGIDA", "TC_CORREGIDO"]);
  });

  it("sin TC en la propuesta también avisa", () => {
    const p = preparar(CABECERA, [propuestaSinTc()], [sinTcConvertida()]);
    expect(deCorreccion(p)).toHaveLength(1);
    expect(deCorreccion(p)[0]).toMatchObject({ codigo: "TC_CORREGIDO", filaId: "s1" });
    expect(deCorreccion(p)[0]?.explicacion).toContain("3.750");
  });

  it("van antes que los avisos de reglas", () => {
    const sj = filaSanJuan();
    const p = preparar(CABECERA, [sj, propuesta()], [sj, corregida()], true);
    expect(codigos(p)[0]).toBe("TC_CORREGIDO");
    expect(codigos(p)).toContain("R-ISC");
  });

  it("no avisan: excluida, agregada a mano, TC igual escrito distinto ni montos corregidos; sí la única que difiere", () => {
    const excluida = { ...corregida({ id: "u2", comprobante: { tipo: "01", serie: "F001", numero: "2" } }), estado: "excluida" as const };
    const originalExcluida = propuesta({ id: "u2", comprobante: { tipo: "01", serie: "F001", numero: "2" } });
    const agregada = corregida({ id: "u3", estado: "agregada", comprobante: { tipo: "01", serie: "F001", numero: "3" } });
    const igual = propuesta({ id: "u4", comprobante: { tipo: "01", serie: "F001", numero: "4" } });
    const escritaDistinto: FilaReemplazo = { ...igual, estado: "modificada", tipoCambio: "3.7", montos: montosDe("PEN", { noGravado: "1.00" }) };
    const otra = propuesta({ id: "u5", comprobante: { tipo: "01", serie: "F001", numero: "5" } });
    const p = preparar(
      CABECERA,
      [propuesta(), originalExcluida, igual, otra],
      [corregida({ comprobante: { tipo: "01", serie: "F001", numero: "1" } }), excluida, agregada, escritaDistinto, otra],
    );
    expect(deCorreccion(p).map((a) => [a.codigo, a.filaId])).toEqual([["TC_CORREGIDO", "u1"]]);
  });

  it("los avisos no entran en la huella", () => {
    const o = [propuesta()];
    const v = [corregida()];
    const p = preparar(CABECERA, o, v);
    expect(codigos(p)).toEqual(["TC_CORREGIDO"]);
    expect(p.canon).toBe(canonHuella({ cabecera: CABECERA, formato: p.resultado.formato, original: o, vigente: v }));
    expect(p.canon).toMatch(/^h2/);
  });
});

describe("de la corrección al archivo (CA-6, CA-9)", () => {
  const columnas = (cols: Record<string, string>) => ({ ...montosDe("PEN", {}).toJSON().columnas, ...cols });

  it("CA-6: el archivo lleva el TC 3.750", () => {
    const c = {
      origen: "sire", periodo: "202610", tipoDoc: "01", fecha: "2026-10-05", moneda: "USD", tipoCambio: "3.700",
      monedaMontos: null, montos: columnas({ biDg: "370.00", igvDg: "66.60", total: "436.60" }),
      estadoMontos: "en_soles", totalReferencia: "436.60",
    };
    const r = corregir(c, { tipoCambio: "3.750" });
    const fila: FilaReemplazo = { ...corregida(), montos: r.montos, tipoCambio: r.tipoCambio };
    const txt = latin1(generarTxt([fila], CABECERA, { permitirProvisional: true, registro: REGISTRO_PROVISIONAL }).bytes);
    expect(txt).toContain("|3.750|");
    expect(txt).not.toContain("|3.700|");
  });

  it("CA-9: con la fecha corregida se va el error de IGV y el archivo lleva 28/12/2026", () => {
    const original = filaReemplazo({ biDg: "100.00", igvDg: "10.50" }, { id: "f9", fechaEmision: "2027-01-05" });
    expect(preparar(ENERO, [original], [original]).resultado.errores.map((e) => e.codigo)).toEqual(["IGV"]);
    const c = {
      origen: "sire", periodo: "202701", tipoDoc: "01", fecha: "2027-01-05", moneda: "PEN", tipoCambio: null,
      monedaMontos: null, montos: columnas({ biDg: "100.00", igvDg: "10.50", total: "110.50" }),
      estadoMontos: "en_soles", totalReferencia: null,
    };
    const r = corregir(c, { fecha: "2026-12-28" });
    const vigente: FilaReemplazo = { ...original, estado: "modificada", fechaEmision: r.fecha, montos: r.montos };
    expect(preparar(ENERO, [original], [vigente]).resultado.errores).toEqual([]);
    const txt = latin1(generarTxt([vigente], ENERO, { permitirProvisional: true, registro: REGISTRO_PROVISIONAL }).bytes);
    expect(txt).toContain("28/12/2026");
  });
});
