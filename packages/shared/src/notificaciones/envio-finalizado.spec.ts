import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { notificacionSchema, TIPOS_NOTIFICACION } from "./esquemas.js";

// Spec 032 · T10b (plan D-23, CA-10). Notificación `envio_finalizado` al creador del envío cuando llega a un estado final:
// params ESTRICTOS {operacion, libro, periodo, estado final}; ningún RUC, ticket, SHA-256 ni texto de SUNAT.
const aviso = (params: Record<string, unknown>) => ({
  id: randomUUID(),
  tipo: "envio_finalizado",
  creadaEn: "2026-12-08T08:00:00.000Z",
  leidaEn: null,
  cliente: { id: randomUUID(), razonSocial: "SAN JUAN SAC" },
  trabajoId: null,
  params,
});
const BASE = { operacion: "reemplazar", libro: "compras", periodo: "202610", estado: "sin_errores" };
const ok = (v: unknown) => notificacionSchema.safeParse(v).success;

describe("notificacionSchema: envio_finalizado", () => {
  it("TIPOS_NOTIFICACION lo incluye y conserva los previos; acepta los cinco finales", () => {
    for (const t of ["envio_finalizado", "cliente_eliminacion", "trabajo_terminado"]) expect(TIPOS_NOTIFICACION as readonly string[]).toContain(t);
    for (const estado of ["con_errores", "sin_errores", "rechazado", "cancelado", "requiere_no_domiciliados"])
      expect(ok(aviso({ ...BASE, estado })), estado).toBe(true);
  });

  it("rechaza un estado no final, un periodo mal formado o cualquier clave extra (ruc, ticket)", () => {
    expect(ok(aviso({ ...BASE, estado: "en_proceso" }))).toBe(false);
    expect(ok(aviso({ ...BASE, periodo: "202613" }))).toBe(false);
    expect(ok(aviso({ ...BASE, ruc: "20123456789" }))).toBe(false);
    expect(ok(aviso({ ...BASE, numTicket: "20261000012345" }))).toBe(false);
  });
});
