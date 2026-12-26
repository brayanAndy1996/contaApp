// Spec 059a (R-13, T6b, rojo): `notasDeVentas(ventas)` → pares `{ notaId, ventaId }`. Nota = 07, 08, 87 u 88 no excluida cuyo
// documento modificado (tipo, serie y número normalizados como la numeración) es OTRA venta de la lista. La fecha no decide.
// Que la venta modificada esté o no excluida no cambia el par: el previo y el diálogo filtran después.
import { describe, expect, it } from "vitest";
import type { FilaReemplazoVenta } from "../index";
import { ventaNum } from "../../tests/ayudas/filas-venta";
import { notasDeVentas } from "./index";

const F11 = ventaNum("01", "F001", "11");
type Mod = { fecha?: string; tipo?: string; serie?: string; numero?: string };
/** Nota que modifica a F001-11 salvo lo que pise `mod`. */
function nota(tipo: string, serie: string, numero: string, mod: Mod = {}, over: Partial<FilaReemplazoVenta> = {}): FilaReemplazoVenta {
  const modificado = { fecha: "2026-10-03", tipo: "01", serie: "F001", numero: "11", ...mod };
  return { ...ventaNum(tipo, serie, numero), datosOficiales: { modificado }, ...over };
}
const FC1 = nota("07", "FC01", "1");
const par = (n: FilaReemplazoVenta, v: FilaReemplazoVenta = F11) => ({ notaId: n.id, ventaId: v.id });
const ordenados = (p: { notaId: string; ventaId: string }[]) => p.map((x) => `${x.notaId}>${x.ventaId}`).sort();

describe("notasDeVentas (059a R-13)", () => {
  it.each(["07", "08", "87", "88"])("feliz: una nota %s de F001-11 da un par", (tipo) => {
    const n = nota(tipo, "FC01", "1");
    expect(notasDeVentas([F11, n])).toEqual([par(n)]);
  });

  it.each([
    ["minúsculas y ceros en la nota (f001 / 0011)", F11, nota("07", "FC01", "1", { serie: "f001", numero: "0011" })],
    ["ceros en la venta (00011)", ventaNum("01", "F001", "00011"), FC1],
    ["la fecha del modificado no decide (otro mes)", F11, nota("07", "FC01", "1", { fecha: "2026-01-15" })],
    ["sin fecha del modificado", F11, nota("07", "FC01", "1", { fecha: "" })],
  ])("se empareja con %s", (_caso, venta, n) => {
    expect(notasDeVentas([venta, n])).toEqual([par(n, venta)]);
  });

  it("varias notas de la misma venta (crédito y débito) dan un par cada una; una manual también", () => {
    const debito = nota("08", "FD01", "1");
    const manual = nota("07", "FC01", "2", {}, { estado: "agregada" });
    expect(ordenados(notasDeVentas([F11, FC1, debito, manual]))).toEqual(ordenados([par(FC1), par(debito), par(manual)]));
  });

  it("la venta modificada excluida sigue dando el par; la nota excluida, no", () => {
    const excluida: FilaReemplazoVenta = { ...F11, estado: "excluida" };
    const yaExcluida = nota("07", "FC01", "2", {}, { estado: "excluida" });
    expect(notasDeVentas([excluida, FC1, yaExcluida])).toEqual([par(FC1, excluida)]);
  });

  it.each([
    ["sin tipo", { tipo: "" }],
    ["sin serie", { serie: "" }],
    ["sin número", { numero: "" }],
    ["de otro tipo de comprobante", { tipo: "03" }],
    ["de otra serie", { serie: "F002" }],
    ["de un comprobante de otro periodo (no está en la lista)", { numero: "999" }],
    ["de varios comprobantes en el número, con coma", { numero: "10,11" }],
    ["de varios comprobantes en el número, con guion", { numero: "10-11" }],
    ["de varios comprobantes en la serie", { serie: "F001,F002" }],
    ["de varios comprobantes, consignado como «-»", { serie: "-", numero: "-" }],
  ])("no hay par con una nota %s", (_caso, mod) => {
    const otra = nota("07", "FC01", "2", mod);
    // Control: la nota bien formada de la misma lista sí empareja.
    expect(notasDeVentas([ventaNum("01", "F001", "10"), F11, FC1, otra])).toEqual([par(FC1)]);
  });

  it("solo las notas emparejan: ni una factura con documento modificado, ni el tipo 97, ni una nota sin datos o de sí misma", () => {
    const factura = nota("01", "F002", "1");
    const liquidacion = nota("97", "FC01", "3");
    const sinDatos = ventaNum("07", "FC01", "4");
    const deSiMisma = nota("07", "FC01", "5", { tipo: "07", serie: "FC01", numero: "5" });
    expect(notasDeVentas([F11, factura, liquidacion, sinDatos, deSiMisma, FC1])).toEqual([par(FC1)]);
  });

  it("no muta lo recibido", () => {
    const filas = [F11, FC1];
    const copia = JSON.stringify(filas);
    notasDeVentas(filas);
    expect(JSON.stringify(filas)).toBe(copia);
  });
});
