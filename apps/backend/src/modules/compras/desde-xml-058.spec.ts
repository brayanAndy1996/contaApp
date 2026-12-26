import type { DetalleXml } from "@contapp/domain";
import { agregarCompraSchema } from "@contapp/shared";
import { describe, expect, it } from "vitest";
import { datosDeXml, montosParaDestino } from "./desde-xml.js";

// Spec 058a · T11 (H-058-1, H-058-3): el esquema del alta ya no admite medio emoji ni saltos U+2028; una razón social del XML nunca los trae.
const RUC = "20700000045";
const conRazon = (razonSocial: string): DetalleXml => ({
  raiz: "Invoice",
  identidad: { tipo: "01", serie: "F001", numero: "7", emisor: { ruc: RUC, razonSocial }, receptor: { tipoDoc: "6", numero: "20700000002" } },
  fecha: "2026-10-05",
  moneda: "PEN",
  monedaUnica: true,
  totales: { gravado: "100.00", igv: "18.00", noGravado: "0.00", isc: "0.00", icbper: "0.00", otros: "0.00", total: "118.00" },
  items: [],
});

describe("datosDeXml · razón social que admite el alta", () => {
  it.each([
    ["un emoji partido por el corte a 100", `${"A".repeat(99)}\u{1f45f} SAC`, "A".repeat(99)],
    ["un emoji que cabe", `${"A".repeat(98)}\u{1f45f} SAC`, `${"A".repeat(98)}\u{1f45f}`],
    ["saltos de línea de Unicode", "ACME\u2028SAC\u2029", "ACME SAC"],
  ])("%s", (_n, texto, esperada) => {
    const d = datosDeXml(conRazon(texto));
    expect(d.proveedor.razonSocial).toBe(esperada);
    const { tipo, serie, numero, proveedor, fecha, moneda } = d;
    expect(agregarCompraSchema.safeParse({ tipo, serie, numero, proveedor, fecha, moneda, montos: montosParaDestino(d, "DG") }).success).toBe(true);
  });
});
