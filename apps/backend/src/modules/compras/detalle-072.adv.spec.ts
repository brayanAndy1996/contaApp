// Spec 072 · corte 2 · A4 (adversario): la lupa de compras con el XML en dólares convertido (R-11, CA-15). Sin BD. Cifras inventadas.
import type { DetalleXml, TotalesXml } from "@contapp/domain";
import { totalesEnSoles } from "@contapp/domain";
import { describe, expect, it } from "vitest";
import { comparar } from "./detalle.js";

const CERO = {
  biDg: "0.00", igvDg: "0.00", biDgng: "0.00", igvDgng: "0.00", biDng: "0.00", igvDng: "0.00",
  noGravado: "0.00", isc: "0.00", icbper: "0.00", otrosTributos: "0.00", total: "0.00",
};
const XML_CERO: TotalesXml = { gravado: "0.00", igv: "0.00", noGravado: "0.00", isc: "0.00", icbper: "0.00", otros: "0.00", total: "0.00" };
const xmlUsd = (t: Partial<TotalesXml>, moneda: "PEN" | "USD" = "USD"): DetalleXml => ({
  raiz: "Invoice",
  identidad: { tipo: "01", serie: "F001", numero: "2056", emisor: { ruc: "20700000045", razonSocial: "PRUEBA" }, receptor: { tipoDoc: "6", numero: "20700000002" } },
  fecha: "2026-10-05", moneda, monedaUnica: true, totales: { ...XML_CERO, ...t }, items: [],
});
const lupa = (montos: Partial<typeof CERO>, t: Partial<TotalesXml>, tc: string) => {
  const d = xmlUsd(t);
  return comparar({ ...CERO, ...montos }, "PEN", d, [], { totales: totalesEnSoles(d, tc) });
};
const difieren = (filas: ReturnType<typeof comparar>): string[] => filas.filter((f) => f.difiere).map((f) => f.columna);

describe("A4 · lupa con el XML convertido", () => {
  it("nota de crédito y base en tres destinos: ±0.03 en la base, ±0.04 en el total; con uno más, difiere", () => {
    const t = { gravado: "-100.03", igv: "-18.01", total: "-118.04" }; // −375.11, −67.54 y −442.65
    const nota = (biDng: string, total: string) => lupa({ biDg: "-200.00", biDgng: "-100.00", biDng, igvDg: "-67.54", total }, t, "3.750");
    expect(difieren(nota("-75.14", "-442.68"))).toEqual([]);
    expect(difieren(nota("-75.15", "-442.69"))).toEqual(["bi"]);
    expect(difieren(nota("-75.16", "-442.70"))).toEqual(["bi", "total"]);
  });

  it.each([
    ["0.001", { biDg: "0.10", igvDg: "0.02", total: "0.12" }, ["0.10", "0.02", "0.12"]],
    ["9999.999", { biDg: "1000299.90", igvDg: "180099.98", total: "1180399.88" }, ["1000299.90", "180099.98", "1180399.88"]],
  ])("TC %s: convierte y compara", (tc, montos, soles) => {
    const filas = lupa(montos, { gravado: "100.03", igv: "18.01", total: "118.04" }, tc);
    expect(difieren(filas)).toEqual([]);
    expect(["bi", "igv", "total"].map((c) => filas.find((f) => f.columna === c)!.xml)).toEqual(soles);
    // Los dólares del XML en una fila en soles siempre se ven distintos.
    expect(difieren(lupa({ biDg: "100.03", igvDg: "18.01", total: "118.04" }, { gravado: "100.03", igv: "18.01", total: "118.04" }, tc))).toEqual(["bi", "igv", "total"]);
  });

  it("total del XML que no cuadra: solo difiere el total, y se muestra total × TC", () => {
    const filas = lupa({ biDg: "375.11", igvDg: "67.54", total: "442.65" }, { gravado: "100.03", igv: "18.01", total: "200.00" }, "3.750");
    expect(difieren(filas)).toEqual(["total"]);
    expect(filas.find((f) => f.columna === "total")).toMatchObject({ sire: "442.65", xml: "750.00", xmlOriginal: "200.00" });
  });

  it("en soles sigue sin tolerancia: un céntimo difiere y no hay `xmlOriginal`", () => {
    const filas = comparar({ ...CERO, biDg: "375.12", igvDg: "67.54", total: "442.66" }, "PEN", xmlUsd({ gravado: "375.11", igv: "67.54", total: "442.65" }, "PEN"), []);
    expect(difieren(filas)).toEqual(["bi", "total"]);
    expect(JSON.stringify(filas)).not.toContain("xmlOriginal");
  });
});
