import { describe, expect, it } from "vitest";
import { ACCIONES_AUDITORIA, accionAuditoriaSchema } from "./acciones.js";

// Spec 037 · T1 (rojo). Acciones de auditoría de la eliminación de clientes (plan 037, Contratos: Shared; CA-1, CA-2, CA-7).
// Contrato fijado por estas pruebas (packages/shared/src/auditoria/acciones.ts): ACCIONES_AUDITORIA suma estas 2 (68 + 2 = 70), con forma
// entidad.hecho: `cliente.eliminacion_solicitada` y `cliente.eliminacion_cancelada` (`datos = {purgaEn}`). `cliente.eliminado` ya existe (R1).
const NUEVAS = ["cliente.eliminacion_solicitada", "cliente.eliminacion_cancelada"];
const PREVIAS_CLIENTE = ["cliente.creado", "cliente.editado", "cliente.archivado", "cliente.reactivado", "cliente.eliminado"];

describe("acciones de auditoría de 037", () => {
  it.each(NUEVAS)("ACCIONES_AUDITORIA incluye %s", (a) => {
    expect(ACCIONES_AUDITORIA as readonly string[]).toContain(a);
  });
  it.each(NUEVAS)("accionAuditoriaSchema acepta %s", (a) => {
    expect(accionAuditoriaSchema.safeParse(a).success).toBe(true);
  });
  it("las acciones cliente.* son las 5 previas más estas 2", () => {
    expect(ACCIONES_AUDITORIA.filter((a) => a.startsWith("cliente.")).sort()).toEqual([...PREVIAS_CLIENTE, ...NUEVAS].sort());
  });
  it("el catálogo queda en 70, sin repetidos y todas con forma entidad.hecho", () => {
    expect(ACCIONES_AUDITORIA).toHaveLength(83); // 075: + 2 acciones buzon.lectura_*; 044: + compras.propuesta_importada; 032: + 9 (8 envio.* y plataforma.escritura_cambiada); 059b: + venta.corregida
    expect(new Set(ACCIONES_AUDITORIA).size).toBe(ACCIONES_AUDITORIA.length);
    for (const a of ACCIONES_AUDITORIA) expect(a).toMatch(/^[a-z]+\.[a-z_]+$/);
  });
  it.each([
    "cliente.eliminacion",
    "cliente.eliminacion_",
    "cliente.eliminacion_purgada",
    "cliente.eliminacion_solicitado",
    "cliente.eliminacion_cancelado",
    "Cliente.eliminacion_solicitada",
    "cliente.eliminacion_solicitada ",
    "clientes.eliminacion_solicitada",
    "cliente.purgado",
  ])("accionAuditoriaSchema rechaza %j", (a) => {
    expect(accionAuditoriaSchema.safeParse(a).success).toBe(false);
  });
  it("las acciones previas siguen: cliente.eliminado, cliente.archivado, ventas.cruce_solicitado, plataforma.plan_editado y rol.creado", () => {
    for (const a of ["cliente.eliminado", "cliente.archivado", "ventas.cruce_solicitado", "plataforma.plan_editado", "rol.creado"]) {
      expect(ACCIONES_AUDITORIA as readonly string[]).toContain(a);
    }
  });
});
