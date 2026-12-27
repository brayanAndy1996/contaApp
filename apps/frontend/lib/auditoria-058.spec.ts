import { ACCIONES_VERSION } from "@contapp/shared";
import { describe, expect, it } from "vitest";
import { textoDetalle } from "./auditoria";

// Spec 058b y 072: toda operación de compras tiene nombre en la auditoría. La lista sale de `ACCIONES_VERSION` (shared):
// una acción nueva sin nombre hace fallar la prueba. Fuera quedan las versiones que no son una operación de usuario:
// `original` (la descarga) e `historial` (se audita como `compra.historial`).
const SIN_OPERACION: readonly string[] = ["original", "historial"];
const OPERACIONES = ACCIONES_VERSION.filter((a) => !SIN_OPERACION.includes(a));
const detalle = (tipo: string) => textoDetalle({ accion: "compra.operacion", datos: { tipo } });

describe("textoDetalle · operaciones de compras", () => {
  it.each(OPERACIONES)("%s tiene nombre propio", (tipo) => {
    expect(detalle(tipo)).not.toBe("Operación: Otra operación");
  });

  it("corregir y las dos de soles se leen como su botón", () => {
    expect(detalle("corregir")).toBe("Operación: Corregir fecha o tipo de cambio");
    expect(detalle("convertir_soles")).toBe("Operación: Convertir a soles");
    expect(detalle("confirmar_soles")).toBe("Operación: Ya están en soles");
  });
});
