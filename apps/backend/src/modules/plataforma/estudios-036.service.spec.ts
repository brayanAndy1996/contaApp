// Spec 036 (T4, CA-2, CA-3, CA-6): el servicio arma EstudioPlataformaDto; el límite de RUCs lo calcula el backend con
// `limiteEfectivoRucs` (los contratados por encima del tope del plan no suman) y no hay precios ni datos de clientes.
import { describe, expect, it, vi } from "vitest";
import type { EstudioPlataforma } from "@contapp/db";
import { PlataformaService } from "./plataforma.service.js";
import { hashToken } from "../auth/sesion/token.js";

const sesion = { token: "t".repeat(43) } as never;
const base: EstudioPlataforma = {
  id: "e1", nombre: "E", plan: { codigo: "pro", nombre: "Pro" }, estado: "activa", rucsUsados: 3, maxRucs: 10,
  maxRucsExtra: 2, rucsExtraContratados: 5, usuariosActivos: 2, maxUsuarios: 4,
  ultimoUso: new Date("2026-11-20T10:00:00.000Z"), pruebaVenceEn: null, escrituraSire: false,
};

function armar(filas: EstudioPlataforma[]) {
  const repo = { plataformaYo: vi.fn(async () => "admin"), estudiosListar: vi.fn(async () => filas) };
  const db = { withAuth: vi.fn(async (fn: (a: unknown) => unknown) => fn(repo)) };
  return { servicio: new PlataformaService(db as never), repo };
}

describe("PlataformaService.listarEstudios (036)", () => {
  it("límite = maxRucs + min(contratados, tope extra); fechas en ISO; claves exactas del DTO", async () => {
    const { servicio, repo } = armar([base]);
    const [e] = await servicio.listarEstudios(sesion);
    expect(repo.estudiosListar).toHaveBeenCalledWith(hashToken((sesion as { token: string }).token));
    expect(e).toEqual({
      id: "e1", nombre: "E", plan: { codigo: "pro", nombre: "Pro" }, estado: "activa",
      rucs: { usados: 3, limite: 12, extraContratados: 5 },
      usuarios: { activos: 2, maximo: 4 },
      ultimoUso: "2026-11-20T10:00:00.000Z", pruebaVenceEn: null, escrituraSire: false,
    });
    expect(Object.keys(e!).sort()).toEqual(["escrituraSire", "estado", "id", "nombre", "plan", "pruebaVenceEn", "rucs", "ultimoUso", "usuarios"]);
  });

  it("un estudio sin suscripción deja límites y extra en null y conserva los conteos", async () => {
    const { servicio } = armar([
      { ...base, plan: null, estado: null, maxRucs: null, maxRucsExtra: null, rucsExtraContratados: null, maxUsuarios: null, ultimoUso: null },
    ]);
    const [e] = await servicio.listarEstudios(sesion);
    expect(e).toMatchObject({
      plan: null, estado: null, rucs: { usados: 3, limite: null, extraContratados: null },
      usuarios: { activos: 2, maximo: null }, ultimoUso: null,
    });
  });
});
