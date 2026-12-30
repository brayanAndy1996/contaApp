// Spec 060 · T1 (rojo). Mes SIRE de la prorrata con descuentos (R-7; plan, «Consumidores»): las gravadas restan su
// descuento. Hasta la 060b las exportaciones y el IVAP no entran (R-2b sigue). Contrato para T3:
// `TotalesSirePen.descuentoBase` y `FilaUsdSire.descuentoBase` (la consulta los da aparte; el dominio los suma).
import { describe, expect, it } from "vitest";
import { resolverMes } from "./meses";
import type { MesFuente } from "./meses";
import { AGREGADA_USD } from "../../tests/ayudas/prorrata";

const CERO = { baseGravada: "0.00", descuentoBase: "0.00", exonerada: "0.00", inafecta: "0.00" };
const mes = (pen: Record<string, string>, usd: Record<string, string | null>[] = []) =>
  resolverMes({ periodo: "202610", declaraciones: [], manual: null, sire: { pen: { ...CERO, ...pen }, usd } } as unknown as MesFuente);
const montos = (m: ReturnType<typeof resolverMes>) => [m.gravadas, m.exportaciones, m.noGravadas, m.total].map(String);
// 072 (corte 2): filas agregadas sin confirmar, las únicas que la prorrata convierte.
const usd = (over: Record<string, string | null>) => ({ ...CERO, ...AGREGADA_USD, tipoCambio: "3.305", ...over });

describe("060 · prorrata de un mes SIRE", () => {
  it("CA-1: gravadas 1000.00 - 100.00 = 900.00; exonerada 300.00; sin exportaciones ni IVAP, con su aviso", () => {
    const m = mes({ baseGravada: "1000.00", descuentoBase: "-100.00", exonerada: "300.00", exportacion: "2000.00", baseIvap: "500.00", ivap: "20.00" });
    expect(montos(m)).toEqual(["900.00", "0.00", "300.00", "1200.00"]);
    expect([...m.avisos]).toEqual(["sire_sin_exportaciones"]);
  });

  it("solo descuentos (nota de un periodo anterior): las gravadas quedan en negativo", () => {
    expect(montos(mes({ descuentoBase: "-100.00" }))).toEqual(["-100.00", "0.00", "0.00", "-100.00"]);
  });

  it("USD: base y descuento se convierten cada uno (0.50 - 0.13 = 0.37, no 0.11 × 3.305 = 0.36)", () => {
    const m = mes({}, [usd({ baseGravada: "0.15", descuentoBase: "-0.04" })]);
    expect(String(m.gravadas)).toBe("0.37");
  });

  it("PEN y USD se suman; una USD sin tipo de cambio no aporta ni su descuento", () => {
    const m = mes({ baseGravada: "1000.00", descuentoBase: "-100.00" }, [
      usd({ baseGravada: "100.00", descuentoBase: "-10.00", tipoCambio: "3.000" }),
      usd({ baseGravada: "100.00", descuentoBase: "-10.00", tipoCambio: null }),
    ]);
    expect(String(m.gravadas)).toBe("1170.00");
    expect(m.avisos).toContain("usd_sin_tipo_cambio");
  });
});
