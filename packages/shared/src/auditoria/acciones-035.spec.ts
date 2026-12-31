import { describe, expect, it } from "vitest";
import { ACCIONES_AUDITORIA, accionAuditoriaSchema } from "./acciones.js";

// Spec 035 · T1 (rojo). Acciones de auditoría del cruce de ventas con SOL (spec 035 D-9; plan 035, Contratos: BD; CA-4, CA-8).
// Contrato fijado por estas pruebas (packages/shared/src/auditoria/acciones.ts): ACCIONES_AUDITORIA suma estas 2 (64 + 2 = 66), con forma
// entidad.hecho: `ventas.cruce_solicitado` (actor usuario: la registra el backend al encolar) y `ventas.cruce_ejecutado` (actor trabajo: la
// registra la función `venta_cruce_registrar`, solo con conteos).
const NUEVAS = ["ventas.cruce_solicitado", "ventas.cruce_ejecutado"];

describe("acciones de auditoría de 035", () => {
  it.each(NUEVAS)("ACCIONES_AUDITORIA incluye %s", (a) => {
    expect(ACCIONES_AUDITORIA as readonly string[]).toContain(a);
  });
  it.each(NUEVAS)("accionAuditoriaSchema acepta %s", (a) => {
    expect(accionAuditoriaSchema.safeParse(a).success).toBe(true);
  });
  it("suma exactamente dos acciones con prefijo ventas.", () => {
    expect(ACCIONES_AUDITORIA.filter((a) => a.startsWith("ventas.")).sort()).toEqual([...NUEVAS].sort());
  });
  it("el catálogo queda en 66, sin repetidos y todas con forma entidad.hecho", () => {
    expect(ACCIONES_AUDITORIA).toHaveLength(83); // 075: + 2 acciones buzon.lectura_*; 044: + compras.propuesta_importada; 032: + 9 (8 envio.* y plataforma.escritura_cambiada); 059b: + venta.corregida
    expect(new Set(ACCIONES_AUDITORIA).size).toBe(ACCIONES_AUDITORIA.length);
    for (const a of ACCIONES_AUDITORIA) expect(a).toMatch(/^[a-z]+\.[a-z_]+$/);
  });
  it.each([
    "ventas.cruce",
    "ventas.",
    "ventas.cruce_borrado",
    "ventas.cruce_solicitada",
    "Ventas.cruce_solicitado",
    "ventas.cruce_ejecutado ",
    "venta.cruce_solicitado",
    "ventas.cruce_agregado",
  ])("accionAuditoriaSchema rechaza %j", (a) => {
    expect(accionAuditoriaSchema.safeParse(a).success).toBe(false);
  });
  it("las acciones previas siguen: sesion.ingreso, venta.agregada, prorrata.usada_guardada, rol.creado y sunat.envio", () => {
    for (const a of ["sesion.ingreso", "venta.agregada", "prorrata.usada_guardada", "rol.creado", "sunat.envio"]) {
      expect(ACCIONES_AUDITORIA as readonly string[]).toContain(a);
    }
  });
});
