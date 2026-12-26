// Spec 058a (T12): el servicio de totales solo traduce el desborde de la suma a 422. Cualquier otro fallo se propaga tal cual;
// el resto del servicio se prueba por HTTP en `totales.int.spec.ts`.
import { describe, expect, it, vi } from "vitest";

const fallo = new Error("conexión perdida");

vi.mock("@contapp/db", async (original) => ({
  ...(await original<typeof import("@contapp/db")>()),
  idsDelFiltro: vi.fn(async () => ["0198f2a0-7b1c-7d2e-8f3a-123456789abc"]),
  leerLoteParaResumen: vi.fn(async () => {
    throw fallo;
  }),
}));
vi.mock("./apoyo.js", async (original) => ({
  ...(await original<typeof import("./apoyo.js")>()),
  exigirCliente: vi.fn(async () => undefined),
}));

const { TotalesComprasService } = await import("./totales.service.js");

describe("TotalesComprasService", () => {
  const db = { withTenant: async (_ctx: unknown, fn: (tx: unknown) => Promise<unknown>) => fn({}) };
  const sesion = { tenantActivo: "estudio", usuarioId: "usuario" };
  const totales = (query: unknown) =>
    new TotalesComprasService(db as never).totales(sesion as never, { tipo: "global" }, "cliente", "202610", query);

  it("un fallo que no es de rango no se disfraza de «resumen_fuera_de_rango»", async () => {
    await expect(totales({ vista: "con_igv" })).rejects.toBe(fallo);
  });
});
