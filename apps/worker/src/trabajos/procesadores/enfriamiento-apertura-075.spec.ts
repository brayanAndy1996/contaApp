// 075 (T14 r2, plan D-5 enmendado): el repositorio y el dominio usan el mismo enfriamiento y el mismo tope de aperturas.
import { HORAS_ENFRIAMIENTO_APERTURA_BD, TOPE_APERTURAS_REVISION_BD } from "@contapp/db";
import { HORAS_ENFRIAMIENTO_APERTURA, TOPE_APERTURAS_REVISION } from "@contapp/domain";
import { describe, expect, it } from "vitest";

describe("075 · constantes de las aperturas automáticas: BD = dominio", () => {
  it("el enfriamiento por omisión del repositorio es el del dominio (24 h)", () => {
    expect(HORAS_ENFRIAMIENTO_APERTURA_BD).toBe(HORAS_ENFRIAMIENTO_APERTURA);
    expect(HORAS_ENFRIAMIENTO_APERTURA).toBe(24);
  });

  it("(error) el tope del repositorio coincide con el del dominio: uno mayor se rechazaría (22023)", () => {
    expect(TOPE_APERTURAS_REVISION_BD).toBe(TOPE_APERTURAS_REVISION);
  });
});
