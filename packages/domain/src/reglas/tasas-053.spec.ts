// Spec 053 · T3. R-MIX con las tasas vigentes en la fecha de emisión (R-3 a R-6; CA-1, CA-3, CA-5 a CA-7).
// Contrato fijado (plan D-1): FilaEvaluable lleva `fechaEmision` (obligatoria) y `fechaModificado` (ausente o «» =
// desconocida); CompraEvaluable lleva `fecha` y `datosOficiales.modificado.fecha`, con los nombres de CompraLeida.
import { describe, expect, it } from "vitest";
import { aceptarSugerenciaGuardada } from "../compras/aceptar";
import { crearEvaluarCompras, type CompraEvaluable } from "../compras/evaluar";
import { detallarHallazgo } from "../compras/hallazgo-vista";
import { COMP, ctxBase, de, evaluar, fila, pen, PROV, sug, unico, xmlDe } from "../../tests/ayudas/filas";
import { detalleMixta } from "../../tests/ayudas/ubl";
import type { Columnas } from "../../tests/ayudas/filas";
import { aplicarSugerencia, ConfirmacionInvalidaError, EntradaReglasInvalidaError } from "./index";
import type { FilaEvaluable } from "./index";

const MIXTA: Columnas = { biDg: "21.48", igvDg: "1.61" };
const NOTAS = ["07", "08", "87", "88"] as const;
const mix = (columnas: Columnas, over: Partial<FilaEvaluable>) => de(evaluar([fila(columnas, over)]).hallazgos, "R-MIX");
const nota = (tipo: string, fechaEmision: string, fechaModificado?: string): Partial<FilaEvaluable> => ({
  comprobante: { ...COMP, tipo },
  fechaEmision,
  ...(fechaModificado === undefined ? {} : { fechaModificado }),
});
const igv = (v: string): Columnas => ({ biDg: "100.00", igvDg: v });

describe("CA-1 y CA-3 · R-MIX según la fecha de emisión", () => {
  it("BI 100.00 / IGV 10.50 emitida el 2026-10-15: ningún hallazgo", () => {
    expect(evaluar([fila(igv("10.50"), { fechaEmision: "2026-10-15" })]).hallazgos).toEqual([]);
  });

  it.each([
    ["2025-12-31", "10.00", 0],
    ["2025-12-31", "10.50", 1],
    ["2026-01-01", "10.00", 1],
    ["2026-01-01", "10.50", 0],
    ["2026-12-31", "10.50", 0],
    ["2026-12-31", "15.00", 1],
    ["2027-01-01", "15.00", 0],
    ["2027-01-01", "10.50", 1],
    ["2027-01-01", "10.00", 1],
    ["2027-01-01", "18.00", 0],
  ])("emitida %s con IGV %s sobre 100.00: %i R-MIX", (fechaEmision, v, n) => {
    expect(mix(igv(v), { fechaEmision })).toHaveLength(n);
  });
});

describe("CA-5 · notas (R-3, P-3)", () => {
  it.each(NOTAS)("tipo %s del 2027-01-10 a 10.5 % sobre un documento de 2026-12: sin R-MIX", (tipo) => {
    expect(mix(igv("10.50"), nota(tipo, "2027-01-10", "2026-12-15"))).toEqual([]);
  });

  it.each(NOTAS)("tipo %s sin fecha del documento modificado (ausente): sin R-MIX", (tipo) => {
    expect(mix(igv("10.50"), nota(tipo, "2027-01-10"))).toEqual([]);
  });

  it.each(NOTAS)("tipo %s con la fecha del documento modificado vacía: sin R-MIX", (tipo) => {
    expect(mix(igv("10.50"), nota(tipo, "2027-01-10", ""))).toEqual([]);
  });

  it("valen la tasa del documento modificado y la de la nota", () => {
    expect(mix(igv("15.00"), nota("07", "2027-01-10", "2026-12-15"))).toEqual([]);
    expect(mix(igv("10.00"), nota("07", "2027-01-10", "2025-12-15"))).toEqual([]);
  });

  it("con documento conocido, una tasa que no rigió en ninguna de las dos fechas es R-MIX", () => {
    expect(mix(igv("10.00"), nota("07", "2027-01-10", "2026-12-15"))).toHaveLength(1);
  });

  it("sin documento conocido no valen tasas que empiezan después de la nota", () => {
    expect(mix(igv("15.00"), nota("07", "2026-12-31", ""))).toHaveLength(1);
  });

  it("una factura (01) no usa la fecha del documento modificado", () => {
    expect(mix(igv("10.50"), { fechaEmision: "2027-01-10", fechaModificado: "2026-12-15" })).toHaveLength(1);
  });
});

describe("CA-6 · mixta 21.48 / 1.61 (R-5, R-6)", () => {
  const de2026 = { fechaEmision: "2026-10-05" };

  it("sin XML: rango 8.92–8.97, estimado 8.94 y el texto con las tasas de 2026", () => {
    const h = unico(mix(MIXTA, de2026), "R-MIX");
    const s = sug(h, "separar");
    expect([s.min.toString(), s.max.toString(), s.estimado.toString(), s.exacto]).toEqual(["8.92", "8.97", "8.94", null]);
    expect(h.explicacion).toBe("1.61 no es 18 % ni 10.5 % de 21.48");
  });

  it.each([
    ["2025-10-05", "1.61 no es 18 % ni 10 % de 21.48"],
    ["2027-10-05", "1.61 no es 18 % ni 15 % de 21.48"],
    ["2028-01-01", "1.61 no es 18 % de 21.48"],
  ])("emitida %s: la explicación nombra las tasas vigentes", (fechaEmision, texto) => {
    expect(unico(mix(MIXTA, { fechaEmision }), "R-MIX").explicacion).toBe(texto);
  });

  it("en una nota nombra la general y las tasas de las dos fechas", () => {
    const h = unico(mix(MIXTA, nota("07", "2027-01-10", "2026-12-15")), "R-MIX");
    expect(h.explicacion).toBe("1.61 no es 18 % ni 10.5 % ni 15 % de 21.48");
  });

  const conXml = (gravado: string, noGravado: string, fechaEmision: string) =>
    unico(mix(MIXTA, { fechaEmision, xml: xmlDe({ gravado, igv: "1.61", noGravado }) }), "R-MIX");

  it("con XML a 18 % el exacto es 8.97", () => {
    const h = conXml("8.97", "12.51", "2026-10-05");
    expect(sug(h, "separar").exacto?.toString()).toBe("8.97");
    expect(h.explicacion).toBe("1.61 no es 18 % ni 10.5 % de 21.48; el XML indica gravado 8.97");
  });

  it.each([
    ["15.33", "6.15", "2026-10-05", true],
    ["15.33", "6.15", "2025-10-05", false],
    ["15.33", "6.15", "2027-10-05", false],
    ["10.73", "10.75", "2027-10-05", true],
    ["10.73", "10.75", "2026-10-05", false],
    ["16.10", "5.38", "2025-10-05", true],
    ["16.10", "5.38", "2026-10-05", false],
  ])("gravado del XML %s (no gravado %s) emitida %s: exacto = %s", (gravado, noGravado, fecha, exacto) => {
    const h = conXml(gravado, noGravado, fecha);
    expect(sug(h, "separar").exacto?.toString() ?? null).toBe(exacto ? gravado : null);
    expect(h.requiereConfirmacion).toBe(!exacto);
  });
});

describe("CA-7 · mixta con parte gravada a 10.5 % y su XML", () => {
  const columnas: Columnas = { biDg: "120.00", igvDg: "10.50" };
  const xml = xmlDe({ gravado: "100.00", igv: "10.50", noGravado: "20.00" });
  const de2026 = fila(columnas, { xml, fechaEmision: "2026-10-05" });

  it("acepta el gravado del XML como exacto y aplicarlo conserva el total", () => {
    const h = unico(evaluar([de2026]).hallazgos, "R-MIX");
    expect(sug(h, "separar").exacto?.toString()).toBe("100.00");
    expect(h.requiereConfirmacion).toBe(false);
    const r = aplicarSugerencia(de2026.montos, h, undefined, { filas: [de2026], contexto: ctxBase() });
    expect(r.montos.obtener("biDg").toString()).toBe("100.00");
    expect(r.montos.obtener("noGravado").toString()).toBe("20.00");
    expect(r.montos.total.toString()).toBe("130.50");
  });

  it("sin XML el rango sigue a 18 %: 10.5 % no se puede confirmar (R-5)", () => {
    const f = fila(columnas, { fechaEmision: "2026-10-05" });
    const h = unico(evaluar([f]).hallazgos, "R-MIX");
    expect(() => aplicarSugerencia(f.montos, h, { gravado: pen("100.00") }, { filas: [f], contexto: ctxBase() })).toThrow(
      ConfirmacionInvalidaError,
    );
  });
});

describe("plan D-1 · la fecha es parte de la entrada estricta", () => {
  it("una fila sin fechaEmision es entrada inválida, no una fila a 18 %", () => {
    const sinFecha = { ...fila(igv("10.50")) } as unknown as Record<string, unknown>;
    delete sinFecha.fechaEmision;
    expect(() => evaluar([sinFecha as unknown as FilaEvaluable])).toThrow(EntradaReglasInvalidaError);
  });

  it.each([
    ["fechaEmision", null],
    ["fechaEmision", 20261005],
    ["fechaModificado", null],
    ["fechaModificado", 20261005],
  ])("%s = %j es entrada inválida", (campo, valor) => {
    const f = { ...fila(igv("18.00"), { fechaEmision: "2026-10-05" }), [campo]: valor } as unknown as FilaEvaluable;
    expect(() => evaluar([f])).toThrow(EntradaReglasInvalidaError);
  });
});

// ---------------------------------------------------------------- compras (CompraLeida)
const CERO = { biDg: "0.00", igvDg: "0.00", biDgng: "0.00", igvDgng: "0.00", biDng: "0.00", igvDng: "0.00", noGravado: "0.00", isc: "0.00", icbper: "0.00", otrosTributos: "0.00", total: "0.00" };
const compra = (o: Partial<CompraEvaluable> = {}): CompraEvaluable => ({
  docTipo: PROV.tipo,
  docNumero: PROV.numero,
  tipoDoc: "01",
  serie: "F001",
  numero: "1040",
  fecha: "2026-10-15",
  moneda: "PEN",
  tipoCambio: null, origen: "sire", monedaMontos: null,
  clasificada: false,
  montos: { ...CERO, biDg: "100.00", igvDg: "10.50", total: "110.50" },
  ...o,
});
const evaluarCompra = (c: CompraEvaluable) => crearEvaluarCompras([PROV])(c);
const reglas = (c: CompraEvaluable) => evaluarCompra(c).map((h) => h.regla);

describe("crearEvaluarCompras · fechas de la compra", () => {
  it("CA-1: compra del 2026-10-15 a 10.5 % sin hallazgos", () => {
    expect(evaluarCompra(compra())).toEqual([]);
  });

  it("la misma compra fechada en 2027 sí es R-MIX (la fecha llega a las reglas)", () => {
    expect(reglas(compra({ fecha: "2027-01-01" }))).toContain("R-MIX");
  });

  it("nota con documento modificado conocido: usa su fecha", () => {
    const n = compra({ tipoDoc: "07", fecha: "2027-01-10", datosOficiales: { modificado: { fecha: "2026-12-15" } } });
    expect(evaluarCompra(n)).toEqual([]);
  });

  it.each<[string, CompraEvaluable["datosOficiales"]]>([
    ["sin datosOficiales", undefined],
    ["datosOficiales sin documento modificado", {}],
    ["documento modificado sin fecha", { modificado: {} }],
    ["fecha vacía (columna mod_fecha NULL)", { modificado: { fecha: "" } }],
  ])("nota de 2027 a 10.5 %%, %s: sin R-MIX", (_n, datosOficiales) => {
    const n = compra({ tipoDoc: "07", fecha: "2027-01-10", ...(datosOficiales === undefined ? {} : { datosOficiales }) });
    expect(evaluarCompra(n)).toEqual([]);
  });

  it("aceptar la sugerencia del XML a 10.5 % re-evalúa con la fecha de la compra", () => {
    const detalle = detalleMixta({
      totales: { gravado: "100.00", igv: "10.50", noGravado: "20.00", isc: "0.00", icbper: "0.00", otros: "0.00", total: "130.50" },
    });
    const c = compra({
      docNumero: "20700000045",
      numero: "2056",
      montos: { ...CERO, biDg: "120.00", igvDg: "10.50", total: "130.50" },
      xml: { origen: "subido", detalle },
    });
    const conocidos = [{ tipo: "6", numero: "20700000045" }];
    const h = crearEvaluarCompras(conocidos)(c).find((x) => x.regla === "R-MIX");
    expect(h?.requiereConfirmacion).toBe(false);
    const r = aceptarSugerenciaGuardada({
      compra: c,
      hallazgo: h,
      proveedoresConocidos: conocidos,
      confirmar: false,
      dato: undefined,
      enMasa: false,
    });
    expect(r.ok && r.montos).toMatchObject({ biDg: "100.00", noGravado: "20.00", total: "130.50" });
  });
});

// El texto de R-MIX es parte del hallazgo: `aplicarSugerencia` compara el rehecho por la vista con el re-evaluado.
describe("hallazgo guardado · la explicación y la aceptación usan las fechas de la compra (R-4, R-6)", () => {
  const mixta = (o: Partial<CompraEvaluable>) => compra({ montos: { ...CERO, biDg: "21.48", igvDg: "1.61", total: "23.09" }, ...o });
  const CASOS: [string, Partial<CompraEvaluable>, string][] = [
    ["factura de 2025", { fecha: "2025-10-05" }, "18 % ni 10 %"],
    ["factura de 2026", { fecha: "2026-10-05" }, "18 % ni 10.5 %"],
    ["factura de 2027", { fecha: "2027-10-05" }, "18 % ni 15 %"],
    ["nota de 2027 sobre 2026", { tipoDoc: "07", fecha: "2027-01-10", datosOficiales: { modificado: { fecha: "2026-12-15" } } }, "18 % ni 10.5 % ni 15 %"],
    ["nota de 2027 sin fecha modificada", { tipoDoc: "07", fecha: "2027-01-10", datosOficiales: { modificado: { fecha: "" } } }, "18 % ni 10 % ni 10.5 % ni 15 %"],
  ];
  const fechasDe = (c: CompraEvaluable) => {
    const modificado = c.datosOficiales?.modificado?.fecha;
    return { tipo: c.tipoDoc, emision: (c as { fecha?: string }).fecha!, ...(modificado === undefined ? {} : { modificado }) };
  };
  const guardado = (c: CompraEvaluable) => evaluarCompra(c).find((h) => h.regla === "R-MIX")!;

  it.each(CASOS)("%s: detallarHallazgo nombra %j", (_n, o, tasas) => {
    const c = mixta(o);
    expect(detallarHallazgo(guardado(c), fechasDe(c)).explicacion).toBe(`1.61 no es ${tasas} de 21.48`);
  });

  it.each(CASOS)("%s: se acepta confirmando 8.97", (_n, o) => {
    const c = mixta(o);
    const r = aceptarSugerenciaGuardada({
      compra: c,
      hallazgo: guardado(c),
      proveedoresConocidos: [PROV],
      confirmar: true,
      dato: { gravado: "8.97" },
      enMasa: false,
    });
    expect(r.ok && r.montos).toMatchObject({ biDg: "8.97", noGravado: "12.51", total: "23.09" });
  });
});
