import { describe, expect, it } from "vitest";
import { agregarCompraSchema, editarCompraSchema } from "./compras/esquemas.js";
import {
  datosOficialesCompraEdicionSchema,
  datosOficialesCompraSchema,
  datosOficialesVentaSchema,
  esFechaCalendario,
} from "./datos-oficiales.js";
import { ventaAgregarSchema } from "./ventas/esquemas.js";

// Spec 043 (T5): DTO de los datos para SUNAT (CAR, vencimiento, DAM, documento modificado, nombre del cliente). Todo texto; las claves
// desconocidas (p. ej. `nombreContraparte` en una compra) son error, no se descartan. La integración por HTTP está en los
// `formato-oficial.int.spec.ts` y `agregar-formato-oficial.int.spec.ts` del backend.
const MODIFICADO = { fecha: "2026-10-01", tipo: "50", serie: "118", numero: "123456", dam: "118" };

describe("datosOficialesCompraSchema (alta)", () => {
  it("acepta los cuatro datos (año de la DAM como texto) y también ninguno", () => {
    const d = { car: "2070000004501F0010000000123", fechaVencimiento: "2026-11-05", damAnio: "2026", modificado: MODIFICADO };
    expect(datosOficialesCompraSchema.parse(d)).toEqual(d);
    expect(datosOficialesCompraSchema.parse({})).toEqual({});
  });

  it.each([
    ["CAR en minúsculas", { car: "abc" }],
    ["año de la DAM 1981", { damAnio: "1981" }],
    ["año de la DAM como número", { damAnio: 2026 }],
    ["fecha imposible", { fechaVencimiento: "2026-02-30" }],
    ["modificado incompleto", { modificado: { fecha: "2026-10-01", tipo: "01", serie: "F001" } }],
    ["nombre del cliente (solo ventas)", { nombreContraparte: "X" }],
    ["null (solo borra en la edición)", { car: null }],
  ])("rechaza %s", (_n, d) => {
    expect(datosOficialesCompraSchema.safeParse(d).success).toBe(false);
  });
});

describe("datosOficialesCompraEdicionSchema (mezcla por dato)", () => {
  it("admite null para borrar un dato y el modificado entero (o null)", () => {
    expect(datosOficialesCompraEdicionSchema.safeParse({ car: null, damAnio: null, modificado: null }).success).toBe(true);
    expect(datosOficialesCompraEdicionSchema.safeParse({ modificado: MODIFICADO }).success).toBe(true);
  });

  it("vacío ({}) no es un cambio", () => {
    expect(datosOficialesCompraEdicionSchema.safeParse({}).success).toBe(false);
  });

  it("`cambios` de editar vale con solo datos para SUNAT y no con {} ni con `datosOficiales: {}`", () => {
    expect(editarCompraSchema.safeParse({ versionBase: 1, cambios: { datosOficiales: { car: "A1" } } }).success).toBe(true);
    expect(editarCompraSchema.safeParse({ versionBase: 1, cambios: {} }).success).toBe(false);
    expect(editarCompraSchema.safeParse({ versionBase: 1, cambios: { datosOficiales: {} } }).success).toBe(false);
  });
});

describe("datosOficialesVentaSchema (alta de ventas)", () => {
  it("acepta vencimiento, modificado sin dam y nombre del cliente de hasta 200 caracteres", () => {
    const d = { fechaVencimiento: "2026-11-05", modificado: { fecha: "2026-10-01", tipo: "01", serie: "F001", numero: "9" }, nombreContraparte: "N".repeat(200) };
    expect(datosOficialesVentaSchema.parse(d)).toEqual(d);
  });

  it.each([
    ["car (solo compras)", { car: "ABC" }],
    ["damAnio (solo compras)", { damAnio: "2026" }],
    ["modificado.dam (solo compras)", { modificado: { ...MODIFICADO } }],
    ["nombre de 201 caracteres", { nombreContraparte: "N".repeat(201) }],
    ["nombre con barra vertical", { nombreContraparte: "A|B" }],
  ])("rechaza %s", (_n, d) => {
    expect(datosOficialesVentaSchema.safeParse(d).success).toBe(false);
  });
});

describe("integración con los cuerpos de alta", () => {
  it("`agregarCompraSchema` y `ventaAgregarSchema` traen `datosOficiales` opcional", () => {
    const compra = {
      tipo: "01",
      serie: "F001",
      numero: "1",
      proveedor: { tipo: "6", numero: "20700000099", razonSocial: "PROVEEDOR SAC" },
      fecha: "2026-10-15",
      moneda: "PEN",
      montos: { biDg: "100.00" },
    };
    expect(agregarCompraSchema.safeParse(compra).success).toBe(true);
    expect(agregarCompraSchema.safeParse({ ...compra, datosOficiales: { car: "ABC" } }).success).toBe(true);
    expect(agregarCompraSchema.safeParse({ ...compra, datosOficiales: { car: "abc" } }).success).toBe(false);
    const venta = {
      tipo: "01",
      serie: "F001",
      numero: "1",
      fechaEmision: "2026-10-04",
      moneda: "PEN",
      docContraparte: "20700000096",
      baseGravada: "100.00",
      igv: "18.00",
      exonerada: "0.00",
      inafecta: "0.00",
      isc: "0.00",
      icbper: "0.00",
      otros: "0.00",
      total: "118.00",
    };
    expect(ventaAgregarSchema.safeParse({ ...venta, datosOficiales: { nombreContraparte: "CLIENTE" } }).success).toBe(true);
    expect(ventaAgregarSchema.safeParse({ ...venta, datosOficiales: { car: "ABC" } }).success).toBe(false);
  });

  it("esFechaCalendario: bisiesto sí, 30 de febrero no", () => {
    expect(esFechaCalendario("2024-02-29")).toBe(true);
    expect(esFechaCalendario("2026-02-30")).toBe(false);
  });
});
