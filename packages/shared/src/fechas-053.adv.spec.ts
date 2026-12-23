// Spec 053 · T6, ronda adversarial 1: las altas manuales y las ediciones entregan a las tasas de IGV solo fechas AAAA-MM-DD (se comparan
// como texto): ni hora, ni espacios, ni otro formato, ni vacía, en la emisión o en el documento modificado.
import { describe, expect, it } from "vitest";
import { agregarCompraSchema, editarCompraSchema } from "./compras/esquemas.js";
import { ventaDatosSunatSchema } from "./datos-oficiales.js";
import { ventaAgregarSchema } from "./ventas/esquemas.js";

const MALAS = ["", " ", "2027-01-10T00:00:00", "2027-01-10T00:00:00Z", " 2027-01-10", "2027-01-10 ", "2027-01-10\n", "10/01/2027", "20270110", "2027-1-10", "2027-02-30"];
const CERO = "0.00";
const modificado = (fecha: string) => ({ modificado: { fecha, tipo: "01", serie: "F001", numero: "9" } });

const compra = (fecha: string, mod = "2026-12-15") => ({
  tipo: "07", serie: "F001", numero: "1", proveedor: { tipo: "6", numero: "20700000011", razonSocial: "PROVEEDOR SINTETICO SAC" },
  fecha, moneda: "PEN",
  montos: { biDg: "-100.00", igvDg: "-10.50", biDgng: CERO, igvDgng: CERO, biDng: CERO, igvDng: CERO, noGravado: CERO, isc: CERO, icbper: CERO, otrosTributos: CERO },
  datosOficiales: modificado(mod),
});
const venta = (fechaEmision: string, mod = "2026-12-15") => ({
  tipo: "07", serie: "F001", numero: "1", fechaEmision, moneda: "PEN", docContraparte: "20700000011",
  baseGravada: "-100.00", igv: "-10.50", exonerada: CERO, inafecta: CERO, isc: CERO, icbper: CERO, otros: CERO, total: "-110.50",
  datosOficiales: modificado(mod),
});
const editar = (fecha: string) => ({ versionBase: 1, cambios: { datosOficiales: modificado(fecha) } });
const editarVenta = (fecha: string) => ({ datosOficiales: modificado(fecha) });

describe("fechas de las tasas de IGV en las altas y ediciones", () => {
  it.each([
    ["alta de compra, emisión", (f: string) => agregarCompraSchema.safeParse(compra(f)).success],
    ["alta de compra, documento modificado", (f: string) => agregarCompraSchema.safeParse(compra("2027-01-10", f)).success],
    ["edición de compra, documento modificado", (f: string) => editarCompraSchema.safeParse(editar(f)).success],
    ["alta de venta, emisión", (f: string) => ventaAgregarSchema.safeParse(venta(f)).success],
    ["alta de venta, documento modificado", (f: string) => ventaAgregarSchema.safeParse(venta("2027-01-10", f)).success],
    ["edición de venta, documento modificado", (f: string) => ventaDatosSunatSchema.safeParse(editarVenta(f)).success],
  ])("%s: solo AAAA-MM-DD", (_n, acepta) => {
    expect(acepta("2027-01-10")).toBe(true);
    expect(MALAS.filter(acepta)).toEqual([]);
  });
});
