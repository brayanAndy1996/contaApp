// Spec 060a · T15 (H-060-3): la lupa convierte en 422 solo la suma que no cabe en NUMERIC(14,2); cualquier otro error sale tal cual.
import type { VentaFila } from "@contapp/db";
import { MontoInvalidoError } from "@contapp/domain";
import { describe, expect, it, vi } from "vitest";
import { LupaVentasService } from "./lupa.service.js";

const CERO = "0.00";
const VENTA = {
  id: "00000000-0000-4000-8000-000000000001", tipo: "01", serie: "F001", numero: "1", fecha: "2026-10-05", tipoDocContraparte: "6",
  docContraparte: "20700000096", moneda: "PEN", tipoCambio: null, origen: "manual", exclusion: null, corregida: false,
  baseGravada: CERO, igv: CERO, exonerada: CERO, inafecta: CERO, isc: CERO, icbper: CERO, otros: CERO, exportacion: CERO,
  descuentoBase: CERO, descuentoIgv: CERO, baseIvap: CERO, ivap: CERO, total: CERO, valorFob: null, opGratuitas: null,
};
const leida = vi.hoisted(() => ({ venta: null as unknown }));
vi.mock("@contapp/db", async (original) => ({
  ...(await original<object>()),
  leerFilaVenta: () => Promise.resolve(leida.venta),
  leerClienteDto: () => Promise.resolve({ ruc: "20700000002" }),
  leerXmlVigente: () => Promise.resolve(null),
}));

const leer = (montos: Partial<VentaFila>) => {
  leida.venta = { ...VENTA, ...montos };
  const servicio = new LupaVentasService({} as never, {} as never);
  return servicio.leer({} as never, "c", "202610", VENTA.id);
};

describe("060 H-060-3 · LupaVentasService.leer", () => {
  it("una suma en el tope se muestra; un céntimo más es 422 `resumen_fuera_de_rango`", async () => {
    const dto = await leer({ exonerada: "999999999999.98", inafecta: "0.01" });
    expect(dto.comparacion.find((c) => c.columna === "noGravado")?.sire).toBe("999999999999.99");
    const e: unknown = await leer({ exonerada: "999999999999.99", inafecta: "0.01" }).catch((x: unknown) => x);
    expect(e).toMatchObject({ status: 422, codigo: "resumen_fuera_de_rango" });
  });

  it("un monto mal escrito no es una suma fuera de rango: el error sale sin convertir", async () => {
    await expect(leer({ isc: "1,00" })).rejects.toBeInstanceOf(MontoInvalidoError);
  });
});
