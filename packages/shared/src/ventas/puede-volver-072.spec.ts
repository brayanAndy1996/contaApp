import { describe, expectTypeOf, it } from "vitest";
import type { VentaDto } from "./esquemas.js";

// Spec 072 (R-8, CA-12): «Volver al original» de una venta convertida o confirmada, que no queda `corregida`.
// El DTO es solo un tipo: lo comprueba `typecheck`.
describe("VentaDto · puedeVolverAlOriginal (072)", () => {
  it("es opcional y booleano; `corregida` sigue obligatorio", () => {
    expectTypeOf<VentaDto>().toHaveProperty("puedeVolverAlOriginal");
    expectTypeOf<VentaDto["puedeVolverAlOriginal"]>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<Omit<VentaDto, "puedeVolverAlOriginal">>().toMatchTypeOf<{ corregida: boolean }>();
  });
});
