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
