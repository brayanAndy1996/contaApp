import { describe, expect, it } from "vitest";
import * as clientes from "./index.js";

// Spec 037 · T1 (rojo). Esquema de la solicitud de eliminación (plan 037, Contratos: Shared; API; CA-1; D-1).
// Contrato fijado por estas pruebas (packages/shared/src/clientes/eliminacion.ts, reexportado por clientes/index.ts):
//  - solicitarEliminacionSchema = z.object({ ruc: /^\d{11}$/ }).strict(): el cuerpo de `POST /clientes/:clienteId/eliminacion`.
//    Solo valida la forma (11 dígitos); que el RUC coincida con el del cliente lo decide la BD (422 `ruc_no_coincide`), por eso no hay dígito
//    verificador aquí. Una clave extra (tenantId, clienteId, razonSocial…) se rechaza: nunca cambia el alcance.
//  - EliminacionClienteDto = {solicitadaEn, purgaEn} (ISO) y `ClienteDto.eliminacion?` son solo tipos (sin prueba en tiempo de ejecución).
const esquema = () => (clientes as Record<string, unknown>).solicitarEliminacionSchema as
  | { safeParse: (v: unknown) => { success: boolean; data?: unknown } }
  | undefined;
const ok = (v: unknown): boolean => {
  const e = esquema();
  if (e === undefined) throw new Error("solicitarEliminacionSchema no está exportado por clientes/index.ts");
  return e.safeParse(v).success;
};

describe("solicitarEliminacionSchema", () => {
  it("está exportado por el índice de clientes", () => {
    expect(esquema()).toBeDefined();
  });

  it("acepta {ruc} de 11 dígitos y devuelve los mismos datos", () => {
    const e = esquema();
    expect(e).toBeDefined();
    const r = e!.safeParse({ ruc: "20100070970" });
    expect(r.success).toBe(true);
    expect(r.data).toEqual({ ruc: "20100070970" });
  });

  it("solo valida la forma: no exige dígito verificador", () => {
    expect(ok({ ruc: "00000000000" })).toBe(true);
    expect(ok({ ruc: "20100070971" })).toBe(true);
  });

  it.each([
    ["vacío", ""],
    ["10 dígitos", "2010007097"],
    ["12 dígitos", "201000709701"],
    ["letras", "2010007097A"],
    ["con espacio al inicio", " 20100070970"],
    ["con espacio al final", "20100070970 "],
    ["con salto de línea al final", "20100070970\n"],
    ["con guion", "2010007-0970"],
    ["dígitos árabes", "٢٠١٠٠٠٧٠٩٧٠"],
    ["dígitos de ancho completo", "２０１００٠７０９７０"],
    ["número en vez de texto", 20100070970],
    ["null", null],
    ["lista", ["20100070970"]],
  ])("rechaza un ruc %s", (_c, ruc) => {
    expect(ok({ ruc })).toBe(false);
  });

  it("rechaza el cuerpo sin ruc, vacío o que no es objeto", () => {
    for (const cuerpo of [{}, null, undefined, "20100070970", 20100070970, [], [{ ruc: "20100070970" }]]) expect(ok(cuerpo)).toBe(false);
  });

  it.each([
    ["tenantId", "00000000-0000-4000-8000-000000000001"],
    ["clienteId", "00000000-0000-4000-8000-000000000002"],
    ["razonSocial", "SAN JUAN SAC"],
    ["confirmar", true],
    ["purgaEn", "2026-12-06T00:00:00.000Z"],
    ["usuarioId", "00000000-0000-4000-8000-000000000003"],
    ["constructor", 1],
  ])("rechaza la clave extra %s (estricto)", (clave, valor) => {
    expect(ok({ ruc: "20100070970", [clave]: valor })).toBe(false);
  });
});
