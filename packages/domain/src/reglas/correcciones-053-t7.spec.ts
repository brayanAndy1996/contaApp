// Spec 053 · T7 (H-053-1). Un IGV de ±0.01 sin base o de signo contrario es R-MIX de solo aviso: no hay gravado que proponer.
import { describe, expect, it } from "vitest";
import { detallarHallazgo } from "../compras/hallazgo-vista";
import { de, evaluar, fila, xmlDe } from "../../tests/ayudas/filas";
import type { Columnas } from "../../tests/ayudas/filas";
import type { FilaEvaluable } from "./index";

const mix = (columnas: Columnas, over: Partial<FilaEvaluable> = {}) =>
  de(evaluar([fila(columnas, over)]).hallazgos, "R-MIX");

describe("H-053-1 · R-MIX sin base o con signo contrario", () => {
  it.each([
    ["0.00", "0.01"],
    ["0.00", "-0.01"],
    ["-0.02", "0.01"],
    ["0.04", "-0.01"],
  ])("base %s con IGV %s: aviso sin sugerencia, también con XML", (biDg, igvDg) => {
    const explicacion = `${igvDg} no es 18 % ni 10.5 % de ${biDg} y no se puede separar: revisar`;
    for (const over of [{}, { xml: xmlDe({ gravado: biDg, igv: igvDg }) }]) {
      const [h, ...resto] = mix({ biDg, igvDg }, over);
      expect(resto).toEqual([]);
      expect(h).toMatchObject({ destino: "DG", explicacion, sugerencia: null, requiereConfirmacion: true, dato: null });
      // La grilla reconstruye el mismo texto desde lo guardado, sin acción de aplicar.
      const lecturas = Object.fromEntries(Object.entries(h!.lecturas).map(([k, v]) => [k, v.toString()]));
      expect(
        detallarHallazgo({ regla: "R-MIX", sugerencia: null, lecturas, requiereConfirmacion: true }, { tipo: "01", emision: "2026-10-05" }),
      ).toEqual({ destino: "DG", explicacion, dato: null, masiva: false });
    }
  });

  it("no cambia lo demás: céntimos del mismo signo dentro de la tolerancia e IGV 0.00 (R-ISC)", () => {
    expect(mix({ biDg: "0.04", igvDg: "0.01" })).toEqual([]);
    expect(mix({ biDg: "-0.04", igvDg: "-0.01" })).toEqual([]);
    const reglas = evaluar([fila({ biDg: "100.00", igvDg: "0.00" })]).hallazgos.map((h) => h.regla);
    expect(reglas).toEqual(["R-ISC"]);
  });
});
