// Spec 044 (T4): `validarFilaCompraSire`, la validación de la fila de compras del SIRE que comparten el persistidor del worker y la
// vista previa de «Importar propuesta». Se movió de `apps/worker/.../persistidores/compras.ts` sin cambiar su lógica.
import { describe, expect, it } from "vitest";
import { validarFilaCompraSire } from "./index.js";

const base = {
  tipo: "01",
  serie: "f001",
  numero: "123",
  tipoDocContraparte: "6",
  rucContraparte: "20100070970",
  razonSocialContraparte: "PROVEEDOR S.A.C.",
  fechaEmision: "2026-10-05",
  moneda: "USD",
  tipoCambio: "3.75",
  biDg: "100.00",
  igvDg: "18.00",
  biDgng: "0",
  igvDgng: "0",
  biDng: "0",
  igvDng: "0",
  noGravado: "0",
  isc: "0",
  icbper: "0",
  otros: "0",
  total: "118.00",
};

describe("validarFilaCompraSire", () => {
  it("normaliza una fila legible: serie en mayúsculas, clave, montos de Money y el tipo de cambio tal cual", () => {
    const f = validarFilaCompraSire(base);
    expect(f).toMatchObject({
      tipo: "01",
      serie: "F001",
      numero: "123",
      docTipo: "6",
      docNumero: "20100070970",
      fecha: "2026-10-05",
      moneda: "USD",
      tipoCambio: "3.75",
    });
    expect(f?.clave.split("|")).toHaveLength(5);
    expect(f?.montos.otrosTributos).toBe("0.00");
    expect(f?.montos.total).toBe("118.00");
  });

  it.each([
    ["serie de 5 caracteres", { serie: "ABCDE" }],
    ["fecha inexistente", { fechaEmision: "2026-02-30" }],
    ["moneda desconocida", { moneda: "EUR" }],
    ["monto ilegible", { biDg: "12,5x" }],
    ["razón social con NUL", { razonSocialContraparte: "A\u0000B" }],
  ])("devuelve null con %s", (_n, cambio) => {
    expect(validarFilaCompraSire({ ...base, ...cambio })).toBeNull();
  });

  it("null también para lo que no es un objeto", () => {
    for (const v of [null, 1, "x", []]) expect(validarFilaCompraSire(v)).toBeNull();
  });
});
