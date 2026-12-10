// Spec 043 · T8 (R-8, H-043-3, H-043-7): edición de los «Datos para SUNAT» de una venta y alfabeto del nombre del cliente.
import { describe, expect, it } from "vitest";
import { datosOficialesVentaEdicionSchema, datosOficialesVentaSchema, ventaDatosSunatSchema } from "./datos-oficiales.js";

const M = { fecha: "2026-10-01", tipo: "01", serie: "F001", numero: "9" };

describe("ventaDatosSunatSchema · mezcla por dato", () => {
  it("acepta un cambio, `null` para borrar y recorta el nombre del cliente", () => {
    const r = ventaDatosSunatSchema.safeParse({ datosOficiales: { nombreContraparte: "  CLIENTE SAC  ", modificado: null, fechaVencimiento: "2026-11-05" } });
    expect(r.success).toBe(true);
    expect(r.data?.datosOficiales).toEqual({ nombreContraparte: "CLIENTE SAC", modificado: null, fechaVencimiento: "2026-11-05" });
    expect(datosOficialesVentaEdicionSchema.safeParse({ modificado: M }).success).toBe(true);
  });

  it("rechaza `{}`, cuerpo sin `datosOficiales`, claves extra (montos, `car`, `modificado.dam`) y fechas en otro formato", () => {
    for (const x of [
      { datosOficiales: {} },
      {},
      { datosOficiales: { nombreContraparte: "X" }, total: "1.00" },
      { datosOficiales: { total: "1.00" } },
      { datosOficiales: { car: "ABC" } },
      { datosOficiales: { modificado: { ...M, dam: "118" } } },
      { datosOficiales: { fechaVencimiento: "05/11/2026" } },
      { datosOficiales: { nombreContraparte: "A/B SAC" } },
      { datosOficiales: { nombreContraparte: "   " } },
    ]) {
      expect(ventaDatosSunatSchema.safeParse(x).success, JSON.stringify(x)).toBe(false);
    }
  });
});

describe("nombre del cliente (alta y edición): el alfabeto del texto oficial", () => {
  it("latin1 imprimible sin `|`, `/` ni `\\\\`: «ÑANDÚ & HIJOS S.A.C.» y «¡OK!» pasan; `|`, `\\\\` y U+00A0 interno no", () => {
    expect(datosOficialesVentaSchema.safeParse({ nombreContraparte: "ÑANDÚ & HIJOS S.A.C." }).success).toBe(true);
    expect(datosOficialesVentaSchema.safeParse({ nombreContraparte: "¡OK!" }).success).toBe(true);
    for (const n of ["A|B", "A\\B", "A B", "A\u007fB", "A".repeat(201)]) {
      expect(datosOficialesVentaSchema.safeParse({ nombreContraparte: n }).success, JSON.stringify(n)).toBe(false);
    }
    expect(datosOficialesVentaSchema.safeParse({ nombreContraparte: ` ${"A".repeat(200)} ` }).success).toBe(true);
  });
});
