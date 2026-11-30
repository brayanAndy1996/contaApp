// Spec 037 (T19a): cobertura de `EliminacionService` (traducción de errores de la BD y cancelar sobre cliente inexistente).
// Unitarias con la BD simulada (los efectos reales ya están en `eliminacion.int.spec.ts`): aquí se fija el código y el estado HTTP
// de cada excepción y que nunca se filtra el SQLSTATE ni el RUC escrito.
import "reflect-metadata";
import { HttpStatus } from "@nestjs/common";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@contapp/db", async (original) => ({
  ...(await original<typeof import("@contapp/db")>()),
  solicitarEliminacion: vi.fn(),
  cancelarEliminacion: vi.fn(),
  leerClienteDto: vi.fn(),
}));

import { AccesoRepoError, cancelarEliminacion, EliminacionError, leerClienteDto, solicitarEliminacion } from "@contapp/db";
import { AccesoError } from "../acceso/errores.js";
import type { SesionResuelta } from "../auth/auth.service.js";
import { EliminacionService } from "./eliminacion.service.js";
import { EliminacionHttpError } from "./errores-eliminacion.js";

const TENANT = "0190a000-0000-7000-8000-0000000000a1";
const ACTOR = "0190a000-0000-7000-8000-0000000000b1";
const CLIENTE = "0190a000-0000-7000-8000-0000000000c1";
const RUC = "20123456786";
const TX = { tx: true };
const sesion = { tenantActivo: TENANT, usuarioId: ACTOR } as SesionResuelta;

function armar() {
  const withTenant = vi.fn((_ctx: unknown, fn: (tx: unknown) => unknown) => Promise.resolve(fn(TX)));
  return { withTenant, servicio: new EliminacionService({ withTenant } as never) };
}

/** Captura el rechazo de una promesa (falla la prueba si no rechaza). */
async function rechazo(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error("se esperaba un rechazo y la promesa se resolvió");
}

beforeEach(() => {
  vi.mocked(solicitarEliminacion).mockReset();
  vi.mocked(cancelarEliminacion).mockReset();
  vi.mocked(leerClienteDto).mockReset();
});

describe("EliminacionService.solicitar · traducción de errores de la BD", () => {
  it("42501 (no es Dueño activo) -> 403 permiso_denegado, sin SQLSTATE ni RUC", async () => {
    vi.mocked(solicitarEliminacion).mockRejectedValue(new AccesoRepoError("42501"));
    const { servicio, withTenant } = armar();
    const e = await rechazo(servicio.solicitar(sesion, CLIENTE, { ruc: RUC }));
    expect(e).toBeInstanceOf(AccesoError);
    expect((e as AccesoError).codigo).toBe("permiso_denegado");
    expect((e as AccesoError).getStatus()).toBe(HttpStatus.FORBIDDEN);
    expect((e as AccesoError).getResponse()).toEqual({ codigo: "permiso_denegado" });
    expect(JSON.stringify((e as AccesoError).getResponse())).not.toMatch(/42501|20123456786/);
    expect(withTenant).toHaveBeenCalledWith({ tenantId: TENANT, userId: ACTOR }, expect.any(Function));
    expect(solicitarEliminacion).toHaveBeenCalledWith(TX, CLIENTE, RUC);
  });

  it("P0002 (cliente ajeno o inexistente) -> 404 no_encontrado", async () => {
    vi.mocked(solicitarEliminacion).mockRejectedValue(new AccesoRepoError("P0002"));
    const e = await rechazo(armar().servicio.solicitar(sesion, CLIENTE, { ruc: RUC }));
    expect(e).toBeInstanceOf(AccesoError);
    expect((e as AccesoError).codigo).toBe("no_encontrado");
    expect((e as AccesoError).getStatus()).toBe(HttpStatus.NOT_FOUND);
    expect((e as AccesoError).getResponse()).toEqual({ codigo: "no_encontrado" });
  });

  it.each([
    ["cliente_no_archivado", HttpStatus.CONFLICT],
    ["ruc_no_coincide", HttpStatus.UNPROCESSABLE_ENTITY],
  ] as const)("EliminacionError %s -> EliminacionHttpError %i con solo el código", async (motivo, estado) => {
    vi.mocked(solicitarEliminacion).mockRejectedValue(new EliminacionError(motivo));
    const e = await rechazo(armar().servicio.solicitar(sesion, CLIENTE, { ruc: RUC }));
    expect(e).toBeInstanceOf(EliminacionHttpError);
    expect((e as EliminacionHttpError).codigo).toBe(motivo);
    expect((e as EliminacionHttpError).getStatus()).toBe(estado);
    expect((e as EliminacionHttpError).getResponse()).toEqual({ codigo: motivo });
  });

  it("otro SQLSTATE de acceso (p. ej. 23505) sube tal cual para el filtro global (500 genérico)", async () => {
    const original = new AccesoRepoError("23505");
    vi.mocked(solicitarEliminacion).mockRejectedValue(original);
    expect(await rechazo(armar().servicio.solicitar(sesion, CLIENTE, { ruc: RUC }))).toBe(original);
  });

  it("un error que no es de acceso ni de eliminación sube sin traducir", async () => {
    const original = new Error("boom");
    vi.mocked(solicitarEliminacion).mockRejectedValue(original);
    expect(await rechazo(armar().servicio.solicitar(sesion, CLIENTE, { ruc: RUC }))).toBe(original);
  });

  it("cuerpo inválido -> 400 solicitud_invalida sin tocar la BD", async () => {
    const { servicio, withTenant } = armar();
    for (const cuerpo of [undefined, {}, { ruc: "123" }, { ruc: 20123456786 }]) {
      const e = await rechazo(servicio.solicitar(sesion, CLIENTE, cuerpo));
      expect(e).toBeInstanceOf(AccesoError);
      expect((e as AccesoError).codigo).toBe("solicitud_invalida");
      expect((e as AccesoError).getStatus()).toBe(HttpStatus.BAD_REQUEST);
    }
    expect(withTenant).not.toHaveBeenCalled();
  });

  it("camino feliz: devuelve las fechas de la BD", async () => {
    const fechas = { solicitadaEn: "2026-11-30T10:00:00.000Z", purgaEn: "2026-12-07T10:00:00.000Z" };
    vi.mocked(solicitarEliminacion).mockResolvedValue(fechas as never);
    expect(await armar().servicio.solicitar(sesion, CLIENTE, { ruc: RUC })).toEqual(fechas);
  });
});

describe("EliminacionService.cancelar · cliente inexistente y errores de la BD", () => {
  it("leerClienteDto -> null (cliente inexistente o ajeno) -> 404 no_encontrado", async () => {
    vi.mocked(cancelarEliminacion).mockResolvedValue(undefined as never);
    vi.mocked(leerClienteDto).mockResolvedValue(null);
    const e = await rechazo(armar().servicio.cancelar(sesion, CLIENTE));
    expect(e).toBeInstanceOf(AccesoError);
    expect((e as AccesoError).codigo).toBe("no_encontrado");
    expect((e as AccesoError).getStatus()).toBe(HttpStatus.NOT_FOUND);
    expect((e as AccesoError).getResponse()).toEqual({ codigo: "no_encontrado" });
    expect(cancelarEliminacion).toHaveBeenCalledWith(TX, CLIENTE);
    expect(leerClienteDto).toHaveBeenCalledWith(TX, CLIENTE);
  });

  it("42501 al cancelar -> 403 permiso_denegado y no se lee el cliente", async () => {
    vi.mocked(cancelarEliminacion).mockRejectedValue(new AccesoRepoError("42501"));
    const e = await rechazo(armar().servicio.cancelar(sesion, CLIENTE));
    expect(e).toBeInstanceOf(AccesoError);
    expect((e as AccesoError).codigo).toBe("permiso_denegado");
    expect((e as AccesoError).getStatus()).toBe(HttpStatus.FORBIDDEN);
    expect(leerClienteDto).not.toHaveBeenCalled();
  });

  it("P0002 al cancelar -> 404 no_encontrado", async () => {
    vi.mocked(cancelarEliminacion).mockRejectedValue(new AccesoRepoError("P0002"));
    const e = await rechazo(armar().servicio.cancelar(sesion, CLIENTE));
    expect(e).toBeInstanceOf(AccesoError);
    expect((e as AccesoError).codigo).toBe("no_encontrado");
    expect((e as AccesoError).getStatus()).toBe(HttpStatus.NOT_FOUND);
  });

  it.each([
    ["eliminacion_inexistente", HttpStatus.CONFLICT],
    ["eliminacion_vencida", HttpStatus.CONFLICT],
  ] as const)("EliminacionError %s -> EliminacionHttpError 409", async (motivo, estado) => {
    vi.mocked(cancelarEliminacion).mockRejectedValue(new EliminacionError(motivo));
    const e = await rechazo(armar().servicio.cancelar(sesion, CLIENTE));
    expect(e).toBeInstanceOf(EliminacionHttpError);
    expect((e as EliminacionHttpError).codigo).toBe(motivo);
    expect((e as EliminacionHttpError).getStatus()).toBe(estado);
  });

  it("error desconocido sube sin traducir", async () => {
    const original = new Error("boom");
    vi.mocked(cancelarEliminacion).mockRejectedValue(original);
    expect(await rechazo(armar().servicio.cancelar(sesion, CLIENTE))).toBe(original);
  });

  it("camino feliz: devuelve el ClienteDto archivado", async () => {
    const dto = { id: CLIENTE, archivado: true };
    vi.mocked(cancelarEliminacion).mockResolvedValue(undefined as never);
    vi.mocked(leerClienteDto).mockResolvedValue(dto as never);
    expect(await armar().servicio.cancelar(sesion, CLIENTE)).toBe(dto);
  });

  it("sesión sin estudio activo -> 403 estudio_requerido sin tocar la BD", async () => {
    const { servicio, withTenant } = armar();
    const sinEstudio = { tenantActivo: null, usuarioId: ACTOR } as unknown as SesionResuelta;
    const e = await rechazo(servicio.cancelar(sinEstudio, CLIENTE));
    // contextoDe se evalúa al invocar withTenant, dentro del try: debe traducirse igual que un AccesoError propio.
    expect(e).toBeInstanceOf(AccesoError);
    expect((e as AccesoError).codigo).toBe("estudio_requerido");
    expect(withTenant).not.toHaveBeenCalled();
  });
});
