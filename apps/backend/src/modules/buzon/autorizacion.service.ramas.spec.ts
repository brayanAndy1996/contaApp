// Spec 075 · ramas de AutorizacionBuzonService.fijar (cobertura de ramas ≥ 90 % del módulo; CA-2, CA-3).
import { BuzonRepoError } from "@contapp/db";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AccesoError } from "../acceso/errores.js";
import { BuzonError } from "./errores.js";

const h = vi.hoisted(() => ({
  fijar: vi.fn(),
  leer: vi.fn(),
  exigir: vi.fn(),
}));

vi.mock("@contapp/db", async (original) => ({
  ...(await original<typeof import("@contapp/db")>()),
  fijarLecturaCompleta: h.fijar,
  leerLecturaCompleta: h.leer,
}));
vi.mock("./apoyo.js", () => ({ exigirCliente: h.exigir }));
vi.mock("../clientes/contexto.js", () => ({ contextoDe: () => ({ tenantId: "t", userId: "u" }) }));

const { AutorizacionBuzonService } = await import("./autorizacion.service.js");

const CLIENTE = "0192AAAA-0000-7000-8000-0000000000B1";
const db = { withTenant: async (_ctx: unknown, fn: (tx: unknown) => Promise<unknown>) => fn({}) };
const servicio = new AutorizacionBuzonService(db as never);
const fijar = (cuerpo: unknown) => servicio.fijar({} as never, {} as never, CLIENTE, cuerpo);

beforeEach(() => {
  h.fijar.mockReset().mockResolvedValue(undefined);
  h.leer.mockReset().mockResolvedValue({ activa: true, activadaPor: "Dueña", activadaEn: new Date("2026-12-31T10:00:00Z") });
  h.exigir.mockReset().mockResolvedValue(undefined);
});

describe("AutorizacionBuzonService.fijar (075)", () => {
  it("activar sin confirmo → BuzonError confirmacion_requerida, sin tocar la BD", async () => {
    await expect(fijar({ activa: true })).rejects.toMatchObject({ codigo: "confirmacion_requerida" });
    await expect(fijar({ activa: true })).rejects.toBeInstanceOf(BuzonError);
    expect(h.fijar).not.toHaveBeenCalled();
  });

  it("cuerpo inválido por otro motivo → AccesoError solicitud_invalida", async () => {
    await expect(fijar({ activa: "si" })).rejects.toBeInstanceOf(AccesoError);
    await expect(fijar(null)).rejects.toMatchObject({ codigo: "solicitud_invalida" });
    expect(h.fijar).not.toHaveBeenCalled();
  });

  it("activar: exige cliente para escritura, fija y devuelve el DTO; el id va en minúsculas", async () => {
    const r = await fijar({ activa: true, confirmo: true });
    expect(h.exigir).toHaveBeenCalledWith({}, CLIENTE.toLowerCase(), {}, true);
    expect(h.fijar).toHaveBeenCalledWith({}, CLIENTE.toLowerCase(), true);
    expect(r).toMatchObject({ activa: true });
  });

  it("desactivar: exige cliente sin escritura (se permite en archivados)", async () => {
    h.leer.mockResolvedValue({ activa: false, activadaPor: null, activadaEn: null });
    const r = await fijar({ activa: false });
    expect(h.exigir).toHaveBeenCalledWith({}, CLIENTE.toLowerCase(), {}, false);
    expect(r).toMatchObject({ activa: false });
  });

  it("la lectura posterior no encuentra el cliente → no_encontrado", async () => {
    h.leer.mockResolvedValue(null);
    await expect(fijar({ activa: false })).rejects.toMatchObject({ codigo: "no_encontrado" });
  });

  it("BuzonRepoError P0002 (cliente ajeno o inexistente) → no_encontrado", async () => {
    h.fijar.mockRejectedValue(new BuzonRepoError("P0002"));
    await expect(fijar({ activa: false })).rejects.toBeInstanceOf(AccesoError);
  });

  it("otro BuzonRepoError o cualquier otro error sube tal cual", async () => {
    const otro = new BuzonRepoError("22023");
    h.fijar.mockRejectedValueOnce(otro);
    await expect(fijar({ activa: false })).rejects.toBe(otro);
    const err = new Error("bd caída");
    h.fijar.mockRejectedValueOnce(err);
    await expect(fijar({ activa: false })).rejects.toBe(err);
  });
});
