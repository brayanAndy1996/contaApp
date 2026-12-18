// Spec 036 (T4, nivel C): mapeo de `auth.estudios_listar` a `EstudioPlataforma`, sin BD (tx falsa). La función SQL se
// prueba en tests/aislamiento. Caso feliz (estudio con plan) y estudio sin suscripción (columnas del plan nulas).
import { describe, expect, it } from "vitest";
import { crearAuthRepo, type TxConsulta } from "./repositorio";

const SESION = Buffer.alloc(32, 6);

function repoCon(rows: unknown[]) {
  const llamadas: string[] = [];
  const tx = {
    query: async (texto: string) => {
      llamadas.push(texto);
      return { rows, rowCount: rows.length };
    },
  } as unknown as TxConsulta;
  return { repo: crearAuthRepo(tx), llamadas };
}

describe("estudiosListar (036)", () => {
  it("mapea conteos como number y fechas como Date, y llama a auth.estudios_listar", async () => {
    const uso = new Date("2026-11-20T10:00:00.000Z");
    const vence = new Date("2026-12-01T00:00:00.000Z");
    const { repo, llamadas } = repoCon([
      {
        id: "e1", nombre: "Estudio Uno", plan_codigo: "pro", plan_nombre: "Pro", estado: "prueba",
        rucs_usados: "3", max_rucs: 10, max_rucs_extra: 5, rucs_extra_contratados: 2, usuarios_activos: 2,
        max_usuarios: null, ultimo_uso: uso, prueba_vence_en: vence, escritura_sire: true,
      },
    ]);
    expect(await repo.estudiosListar(SESION)).toEqual([
      {
        id: "e1", nombre: "Estudio Uno", plan: { codigo: "pro", nombre: "Pro" }, estado: "prueba",
        rucsUsados: 3, maxRucs: 10, maxRucsExtra: 5, rucsExtraContratados: 2, usuariosActivos: 2,
        maxUsuarios: null, ultimoUso: uso, pruebaVenceEn: vence, escrituraSire: true,
      },
    ]);
    expect(llamadas[0]).toContain("auth.estudios_listar(");
  });

  it("un estudio sin suscripción conserva los conteos y deja plan, límites y fechas en null", async () => {
    const { repo } = repoCon([
      {
        id: "e2", nombre: "Sin plan", plan_codigo: null, plan_nombre: null, estado: null, rucs_usados: 4,
        max_rucs: null, max_rucs_extra: null, rucs_extra_contratados: null, usuarios_activos: 1,
        max_usuarios: null, ultimo_uso: null, prueba_vence_en: null,
      },
    ]);
    expect(await repo.estudiosListar(SESION)).toEqual([
      {
        id: "e2", nombre: "Sin plan", plan: null, estado: null, rucsUsados: 4, maxRucs: null, maxRucsExtra: null,
        rucsExtraContratados: null, usuariosActivos: 1, maxUsuarios: null, ultimoUso: null, pruebaVenceEn: null, escrituraSire: false,
      },
    ]);
  });
});
