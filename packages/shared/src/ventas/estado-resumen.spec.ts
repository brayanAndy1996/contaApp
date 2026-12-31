import { describe, expect, it } from "vitest";
import { estadoPeriodoRespuestaSchema, reabrirPeriodoSchema } from "../compras/index.js";
import { resumenVentasSchema } from "./index.js";

// Spec 012b · T2 (rojo). Estado del periodo de ventas y resumen de ventas (P-1, D5, D12; CA-10, CA-15).
// Contrato fijado por estas pruebas:
//  - `POST …/ventas/estado/revisar` y `…/reabrir {estadoVisto}` reutilizan las formas de 014
//    (estadoPeriodoRespuestaSchema, reabrirPeriodoSchema), que `shared` ya exporta; el índice de shared sigue
//    exportándolas una sola vez (sin choque de nombres con 012b).
//  - resumenVentasSchema (packages/shared/src/ventas/exclusion.ts): la forma de `ResumenVentasDto` (013) más
//    `estado` ("abierto"|"revisado"|"generado") y `excluidas` (entero >= 0, cantidad; las excluidas NO suman).
//  - Spec 060a (R-6, plan «HTTP»): los montos suman exportacion, descuentoBase, descuentoIgv, baseIvap e ivap, y el resumen trae
//    `columnasEnUso` (cuáles de esas 5 usa el periodo entero, excluidas incluidas).
const NUEVOS = ["exportacion", "descuentoBase", "descuentoIgv", "baseIvap", "ivap"] as const;
const monto = (v = "0.00") => ({ baseGravada: v, igv: v, exonerada: v, inafecta: v, isc: v, icbper: v, otros: v, total: v, exportacion: v, descuentoBase: v, descuentoIgv: v, baseIvap: v, ivap: v });

const resumen = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  porTipo: [{ tipo: "01", cantidad: 2, ...monto("100.00") }],
  total: { cantidad: 2, ...monto("100.00") },
  sinConvertir: [{ clave: "F001-5", moneda: "USD" }],
  avisos: ["usd_sin_tipo_cambio"],
  estado: "abierto",
  excluidas: 0,
  columnasEnUso: [],
  // 072 corte 2: cuántas ventas están por confirmar.
  porConfirmar: 0,
  por: null,
  autor: null,
  en: null,
  ...extra,
});

const ok = (v: unknown) => resumenVentasSchema.safeParse(v).success;

describe("resumenVentasSchema", () => {
  it("acepta el resumen con estado y excluidas y devuelve los mismos datos", () => {
    const r = resumenVentasSchema.safeParse(resumen({ estado: "generado", excluidas: 2 }));
    expect(r.success).toBe(true);
    expect(r.data).toEqual(resumen({ estado: "generado", excluidas: 2 }));
  });

  it("estado es abierto, revisado o generado", () => {
    for (const estado of ["abierto", "revisado", "generado"]) expect(ok(resumen({ estado })), estado).toBe(true);
    for (const estado of ["cerrado", "", null, undefined, 1]) expect(ok(resumen({ estado })), String(estado)).toBe(false);
  });

  it("excluidas es un entero >= 0 y es obligatorio", () => {
    expect(ok(resumen({ excluidas: 0 }))).toBe(true);
    expect(ok(resumen({ excluidas: 7 }))).toBe(true);
    for (const v of [-1, 1.5, "2", null, undefined]) expect(ok(resumen({ excluidas: v })), String(v)).toBe(false);
  });

  it("los montos solo son cadenas decimales (nunca number)", () => {
    expect(ok(resumen({ total: { cantidad: 2, ...monto("100.00"), total: 100 } }))).toBe(false);
    expect(ok(resumen({ porTipo: [{ tipo: "01", cantidad: 1, ...monto("0.005") }] }))).toBe(false);
  });

  it("conserva sinConvertir y avisos de 013", () => {
    expect(ok(resumen({ sinConvertir: [], avisos: [] }))).toBe(true);
    expect(ok(resumen({ avisos: ["otro"] }))).toBe(false);
  });
});

// Spec 017 · T18a-servidor (P-1): el resumen trae el bloque de estado de revisar/reabrir (`por`, `autor`, `en`).
describe("resumenVentasSchema · quién marcó el periodo", () => {
  it("acepta null mientras nadie lo marcó, o el autor con su fecha", () => {
    expect(ok(resumen())).toBe(true);
    const marcado = resumen({ estado: "revisado", por: "0190a000-0000-7000-8000-0000000000b1", autor: { id: "0190a000-0000-7000-8000-0000000000b1", nombre: null, activo: false }, en: "2026-11-11T15:30:00.000Z" });
    expect(resumenVentasSchema.safeParse(marcado).data).toEqual(marcado);
  });

  it("exige por, autor y en, y rechaza formas ajenas", () => {
    for (const k of ["por", "autor", "en"] as const) {
      const resto = resumen();
      delete resto[k];
      expect(ok(resto), k).toBe(false);
    }
    expect(ok(resumen({ por: "no-uuid" }))).toBe(false);
    expect(ok(resumen({ en: "ayer" }))).toBe(false);
    expect(ok(resumen({ autor: { id: "no-uuid", nombre: "Ana", activo: true } }))).toBe(false);
  });
});

describe("resumenVentasSchema · exportación, descuentos e IVAP (060a CA-1)", () => {
  const cifras = { baseGravada: "1000.00", igv: "180.00", exonerada: "300.00", inafecta: "0.00", isc: "0.00", icbper: "0.00", otros: "0.00", total: "3882.00", exportacion: "2000.00", descuentoBase: "-100.00", descuentoIgv: "-18.00", baseIvap: "500.00", ivap: "20.00" };

  it("conserva los 13 montos, por tipo y en el total, y las columnas en uso", () => {
    const r = resumen({ porTipo: [{ tipo: "01", cantidad: 3, ...cifras }], total: { cantidad: 5, ...cifras }, columnasEnUso: [...NUEVOS] });
    expect(resumenVentasSchema.safeParse(r).data).toEqual(r);
  });

  it.each(NUEVOS)("exige %s por tipo y en el total", (campo) => {
    const sin = Object.fromEntries(Object.entries(cifras).filter(([k]) => k !== campo));
    expect(ok(resumen({ total: { cantidad: 5, ...sin } }))).toBe(false);
    expect(ok(resumen({ porTipo: [{ tipo: "01", cantidad: 3, ...sin }] }))).toBe(false);
  });

  it("columnasEnUso es una lista de esas columnas", () => {
    expect(resumenVentasSchema.safeParse(resumen({ columnasEnUso: ["exportacion", "ivap"] })).data).toMatchObject({ columnasEnUso: ["exportacion", "ivap"] });
    for (const v of [["otra"], "exportacion", [1], null]) expect(ok(resumen({ columnasEnUso: v })), JSON.stringify(v)).toBe(false);
  });
});

describe("estado del periodo de ventas reutiliza las formas de 014", () => {
  it("estadoPeriodoRespuestaSchema acepta {estado, por, en}", () => {
    expect(estadoPeriodoRespuestaSchema.safeParse({ estado: "revisado", por: null, autor: null, en: null }).success).toBe(true);
    expect(estadoPeriodoRespuestaSchema.safeParse({ estado: "generado", por: null, autor: null, en: null }).success).toBe(true);
  });

  it("reabrirPeriodoSchema admite revisado y generado, no abierto", () => {
    expect(reabrirPeriodoSchema.safeParse({ estadoVisto: "generado" }).success).toBe(true);
    expect(reabrirPeriodoSchema.safeParse({ estadoVisto: "revisado" }).success).toBe(true);
    expect(reabrirPeriodoSchema.safeParse({ estadoVisto: "abierto" }).success).toBe(false);
  });
});
