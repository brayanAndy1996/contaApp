// Spec 033 · T2 (rojo): R-ICB pura (D-2; CA-1, CA-2) vía evaluarReglas/aplicarSugerencia. Variantes sintéticas de F001-3064
// (3 bolsas a 0.50 = ICBPER 1.50 en el XML; el SIRE lo trae en otros tributos, en no gravado o dentro de la BI DG).
import { describe, expect, it } from "vitest";
import { MontosComprobante } from "../comprobante/index";
import { PROV, ctxBase, de, evaluar, fila, sug, unico, xmlDe } from "../../tests/ayudas/filas";
import type { Columnas } from "../../tests/ayudas/filas";
import { EntradaReglasInvalidaError, ORDEN_REGLAS, SugerenciaObsoletaError, aplicarSugerencia } from "./index";
import type { FilaEvaluable, ResumenXml } from "./index";

const C3064 = { tipo: "01", serie: "F001", numero: "3064" } as const;
const ent = (filas: FilaEvaluable[], contexto = ctxBase()) => ({ filas, contexto });

type MontosXml = Parameters<typeof xmlDe>[0];
/** XML de F001-3064: gravado 100.00, IGV 18.00 e ICBPER 1.50 salvo lo que se pise. */
const xml3064 = (o: MontosXml = {}): ResumenXml => ({
  ...xmlDe({ gravado: "100.00", igv: "18.00", icbper: "1.50", ...o }),
  comprobante: { ...C3064 },
});
/** Fila de F001-3064 (PEN, proveedor por defecto) con las columnas dadas. */
const f3064 = (columnas: Columnas, xml: ResumenXml | null = xml3064(), over: Partial<FilaEvaluable> = {}): FilaEvaluable =>
  fila(columnas, { comprobante: { ...C3064 }, ...(xml === null ? {} : { xml }), ...over });

const EN_OTROS: Columnas = { biDg: "100.00", igvDg: "18.00", otrosTributos: "1.50" };
const EN_NO_GRAVADO: Columnas = { biDg: "100.00", igvDg: "18.00", noGravado: "1.50" };
const EN_BI: Columnas = { biDg: "101.50", igvDg: "18.00" };
const ctxIcb = (extra: Parameters<typeof ctxBase>[0] = {}) => ctxBase({ proveedoresIcbper: [{ ...PROV }], ...extra });

describe("orden de reglas (D-2): R-ICB va justo tras R-ISC", () => {
  it("ORDEN_REGLAS = R-ISC, R-ICB, R-MIX, R-RED, R-NEW, R-GP, R-STD", () => {
    expect(ORDEN_REGLAS).toEqual(["R-ISC", "R-ICB", "R-MIX", "R-RED", "R-NEW", "R-GP", "R-STD"]);
  });
});

describe("R-ICB con XML que respalda (CA-1, D-2): mover dif = xml.icbper − icbper a ICBPER", () => {
  it("ICBPER 1.50 en otros tributos: un hallazgo R-ICB, mover 1.50 de otrosTributos a icbper, sin confirmación", () => {
    const { hallazgos, avisos } = evaluar([f3064(EN_OTROS)]);
    expect(avisos).toEqual([]);
    const h = unico(hallazgos, "R-ICB");
    expect(h.filaId).toBe("f1");
    const s = sug(h, "mover");
    expect(s.origen).toBe("otrosTributos");
    expect(s.destino).toBe("icbper");
    expect(s.monto.toString()).toBe("1.50");
    expect(s.monto.moneda).toBe("PEN");
    expect(h.requiereConfirmacion).toBe(false);
    expect(h.dato).toBeNull();
    expect(h.explicacion.length).toBeGreaterThan(0);
    expect(h.explicacion).toContain("1.50");
  });

  it("lecturas: el origen y icbper", () => {
    const h = unico(evaluar([f3064(EN_OTROS)]).hallazgos, "R-ICB");
    expect(h.lecturas.otrosTributos?.toString()).toBe("1.50");
    expect(h.lecturas.icbper?.toString()).toBe("0.00");
  });

  it("aplicar: icbper 1.50, otros 0.00, total igual 119.50; los montos originales no cambian", () => {
    const f = f3064(EN_OTROS);
    const h = unico(evaluar([f]).hallazgos, "R-ICB");
    const r = aplicarSugerencia(f.montos, h, undefined, ent([f]));
    expect(r.excluir).toBe(false);
    expect(r.montos.obtener("icbper").toString()).toBe("1.50");
    expect(r.montos.obtener("otrosTributos").toString()).toBe("0.00");
    expect(r.montos.obtener("biDg").toString()).toBe("100.00");
    expect(r.montos.total.toString()).toBe("119.50");
    expect(f.montos.obtener("icbper").toString()).toBe("0.00");
  });

  it("ICBPER 1.50 dentro de no gravado: mover 1.50 de noGravado a icbper", () => {
    const f = f3064(EN_NO_GRAVADO);
    const s = sug(unico(evaluar([f]).hallazgos, "R-ICB"), "mover");
    expect([s.origen, s.destino, s.monto.toString()]).toEqual(["noGravado", "icbper", "1.50"]);
    const h = unico(evaluar([f]).hallazgos, "R-ICB");
    expect(h.requiereConfirmacion).toBe(false);
    const r = aplicarSugerencia(f.montos, h, undefined, ent([f]));
    expect(r.montos.obtener("noGravado").toString()).toBe("0.00");
    expect(r.montos.obtener("icbper").toString()).toBe("1.50");
    expect(r.montos.total.toString()).toBe("119.50");
  });

  it("ICBPER 1.50 dentro de la BI DG 101.50 (único destino con BI): mover 1.50 de biDg a icbper", () => {
    const f = f3064(EN_BI);
    const h = unico(evaluar([f]).hallazgos, "R-ICB");
    const s = sug(h, "mover");
    expect([s.origen, s.destino, s.monto.toString()]).toEqual(["biDg", "icbper", "1.50"]);
    expect(h.requiereConfirmacion).toBe(false);
    const r = aplicarSugerencia(f.montos, h, undefined, ent([f]));
    expect(r.montos.obtener("biDg").toString()).toBe("100.00");
    expect(r.montos.obtener("icbper").toString()).toBe("1.50");
    expect(r.montos.total.toString()).toBe("119.50");
  });

  it("origen = la primera que cabe: otros antes que no gravado y que la BI", () => {
    const f = f3064({ ...EN_BI, otrosTributos: "1.50", noGravado: "1.50" });
    expect(sug(unico(evaluar([f]).hallazgos, "R-ICB"), "mover").origen).toBe("otrosTributos");
  });

  it("si otros no alcanza (1.00 < 1.50) pasa a no gravado; si tampoco, a la BI del único destino", () => {
    const a = f3064({ ...EN_NO_GRAVADO, otrosTributos: "1.00" });
    expect(sug(unico(evaluar([a]).hallazgos, "R-ICB"), "mover").origen).toBe("noGravado");
    const b = f3064({ ...EN_BI, otrosTributos: "1.00", noGravado: "1.00" });
    expect(sug(unico(evaluar([b]).hallazgos, "R-ICB"), "mover").origen).toBe("biDg");
  });

  it("mueve exactamente dif cuando el origen es mayor (otros 5.00, ICBPER del XML 1.50)", () => {
    const f = f3064({ biDg: "100.00", igvDg: "18.00", otrosTributos: "5.00" });
    const s = sug(unico(evaluar([f]).hallazgos, "R-ICB"), "mover");
    expect([s.origen, s.monto.toString()]).toEqual(["otrosTributos", "1.50"]);
  });

  it("con ICBPER ya parcial en la fila: dif = xml.icbper − icbper (1.50 − 0.50 = 1.00)", () => {
    const f = f3064({ biDg: "100.00", igvDg: "18.00", icbper: "0.50", otrosTributos: "1.00" });
    const s = sug(unico(evaluar([f]).hallazgos, "R-ICB"), "mover");
    expect([s.origen, s.destino, s.monto.toString()]).toEqual(["otrosTributos", "icbper", "1.00"]);
  });
});

describe("R-ICB: nota de crédito con montos negativos (CA-1)", () => {
  const nc: Columnas = { biDg: "-100.00", igvDg: "-18.00", otrosTributos: "-1.50" };
  const xmlNc = xml3064({ gravado: "-100.00", igv: "-18.00", icbper: "-1.50" });

  it("dif = −1.50 y el origen es negativo: mover −1.50 de otrosTributos a icbper", () => {
    const f = f3064(nc, xmlNc);
    const h = unico(evaluar([f]).hallazgos, "R-ICB");
    const s = sug(h, "mover");
    expect([s.origen, s.destino, s.monto.toString()]).toEqual(["otrosTributos", "icbper", "-1.50"]);
    expect(h.requiereConfirmacion).toBe(false);
    const r = aplicarSugerencia(f.montos, h, undefined, ent([f]));
    expect(r.montos.obtener("icbper").toString()).toBe("-1.50");
    expect(r.montos.obtener("otrosTributos").toString()).toBe("0.00");
    expect(r.montos.total.toString()).toBe("-119.50");
  });

  it("origen de signo contrario al de dif no sirve: dif −1.50 y otros +1.50 → sin sugerencia", () => {
    const f = f3064({ biDg: "100.00", igvDg: "18.00", otrosTributos: "1.50" }, xmlNc);
    const hs = de(evaluar([f]).hallazgos, "R-ICB");
    expect(hs).toHaveLength(1);
    expect(hs[0]!.sugerencia).toBeNull();
  });
});

describe("R-ICB: dif que no cabe → hallazgo sin sugerencia (CA-1)", () => {
  it("el origen es menor que dif (otros 1.00, dif 1.50): hallazgo informativo, sin mover", () => {
    const f = f3064({ biDg: "100.00", igvDg: "18.00", otrosTributos: "1.00" });
    const hs = de(evaluar([f]).hallazgos, "R-ICB");
    expect(hs).toHaveLength(1);
    expect(hs[0]!.sugerencia).toBeNull();
    expect(hs[0]!.explicacion.length).toBeGreaterThan(0);
  });

  it("sin otros ni no gravado y con dos destinos con BI: no hay un único origen → sin sugerencia", () => {
    const f = f3064({ biDg: "60.00", igvDg: "10.80", biDgng: "41.50", igvDgng: "7.47" });
    const hs = de(evaluar([f]).hallazgos, "R-ICB");
    expect(hs).toHaveLength(1);
    expect(hs[0]!.sugerencia).toBeNull();
  });

  it("dif mayor que cualquier origen (XML 9.99): sin sugerencia", () => {
    const f = f3064(EN_OTROS, xml3064({ icbper: "9.99" }));
    const hs = de(evaluar([f]).hallazgos, "R-ICB");
    expect(hs).toHaveLength(1);
    expect(hs[0]!.sugerencia).toBeNull();
  });
});

describe("R-ICB: cuándo no dispara (CA-1, CA-2)", () => {
  it("sin XML y proveedor no marcado: nada", () => {
    expect(de(evaluar([f3064(EN_OTROS, null)]).hallazgos, "R-ICB")).toEqual([]);
  });

  it("XML sin diferencia (xml.icbper = icbper de la fila): nada; aceptada no reaparece", () => {
    const aceptada = f3064({ biDg: "100.00", igvDg: "18.00", icbper: "1.50" });
    expect(de(evaluar([aceptada]).hallazgos, "R-ICB")).toEqual([]);
  });

  it("XML con ICBPER 0.00 y fila con ICBPER 0.00: nada", () => {
    const f = f3064({ biDg: "100.00", igvDg: "18.00" }, xml3064({ icbper: "0.00" }));
    expect(de(evaluar([f]).hallazgos, "R-ICB")).toEqual([]);
  });

  it("XML ajeno (otro comprobante): aviso XML_AJENO y ninguna R-ICB", () => {
    const ajeno: ResumenXml = { ...xml3064(), comprobante: { tipo: "01", serie: "F001", numero: "9999" } };
    const r = evaluar([f3064(EN_OTROS, ajeno)]);
    expect(r.avisos.map((a) => a.codigo)).toEqual(["XML_AJENO"]);
    expect(de(r.hallazgos, "R-ICB")).toEqual([]);
  });

  it("moneda mezclada en el XML: aviso XML_MONEDA y ninguna R-ICB", () => {
    const mezclado: ResumenXml = { ...xml3064(), icbper: xmlDe({ moneda: "USD", icbper: "1.50" }).icbper };
    const r = evaluar([f3064(EN_OTROS, mezclado)]);
    expect(r.avisos.map((a) => a.codigo)).toEqual(["XML_MONEDA"]);
    expect(de(r.hallazgos, "R-ICB")).toEqual([]);
  });

  it("XML en otra moneda que la fila: aviso XML_MONEDA y ninguna R-ICB", () => {
    const usd: ResumenXml = { ...xmlDe({ moneda: "USD", gravado: "100.00", igv: "18.00", icbper: "1.50" }), comprobante: { ...C3064 } };
    const r = evaluar([f3064(EN_OTROS, usd)]);
    expect(r.avisos.map((a) => a.codigo)).toEqual(["XML_MONEDA"]);
    expect(de(r.hallazgos, "R-ICB")).toEqual([]);
  });
});

describe("R-ICB: proveedor marcado como emisor de ICBPER (CA-2, D-2, 011 D-2)", () => {
  it("marcado, sin XML y con ICBPER = 0.00: aviso (hallazgo sin sugerencia ni montos)", () => {
    const f = f3064({ biDg: "100.00", igvDg: "18.00" }, null);
    const hs = de(evaluar([f], ctxIcb()).hallazgos, "R-ICB");
    expect(hs).toHaveLength(1);
    expect(hs[0]!.sugerencia).toBeNull();
    expect(hs[0]!.explicacion.length).toBeGreaterThan(0);
  });

  it("marcado, sin XML y con ICBPER ≠ 0.00: nada", () => {
    const f = f3064({ biDg: "100.00", igvDg: "18.00", icbper: "1.50" }, null);
    expect(de(evaluar([f], ctxIcb()).hallazgos, "R-ICB")).toEqual([]);
  });

  it("marcado, con XML que respalda: manda el XML (mover 1.50), no el aviso; un solo hallazgo", () => {
    const hs = de(evaluar([f3064(EN_OTROS)], ctxIcb()).hallazgos, "R-ICB");
    expect(hs).toHaveLength(1);
    expect(sug(hs[0]!, "mover").monto.toString()).toBe("1.50");
  });

  it("no marcado y sin XML: sin aviso; la marca compara el documento normalizado (espacios, minúsculas del número)", () => {
    const f = f3064({ biDg: "100.00", igvDg: "18.00" }, null);
    expect(de(evaluar([f]).hallazgos, "R-ICB")).toEqual([]);
    const conEspacios = ctxBase({ proveedoresIcbper: [{ tipo: "6", numero: " 20100070970 " }] });
    expect(de(evaluar([f], conEspacios).hallazgos, "R-ICB")).toHaveLength(1);
  });

  it("proveedoresIcbper ausente = ninguno; vacío tampoco marca", () => {
    const f = f3064({ biDg: "100.00", igvDg: "18.00" }, null);
    expect(de(evaluar([f], ctxBase({ proveedoresIcbper: [] })).hallazgos, "R-ICB")).toEqual([]);
  });

  it("proveedoresIcbper con un documento fuera de gramática: EntradaReglasInvalidaError", () => {
    const f = f3064({ biDg: "100.00", igvDg: "18.00" }, null);
    expect(() => evaluar([f], ctxBase({ proveedoresIcbper: [{ tipo: "6", numero: "no válido!" }] }))).toThrow(EntradaReglasInvalidaError);
  });
});

describe("R-ICB apagada por el estudio (CA-2)", () => {
  it("reglasApagadas incluye R-ICB (código válido): no se evalúa, ni con XML ni por la marca", () => {
    const conXml = evaluar([f3064(EN_OTROS)], ctxBase({ reglasApagadas: ["R-ICB"] }));
    expect(de(conXml.hallazgos, "R-ICB")).toEqual([]);
    const marcado = evaluar([f3064({ biDg: "100.00", igvDg: "18.00" }, null)], ctxIcb({ reglasApagadas: ["R-ICB"] }));
    expect(de(marcado.hallazgos, "R-ICB")).toEqual([]);
  });

  it("apagar R-ICB no apaga R-ISC; apagar R-ISC no apaga R-ICB", () => {
    const f = f3064({ biDg: "770.00" }, xml3064({ isc: "770.00", icbper: "0.00" }));
    expect(de(evaluar([f], ctxBase({ reglasApagadas: ["R-ICB"] })).hallazgos, "R-ISC")).toHaveLength(1);
    expect(de(evaluar([f3064(EN_OTROS)], ctxBase({ reglasApagadas: ["R-ISC"] })).hallazgos, "R-ICB")).toHaveLength(1);
  });

  it("aplicar una R-ICB evaluada y apagada después: SugerenciaObsoletaError", () => {
    const f = f3064(EN_OTROS);
    const h = unico(evaluar([f]).hallazgos, "R-ICB");
    expect(() => aplicarSugerencia(f.montos, h, undefined, ent([f], ctxBase({ reglasApagadas: ["R-ICB"] })))).toThrow(SugerenciaObsoletaError);
  });
});

describe("R-ISC y R-ICB sobre la misma BI: nunca la mueven dos veces (CA-2)", () => {
  // BI DG 101.50 con IGV 0.00: R-ISC mueve el ISC del XML (100.00) y R-ICB el ICBPER del XML (1.50); ambas salen de biDg.
  const cols: Columnas = { biDg: "101.50" };
  const xmlAmbos = xml3064({ gravado: "0.00", igv: "0.00", isc: "100.00", icbper: "1.50" });

  it("ambas se evalúan en la misma fila: R-ISC antes que R-ICB, las dos desde biDg", () => {
    const hs = evaluar([f3064(cols, xmlAmbos)]).hallazgos;
    expect(hs.map((h) => h.regla).filter((r) => r === "R-ISC" || r === "R-ICB")).toEqual(["R-ISC", "R-ICB"]);
    const icb = sug(unico(hs, "R-ICB"), "mover");
    expect([icb.origen, icb.destino, icb.monto.toString()]).toEqual(["biDg", "icbper", "1.50"]);
    const isc = sug(unico(hs, "R-ISC"), "mover");
    expect([isc.origen, isc.destino, isc.monto.toString()]).toEqual(["biDg", "isc", "100.00"]);
  });

  it("R-ICB lee su origen (biDg), icbper y las BI de los otros destinos", () => {
    const h = unico(evaluar([f3064(cols, xmlAmbos)]).hallazgos, "R-ICB");
    expect(h.lecturas.biDg?.toString()).toBe("101.50");
    expect(h.lecturas.icbper?.toString()).toBe("0.00");
    expect(h.lecturas.biDgng?.toString()).toBe("0.00");
    expect(h.lecturas.biDng?.toString()).toBe("0.00");
  });

  it("aplicada R-ISC, la R-ICB evaluada antes queda obsoleta", () => {
    const f = f3064(cols, xmlAmbos);
    const hs = evaluar([f]).hallazgos;
    const trasIsc = aplicarSugerencia(f.montos, unico(hs, "R-ISC"), undefined, ent([f])).montos;
    expect(trasIsc.obtener("biDg").toString()).toBe("1.50");
    expect(() => aplicarSugerencia(trasIsc, unico(hs, "R-ICB"), undefined, ent([f]))).toThrow(SugerenciaObsoletaError);
  });

  it("aplicada R-ICB, la R-ISC evaluada antes queda obsoleta", () => {
    const f = f3064(cols, xmlAmbos);
    const hs = evaluar([f]).hallazgos;
    const trasIcb = aplicarSugerencia(f.montos, unico(hs, "R-ICB"), undefined, ent([f])).montos;
    expect(trasIcb.obtener("biDg").toString()).toBe("100.00");
    expect(() => aplicarSugerencia(trasIcb, unico(hs, "R-ISC"), undefined, ent([f]))).toThrow(SugerenciaObsoletaError);
  });
});

describe("R-ICB y R-RED (D-2; Puntos para el adversario)", () => {
  // Total 119.51 contra Σ 119.50 (el XML dice 119.50): R-RED sugiere ajustar el total; R-ICB mueve 1.50 de otros a icbper.
  const descuadrada = (): FilaEvaluable => ({
    ...f3064(EN_OTROS, xml3064({ total: "119.50" })),
    montos: MontosComprobante.desde("PEN", { ...EN_OTROS, total: "119.51" }),
  });

  it("las dos aparecen en la misma fila, R-ICB antes que R-RED, y cada una conserva su sugerencia", () => {
    const hs = evaluar([descuadrada()]).hallazgos;
    expect(hs.map((h) => h.regla).filter((r) => r === "R-ICB" || r === "R-RED")).toEqual(["R-ICB", "R-RED"]);
    const icb = sug(unico(hs, "R-ICB"), "mover");
    expect([icb.origen, icb.destino, icb.monto.toString()]).toEqual(["otrosTributos", "icbper", "1.50"]);
    expect(sug(unico(hs, "R-RED"), "ajustar").valores.total?.toString()).toBe("119.50");
  });

  it("aplicada R-ICB, la R-RED evaluada antes queda obsoleta (R-RED lee todas las columnas)", () => {
    const f = descuadrada();
    const hs = evaluar([f]).hallazgos;
    const trasIcb = aplicarSugerencia(f.montos, unico(hs, "R-ICB"), undefined, ent([f])).montos;
    expect(trasIcb.obtener("icbper").toString()).toBe("1.50");
    expect(() => aplicarSugerencia(trasIcb, unico(hs, "R-RED"), undefined, ent([f]))).toThrow(SugerenciaObsoletaError);
  });

  it("una fila que cuadra con ICBPER ya en su columna no dispara ni R-ICB ni R-RED", () => {
    const hs = evaluar([f3064({ biDg: "100.00", igvDg: "18.00", icbper: "1.50" })]).hallazgos;
    expect(de(hs, "R-ICB")).toEqual([]);
    expect(de(hs, "R-RED")).toEqual([]);
  });
});
