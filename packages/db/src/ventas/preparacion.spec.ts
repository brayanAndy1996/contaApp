// Unitarias de la preparación de ventas para el complemento (spec 013, D16): la normalización de lo recibido.
import { describe, expect, it } from "vitest";
import { existenteComplementable, prepararFilaVenta, tipoCambioConEscala, TIPO_DOC_AUSENTE } from "./preparacion";

const legible = {
  tipo: "03",
  serie: "B001",
  numero: "00290",
  docContraparte: "-",
  fechaEmision: "2026-10-03",
  moneda: "PEN" as const,
  baseGravada: "100.00",
  igv: "18.00",
  exonerada: "0.00",
  inafecta: "0.00",
  isc: "0.00",
  icbper: "0.00",
  otros: "0.00",
  total: "118.00",
  // Spec 060a: los componentes son obligatorios. En 0.00 no viajan en `campos`.
  descuentoBase: "0.00",
  descuentoIgv: "0.00",
  exportacion: "0.00",
  baseIvap: "0.00",
  ivap: "0.00",
};

describe("tipoCambioConEscala", () => {
  it.each([
    ["3", "3.000"],
    ["3.3", "3.300"],
    ["3.456", "3.456"],
  ])("%s -> %s", (e, s) => expect(tipoCambioConEscala(e)).toBe(s));
});

describe("prepararFilaVenta", () => {
  it("sin tipo de documento ni tipo de cambio: «0» y cadena vacía en lo comparable, nulo en lo que se guarda", () => {
    const p = prepararFilaVenta(legible, "03|B001|290");
    expect(p.clave).toBe("03|B001|290");
    expect(p.campos).toMatchObject({ tipoDocContraparte: TIPO_DOC_AUSENTE, tipoCambio: "", fechaEmision: "2026-10-03" });
    expect(p.datos).toMatchObject({ tipoDocContraparte: "0", tipoCambio: null, fecha: "2026-10-03", numero: "00290" });
  });

  it("con tipo de cambio y de documento: el tipo de cambio lleva los 3 decimales de la columna", () => {
    const p = prepararFilaVenta({ ...legible, moneda: "USD", tipoCambio: "3.3", tipoDocContraparte: "6" }, "03|B001|290");
    expect(p.campos).toMatchObject({ moneda: "USD", tipoCambio: "3.300", tipoDocContraparte: "6" });
    expect(p.datos.tipoCambio).toBe("3.300");
  });

  it("no incluye la razón social ni nada fuera de los 13 campos comparables", () => {
    expect(Object.keys(prepararFilaVenta(legible, "k").campos).sort()).toEqual(
      [
        "baseGravada", "docContraparte", "exonerada", "fechaEmision", "icbper", "igv", "inafecta", "isc", "moneda",
        "otros", "tipoCambio", "tipoDocContraparte", "total",
      ].sort(),
    );
  });
});

describe("existenteComplementable", () => {
  it("renombra la fecha de la columna al campo de FilaVentaSire", () => {
    expect(existenteComplementable({ clave: "k", origen: "manual", campos: { fecha: "2026-10-03", total: "1.00" } })).toEqual({
      clave: "k",
      origen: "manual",
      campos: { fechaEmision: "2026-10-03", total: "1.00" },
    });
  });
});

describe("060a · exportación, IVAP y descuentos en lo recibido", () => {
  const doce = {
    ...legible,
    descuentoBase: "-10.00",
    descuentoIgv: "-1.80",
    exportacion: "2000.00",
    baseIvap: "500.00",
    ivap: "20.00",
    valorFob: "1950.25",
    opGratuitas: "75.10",
  };
  const NUEVOS = ["descuentoBase", "descuentoIgv", "exportacion", "baseIvap", "ivap"];

  it("los que no son 0.00 van en `campos` y en `datos`, cada uno con su valor", () => {
    const p = prepararFilaVenta(doce, "k");
    const esperado = { descuentoBase: "-10.00", descuentoIgv: "-1.80", exportacion: "2000.00", baseIvap: "500.00", ivap: "20.00" };
    expect(p.campos).toMatchObject(esperado);
    expect(p.datos).toMatchObject({ ...esperado, valorFob: "1950.25", opGratuitas: "75.10" });
  });

  it("en 0.00 no viajan en `campos` (huella y comparación de lo viejo), pero sí en `datos`", () => {
    const p = prepararFilaVenta(legible, "k");
    for (const k of NUEVOS) expect(p.campos, k).not.toHaveProperty(k);
    expect(p.datos).toMatchObject(Object.fromEntries(NUEVOS.map((k) => [k, "0.00"])));
  });

  it("basta uno distinto de 0.00 para que viaje solo ese", () => {
    const p = prepararFilaVenta({ ...legible, ivap: "0.04" }, "k");
    expect(p.campos).toHaveProperty("ivap", "0.04");
    for (const k of NUEVOS.filter((x) => x !== "ivap")) expect(p.campos, k).not.toHaveProperty(k);
  });

  it("FOB y gratuitas no se comparan; sin dato quedan sin dato en `datos`", () => {
    for (const k of ["valorFob", "opGratuitas"]) expect(prepararFilaVenta(doce, "k").campos).not.toHaveProperty(k);
    const datos = prepararFilaVenta(legible, "k").datos as unknown as Record<string, unknown>;
    expect([datos.valorFob ?? null, datos.opGratuitas ?? null]).toEqual([null, null]);
  });

  it("`modFecha` sale de los datos para SUNAT, fuera de `campos`", () => {
    const modificado = { fecha: "2026-09-10", tipo: "01", serie: "F001", numero: "90" };
    const p = prepararFilaVenta({ ...legible, datosOficiales: { modificado } }, "k") as { modFecha?: string; campos: object };
    expect(p.modFecha).toBe("2026-09-10");
    expect(p.campos).not.toHaveProperty("modFecha");
    expect((prepararFilaVenta(legible, "k") as { modFecha?: string }).modFecha).toBeUndefined();
  });

  it("`existenteComplementable` conserva `modFecha`", () => {
    const e = { clave: "k", origen: "sire" as const, campos: { fecha: "2026-10-03" }, modFecha: "2026-09-10" };
    expect(existenteComplementable(e)).toEqual({ clave: "k", origen: "sire", campos: { fechaEmision: "2026-10-03" }, modFecha: "2026-09-10" });
  });
});
