import { describe, expect, it } from "vitest";
import * as shared from "../index.js";

// Spec 032 · T9b (rojo), U-3 (usuario 2026-12-08): reabrir un periodo `enviado` (SUNAT ya tiene esa versión) pide una confirmación explícita.
// `reabrirPeriodoSchema` suma `confirmarEnviado: true` OPCIONAL (solo el literal `true`; `false`, texto o número se rechazan) y conserva
// `estadoVisto` (DU-23). Sin el campo el cuerpo de hoy sigue valiendo. Que reabrir desde `enviado` sin él sea 409 `requiere_confirmacion_enviado`
// es del backend (T11), no del esquema. SUPUESTO a confirmar en T9: `estadoVisto` admite también `enviado` (el estado que vio quien reabre).
interface Esquema {
  safeParse: (v: unknown) => { success: boolean; data?: unknown };
}
const esquema = (): Esquema => {
  const s = (shared as Record<string, unknown>).reabrirPeriodoSchema as Esquema | undefined;
  if (s === undefined) throw new Error("no implementado: @contapp/shared no exporta reabrirPeriodoSchema");
  return s;
};

describe("U-3 · reabrirPeriodoSchema con confirmarEnviado", () => {
  it.each(["revisado", "generado"])("acepta { estadoVisto: %s, confirmarEnviado: true } y conserva ambos", (estadoVisto) => {
    const r = esquema().safeParse({ estadoVisto, confirmarEnviado: true });
    expect(r.success).toBe(true);
    expect(r.data).toEqual({ estadoVisto, confirmarEnviado: true });
  });

  it("confirmarEnviado es opcional: el cuerpo de DU-23 ({ estadoVisto }) sigue valiendo y no inventa el campo", () => {
    const r = esquema().safeParse({ estadoVisto: "generado" });
    expect(r.success).toBe(true);
    expect(r.data).toEqual({ estadoVisto: "generado" });
    expect(Object.prototype.hasOwnProperty.call(r.data as object, "confirmarEnviado")).toBe(false);
  });

  it.each([[false], ["true"], ["si"], [1], [0], [null], [{}], [[]]])("rechaza confirmarEnviado = %j (solo el literal true)", (v) => {
    expect(esquema().safeParse({ estadoVisto: "generado", confirmarEnviado: v }).success).toBe(false);
  });

  it("confirmarEnviado solo no basta: sigue exigiendo estadoVisto y sigue rechazando `abierto`", () => {
    expect(esquema().safeParse({ confirmarEnviado: true }).success).toBe(false);
    expect(esquema().safeParse({ estadoVisto: "abierto", confirmarEnviado: true }).success).toBe(false);
  });

  it("las claves desconocidas siguen sin viajar a los datos (tenantId, usuarioId)", () => {
    const r = esquema().safeParse({ estadoVisto: "generado", confirmarEnviado: true, tenantId: "x", usuarioId: "y" });
    expect(r.success).toBe(true);
    expect(r.data).toEqual({ estadoVisto: "generado", confirmarEnviado: true });
  });

  it("SUPUESTO: quien reabre desde `enviado` lleva estadoVisto `enviado` (DU-23) junto con confirmarEnviado", () => {
    const r = esquema().safeParse({ estadoVisto: "enviado", confirmarEnviado: true });
    expect(r.success).toBe(true);
    expect(r.data).toEqual({ estadoVisto: "enviado", confirmarEnviado: true });
  });
});
