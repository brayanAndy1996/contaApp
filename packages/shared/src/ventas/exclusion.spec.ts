import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { motivoExclusionSchema } from "../compras/index.js";
import * as ventas from "./index.js";
import { exclusionVentaSchema, excluirVentaSchema, restaurarVentaSchema } from "./index.js";

// Spec 012b · T2 (rojo). Excluir y restaurar ventas (D12, P-8; CA-15, CA-16; plan, Contratos: HTTP).
// Contrato fijado por estas pruebas (packages/shared/src/ventas/exclusion.ts, exportado por ventas/index.ts):
//  - excluirVentaSchema: ESTRICTO, {motivo}. El motivo se recorta (trim) y debe quedar de 1 a 200 caracteres;
//    "   " (solo espacios) se rechaza. Cualquier clave extra (ventaId, tenantId, usuarioId, versionBase…) se RECHAZA.
//    El largo se mide en caracteres tras recortar: 200 pasan, 201 no.
//  - restaurarVentaSchema: ESTRICTO, cuerpo vacío `{}`; cualquier clave se rechaza.
//  - exclusionVentaSchema: lo que lleva `VentaDto.exclusion`: `{motivo, por: uuid, en: ISO}` o null.
//    (T8 también agrega `exclusion: ExclusionVenta | null` a la interfaz `VentaDto`.)
describe("excluirVentaSchema", () => {
  it("acepta un motivo válido y lo devuelve recortado", () => {
    const r = excluirVentaSchema.safeParse({ motivo: "  Llegó descuadrada del SIRE  " });
    expect(r.success).toBe(true);
    expect(r.data).toEqual({ motivo: "Llegó descuadrada del SIRE" });
  });

  it("acepta 1 y 200 caracteres y rechaza 0 y 201", () => {
    expect(excluirVentaSchema.safeParse({ motivo: "x" }).success).toBe(true);
    expect(excluirVentaSchema.safeParse({ motivo: "x".repeat(200) }).success).toBe(true);
    expect(excluirVentaSchema.safeParse({ motivo: "" }).success).toBe(false);
    expect(excluirVentaSchema.safeParse({ motivo: "x".repeat(201) }).success).toBe(false);
  });

  it("recorta antes de medir: 200 caracteres con espacios alrededor pasan; solo espacios no", () => {
    const r = excluirVentaSchema.safeParse({ motivo: ` ${"x".repeat(200)} ` });
    expect(r.success).toBe(true);
    expect(r.data).toEqual({ motivo: "x".repeat(200) });
    for (const m of ["   ", "\t\n", " "]) expect(excluirVentaSchema.safeParse({ motivo: m }).success, JSON.stringify(m)).toBe(false);
    expect(excluirVentaSchema.safeParse({ motivo: ` ${"x".repeat(201)} ` }).success).toBe(false);
  });

  it("el motivo es obligatorio y de tipo cadena", () => {
    for (const body of [{}, { motivo: null }, { motivo: 5 }, { motivo: ["x"] }, { motivo: undefined }]) {
      expect(excluirVentaSchema.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
  });

  it("rechaza (no descarta) las claves extra", () => {
    for (const extra of [{ ventaId: randomUUID() }, { tenantId: "t" }, { usuarioId: "u" }, { versionBase: 1 }, { restaurar: true }]) {
      expect(excluirVentaSchema.safeParse({ motivo: "ok", ...extra }).success, Object.keys(extra)[0]).toBe(false);
    }
  });

  it("rechaza un cuerpo que no es objeto", () => {
    for (const v of [null, undefined, "x", 1, []]) expect(excluirVentaSchema.safeParse(v).success).toBe(false);
  });
});

describe("restaurarVentaSchema", () => {
  it("acepta el objeto vacío", () => {
    const r = restaurarVentaSchema.safeParse({});
    expect(r.success).toBe(true);
    expect(r.data).toEqual({});
  });

  it("rechaza cualquier clave (estricto)", () => {
    for (const body of [{ motivo: "x" }, { versionBase: 1 }, { ventaId: randomUUID() }, { a: 1 }]) {
      expect(restaurarVentaSchema.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
  });

  it("rechaza un cuerpo que no es objeto", () => {
    for (const v of [null, "x", 1, []]) expect(restaurarVentaSchema.safeParse(v).success).toBe(false);
  });
});

describe("exclusionVentaSchema (VentaDto.exclusion)", () => {
  const ok = (v: unknown) => exclusionVentaSchema.safeParse(v).success;

  it("acepta null (venta no excluida)", () => {
    const r = exclusionVentaSchema.safeParse(null);
    expect(r.success).toBe(true);
    expect(r.data).toBeNull();
  });

  it("acepta {motivo, por, en} y devuelve los mismos datos", () => {
    const e = { motivo: "Llegó descuadrada", por: randomUUID(), en: "2026-11-10T10:00:00.000Z" };
    const r = exclusionVentaSchema.safeParse(e);
    expect(r.success).toBe(true);
    expect(r.data).toEqual(e);
  });

  it("exige los tres campos con su tipo", () => {
    const e = { motivo: "m", por: randomUUID(), en: "2026-11-10T10:00:00.000Z" };
    for (const k of Object.keys(e)) {
      const resto = Object.fromEntries(Object.entries(e).filter(([c]) => c !== k));
      expect(ok(resto), `sin ${k}`).toBe(false);
    }
    expect(ok({ ...e, por: "no-uuid" })).toBe(false);
    expect(ok({ ...e, en: "ayer" })).toBe(false);
    expect(ok({ ...e, motivo: 5 })).toBe(false);
    expect(ok(undefined)).toBe(false);
  });
});

// Spec 059a · T1. R-2 (motivo con la regla de compras) y «Datos existentes» (un motivo antiguo invisible se lee como sin motivo).
// Contrato (plan 059a): `excluirVentaSchema = z.strictObject({ motivo: motivoExclusionSchema })` (el de compras, importado) y
// `motivoLegible(motivo: string): string`, exportados por `ventas/index.ts`.
describe("059 · R-2: el motivo de ventas sigue la regla de compras (CA-3)", () => {
  const acepta = (motivo: string): boolean => excluirVentaSchema.safeParse({ motivo }).success;

  it.each([
    ["espacio de ancho cero", "\u200b\u200b"],
    ["relleno Hangul", "\u3164"],
    ["braille vacío", "\u2800"],
    ["selector de variación", "\ufe0f"],
    ["invisibles entre espacios", " \u200b "],
  ])("un motivo sin nada visible (%s) se rechaza", (_nombre, motivo) => {
    expect(acepta(motivo)).toBe(false);
    expect(motivoExclusionSchema.safeParse(motivo).success).toBe(false);
  });

  it.each([
    ["salto al final", "anulada en caja\n"],
    ["salto al inicio", "\nanulada en caja"],
    ["tabulación al borde", "\tanulada en caja"],
    ["retorno al final", "anulada en caja\r"],
  ])("un control al borde (%s) se rechaza antes de recortar, como en compras", (_nombre, motivo) => {
    expect(acepta(motivo)).toBe(false);
  });

  it("acepta y rechaza lo mismo que `motivoExclusionSchema`, y devuelve el mismo texto recortado", () => {
    for (const motivo of ["  uso personal ", "zapatillas \u{1f45f}", "x".repeat(200), "x".repeat(201), "", "   ", "a\u2028b", "\ud83d"]) {
      const ventas = excluirVentaSchema.safeParse({ motivo });
      const compras = motivoExclusionSchema.safeParse(motivo);
      expect(ventas.success, JSON.stringify(motivo)).toBe(compras.success);
      if (ventas.success) expect(ventas.data.motivo).toBe(compras.data);
    }
  });
});

describe("059 · motivoLegible (una exclusión antigua puede no tener nada visible)", () => {
  const motivoLegible = (motivo: string): string => (ventas as unknown as { motivoLegible: (m: string) => string }).motivoLegible(motivo);

  it.each(["", "   ", "\u200b\u200b", "\u3164", "\u2800", " \u200b\t"])("%j se lee «Sin motivo registrado»", (motivo) => {
    expect(motivoLegible(motivo)).toBe("Sin motivo registrado");
  });

  it.each(["Llegó descuadrada", "<script>alert(1)</script> | línea \u{1f600}", "=1+1", "x\u200b"])("%j se devuelve tal cual", (motivo) => {
    expect(motivoLegible(motivo)).toBe(motivo);
  });
});
