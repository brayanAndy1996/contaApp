// Spec 072 · corte 2 · B9 (adversarial): P-1 se supone SOLO en `monedaDeMontosVenta` (plan, «Dominio» y «Despliegue», 4). Aquí se cambia esa
// función, como si la comparación con el PDF dijera «en dólares», y se mira que el backend la siga. Sin BD. Datos inventados.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@contapp/db", async (original) => ({
  ...(await original<typeof import("@contapp/db")>()),
  clienteVisible: vi.fn(),
  leerFilasVentas: vi.fn(),
}));
vi.mock("@contapp/domain", async (original) => {
  const real = await original<typeof import("@contapp/domain")>();
  type Venta = Parameters<typeof real.monedaDeMontosVenta>[0];
  return { ...real, monedaDeMontosVenta: (v: Venta) => (v.monedaMontos === "PEN" || v.moneda === "PEN" ? "PEN" : "USD") };
});

import { clienteVisible, leerFilasVentas, type Alcance, type ContappDb, type VentaFila } from "@contapp/db";
import type { DetalleXml } from "@contapp/domain";
import { leerLibroXlsx } from "../../../test/soporte-compras.js";
import type { SesionResuelta } from "../auth/auth.service.js";
import { compararVenta } from "./detalle-venta.js";
import { ExportarVentasService } from "./exportar.service.js";

const CERO = "0.00";
/** Venta del SIRE en dólares con tipo de cambio: US$ 100.00 + 18.00 si P-1 es falso. */
const venta = (o: Partial<VentaFila> = {}): VentaFila => ({
  id: "0190a000-0000-7000-8000-0000000000d1", clienteId: "0190a000-0000-7000-8000-0000000000c1", periodo: "202610", propuestaId: null,
  origen: "sire", clave: "03|B001|291", tipo: "03", serie: "B001", numero: "291", numeroN: 291, fecha: "2026-10-05",
  tipoDocContraparte: "0", docContraparte: "-", moneda: "USD", tipoCambio: "3.750",
  baseGravada: "100.00", igv: "18.00", exonerada: CERO, inafecta: CERO, isc: CERO, icbper: CERO, otros: CERO, exportacion: CERO,
  descuentoBase: CERO, descuentoIgv: CERO, baseIvap: CERO, ivap: CERO, total: "118.00", valorFob: null, opGratuitas: null, creadaPor: null,
  creadaEn: new Date("2026-10-06T00:00:00Z"), exclusion: null, version: 1, monedaMontos: null, corregida: false, ...o,
});

beforeEach(() => {
  vi.mocked(clienteVisible).mockReset().mockResolvedValue(true);
});

describe("B9 · con P-1 desmentido basta cambiar `monedaDeMontosVenta`", () => {
  it("lupa: el XML en dólares se compara con los dólares de la venta, sin convertir", () => {
    const totales = { gravado: "100.00", igv: "18.00", noGravado: CERO, isc: CERO, icbper: CERO, otros: CERO, total: "118.00" };
    const filas = compararVenta(venta(), { moneda: "USD", monedaUnica: true, totales, items: [] } as unknown as DetalleXml);
    expect(filas.filter((f) => f.difiere)).toEqual([]);
  });

  it("H-B9-2 · Excel: la del SIRE con sus montos en dólares no puede decir «Soles»; la marcada PEN, sí", async () => {
    vi.mocked(leerFilasVentas).mockReset().mockResolvedValue([venta(), venta({ numero: "292", monedaMontos: "PEN" })]);
    const db = { withTenant: (_c: unknown, fn: (tx: unknown) => unknown) => Promise.resolve(fn({})) } as unknown as ContappDb;
    const sesion = { tenantActivo: "0190a000-0000-7000-8000-0000000000a1", usuarioId: "0190a000-0000-7000-8000-0000000000b1" } as SesionResuelta;
    const alcance: Alcance = { tipo: "global" };
    const { datos } = await new ExportarVentasService(db).exportar(sesion, alcance, venta().clienteId, "202610");
    const [cabecera, delSire, marcada] = leerLibroXlsx(datos)[0]!.filas;
    const i = cabecera!.findIndex((x) => x?.valor === "Moneda de los montos");
    expect(marcada![i]?.valor).toBe("Soles");
    expect(delSire![i]?.valor).not.toBe("Soles");
  });
});
