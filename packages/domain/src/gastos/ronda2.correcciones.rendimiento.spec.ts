// Spec 027 · T19: rendimiento (casos movidos de `ronda2.correcciones.spec.ts`).
// Comparan tiempos: corren solas y en serie con `test:rendimiento` (fuera de las unitarias y de la cobertura).
import { describe, expect, it } from "vitest";
import { PROV, SEMILLA_GLOBAL, contextoNeutro } from "../../tests/ayudas/gastos";
import type { PalabraPlana } from "../../tests/ayudas/gastos";
import { medirEscala, topeRazon } from "../../tests/ayudas/rendimiento";
import type { DiccionarioGlosas } from "../texto/diccionario";
import { tokensDeGlosa } from "../texto/normalizar";
import { crearDiccionarioEfectivo } from "./contexto";
import { puntuarGastoPersonal } from "./puntaje";

const propia = (palabra: string, categoria: string, ...excepciones: string[]): PalabraPlana => ({
  palabra,
  categoria,
  excepciones,
  activa: true,
});
const efectivo = (...propias: PalabraPlana[]) => crearDiccionarioEfectivo({ globales: SEMILLA_GLOBAL, desactivadas: [], propias });
const puntuar = (diccionario: DiccionarioGlosas, glosas: string[], extra: Parameters<typeof contextoNeutro>[0] = {}) =>
  puntuarGastoPersonal(
    { glosas, fechaEmision: "2026-03-11", proveedor: { ...PROV }, esNuevo: false },
    contextoNeutro({ diccionario, ...extra }),
  );

describe("T19 · H-027-2-6: caracteres de formato invisibles no parten una palabra (R-4)", () => {
  it("regresión: 200.000 invisibles seguidos se tokenizan en tiempo lineal", () => {
    // T25a: antes «< 500 ms» absoluto (frágil bajo cobertura y carga). Ahora, razón entre 200.000 y 50.000 invisibles (mínimo de 7 rondas
    // intercaladas, tests/ayudas/rendimiento.ts): lineal ≈ 4, cuadrático ≈ 16; se exige ≤ 8. La máquina y la instrumentación escalan ambos lados.
    const glosa = (n: number) => `ZAPA${"​".repeat(n)}TILLAS`;
    const chica = glosa(50_000);
    const grande = glosa(200_000);
    expect(tokensDeGlosa(grande).length).toBeLessThanOrEqual(2);
    const e = medirEscala(() => tokensDeGlosa(chica), () => tokensDeGlosa(grande));
    expect(e.razon, `50.000: ${e.chicoMs.toFixed(1)} ms, 200.000: ${e.grandeMs.toFixed(1)} ms`).toBeLessThanOrEqual(topeRazon(4));
  });
});

describe("T19 · H-027-2-7: con una compra hostil el tiempo no se dispara (R-10)", () => {
  const letras = (n: number): string => {
    let r = "";
    let x = n;
    do {
      r = String.fromCharCode(97 + (x % 26)) + r;
      x = Math.floor(x / 26);
    } while (x > 0);
    return r;
  };
  const d = efectivo(...Array.from({ length: 2_000 }, (_, i) => propia(`prod${letras(i).padStart(4, "a")}`, "entretenimiento")));

  it("una compra de 1.000 ítems «PROD.» con 2.000 palabras (2 millones de coincidencias) se puntúa en tiempo lineal en los ítems y da S1 con el tope", { timeout: 120_000 }, () => {
    // T25a: antes «< 600 ms» absoluto: 609-722 ms bajo cobertura con la máquina cargada, sin regresión alguna. Ahora, razón entre 1.000 y 250
    // ítems de la misma compra (mínimo de 7 rondas intercaladas, tests/ayudas/rendimiento.ts): lineal ≈ 4, cuadrático ≈ 16; se exige ≤ 8.
    const glosas = (n: number) => Array.from({ length: n }, (_, i) => `PROD. LIMPIEZA ${i}`);
    const chica = glosas(250);
    const grande = glosas(1_000);
    const r = puntuar(d, grande);
    expect(r.senales[0]).toMatchObject({ codigo: "S1", puntos: 6 });
    expect(r.palabra).toBe("prodaaaa");
    const e = medirEscala(() => puntuar(d, chica), () => puntuar(d, grande));
    expect(e.razon, `250 ítems: ${e.chicoMs.toFixed(1)} ms, 1.000: ${e.grandeMs.toFixed(1)} ms`).toBeLessThanOrEqual(topeRazon(4));
  });
});
