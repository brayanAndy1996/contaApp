// Spec 072 · T1 (rojo). En qué moneda ESTÁN los montos guardados (R-1, R-3) y la única conversión al entrar (R-2).
// Contrato (plan 072, Contratos: Dominio):
//   interface MontosGuardados extends DocumentoMoneda { origen: "sire" | "agregada"; monedaMontos: "PEN" | null }
//   monedaDeMontos(c): PEN si la marca o el documento son PEN; sire: PEN con TC, USD sin TC; agregada: USD
//   montosPorConfirmar(c): agregada con montos en USD
//   altaEnSoles(m, d): PEN igual; USD, convertirAPen (por componente; total = suma)
import { describe, expect, it } from "vitest";
import { montosDe } from "../../tests/ayudas/filas";
import { DineroError } from "../dinero/index";
import { altaEnSoles, monedaDeMontos, montosPorConfirmar } from "./index";
import type { MontosGuardados } from "./index";

type Caso = [string, MontosGuardados["origen"], "PEN" | "USD", string | null, "PEN" | null, "PEN" | "USD", boolean];

const CASOS: readonly Caso[] = [
  ["SIRE en soles, sin marca", "sire", "PEN", null, null, "PEN", false],
  ["agregada en soles, sin marca", "agregada", "PEN", null, null, "PEN", false],
  ["SIRE USD con TC, sin marca (descargada antes de la 072)", "sire", "USD", "3.750", null, "PEN", false],
  ["SIRE USD con TC y marca", "sire", "USD", "3.750", "PEN", "PEN", false],
  ["SIRE USD sin TC publicado, sin marca", "sire", "USD", null, null, "USD", false],
  ["SIRE USD sin TC con marca", "sire", "USD", null, "PEN", "PEN", false],
  ["agregada USD con marca (alta nueva o confirmada)", "agregada", "USD", "3.750", "PEN", "PEN", false],
  ["agregada USD antigua con TC, sin marca", "agregada", "USD", "3.750", null, "USD", true],
  ["agregada USD antigua sin TC, sin marca", "agregada", "USD", null, null, "USD", true],
];

describe("monedaDeMontos y montosPorConfirmar (R-3)", () => {
  it.each(CASOS)("%s", (_n, origen, moneda, tipoCambio, monedaMontos, montos, porConfirmar) => {
    const c: MontosGuardados = { origen, moneda, tipoCambio, monedaMontos };
    expect(monedaDeMontos(c)).toBe(montos);
    expect(montosPorConfirmar(c)).toBe(porConfirmar);
  });
});

describe("altaEnSoles (R-2; CA-2)", () => {
  const USD = { moneda: "USD", tipoCambio: "3.750" } as const;
  const texto = (m: ReturnType<typeof altaEnSoles>) => {
    const j = m.toJSON();
    return [j.moneda, j.columnas.biDg, j.columnas.igvDg, j.total];
  };

  it("CA-2: US$ 100.03 + 18.01 a 3.750 → 375.11 + 67.54 = 442.65, en PEN", () => {
    const r = altaEnSoles(montosDe("USD", { biDg: "100.03", igvDg: "18.01" }), USD);
    expect(texto(r)).toEqual(["PEN", "375.11", "67.54", "442.65"]);
  });

  it("redondeo por componente: el total es la suma (0.60), no el total convertido (0.59)", () => {
    const r = altaEnSoles(montosDe("USD", { biDg: "0.15", igvDg: "0.03" }), { moneda: "USD", tipoCambio: "3.300" });
    expect(texto(r)).toEqual(["PEN", "0.50", "0.10", "0.60"]);
  });

  it("nota de crédito: mismo redondeo en negativo", () => {
    const r = altaEnSoles(montosDe("USD", { biDg: "-100.03", igvDg: "-18.01" }), USD);
    expect(texto(r)).toEqual(["PEN", "-375.11", "-67.54", "-442.65"]);
  });

  it("lo que llega en soles queda igual, y convertir dos veces no cambia nada", () => {
    const pen = montosDe("PEN", { biDg: "100.00", igvDg: "18.00" });
    expect(altaEnSoles(pen, { moneda: "PEN", tipoCambio: null }).toJSON()).toEqual(pen.toJSON());
    const una = altaEnSoles(montosDe("USD", { biDg: "100.00", igvDg: "18.00" }), USD);
    expect(altaEnSoles(una, USD).toJSON()).toEqual(una.toJSON());
  });

  it.each([null, "", "0", "abc", "3.7501"])("USD con TC %j: lanza DineroError, nunca deja dólares como soles", (tipoCambio) => {
    expect(() => altaEnSoles(montosDe("USD", { biDg: "100.00" }), { moneda: "USD", tipoCambio })).toThrow(DineroError);
  });
});
