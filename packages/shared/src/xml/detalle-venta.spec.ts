import { describe, expect, it } from "vitest";
import { COLUMNAS_COMPARACION_VENTA, detalleVentaSchema, errorXmlAjenoVentaSchema } from "./detalle-venta.js";
import { COLUMNAS_COMPARACION } from "./detalle.js";

// Spec 034 · T1. Contrato de `DetalleVentaDto` y del error `xml_ajeno`.
// Spec 060a (R-8, plan «Consumidores»): la comparación de ventas suma exportacion, baseIvap e ivap, marcadas `sinComparar` (el lector
// de XML no las totaliza). Las columnas de compras no cambian.
const cabecera = {
  ruc: "20700000002",
  contraparte: { docTipo: "0", docNumero: "-", razonSocial: null, consumidorFinal: true },
  tipo: "03",
  serie: "B001",
  numero: "290",
  fecha: "2026-10-05",
  moneda: "PEN",
  tipoCambio: null,
  origen: "sire",
  origenSerie: null,
  noCuadra: false,
  excluida: false,
};
const detalle = (o: Record<string, unknown> = {}) => ({
  cabecera,
  items: [],
  comparacion: COLUMNAS_COMPARACION_VENTA.map((columna) => ({ columna, sire: "0.00", xml: null, difiere: false })),
  xml: { estado: "sin_xml" },
  ...o,
});

describe("detalleVentaSchema", () => {
  it("feliz: B001-290 sin XML, una fila por columna", () => {
    const r = detalleVentaSchema.parse(detalle());
    // 060a: ya no son 7 fijas (ver el `describe` de abajo).
    expect(r.comparacion).toHaveLength(COLUMNAS_COMPARACION_VENTA.length);
    expect(r.xml.estado).toBe("sin_xml");
  });

  it("feliz: xml disponible y no_aplica", () => {
    expect(detalleVentaSchema.safeParse(detalle({ xml: { estado: "disponible", origen: "subido" } })).success).toBe(true);
    expect(detalleVentaSchema.safeParse(detalle({ xml: { estado: "no_aplica" } })).success).toBe(true);
  });

  it("error: monto como number, estado desconocido y moneda inválida se rechazan", () => {
    const fila = { columna: "bi", sire: 10, xml: null, difiere: false };
    expect(detalleVentaSchema.safeParse(detalle({ comparacion: [fila] })).success).toBe(false);
    expect(detalleVentaSchema.safeParse(detalle({ xml: { estado: "pendiente" } })).success).toBe(false);
    expect(detalleVentaSchema.safeParse(detalle({ cabecera: { ...cabecera, moneda: "EUR" } })).success).toBe(false);
  });
});

describe("comparación de ventas: exportación e IVAP sin comparar (060a R-8)", () => {
  const SIN_COMPARAR = ["exportacion", "baseIvap", "ivap"] as const;

  it("ventas suma esas columnas a las 7 de antes; compras sigue con las 7", () => {
    expect([...COLUMNAS_COMPARACION_VENTA]).toEqual(expect.arrayContaining([...COLUMNAS_COMPARACION, ...SIN_COMPARAR]));
    expect([...COLUMNAS_COMPARACION]).toEqual(["bi", "igv", "noGravado", "isc", "icbper", "otrosTributos", "total"]);
  });

  it.each(SIN_COMPARAR)("la fila de %s conserva `sinComparar`", (columna) => {
    const fila = { columna, sire: "2000.00", xml: null, difiere: false, sinComparar: true };
    const r = detalleVentaSchema.safeParse(detalle({ comparacion: [fila] }));
    expect(r.success).toBe(true);
    expect(r.data?.comparacion[0]).toEqual(fila);
  });
});

describe("errorXmlAjenoVentaSchema", () => {
  it("feliz: campos conocidos", () => {
    expect(errorXmlAjenoVentaSchema.safeParse({ codigo: "xml_ajeno", campos: ["numero"] }).success).toBe(true);
  });

  it("error: sin campos, repetidos o desconocidos", () => {
    expect(errorXmlAjenoVentaSchema.safeParse({ codigo: "xml_ajeno", campos: [] }).success).toBe(false);
    expect(errorXmlAjenoVentaSchema.safeParse({ codigo: "xml_ajeno", campos: ["numero", "numero"] }).success).toBe(false);
    expect(errorXmlAjenoVentaSchema.safeParse({ codigo: "xml_ajeno", campos: ["monto"] }).success).toBe(false);
  });
});
