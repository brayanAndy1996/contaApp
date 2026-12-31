// Spec 034 (T3): el DTO de la lupa de ventas sin BD. La integración con HTTP la cubre lupa-lectura.int.spec.ts.
import { describe, expect, it } from "vitest";
import type { VentaFila, XmlVigente } from "@contapp/db";
import type { DetalleXml } from "@contapp/domain";
import { detalleVentaSchema } from "@contapp/shared";
import { aDetalleVenta, aplicaXmlVenta, compararVenta, esConsumidorFinal, estadoXmlVenta } from "./detalle-venta.js";

const RUC = "20700000002";
const venta = (o: Partial<VentaFila> = {}): VentaFila => ({
  id: "0190a000-0000-7000-8000-0000000000b1",
  clienteId: "0190a000-0000-7000-8000-0000000000c1",
  periodo: "202610",
  propuestaId: null,
  origen: "sire",
  clave: "03|B001|290",
  tipo: "03",
  serie: "B001",
  numero: "290",
  numeroN: 290,
  fecha: "2026-10-05",
  tipoDocContraparte: "0",
  docContraparte: "-",
  moneda: "PEN",
  tipoCambio: null,
  baseGravada: "100.00",
  igv: "18.00",
  exonerada: "0.00",
  inafecta: "0.00",
  isc: "0.00",
  icbper: "0.00",
  otros: "0.00",
  exportacion: "0.00",
  descuentoBase: "0.00",
  descuentoIgv: "0.00",
  baseIvap: "0.00",
  ivap: "0.00",
  total: "118.00",
  valorFob: null,
  opGratuitas: null,
  creadaPor: null,
  creadaEn: new Date("2026-10-06T00:00:00Z"),
  exclusion: null,
  version: 1, // 059b
  monedaMontos: null, // 072
  corregida: false,
  ...o,
});

const detalleXml = (o: Partial<DetalleXml> = {}, totales: Partial<DetalleXml["totales"]> = {}): DetalleXml => ({
  raiz: "Invoice",
  identidad: {
    tipo: "03",
    serie: "B001",
    numero: "290",
    emisor: { ruc: RUC, razonSocial: "CLIENTE" },
    receptor: { tipoDoc: "0", numero: "-" },
  },
  fecha: "2026-10-05",
  moneda: "PEN",
  monedaUnica: true,
  totales: { gravado: "100.00", igv: "18.00", noGravado: "0.00", isc: "0.00", icbper: "0.00", otros: "0.00", total: "118.00", ...totales },
  items: [
    { descripcion: "Producto", cantidad: "1", unidad: "NIU", precioUnitario: "100.00", valor: "100.00", afectacion: "gravado", igv: "18.00", isc: "0.00", icbper: "0.00" },
  ],
  ...o,
});

const vigente = (detalle: DetalleXml, o: Partial<XmlVigente> = {}): XmlVigente => ({
  id: "0190a000-0000-7000-8000-0000000000d1",
  n: 1,
  origen: "subido",
  detalle,
  ruta: "xml/t/c/x.xml",
  sha256: "a".repeat(64),
  tamano: 10,
  subidoPor: "0190a000-0000-7000-8000-0000000000e1",
  creadaEn: new Date("2026-10-07T10:00:00Z"),
  ...o,
});

describe("cabecera y XML de una venta sin XML (CA-1, CA-8)", () => {
  it("B001-290: consumidor final, origen, marcas y «sin_xml» con las 10 columnas sin XML", () => {
    const dto = aDetalleVenta(venta(), RUC, null);
    expect(detalleVentaSchema.safeParse(dto).success).toBe(true);
    expect(dto.cabecera).toMatchObject({
      ruc: RUC,
      contraparte: { docTipo: "0", docNumero: "-", consumidorFinal: true },
      origen: "sire",
      origenSerie: null,
      noCuadra: false,
      excluida: false,
    });
    expect(dto.xml).toEqual({ estado: "sin_xml" });
    expect(dto.items).toEqual([]);
    expect(dto.comparacion.map((c) => c.columna)).toEqual(["bi", "igv", "exportacion", "noGravado", "isc", "baseIvap", "ivap", "icbper", "otrosTributos", "total"]);
    expect(dto.comparacion.every((c) => c.xml === null && !c.difiere)).toBe(true);
  });

  it("tipo fuera de 01/03/07/08: «no_aplica»; una venta que no cuadra o excluida lleva sus marcas", () => {
    expect(aplicaXmlVenta("02")).toBe(false);
    expect(estadoXmlVenta(venta({ tipo: "02" }), null)).toEqual({ estado: "no_aplica" });
    const marcada = aDetalleVenta(
      venta({ total: "120.00", exclusion: { motivo: "m", por: "u", en: new Date() } }),
      RUC,
      null,
    );
    expect(marcada.cabecera).toMatchObject({ noCuadra: true, excluida: true });
    expect(esConsumidorFinal("6", "20700000011")).toBe(false);
    expect(esConsumidorFinal("6", "-")).toBe(true);
  });
});

describe("059b · la marca «corregida» en la cabecera", () => {
  it("la de la venta leída, con sus montos vigentes en la columna del SIRE", () => {
    expect(aDetalleVenta(venta(), RUC, null).cabecera.corregida).toBe(false);
    const dto = aDetalleVenta(venta({ version: 2, corregida: true, baseGravada: "110.00", igv: "19.80", total: "129.80" }), RUC, null);
    expect(dto.cabecera.corregida).toBe(true);
    expect(detalleVentaSchema.safeParse(dto).success).toBe(true);
    expect(dto.comparacion.map((c) => c.sire)).toContain("129.80");
  });
});

describe("comparación SIRE contra XML (CA-2, CA-5)", () => {
  it("con XML igual no hay diferencias; viaja quién y cuándo lo subió y los ítems", () => {
    const dto = aDetalleVenta(venta(), RUC, vigente(detalleXml()));
    expect(dto.items).toHaveLength(1);
    // 060a (R-8): exportación e IVAP no las totaliza el lector de XML: van «sin comparar»; las demás sí traen su valor del XML.
    const sinComparar = dto.comparacion.filter((c) => c.sinComparar === true);
    expect(sinComparar.map((c) => c.columna)).toEqual(["exportacion", "baseIvap", "ivap"]);
    expect(sinComparar.every((c) => c.xml === null && !c.difiere)).toBe(true);
    const comparadas = dto.comparacion.filter((c) => c.sinComparar !== true);
    expect(comparadas.map((c) => c.columna)).toEqual(["bi", "igv", "noGravado", "isc", "icbper", "otrosTributos", "total"]);
    expect(comparadas.every((c) => c.xml !== null && !c.difiere)).toBe(true);
    expect(dto.xml).toEqual({
      estado: "disponible",
      origen: "subido",
      subidoPor: "0190a000-0000-7000-8000-0000000000e1",
      subidoEn: "2026-10-07T10:00:00.000Z",
    });
  });

  it("noGravado del SIRE es exonerada + inafecta y se marca solo la columna que difiere", () => {
    const v = venta({ exonerada: "10.00", inafecta: "5.00", total: "133.00" });
    const igual = compararVenta(v, detalleXml({}, { noGravado: "15.00", total: "133.00" }));
    expect(igual.find((c) => c.columna === "noGravado")).toMatchObject({ sire: "15.00", xml: "15.00", difiere: false });
    const otro = compararVenta(v, detalleXml({}, { noGravado: "10.00", total: "133.00" }));
    expect(otro.filter((c) => c.difiere).map((c) => c.columna)).toEqual(["noGravado"]);
  });

  it("nota de crédito: SIRE y XML en negativo se comparan tal cual; un XML en positivo difiere", () => {
    const nc = venta({ tipo: "07", baseGravada: "-50.00", igv: "-9.00", total: "-59.00" });
    const negativo = detalleXml({}, { gravado: "-50.00", igv: "-9.00", total: "-59.00" });
    expect(compararVenta(nc, negativo).some((c) => c.difiere)).toBe(false);
    const positivo = detalleXml({}, { gravado: "50.00", igv: "9.00", total: "59.00" });
    expect(compararVenta(nc, positivo).filter((c) => c.difiere).map((c) => c.columna)).toEqual(["bi", "igv", "total"]);
  });

  it("USD con XML USD no lleva aviso; PEN con XML USD lo lleva y se compara sin convertir", () => {
    const usd = venta({ moneda: "USD", tipoCambio: "3.456" });
    expect(estadoXmlVenta(usd, vigente(detalleXml({ moneda: "USD" })))).not.toHaveProperty("avisoMoneda");
    const pen = estadoXmlVenta(venta(), vigente(detalleXml({ moneda: "USD" })));
    expect(pen).toMatchObject({ estado: "disponible", avisoMoneda: { monedaXml: "USD", monedaFila: "PEN" } });
    expect(compararVenta(venta(), detalleXml({ moneda: "USD" })).some((c) => c.difiere)).toBe(false);
  });

  it("un XML simulado o real no trae quién lo subió", () => {
    const e = estadoXmlVenta(venta(), vigente(detalleXml(), { origen: "real", subidoPor: null }));
    expect(e).toEqual({ estado: "disponible", origen: "real" });
  });
});

// Spec 072, corte 2 · B6 (rojo, CA-15, R-11): el XML en dólares se compara en soles con el tipo de cambio de la fila.
describe("072 · lupa de ventas con el XML en dólares", () => {
  const EN_SOLES = { moneda: "USD", tipoCambio: "3.750", baseGravada: "375.11", igv: "67.54", total: "442.65" } as const;
  const XML_USD = detalleXml({ moneda: "USD" }, { gravado: "100.03", igv: "18.01", total: "118.04" });
  const comparar = (v: VentaFila, xml: DetalleXml = XML_USD) => aDetalleVenta(v, RUC, vigente(xml));
  const col = (d: ReturnType<typeof comparar>, columna: string) => d.comparacion.find((f) => f.columna === columna)!;
  const difieren = (d: ReturnType<typeof comparar>) => d.comparacion.filter((f) => f.difiere).map((f) => f.columna);

  it.each([
    ["del SIRE", { origen: "sire", monedaMontos: null }],
    ["agregada o convertida", { origen: "manual", monedaMontos: "PEN" }],
  ] as const)("%s: muestra dólares y soles, y 375.11 + 67.54 contra US$ 100.03 + 18.01 no difiere", (_n, o) => {
    const d = comparar(venta({ ...EN_SOLES, ...o }));
    expect(detalleVentaSchema.safeParse(d).success).toBe(true);
    expect(d.comparable).toBe(true);
    expect(col(d, "bi")).toMatchObject({ sire: "375.11", xml: "375.11", xmlOriginal: "100.03", difiere: false });
    expect(col(d, "igv")).toMatchObject({ sire: "67.54", xml: "67.54", xmlOriginal: "18.01", difiere: false });
    expect(col(d, "total")).toMatchObject({ sire: "442.65", xml: "442.65", xmlOriginal: "118.04", difiere: false });
    expect(difieren(d)).toEqual([]);
  });

  it("con base 375.12 no difiere; con 375.13 difiere la base", () => {
    expect(difieren(comparar(venta({ ...EN_SOLES, baseGravada: "375.12", total: "442.66" })))).toEqual([]);
    expect(difieren(comparar(venta({ ...EN_SOLES, baseGravada: "375.13", total: "442.67" })))).toEqual(["bi"]);
  });

  it("un céntimo por cada columna distinta de 0.00 que forma la cifra: base con descuento, ±0.02", () => {
    const xml = detalleXml({ moneda: "USD" }, { gravado: "100.00", igv: "18.00", total: "118.00" });
    const con = (baseGravada: string, total: string) =>
      venta({ ...EN_SOLES, baseGravada, descuentoBase: "-25.00", igv: "67.50", total });
    expect(col(comparar(con("400.02", "442.52"), xml), "bi")).toMatchObject({ sire: "375.02", xml: "375.00", difiere: false });
    expect(col(comparar(con("400.03", "442.53"), xml), "bi")).toMatchObject({ sire: "375.03", difiere: true });
  });

  it("nota de crédito en negativo: se convierte con su signo", () => {
    const xml = detalleXml({ moneda: "USD", raiz: "CreditNote" }, { gravado: "-20.00", igv: "-3.60", total: "-23.60" });
    const d = comparar(venta({ tipo: "07", moneda: "USD", tipoCambio: "3.750", baseGravada: "-75.00", igv: "-13.50", total: "-88.50" }), xml);
    expect(col(d, "total")).toMatchObject({ xml: "-88.50", xmlOriginal: "-23.60" });
    expect(difieren(d)).toEqual([]);
  });

  it("por confirmar: los montos siguen en dólares y se comparan sin convertir", () => {
    const d = comparar(venta({ origen: "manual", moneda: "USD", tipoCambio: "3.750", baseGravada: "100.03", igv: "18.01", total: "118.04" }));
    expect(d.comparable).toBe(true);
    expect(col(d, "bi")).toMatchObject({ sire: "100.03", xml: "100.03", difiere: false });
    expect(col(d, "bi")).not.toHaveProperty("xmlOriginal");
    expect(difieren(d)).toEqual([]);
  });

  it("si el XML no se puede convertir (monedas mezcladas), no es comparable y nada difiere", () => {
    const d = comparar(venta(EN_SOLES), { ...XML_USD, monedaUnica: false });
    expect(d.comparable).toBe(false);
    expect(difieren(d)).toEqual([]);
  });

  it("una venta en soles con XML en dólares no se convierte", () => {
    const d = comparar(venta());
    expect(col(d, "bi")).not.toHaveProperty("xmlOriginal");
  });
});
