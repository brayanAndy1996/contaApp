// Spec 072 · corte 2 · B9 (adversarial): P-1 (el SIRE trae las ventas en dólares en soles) se supone SOLO en `monedaDeMontosVenta`. Aquí se
// cambia esa función, como manda el plan («Despliegue», 4) si la comparación con el PDF lo desmiente, y se mira que el resto del dominio la
// siga y vuelva a las cifras de antes del corte 2. Cifras inventadas.
import { describe, expect, it, vi } from "vitest";

vi.mock("./ventas/moneda-montos", async (original) => {
  const real = await original<typeof import("./ventas/moneda-montos")>();
  type Venta = Parameters<typeof real.monedaDeMontosVenta>[0];
  return { ...real, monedaDeMontosVenta: (v: Venta) => (v.monedaMontos === "PEN" || v.moneda === "PEN" ? "PEN" : "USD") };
});

import { CABECERA_VENTAS, ventaLeida } from "../tests/ayudas/filas-venta";
import { prepararArchivo, resolverMes, resumirVentas, ventaAFila } from "./index";

describe("B9 · con P-1 desmentido basta cambiar `monedaDeMontosVenta`", () => {
  const usd = ventaLeida({ id: "a", moneda: "USD", tipoCambio: "3.750", baseGravada: "375.00", igv: "67.50", total: "442.50" });

  it("resumen, prorrata, impacto y umbral vuelven a convertir la del SIRE; la corregida (marca PEN) no", () => {
    expect(resumirVentas([{ ...usd, clave: "x" }]).total).toMatchObject({ baseGravada: "1406.25", igv: "253.13", total: "1659.38" });
    expect(resumirVentas([{ ...usd, clave: "x", monedaMontos: "PEN" }]).total.total).toBe("442.50");
    const pen = { baseGravada: "0.00", descuentoBase: "0.00", exonerada: "0.00", inafecta: "0.00" };
    const mes = resolverMes({ periodo: "202610", declaraciones: [], manual: null, sire: { pen, usd: [usd] } });
    expect(mes.gravadas.toString()).toBe("1406.25");
    const p = prepararArchivo({
      libro: "ventas", cabecera: CABECERA_VENTAS, original: [ventaAFila(usd)], vigente: [ventaAFila({ ...usd, excluida: true })],
      permitirProvisional: true,
    });
    expect(p.resumen.impactoIgv.total.toString()).toBe("-253.13");
  });
});
