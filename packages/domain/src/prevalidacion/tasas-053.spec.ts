// Spec 053 · T3. Prevalidación de compras y ventas con las tasas de la fecha de emisión (R-2 a R-4, R-6; CA-1 a CA-6) y
// casos reales aplicables. La fecha del documento modificado llega en `datosOficiales.modificado.fecha` (ausente o «»).
import { describe, expect, it } from "vitest";
import { REGISTRO_PROVISIONAL } from "../formatos/registro";
import { erroresDeFilaVenta, prevalidar, type FilaReemplazo, type FilaReemplazoVenta } from "./index";
import { CABECERA, COMP, ctxBase, filaReemplazo, PROV, xmlDe } from "../../tests/ayudas/filas-reemplazo";
import { CABECERA_VENTAS, filaVenta, ventaNum } from "../../tests/ayudas/filas-venta";

// Periodo posterior a todas las fechas usadas: manda la fecha de emisión, nunca el periodo (R-2).
const PERIODO = "202712";
const compras = (f: FilaReemplazo, reglas = true, periodo = PERIODO) =>
  prevalidar([f], {
    registro: REGISTRO_PROVISIONAL,
    cabecera: { ...CABECERA, periodo },
    ...(reglas ? { reglas: ctxBase() } : {}),
  });
const ventas = (f: FilaReemplazoVenta, periodo = PERIODO) =>
  prevalidar([f], { registro: REGISTRO_PROVISIONAL, cabecera: { ...CABECERA_VENTAS, periodo } });
const erroresIgv = (r: { errores: readonly { codigo: string }[] }) => r.errores.filter((e) => e.codigo === "IGV");
const venta = (igv: string, over: Parameters<typeof filaVenta>[0] = {}) => filaVenta({ montos: { baseGravada: "100.00", igv }, ...over });

type Modificado = { fecha?: string; tipo?: string; serie?: string; numero?: string } | undefined;
const DOC = { tipo: "01", serie: "F001", numero: "9" };
const DESCONOCIDAS: [string, Modificado][] = [
  ["sin datos oficiales", undefined],
  ["documento sin la clave fecha", DOC],
  ["documento con fecha vacía", { ...DOC, fecha: "" }],
];
// El tipo pide el documento completo, pero la entrada lo admite a medias: es justo el caso a cubrir.
const datos = (modificado: Modificado) =>
  (modificado === undefined ? {} : { datosOficiales: { modificado } }) as Pick<FilaReemplazo, "datosOficiales">;

describe("CA-1 · compra del 2026-10-15 a 10.5 %", () => {
  it("apta, sin error IGV ni avisos", () => {
    const r = compras(filaReemplazo({ biDg: "100.00", igvDg: "10.50" }, { fechaEmision: "2026-10-15" }), true, "202610");
    expect(r.errores).toEqual([]);
    expect(r.avisos).toEqual([]);
    expect(r.apto).toBe(true);
  });
});

describe("CA-2 · la misma en ventas", () => {
  it("apta y sin error de fila", () => {
    const f = venta("10.50", { fechaEmision: "2026-10-15" });
    const r = ventas(f, "202610");
    expect(r.errores).toEqual([]);
    expect(r.apto).toBe(true);
    expect(erroresDeFilaVenta({ ...CABECERA_VENTAS, periodo: "202610" }, f, REGISTRO_PROVISIONAL)).toEqual([]);
  });
});

describe("CA-3 · matriz fecha × tasa", () => {
  const MATRIZ = [
    ["2025-12-31", "10.00", true],
    ["2026-01-01", "10.00", false],
    ["2025-12-31", "10.50", false],
    ["2026-01-01", "10.50", true],
    ["2026-12-31", "10.50", true],
    ["2027-01-01", "10.50", false],
    ["2026-12-31", "15.00", false],
    ["2027-01-01", "15.00", true],
    ["2025-12-31", "18.00", true],
    ["2027-01-01", "18.00", true],
  ] as const;

  it.each(MATRIZ)("compra del %s con IGV %s: cuadra = %s", (fechaEmision, igv, cuadra) => {
    const r = compras(filaReemplazo({ biDg: "100.00", igvDg: igv }, { fechaEmision }), false);
    expect(erroresIgv(r)).toHaveLength(cuadra ? 0 : 1);
  });

  it.each(MATRIZ)("venta del %s con IGV %s: cuadra = %s", (fechaEmision, igv, cuadra) => {
    const f = venta(igv, { fechaEmision });
    expect(erroresIgv(ventas(f))).toHaveLength(cuadra ? 0 : 1);
    const sueltos = erroresDeFilaVenta({ ...CABECERA_VENTAS, periodo: PERIODO }, f, REGISTRO_PROVISIONAL);
    expect(sueltos.filter((e) => e.codigo === "IGV")).toHaveLength(cuadra ? 0 : 1);
  });
});

describe("CA-4 · factura del 2026-12-20 a 10.5 % en el periodo 202702 (R-2)", () => {
  it("compra: cuadra", () => {
    const r = compras(filaReemplazo({ biDg: "100.00", igvDg: "10.50" }, { fechaEmision: "2026-12-20" }), true, "202702");
    expect(r.errores).toEqual([]);
    expect(r.apto).toBe(true);
  });

  it("venta: cuadra", () => {
    expect(ventas(venta("10.50", { fechaEmision: "2026-12-20" }), "202702").errores).toEqual([]);
  });
});

describe("CA-5 · notas (R-3, P-3)", () => {
  const nc = (igv: string, modificado: Modificado, tipo = "07", fechaEmision = "2027-01-10") =>
    filaReemplazo({ biDg: "-100.00", igvDg: igv }, {
      comprobante: { tipo, serie: "FC01", numero: "1" },
      fechaEmision,
      ...datos(modificado),
    });
  const ncVenta = (igv: string, modificado: Modificado, tipo = "07", fechaEmision = "2027-01-10") =>
    ventaNum(tipo, "FC01", "1", {
      fechaEmision,
      montos: { baseGravada: "-100.00", igv },
      ...datos(modificado),
    });

  it.each(["07", "08", "87", "88"])("compra tipo %s de 2027 a 10.5 %% sobre un documento de 2026-12: cuadra", (tipo) => {
    expect(erroresIgv(compras(nc("-10.50", { ...DOC, fecha: "2026-12-15" }, tipo)))).toEqual([]);
  });

  it.each(["07", "08", "87", "88"])("venta tipo %s de 2027 a 10.5 %% sobre un documento de 2026-12: cuadra", (tipo) => {
    expect(erroresIgv(ventas(ncVenta("-10.50", { ...DOC, fecha: "2026-12-15" }, tipo)))).toEqual([]);
  });

  it.each(DESCONOCIDAS)("compra, fecha desconocida (%s): sin falsa alarma", (_n, modificado) => {
    expect(erroresIgv(compras(nc("-10.50", modificado)))).toEqual([]);
  });

  it.each(DESCONOCIDAS)("venta, fecha desconocida (%s): sin falsa alarma", (_n, modificado) => {
    expect(erroresIgv(ventas(ncVenta("-10.50", modificado)))).toEqual([]);
  });

  it("con documento conocido, 10 % no rigió en ninguna de las dos fechas: error", () => {
    expect(erroresIgv(compras(nc("-10.00", { ...DOC, fecha: "2026-12-15" })))).toHaveLength(1);
    expect(erroresIgv(ventas(ncVenta("-10.00", { ...DOC, fecha: "2026-12-15" })))).toHaveLength(1);
  });

  it("sin documento conocido no valen tasas posteriores a la nota", () => {
    expect(erroresIgv(compras(nc("-15.00", undefined, "07", "2026-12-31")))).toHaveLength(1);
    expect(erroresIgv(ventas(ncVenta("-15.00", undefined, "07", "2026-12-31")))).toHaveLength(1);
  });

  it("una factura (01) no usa la fecha del documento modificado", () => {
    const f = filaReemplazo({ biDg: "100.00", igvDg: "10.50" }, { fechaEmision: "2027-01-10", ...datos({ ...DOC, fecha: "2026-12-15" }) });
    expect(erroresIgv(compras(f))).toHaveLength(1);
  });
});

describe("CA-6 · mixta 21.48 / 1.61 en 2026-10 (R-5, R-6)", () => {
  it("compra: error con el texto de las tasas de 2026 y sugerencia 8.92–8.97 (estimado 8.94)", () => {
    const e = erroresIgv(compras(filaReemplazo({ biDg: "21.48", igvDg: "1.61" }), true, "202610"))[0]!;
    const h = (e as unknown as { sugerencia: { explicacion: string; sugerencia: unknown } | null }).sugerencia;
    expect((e as { explicacion?: string }).explicacion).toBe("1.61 no es 18 % ni 10.5 % de 21.48");
    expect(h?.explicacion).toBe("1.61 no es 18 % ni 10.5 % de 21.48");
    const s = h?.sugerencia as { min: unknown; max: unknown; estimado: unknown; exacto: unknown };
    expect([String(s.min), String(s.max), String(s.estimado), s.exacto]).toEqual(["8.92", "8.97", "8.94", null]);
  });

  it("compra con XML: exacto 8.97", () => {
    const xml = xmlDe({ gravado: "8.97", igv: "1.61", noGravado: "12.51" });
    const e = erroresIgv(compras(filaReemplazo({ biDg: "21.48", igvDg: "1.61" }, { xml }), true, "202610"))[0]!;
    const s = (e as unknown as { sugerencia: { sugerencia: { exacto: unknown } } | null }).sugerencia?.sugerencia;
    expect(String(s?.exacto)).toBe("8.97");
  });

  it("venta: el mismo texto", () => {
    const f = filaVenta({ montos: { baseGravada: "21.48", igv: "1.61" } });
    expect((erroresIgv(ventas(f, "202610"))[0] as { explicacion?: string }).explicacion).toBe("1.61 no es 18 % ni 10.5 % de 21.48");
  });
});

describe("casos reales aplicables", () => {
  it("San Juan (ISC, IGV 0.00) en 2027: apta y sigue siendo aviso R-ISC", () => {
    const r = compras(filaReemplazo({ biDg: "770.00", igvDg: "0.00" }, { fechaEmision: "2027-03-05" }));
    expect(r.apto).toBe(true);
    expect(r.avisos.map((a) => a.codigo)).toEqual(["R-ISC"]);
  });

  it("emisor de ISC marcado con IGV a 10.5 %: aviso R-ISC, no R-MIX", () => {
    const r = prevalidar([filaReemplazo({ biDg: "100.00", igvDg: "10.50" })], {
      registro: REGISTRO_PROVISIONAL,
      cabecera: CABECERA,
      reglas: ctxBase({ proveedoresIsc: [{ ...PROV }] }),
    });
    expect(r.errores).toEqual([]);
    expect(r.avisos.map((a) => a.codigo)).toEqual(["R-ISC"]);
  });

  it.each([
    ["2026-10-05", "3.50"],
    ["2027-10-05", "5.00"],
  ])("redondeo USD (%s): 33.33 con IGV %s cuadra", (fechaEmision, igv) => {
    const f = filaReemplazo({ biDg: "33.33", igvDg: igv }, { fechaEmision, moneda: "USD", tipoCambio: "3.300" });
    expect(compras(f, false).errores).toEqual([]);
  });

  it("boleta B001-291 de venta a 10.5 % en 2026: apta", () => {
    const f = ventaNum("03", "B001", "291", { fechaEmision: "2026-10-04", montos: { baseGravada: "100.00", igv: "10.50" } });
    expect(ventas(f, "202610").apto).toBe(true);
  });

  it("zapatilla en una factura a 10.5 %: solo avisa R-GP, sin error", () => {
    const xml = xmlDe({ gravado: "100.00", igv: "10.50", total: "110.50", glosas: ["ZAPATILLAS URBANAS T-42"] });
    const r = compras(filaReemplazo({ biDg: "100.00", igvDg: "10.50" }, { comprobante: { ...COMP }, xml }), true, "202610");
    expect(r.errores).toEqual([]);
    expect(r.avisos.map((a) => a.codigo)).toEqual(["R-GP"]);
  });
});
