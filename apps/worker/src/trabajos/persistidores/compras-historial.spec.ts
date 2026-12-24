// Spec 072 (R-1): R-HIS en la descarga recibe los montos en la moneda en que ESTÁN (soles en una fila del SIRE en dólares con
// tipo de cambio), no en la del comprobante. Las cadenas de salida son iguales en las dos monedas, así que se mira lo que se
// entrega a `planificarHistorial` (contrato público de `domain`).
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@contapp/domain", async (original) => {
  const real = await original<typeof import("@contapp/domain")>();
  return { ...real, planificarHistorial: vi.fn(real.planificarHistorial) };
});

import { planificarHistorial } from "@contapp/domain";
import type { CompraNueva, ReglaVigente } from "@contapp/db";
import { planificarHistorialDescarga } from "./compras-historial.js";

const RUC = "20100070970";

const nueva = (numero: string, o: Partial<CompraNueva> = {}): CompraNueva => ({
  clave: `01|F001|${numero}|6|${RUC}`,
  tipoDoc: "01",
  serie: "F001",
  numero,
  docTipo: "6",
  docNumero: RUC,
  razonSocial: "PROVEEDOR SINTETICO S.A.C.",
  fecha: "2026-10-05",
  moneda: "PEN",
  tipoCambio: null,
  montos: {
    biDg: "375.00",
    igvDg: "67.50",
    biDgng: "0.00",
    igvDgng: "0.00",
    biDng: "0.00",
    igvDng: "0.00",
    noGravado: "0.00",
    isc: "0.00",
    icbper: "0.00",
    otrosTributos: "0.00",
    total: "442.50",
  },
  ...o,
});

const regla: ReglaVigente = { reglaId: "0190a000-0000-7000-8000-000000000001", docTipo: "6", docNumero: RUC, destino: "DNG", version: 1 };

describe("072 · planificarHistorialDescarga con una compra en dólares", () => {
  beforeEach(() => { vi.mocked(planificarHistorial).mockClear(); });

  it("la del SIRE con tipo de cambio va en soles, con la moneda y el TC del comprobante aparte, y se mueve igual", () => {
    const filas = [nueva("1", { moneda: "USD", tipoCambio: "3.750" }), nueva("2", { moneda: "USD" }), nueva("3")];
    const plan = planificarHistorialDescarga(filas, [regla], true);
    const entregadas = vi.mocked(planificarHistorial).mock.calls[0]![0];
    expect(entregadas.map((f) => f.montos.moneda)).toEqual(["PEN", "USD", "PEN"]);
    expect(entregadas.map((f) => f.documento)).toEqual([
      { moneda: "USD", tipoCambio: "3.750" },
      { moneda: "USD", tipoCambio: null },
      { moneda: "PEN", tipoCambio: null },
    ]);
    expect(plan.historial(filas[0]! as never)?.datos).toMatchObject({ biDng: "375.00", igvDng: "67.50", biDg: "0.00", total: "442.50" });
  });
});
