import { describe, expect, it } from "vitest";
import * as raiz from "../index.js";
import * as buzon from "./index.js";

// Spec 075 · T1 (rojo). Cuerpo de PUT /clientes/:clienteId/buzon/lectura-completa (spec 075 A-3, CA-3; plan 075, Contratos: HTTP).
// Contrato fijado por estas pruebas (packages/shared/src/buzon/autorizacion.ts, exportado por buzon/index.ts y src/index.ts):
//  - `lecturaCompletaSchema`: objeto estricto {activa: boolean, confirmo?: true}.
//  - `activa: true` sin `confirmo: true` es inválido.
interface Esquema {
  safeParse: (v: unknown) => { success: boolean; data?: unknown };
}
const esquema = () => (buzon as unknown as { lecturaCompletaSchema: Esquema }).lecturaCompletaSchema;
const ok = (v: unknown) => esquema().safeParse(v).success;

describe("lecturaCompletaSchema", () => {
  it("activar con confirmación es válido", () => {
    const r = esquema().safeParse({ activa: true, confirmo: true });
    expect(r.success).toBe(true);
    expect(r.data).toEqual({ activa: true, confirmo: true });
  });
  it("desactivar no exige confirmación", () => {
    const r = esquema().safeParse({ activa: false });
    expect(r.success).toBe(true);
    expect(r.data).toEqual({ activa: false });
  });
  it("desactivar con confirmo: true también se acepta", () => {
    expect(ok({ activa: false, confirmo: true })).toBe(true);
  });
  it("activar sin confirmo es inválido", () => {
    expect(ok({ activa: true })).toBe(false);
  });
  it.each([false, "true", 1, null, "si"])("activar con confirmo %j es inválido", (confirmo) => {
    expect(ok({ activa: true, confirmo })).toBe(false);
  });
  it.each(["true", "false", 1, 0, null])("activa %j no es booleano: inválido", (activa) => {
    expect(ok({ activa, confirmo: true })).toBe(false);
  });
  it.each<[unknown]>([[{}], [{ confirmo: true }], [null], [undefined], [[]], ["activa"], [true]])("rechaza el cuerpo %j", (cuerpo) => {
    expect(ok(cuerpo)).toBe(false);
  });
  it.each(["clienteId", "tenantId", "lecturaCompleta", "activadaPor", "activadaEn", "buzon_lectura_completa"])(
    "rechaza la clave extra %s",
    (clave) => {
      expect(ok({ activa: true, confirmo: true, [clave]: "x" })).toBe(false);
      expect(ok({ activa: false, [clave]: "x" })).toBe(false);
    },
  );
  it("se exporta desde el índice de shared", () => {
    expect(esquema()).toBeDefined();
    expect((raiz as unknown as { lecturaCompletaSchema: unknown }).lecturaCompletaSchema).toBe(esquema());
  });
});
