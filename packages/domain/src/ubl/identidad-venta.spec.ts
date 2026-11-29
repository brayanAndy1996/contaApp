// Spec 034 · T1. `compararIdentidadVenta` (D-3): emisor = RUC del cliente; el receptor se compara salvo consumidor final.
import { describe, expect, it } from "vitest";
import { RUC_CLIENTE, detalleMixta } from "../../tests/ayudas/ubl";
import { compararIdentidadVenta } from "./index";

const BOLETA = { tipoDoc: "03", serie: "B001", numero: "290", docTipo: "0", docNumero: "-" };
const xmlBoleta = (numero = "290", receptor = { tipoDoc: "1", numero: "00000000" }) =>
  detalleMixta({
    identidad: { tipo: "03", serie: "B001", numero, emisor: { ruc: RUC_CLIENTE, razonSocial: "CLIENTE" }, receptor },
  });
const comparar = (detalle = xmlBoleta(), venta: Partial<typeof BOLETA> = {}, rucCliente = RUC_CLIENTE) =>
  compararIdentidadVenta(detalle, { rucCliente, venta: { ...BOLETA, ...venta } });

describe("compararIdentidadVenta", () => {
  it("feliz: consumidor final (`-`) no compara el receptor", () => {
    expect(comparar()).toEqual({ ok: true });
  });

  it("feliz: tipo 0 con número real tampoco compara el receptor", () => {
    expect(comparar(xmlBoleta(), { docNumero: "12345678" })).toEqual({ ok: true });
  });

  it("feliz: factura con receptor RUC igual, serie en minúsculas y ceros a la izquierda", () => {
    const d = detalleMixta({
      identidad: {
        tipo: "01",
        serie: "f001",
        numero: "0002056",
        emisor: { ruc: RUC_CLIENTE, razonSocial: "CLIENTE" },
        receptor: { tipoDoc: "6", numero: "20700000045" },
      },
    });
    const venta = { tipoDoc: "01", serie: "F001", numero: "2056", docTipo: "6", docNumero: "20700000045" };
    expect(comparar(d, venta)).toEqual({ ok: true });
  });

  it("error: B001-292 contra B001-290 da `numero`", () => {
    expect(comparar(xmlBoleta("292"))).toEqual({ ok: false, campos: ["numero"] });
  });

  it("error: otro emisor, tipo y serie, en orden fijo, sin valores", () => {
    const d = detalleMixta();
    expect(comparar(d, {}, "20700000053")).toEqual({ ok: false, campos: ["ruc", "tipo", "serie", "numero"] });
  });

  it("error: con contraparte RUC, un receptor distinto da `receptor`", () => {
    const venta = { docTipo: "6", docNumero: "20700000099" };
    const r = comparar(xmlBoleta("290", { tipoDoc: "6", numero: "20700000045" }), venta);
    expect(r).toEqual({ ok: false, campos: ["receptor"] });
  });
});
