// Spec 060 · T1 (rojo). Equivalencia de R-3 al volver a descargar (plan, «Equivalencia de R-3»). Contrato para T3:
//   - `planificarComplemento(existentes, recibidas, equivalencia?)`: el tercer parámetro solo corre si algo difiere;
//   - `notaEquivalente(periodo)` (exportada por el índice) es ese parámetro: en una nota de crédito de un periodo anterior
//     descarta base y descuento de base si suman lo mismo, y aparte IGV y su descuento;
//   - `modFecha` viaja en la existente y en la recibida, fuera de `campos`; manda la guardada y, si falta, la recibida;
//   - en `campos`, un componente nuevo en 0.00 no viaja (ausente = 0.00).
import { describe, expect, it, vi } from "vitest";
import { planificarComplemento } from "../index";
import { exportada } from "../../tests/ayudas/ventas-060";

interface Lado {
  readonly modFecha?: string;
  readonly campos: Record<string, string>;
}

const CLAVE = "07|FC01|1";
const planificar = planificarComplemento as unknown as (
  e: unknown[], r: unknown[], equivalencia?: unknown,
) => ReturnType<typeof planificarComplemento>;
const notaEquivalente = (periodo: string): unknown => exportada<(p: string) => unknown>("notaEquivalente")(periodo);

function comparar(existente: Lado, recibida: Lado, clave = CLAVE) {
  const plan = planificar(
    [{ clave, origen: "manual", ...existente }],
    [{ clave, ...recibida }],
    notaEquivalente("202610"),
  );
  return { iguales: plan.iguales, distintas: plan.distintas.map((d) => [...d.campos]) };
}

const COMUNES = { fecha: "2026-10-05", total: "-118.00" };
/** Escrita a mano en base e IGV. */
const A_MANO = { ...COMUNES, baseGravada: "-100.00", igv: "-18.00" };
/** Como la propone el SIRE: en los descuentos. */
const DEL_SIRE = { ...COMUNES, baseGravada: "0.00", igv: "0.00", descuentoBase: "-100.00", descuentoIgv: "-18.00" };
const ANTERIOR = "2026-09-15";
const EN_CURSO = "2026-10-01";
const IGUAL = { iguales: 1, distintas: [] };
const LAS_CUATRO = { iguales: 0, distintas: [["baseGravada", "descuentoBase", "descuentoIgv", "igv"]] };

describe("060 · R-3: la nota de periodo anterior vale en base o en descuentos", () => {
  it("guardada con fecha: en base y recibida en descuentos, es igual", () => {
    expect(comparar({ modFecha: ANTERIOR, campos: A_MANO }, { modFecha: ANTERIOR, campos: DEL_SIRE })).toEqual(IGUAL);
  });

  it("y al revés: guardada en descuentos y recibida en base", () => {
    expect(comparar({ modFecha: ANTERIOR, campos: DEL_SIRE }, { modFecha: ANTERIOR, campos: A_MANO })).toEqual(IGUAL);
  });

  it("repartida entre base y descuento (-40.00 y -60.00) también", () => {
    const repartida = { ...COMUNES, baseGravada: "-40.00", descuentoBase: "-60.00", igv: "-7.20", descuentoIgv: "-10.80" };
    expect(comparar({ modFecha: ANTERIOR, campos: repartida }, { modFecha: ANTERIOR, campos: DEL_SIRE })).toEqual(IGUAL);
  });

  it("guardada sin fecha: decide la recibida", () => {
    expect(comparar({ campos: A_MANO }, { modFecha: ANTERIOR, campos: DEL_SIRE })).toEqual(IGUAL);
  });

  it("recibida sin fecha y guardada con ella: también", () => {
    expect(comparar({ modFecha: ANTERIOR, campos: A_MANO }, { campos: DEL_SIRE })).toEqual(IGUAL);
  });

  it("sin fecha en ningún lado no hay equivalencia", () => {
    expect(comparar({ campos: A_MANO }, { campos: DEL_SIRE })).toEqual(LAS_CUATRO);
  });

  it("del periodo en curso no hay equivalencia", () => {
    expect(comparar({ modFecha: EN_CURSO, campos: A_MANO }, { modFecha: EN_CURSO, campos: DEL_SIRE })).toEqual(LAS_CUATRO);
  });

  it("manda la fecha guardada: en curso guardada y anterior recibida, es distinta", () => {
    expect(comparar({ modFecha: EN_CURSO, campos: A_MANO }, { modFecha: ANTERIOR, campos: DEL_SIRE })).toEqual(LAS_CUATRO);
  });

  it("la base con otra suma se señala; el IGV, que suma igual, no", () => {
    const otra = { ...DEL_SIRE, descuentoBase: "-99.99" };
    expect(comparar({ modFecha: ANTERIOR, campos: A_MANO }, { modFecha: ANTERIOR, campos: otra })).toEqual({
      iguales: 0, distintas: [["baseGravada", "descuentoBase"]],
    });
  });

  it("el IGV con otra suma se señala; la base, que suma igual, no", () => {
    const otra = { ...DEL_SIRE, descuentoIgv: "-17.99" };
    expect(comparar({ modFecha: ANTERIOR, campos: A_MANO }, { modFecha: ANTERIOR, campos: otra })).toEqual({
      iguales: 0, distintas: [["descuentoIgv", "igv"]],
    });
  });

  it("los demás campos se siguen señalando (exportación e IVAP no entran en la suma)", () => {
    const otra = { ...DEL_SIRE, exportacion: "-100.00" };
    expect(comparar({ modFecha: ANTERIOR, campos: A_MANO }, { modFecha: ANTERIOR, campos: otra })).toEqual({
      iguales: 0, distintas: [["exportacion"]],
    });
  });

  it.each(["01|F001|1", "08|FD01|1"])("fuera de una nota de crédito (%s) no hay equivalencia", (clave) => {
    expect(comparar({ modFecha: ANTERIOR, campos: A_MANO }, { modFecha: ANTERIOR, campos: DEL_SIRE }, clave)).toEqual(LAS_CUATRO);
  });

  it("volver a descargar lo mismo: 0 nuevas y 0 distintas", () => {
    expect(comparar({ modFecha: ANTERIOR, campos: DEL_SIRE }, { modFecha: ANTERIOR, campos: DEL_SIRE })).toEqual(IGUAL);
  });

  it("el tercer parámetro no corre si nada difiere", () => {
    const equivalencia = vi.fn();
    const lado = { campos: A_MANO, modFecha: ANTERIOR };
    const plan = planificar([{ clave: CLAVE, origen: "sire", ...lado }], [{ clave: CLAVE, ...lado }], equivalencia);
    expect(plan.iguales).toBe(1);
    expect(equivalencia).not.toHaveBeenCalled();
  });
});
