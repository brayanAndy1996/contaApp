import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { notificacionSchema, paginaNotificacionesSchema, TIPOS_NOTIFICACION } from "./esquemas.js";

// Spec 037 · T1 (rojo). Notificación `cliente_eliminacion` (plan 037, Contratos: Shared; D-7; CA-7, CA-9, CA-12).
// Contrato fijado por estas pruebas (packages/shared/src/notificaciones/esquemas.ts):
//  - TIPOS_NOTIFICACION incluye `cliente_eliminacion` (los cuatro previos siguen).
//  - notificacionSchema acepta tipo `cliente_eliminacion` con params ESTRICTOS {fase: "solicitada"|"cancelada"|"completada", purgaEn?: ISO}.
//    Cualquier otra clave (ruc, razonSocial, clienteId, usuario…) se rechaza: en `params` solo viajan códigos y la fecha.
//  - La de `completada` va sin cliente (`cliente: null`) y sin RUC ni razón social en ninguna parte; el esquema acepta `cliente: null`.
//  - Los params de los otros tipos no valen para este y viceversa.
const fase = (params: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  tipo: "cliente_eliminacion",
  creadaEn: "2026-11-29T08:00:00.000Z",
  leidaEn: null,
  cliente: { id: randomUUID(), razonSocial: "SAN JUAN SAC" },
  trabajoId: null,
  params,
  ...extra,
});
const ok = (v: unknown) => notificacionSchema.safeParse(v).success;

describe("notificacionSchema: cliente_eliminacion", () => {
  it("TIPOS_NOTIFICACION incluye cliente_eliminacion y conserva los previos", () => {
    for (const t of ["cliente_eliminacion", "buzon_critico", "credencial_invalida", "trabajo_terminado", "plan_limite"]) {
      expect(TIPOS_NOTIFICACION as readonly string[]).toContain(t);
    }
  });

  it.each(["solicitada", "cancelada"])("acepta la fase %s con purgaEn y devuelve los mismos datos", (f) => {
    const n = fase({ fase: f, purgaEn: "2026-12-06T08:00:00.000Z" });
    const r = notificacionSchema.safeParse(n);
    expect(r.success).toBe(true);
    expect(r.data).toEqual(n);
  });

  it("acepta la fase completada sin cliente, sin trabajo y sin purgaEn", () => {
    const n = fase({ fase: "completada" }, { cliente: null });
    const r = notificacionSchema.safeParse(n);
    expect(r.success).toBe(true);
    expect(r.data).toEqual(n);
  });

  it("acepta purgaEn opcional también en las demás fases", () => {
    expect(ok(fase({ fase: "solicitada" }))).toBe(true);
    expect(ok(fase({ fase: "cancelada" }))).toBe(true);
  });

  it.each(["Solicitada", "completa", "purgada", "vencida", "", null, 1, undefined, "solicitada "])("rechaza la fase %j", (f) => {
    expect(ok(fase({ fase: f }))).toBe(false);
  });

  it("rechaza params sin fase", () => {
    expect(ok(fase({}))).toBe(false);
    expect(ok(fase({ purgaEn: "2026-12-06T08:00:00.000Z" }))).toBe(false);
  });

  it.each(["2026-12-06", "ayer", "", null, 5, "2026-13-40T00:00:00Z"])("rechaza purgaEn %j", (purgaEn) => {
    expect(ok(fase({ fase: "solicitada", purgaEn }))).toBe(false);
  });

  it.each([
    ["ruc", "20100070970"],
    ["razonSocial", "SAN JUAN SAC"],
    ["clienteId", randomUUID()],
    ["usuarioId", randomUUID()],
    ["usuarioSol", "CANARIO"],
    ["claveSol", "CANARIO"],
    ["conteos", { auditoria: 3 }],
  ])("rechaza un params con la clave extra %s (solo códigos y fecha)", (clave, valor) => {
    expect(ok(fase({ fase: "solicitada", purgaEn: "2026-12-06T08:00:00.000Z", [clave]: valor }))).toBe(false);
    expect(ok(fase({ fase: "completada", [clave]: valor }, { cliente: null }))).toBe(false);
  });

  it("params de otro tipo no valen como cliente_eliminacion", () => {
    expect(ok(fase({ credencial: "sol" }))).toBe(false);
    expect(ok(fase({ categoria: "coactiva", mensajeId: randomUUID() }))).toBe(false);
    expect(ok(fase({ recurso: "rucs", umbral: 90, usado: 9, limite: 10 }))).toBe(false);
  });

  it("params de cliente_eliminacion no valen para los otros tipos", () => {
    const params = { fase: "solicitada", purgaEn: "2026-12-06T08:00:00.000Z" };
    for (const tipo of ["credencial_invalida", "trabajo_terminado", "plan_limite", "buzon_critico"]) expect(ok(fase(params, { tipo }))).toBe(false);
  });

  it("params no puede ser null, texto ni lista", () => {
    for (const p of [null, "solicitada", [], undefined]) expect(ok({ ...fase({ fase: "solicitada" }), params: p })).toBe(false);
  });

  it("rechaza tipos vecinos", () => {
    for (const tipo of ["cliente_eliminado", "cliente_eliminacion ", "CLIENTE_ELIMINACION", "eliminacion"]) {
      expect(ok({ ...fase({ fase: "solicitada" }), tipo })).toBe(false);
    }
  });

  it("una página puede mezclar cliente_eliminacion con los otros tipos", () => {
    const otra = {
      id: randomUUID(),
      tipo: "credencial_invalida",
      creadaEn: "2026-11-29T07:00:00.000Z",
      leidaEn: null,
      cliente: null,
      trabajoId: null,
      params: { credencial: "sol" },
    };
    const pagina = { items: [fase({ fase: "solicitada" }), fase({ fase: "completada" }, { cliente: null }), otra], siguiente: null };
    expect(paginaNotificacionesSchema.safeParse(pagina).success).toBe(true);
  });
});
