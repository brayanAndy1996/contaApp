import { describe, expect, it } from "vitest";
import * as shared from "../index.js";

// Spec 033 · T1 (rojo). Contratos del catálogo global de proveedores (spec 033 D-3, D-4, D-8; plan 033, Contratos: Shared y API).
// Contrato fijado por estas pruebas (packages/shared/src/plataforma/catalogo.ts, exportado por src/index.ts). Todos los objetos son `.strict()`
// (clave extra, p. ej. tenantId, se rechaza). Los esquemas se piden por nombre: si el export no existe, la prueba falla con «no implementado».
//  - SENALES_CATALOGO = ["DG", "DGNG", "DNG", "R-ISC", "R-ICB"].
//  - rucCatalogoSchema = cadena de 11 dígitos que empieza por 20 (solo RUC 20; el RUC 10 no entra al catálogo).
//  - crearProveedorGlobalSchema (POST) = {ruc, razonSocial?: string|null (≤ 200, sin caracteres de control), emisorIsc: boolean,
//    emisorIcbper: boolean, nota?: string|null (≤ 500, sin caracteres de control)}.
//  - editarProveedorGlobalSchema (PUT :ruc; el RUC va en la ruta, no en el cuerpo) = {razonSocial, emisorIsc, emisorIcbper, nota, activa: boolean,
//    version: entero >= 1}; razonSocial y nota pueden ser null; el resto es obligatorio.
//  - busquedaCatalogoSchema (query GET ?busqueda=) = {busqueda?: string de 0 a 200 caracteres}.
//  - proveedorGlobalDtoSchema = {ruc, razonSocial: string|null, emisorIsc, emisorIcbper, nota: string|null, activa, version >= 1}.
//  - historialCatalogoDtoSchema = {ruc, accion: creado|editado|activado|desactivado, antes: objeto|null, despues: objeto|null,
//    usuarioId: uuid, ocurridaEn: string}.
//  - senalCatalogoDtoSchema = {ruc, senal: SENALES_CATALOGO, n: entero >= 3} (k-anonimidad, D-4: nunca una celda con n < 3).
interface Esquema {
  safeParse: (v: unknown) => { success: boolean; data?: unknown };
}
const esquema = (nombre: string): Esquema => {
  const s = (shared as Record<string, unknown>)[nombre] as Esquema | undefined;
  if (s === undefined) throw new Error(`no implementado: @contapp/shared no exporta ${nombre}`);
  return s;
};
const ok = (nombre: string, v: unknown) => esquema(nombre).safeParse(v).success;
const datos = (nombre: string, v: unknown) => {
  const r = esquema(nombre).safeParse(v);
  expect(r.success).toBe(true);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return r.data as Record<string, any>;
};

const RUC = "20123456789";
const UUID = "3f0a9c52-8d1e-4b7a-9c3d-2e5f6a7b8c9d";
const crear = { ruc: RUC, razonSocial: "Distribuidora Andina SAC", emisorIsc: true, emisorIcbper: false, nota: "Verificado" };
const editar = { razonSocial: "Distribuidora Andina SAC", emisorIsc: true, emisorIcbper: true, nota: null, activa: true, version: 1 };
const dto = { ruc: RUC, razonSocial: "Distribuidora Andina SAC", emisorIsc: true, emisorIcbper: false, nota: null, activa: true, version: 2 };
const historial = { ruc: RUC, accion: "editado", antes: { emisorIsc: false }, despues: { emisorIsc: true }, usuarioId: UUID, ocurridaEn: "2026-11-29T10:00:00.000Z" };
const senal = { ruc: RUC, senal: "R-ISC", n: 3 };
const CONTROLES = ["\u0000", "\n", "\r", "\t", "\u001f", "\u007f"];

describe("exportaciones de @contapp/shared para el catálogo global (033)", () => {
  it.each([
    "SENALES_CATALOGO",
    "rucCatalogoSchema",
    "crearProveedorGlobalSchema",
    "editarProveedorGlobalSchema",
    "busquedaCatalogoSchema",
    "proveedorGlobalDtoSchema",
    "historialCatalogoDtoSchema",
    "senalCatalogoDtoSchema",
  ])("exporta %s", (nombre) => {
    expect((shared as Record<string, unknown>)[nombre]).toBeDefined();
  });
  it("SENALES_CATALOGO son las cinco señales, en este orden", () => {
    const l = (shared as Record<string, unknown>)["SENALES_CATALOGO"];
    if (l === undefined) throw new Error("no implementado: @contapp/shared no exporta SENALES_CATALOGO");
    expect([...(l as string[])]).toEqual(["DG", "DGNG", "DNG", "R-ISC", "R-ICB"]);
  });
});

describe("rucCatalogoSchema (D-3: solo RUC 20)", () => {
  it.each(["20123456789", "20000000000", "20999999999"])("acepta %s", (v) => {
    expect(ok("rucCatalogoSchema", v)).toBe(true);
  });
  it.each(["10123456789", "15123456789", "30123456789", "2012345678", "201234567890", "2012345678a", " 20123456789", "20123456789 ", "", null, undefined, 20123456789, "2O123456789"])(
    "rechaza %j",
    (v) => {
      expect(ok("rucCatalogoSchema", v)).toBe(false);
    },
  );
});

describe("crearProveedorGlobalSchema (D-3)", () => {
  it("acepta el cuerpo completo", () => {
    expect(datos("crearProveedorGlobalSchema", crear)).toEqual(crear);
  });
  it("razón social y nota son opcionales y aceptan null", () => {
    expect(ok("crearProveedorGlobalSchema", { ruc: RUC, emisorIsc: false, emisorIcbper: true })).toBe(true);
    expect(ok("crearProveedorGlobalSchema", { ...crear, razonSocial: null, nota: null })).toBe(true);
  });
  it("las marcas son obligatorias y booleanas", () => {
    expect(ok("crearProveedorGlobalSchema", { ruc: RUC })).toBe(false);
    expect(ok("crearProveedorGlobalSchema", { ruc: RUC, emisorIsc: true })).toBe(false);
    expect(ok("crearProveedorGlobalSchema", { ruc: RUC, emisorIcbper: true })).toBe(false);
    for (const v of ["true", 1, 0, null, "si"]) {
      expect(ok("crearProveedorGlobalSchema", { ...crear, emisorIsc: v })).toBe(false);
      expect(ok("crearProveedorGlobalSchema", { ...crear, emisorIcbper: v })).toBe(false);
    }
  });
  it.each(["10123456789", "2012345678", "abc", "", null, undefined])("rechaza el RUC %j", (ruc) => {
    expect(ok("crearProveedorGlobalSchema", { ...crear, ruc })).toBe(false);
  });
  it("razón social: 200 caracteres sí, 201 no", () => {
    expect(ok("crearProveedorGlobalSchema", { ...crear, razonSocial: "a".repeat(200) })).toBe(true);
    expect(ok("crearProveedorGlobalSchema", { ...crear, razonSocial: "a".repeat(201) })).toBe(false);
  });
  it.each(CONTROLES)("razón social rechaza el carácter de control %j", (c) => {
    expect(ok("crearProveedorGlobalSchema", { ...crear, razonSocial: `Andina${c}SAC` })).toBe(false);
  });
  it("nota: 500 caracteres sí, 501 no", () => {
    expect(ok("crearProveedorGlobalSchema", { ...crear, nota: "n".repeat(500) })).toBe(true);
    expect(ok("crearProveedorGlobalSchema", { ...crear, nota: "n".repeat(501) })).toBe(false);
  });
  it.each(CONTROLES)("nota rechaza el carácter de control %j", (c) => {
    expect(ok("crearProveedorGlobalSchema", { ...crear, nota: `a${c}b` })).toBe(false);
  });
  it("el texto con marcado viaja como texto (no se transforma)", () => {
    expect(datos("crearProveedorGlobalSchema", { ...crear, razonSocial: "<script>alert(1)</script>" }).razonSocial).toBe("<script>alert(1)</script>");
  });
  it.each([{ tenantId: UUID }, { activa: true }, { version: 1 }, { n: 3 }])("es estricto: rechaza la clave extra %j", (extra) => {
    expect(ok("crearProveedorGlobalSchema", { ...crear, ...extra })).toBe(false);
  });
});

describe("editarProveedorGlobalSchema (D-3: 409 por versión)", () => {
  it("acepta el cuerpo completo", () => {
    expect(datos("editarProveedorGlobalSchema", editar)).toEqual(editar);
  });
  it.each(["emisorIsc", "emisorIcbper", "activa", "version", "razonSocial", "nota"])("%s es obligatorio", (k) => {
    const { [k]: _omitida, ...resto } = editar as Record<string, unknown>;
    void _omitida;
    expect(ok("editarProveedorGlobalSchema", resto)).toBe(false);
  });
  it.each([1, 2, 2_147_483_647])("version %j válida", (version) => {
    expect(ok("editarProveedorGlobalSchema", { ...editar, version })).toBe(true);
  });
  it.each([0, -1, 1.5, "1", null, undefined, NaN, 2_147_483_648])("rechaza version %j", (version) => {
    expect(ok("editarProveedorGlobalSchema", { ...editar, version })).toBe(false);
  });
  it("activa debe ser booleano", () => {
    expect(ok("editarProveedorGlobalSchema", { ...editar, activa: false })).toBe(true);
    for (const v of ["true", 0, 1, null]) expect(ok("editarProveedorGlobalSchema", { ...editar, activa: v })).toBe(false);
  });
  it("razón social ≤ 200 y nota ≤ 500, sin caracteres de control", () => {
    expect(ok("editarProveedorGlobalSchema", { ...editar, razonSocial: "a".repeat(200), nota: "n".repeat(500) })).toBe(true);
    expect(ok("editarProveedorGlobalSchema", { ...editar, razonSocial: "a".repeat(201) })).toBe(false);
    expect(ok("editarProveedorGlobalSchema", { ...editar, nota: "n".repeat(501) })).toBe(false);
    for (const c of CONTROLES) {
      expect(ok("editarProveedorGlobalSchema", { ...editar, razonSocial: `a${c}b` })).toBe(false);
      expect(ok("editarProveedorGlobalSchema", { ...editar, nota: `a${c}b` })).toBe(false);
    }
  });
  it.each([{ ruc: RUC }, { tenantId: UUID }, { clienteId: UUID }])("es estricto: el RUC va en la ruta; rechaza %j", (extra) => {
    expect(ok("editarProveedorGlobalSchema", { ...editar, ...extra })).toBe(false);
  });
});

describe("busquedaCatalogoSchema", () => {
  it("acepta sin búsqueda y con búsqueda de hasta 200", () => {
    expect(ok("busquedaCatalogoSchema", {})).toBe(true);
    expect(ok("busquedaCatalogoSchema", { busqueda: "andina" })).toBe(true);
    expect(ok("busquedaCatalogoSchema", { busqueda: "a".repeat(200) })).toBe(true);
  });
  it.each(["a".repeat(201), 5, null, []])("rechaza busqueda %j", (busqueda) => {
    expect(ok("busquedaCatalogoSchema", { busqueda })).toBe(false);
  });
  it("es estricto", () => {
    expect(ok("busquedaCatalogoSchema", { busqueda: "x", tenantId: UUID })).toBe(false);
  });
});

describe("proveedorGlobalDtoSchema", () => {
  it("acepta el DTO completo", () => {
    expect(datos("proveedorGlobalDtoSchema", dto)).toEqual(dto);
  });
  it("razonSocial y nota pueden ser null", () => {
    expect(ok("proveedorGlobalDtoSchema", { ...dto, razonSocial: null, nota: null })).toBe(true);
  });
  it.each(["ruc", "razonSocial", "emisorIsc", "emisorIcbper", "nota", "activa", "version"])("%s es obligatorio", (k) => {
    const { [k]: _omitida, ...resto } = dto as Record<string, unknown>;
    void _omitida;
    expect(ok("proveedorGlobalDtoSchema", resto)).toBe(false);
  });
  it("rechaza RUC 10 y version < 1", () => {
    expect(ok("proveedorGlobalDtoSchema", { ...dto, ruc: "10123456789" })).toBe(false);
    expect(ok("proveedorGlobalDtoSchema", { ...dto, version: 0 })).toBe(false);
  });
  it.each([{ tenantId: UUID }, { actualizadaEn: "2026-11-29" }])("es estricto: rechaza %j", (extra) => {
    expect(ok("proveedorGlobalDtoSchema", { ...dto, ...extra })).toBe(false);
  });
});

describe("historialCatalogoDtoSchema", () => {
  it("acepta el DTO completo", () => {
    expect(ok("historialCatalogoDtoSchema", historial)).toBe(true);
  });
  it.each(["creado", "editado", "activado", "desactivado"])("acepta la acción %s", (accion) => {
    expect(ok("historialCatalogoDtoSchema", { ...historial, accion })).toBe(true);
  });
  it.each(["eliminado", "Creado", "", null, undefined])("rechaza la acción %j", (accion) => {
    expect(ok("historialCatalogoDtoSchema", { ...historial, accion })).toBe(false);
  });
  it("antes y despues pueden ser null (alta); usuarioId debe ser uuid", () => {
    expect(ok("historialCatalogoDtoSchema", { ...historial, accion: "creado", antes: null })).toBe(true);
    expect(ok("historialCatalogoDtoSchema", { ...historial, usuarioId: "no-uuid" })).toBe(false);
  });
  it("es estricto", () => {
    expect(ok("historialCatalogoDtoSchema", { ...historial, tenantId: UUID })).toBe(false);
  });
});

describe("senalCatalogoDtoSchema (k-anonimidad, D-4)", () => {
  it("acepta la celda mínima (n = 3)", () => {
    expect(datos("senalCatalogoDtoSchema", senal)).toEqual(senal);
  });
  it.each(["DG", "DGNG", "DNG", "R-ISC", "R-ICB"])("acepta la señal %s", (s) => {
    expect(ok("senalCatalogoDtoSchema", { ...senal, senal: s })).toBe(true);
  });
  it.each(["R-MIX", "dg", "ICBPER", "ISC", "", null, undefined])("rechaza la señal %j", (s) => {
    expect(ok("senalCatalogoDtoSchema", { ...senal, senal: s })).toBe(false);
  });
  it.each([3, 4, 200, 2_147_483_647])("acepta n = %j", (n) => {
    expect(ok("senalCatalogoDtoSchema", { ...senal, n })).toBe(true);
  });
  it.each([2, 1, 0, -3, 3.5, "3", null, undefined, NaN, Infinity])("rechaza n = %j (entero ≥ 3)", (n) => {
    expect(ok("senalCatalogoDtoSchema", { ...senal, n })).toBe(false);
  });
  it("el RUC debe ser de 20", () => {
    expect(ok("senalCatalogoDtoSchema", { ...senal, ruc: "10123456789" })).toBe(false);
  });
  it.each([{ tenantId: UUID }, { clienteId: UUID }, { fecha: "2026-11-29" }, { estudios: 3 }])("es estricto: nunca viaja %j", (extra) => {
    expect(ok("senalCatalogoDtoSchema", { ...senal, ...extra })).toBe(false);
  });
});
