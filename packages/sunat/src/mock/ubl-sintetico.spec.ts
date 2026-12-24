import { describe, expect, it } from "vitest";
import type { ReferenciaXml } from "../puertos.js";
import type { PartesComprobante } from "./ruta-fixture.js";
import { generarUblSintetico } from "./ubl-sintetico.js";

// Spec 009 (D4): UBL sintético. Cubre la validación de la referencia y los tributos opcionales.
const COMP: PartesComprobante = {
  rucEmisor: "20700000011",
  tipo: "01",
  serie: "F001",
  numero: "1040",
};
const REF: ReferenciaXml = {
  fechaEmision: "2026-10-05",
  moneda: "PEN",
  baseGravada: "100.00",
  igv: "18.00",
  noGravado: "0.00",
  isc: "0.00",
  icbper: "0.00",
  otros: "0.00",
  total: "118.00",
};

describe("generarUblSintetico", () => {
  it("con una referencia simple deja los totales de la fila y sin cargos ni tipo de cambio", () => {
    const xml = generarUblSintetico(COMP, REF);
    expect(xml).toContain('<cbc:PayableAmount currencyID="PEN">118.00</cbc:PayableAmount>');
    expect(xml).toContain("<cbc:ID>F001-1040</cbc:ID>");
    expect(xml).not.toContain("ChargeTotalAmount");
    expect(xml).not.toContain("CalculationRate");
  });

  it("los otros cargos aparecen como ChargeTotalAmount", () => {
    const xml = generarUblSintetico(COMP, { ...REF, otros: "3.50", total: "121.50" });
    expect(xml).toContain('<cbc:ChargeTotalAmount currencyID="PEN">3.50</cbc:ChargeTotalAmount>');
  });

  it("USD sin tipo de cambio no incluye PaymentExchangeRate", () => {
    const xml = generarUblSintetico(COMP, { ...REF, moneda: "USD" });
    expect(xml).toContain('<cbc:DocumentCurrencyCode>USD</cbc:DocumentCurrencyCode>');
    expect(xml).not.toContain("PaymentExchangeRate");
  });

  it("una moneda fuera de PEN/USD lanza error", () => {
    expect(() => generarUblSintetico(COMP, { ...REF, moneda: "EUR" as never })).toThrow("moneda");
  });

  it("una fecha mal formada lanza error", () => {
    expect(() => generarUblSintetico(COMP, { ...REF, fechaEmision: "05/10/2026" })).toThrow("fecha");
  });

  it("un tipo de cambio mal formado lanza error sin eco del valor", () => {
    const f = (): string =>
      generarUblSintetico(COMP, { ...REF, moneda: "USD", tipoCambio: "3,30<x>" });
    expect(f).toThrow("tipoCambio");
    expect(f).not.toThrow("3,30");
  });
  it("con rucReceptor el receptor es ese RUC (tipo 6); sin él queda sin identificar", () => {
    const con = generarUblSintetico(COMP, { ...REF, rucReceptor: "20700000002" });
    expect(con).toContain('<cbc:AdditionalAccountID>6</cbc:AdditionalAccountID>');
    expect(con).toMatch(/<cac:AccountingCustomerParty>[\s\S]*?<cbc:ID schemeID="6">20700000002<\/cbc:ID>/);
    const sin = generarUblSintetico(COMP, REF);
    expect(sin).toMatch(/<cac:AccountingCustomerParty>[\s\S]*?<cbc:ID schemeID="0">-<\/cbc:ID>/);
  });

  it("un rucReceptor mal formado lanza error sin eco del valor", () => {
    const f = (): string => generarUblSintetico(COMP, { ...REF, rucReceptor: "2070<x>" });
    expect(f).toThrow("rucReceptor");
    expect(f).not.toThrow("2070");
  });

  // 072 (R-1, CA-9): el SIRE entrega en soles lo que el comprobante emitió en dólares; el XML sintético vuelve a los dólares.
  const soles = (o: Partial<ReferenciaXml>): ReferenciaXml => ({ ...REF, moneda: "USD", montosEn: "PEN", ...o });
  const monto = (xml: string, etiqueta: string): string | undefined =>
    new RegExp(`<cbc:${etiqueta} currencyID="USD">(-?[\\d.]+)<`).exec(xml)?.[1];

  it.each([
    ["375.00 + 67.50 a 3.750", "3.750", "375.00", "67.50", "442.50", "100.00", "18.00", "118.00"],
    ["F001-4062: 0.50 + 0.10 a 3.300", "3.300", "0.50", "0.10", "0.60", "0.15", "0.03", "0.18"],
  ])("montos en soles (%s): el XML sale en dólares", (_n, tipoCambio, base, igv, total, baseUsd, igvUsd, totalUsd) => {
    const xml = generarUblSintetico(COMP, soles({ tipoCambio, baseGravada: base, igv, total }));
    expect(xml).toContain("<cbc:DocumentCurrencyCode>USD</cbc:DocumentCurrencyCode>");
    expect(xml).toContain(`<cbc:CalculationRate>${tipoCambio}</cbc:CalculationRate>`);
    expect(monto(xml, "PayableAmount")).toBe(totalUsd);
    expect(monto(xml, "LineExtensionAmount")).toBe(baseUsd);
    expect(monto(xml, "TaxAmount")).toBe(igvUsd);
  });

  it("también se dividen ISC, ICBPER, no gravado y otros cargos, y el total sigue cuadrando", () => {
    const xml = generarUblSintetico(
      COMP,
      soles({ tipoCambio: "4.000", baseGravada: "400.00", igv: "72.00", noGravado: "40.00", isc: "20.00", icbper: "2.00", otros: "8.00", total: "542.00" }),
    );
    expect(monto(xml, "ChargeTotalAmount")).toBe("2.00");
    expect(monto(xml, "PayableAmount")).toBe("135.50");
  });

  it("montosEn «USD» o ausente: los montos pasan tal cual", () => {
    const base = { tipoCambio: "3.750", baseGravada: "100.00", igv: "18.00", total: "118.00" };
    for (const montosEn of ["USD", undefined] as const) {
      const xml = generarUblSintetico(COMP, { ...REF, moneda: "USD", ...base, ...(montosEn === undefined ? {} : { montosEn }) });
      expect(monto(xml, "PayableAmount")).toBe("118.00");
    }
  });

  it("una nota de crédito en soles: los montos negativos se dividen y conservan el signo; el TC puede ir sin decimales", () => {
    const xml = generarUblSintetico(
      COMP,
      soles({ tipoCambio: "4", baseGravada: "-400.00", igv: "-72.02", total: "-472.02" }),
    );
    // -72.02 / 4 = -18.005: el medio céntimo se aleja del cero.
    expect(monto(xml, "TaxAmount")).toBe("-18.01");
    expect(monto(xml, "PayableAmount")).toBe("-118.01");
  });

  it("montos en soles sin tipo de cambio, o con tipo de cambio cero, lanza error", () => {
    expect(() => generarUblSintetico(COMP, soles({}))).toThrow("tipoCambio");
    expect(() => generarUblSintetico(COMP, soles({ tipoCambio: "0.000" }))).toThrow("tipoCambio");
  });

  it("un montosEn fuera de PEN/USD lanza error", () => {
    expect(() => generarUblSintetico(COMP, { ...REF, montosEn: "EUR" as never })).toThrow("montosEn");
  });
});
