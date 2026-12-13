import { describe, expect, it } from "vitest";
import {
  textoRucs,
  textoUltimoUso,
  textoUsuarios,
  textoVencePrueba,
} from "./plataforma";
import {
  ESTUDIOS_036,
  ESTUDIO_ACTIVO_036,
  ESTUDIO_PRUEBA_VENCIDA_036,
  ESTUDIO_PRUEBA_VIGENTE_036,
  ESTUDIO_SIN_PLAN_036,
} from "../pruebas/estudios-036";

// Spec 036 (T6) · textos de las columnas de /admin (CA-3, CA-4, CA-7) y coincidencia de la forma con el backend (CA-6).

/** Rutas de claves del DTO tal como las devuelve `GET /plataforma/estudios` (ver estudios-036.cierre.int.spec.ts). */
const RUTAS_DTO = [
  "escrituraSire",
  "estado",
  "id",
  "nombre",
  "plan",
  "plan.codigo",
  "plan.nombre",
  "pruebaVenceEn",
  "rucs",
  "rucs.extraContratados",
  "rucs.limite",
  "rucs.usados",
  "ultimoUso",
  "usuarios",
  "usuarios.activos",
  "usuarios.maximo",
];

function rutas(valor: unknown, prefijo = ""): string[] {
  if (valor === null || typeof valor !== "object" || Array.isArray(valor)) return [];
  return Object.entries(valor as Record<string, unknown>).flatMap(([k, v]) => {
    const ruta = prefijo ? `${prefijo}.${k}` : k;
    return [ruta, ...rutas(v, ruta)];
  });
}

describe("textos de columnas de /admin (036)", () => {
  it("RUCs: «usados / límite» y «usados / —» sin límite", () => {
    expect(textoRucs(ESTUDIO_ACTIVO_036)).toBe("7 / 12");
    expect(textoRucs(ESTUDIO_SIN_PLAN_036)).toBe("4 / —");
  });

  it("Usuarios: «activos / máx.», «sin tope» y «—» sin plan", () => {
    expect(textoUsuarios(ESTUDIO_ACTIVO_036)).toBe("3 / 5");
    expect(textoUsuarios(ESTUDIO_PRUEBA_VIGENTE_036)).toBe("2 / sin tope");
    expect(textoUsuarios(ESTUDIO_SIN_PLAN_036)).toBe("—");
  });

  it("Último uso: fecha de Lima o «Nunca»", () => {
    expect(textoUltimoUso(ESTUDIO_ACTIVO_036)).toBe("20/11/26, 10:30 a. m.");
    expect(textoUltimoUso(ESTUDIO_PRUEBA_VENCIDA_036)).toBe("Nunca");
  });

  it("Vence la prueba: «vencida» solo si ya pasó, vacío fuera de prueba o sin fecha", () => {
    const vence = ESTUDIO_PRUEBA_VENCIDA_036.pruebaVenceEn as string;
    const ms = new Date(vence).getTime();
    expect(textoVencePrueba(ESTUDIO_PRUEBA_VENCIDA_036, new Date(ms - 1))).toBe("1/10/2026");
    expect(textoVencePrueba(ESTUDIO_PRUEBA_VENCIDA_036, new Date(ms))).toBe("1/10/2026");
    expect(textoVencePrueba(ESTUDIO_PRUEBA_VENCIDA_036, new Date(ms + 1))).toBe("1/10/2026 (vencida)");
    expect(textoVencePrueba(ESTUDIO_PRUEBA_VIGENTE_036, new Date("2026-11-29T00:00:00Z"))).toBe("15/1/2099");
    expect(textoVencePrueba(ESTUDIO_ACTIVO_036)).toBe("");
    expect(textoVencePrueba({ ...ESTUDIO_PRUEBA_VENCIDA_036, pruebaVenceEn: null })).toBe("");
    expect(textoVencePrueba(ESTUDIO_SIN_PLAN_036)).toBe("");
  });
});

describe("el DTO del frontend coincide con el del backend (036, CA-6)", () => {
  it("cada estudio de prueba tiene exactamente las claves de la ruta, anidadas incluidas", () => {
    for (const e of ESTUDIOS_036) {
      const esperadas = e.plan === null ? RUTAS_DTO.filter((r) => !r.startsWith("plan.")) : RUTAS_DTO;
      expect(rutas(e).sort()).toEqual([...esperadas].sort());
    }
  });
});
