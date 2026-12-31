/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON dinámicos en pruebas */
// Spec 060a · T8 (rojo): prorrata e IGV estimado con descuentos, exportación e IVAP en ventas (R-7; CA-1). El IGV y las gravadas
// restan sus descuentos; el IVAP no suma al IGV; R-2b sigue (la exportación del SIRE no entra). Datos inventados; RUC de prueba.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { filasCA1 } from "../../../test/soporte-060.js";
import {
  abrirBancoProrrata,
  facturaVenta,
  fila,
  M,
  montosCompra,
  rutaVista,
  VENTANA_M,
  type Actor,
  type BancoProrrata,
  type Estudio,
  type FilaV,
} from "../../../test/soporte-prorrata.js";

vi.setConfig({ testTimeout: 240_000, hookTimeout: 120_000 });

let v: BancoProrrata;
let E: Estudio;
let contador: Actor;

beforeAll(async () => {
  v = await abrirBancoProrrata();
  E = await v.estudio();
  contador = await v.b.c.p.b.miembro(E.tenantId, "contador");
});
afterAll(async () => {
  await v?.cerrar();
});

/** Once meses manuales en 0.00, las ventas dadas en M y una compra DG de IGV 18.00: el coeficiente sale solo de M. */
async function vista(ventas: FilaV[]): Promise<any> {
  const c = await v.cliente(E, { responsable: contador.id });
  for (const periodo of VENTANA_M.filter((p) => p !== M)) {
    await v.sembrarManual(E.tenantId, c.id, { periodo, gravadas: "0.00", exportaciones: "0.00", noGravadas: "0.00", autor: E.titular.id });
  }
  await v.sembrarVentasSire(E.tenantId, c.id, M, ventas, E.titular.id);
  const propuestaId = await v.sembrarPropuesta(E.tenantId, c.id, { periodo: M, libro: "compras", nuevas: 1, usuarioId: E.titular.id });
  await v.sembrarCompra(E.tenantId, c.id, {
    periodo: M, serie: "F010", numero: "1", doc: "20700000096", propuestaId, usuarioId: E.titular.id,
    montos: montosCompra("DG", "100.00", "18.00"),
  });
  const r = await v.http(contador, "GET", rutaVista(c.id, M));
  expect(r.status, r.text).toBe(200);
  return r.body;
}

describe("060 CA-1 · IGV de ventas estimado y gravadas con la nota de descuentos", () => {
  it("IGV 180.00 − 18.00 = 162.00 (no 180.00); gravadas 900.00, no gravadas 300.00 y exportaciones 0.00 (R-2b): 75.00 %", async () => {
    const r = await vista(Object.values(filasCA1()));
    expect(r.igvEstimado).toMatchObject({ estado: "calculado", igvVentas: "162.00", creditoDg: "18.00", resultado: "144.00" });
    const mes = r.ventana.find((x: any) => x.periodo === M);
    expect(mes).toMatchObject({ origen: "sire", gravadas: "900.00", exportaciones: "0.00", noGravadas: "300.00", total: "1200.00" });
    expect(mes.avisos).toContain("sire_sin_exportaciones");
    expect(r.coeficiente).toMatchObject({ estado: "calculado", porcentaje: "75.00" });
  });

  // 072 (corte 2, R-6): la nota del SIRE en USD ya trae sus descuentos en soles (US$ −10.00 y −1.80 a 3.700): mismas cifras.
  it("USD: el descuento del SIRE, ya en soles, resta en el IGV y en las gravadas", async () => {
    const r = await vista([
      facturaVenta("F001", 1, "1000.00", "180.00"),
      fila("FC01", 1, {
        tipo: "07", moneda: "USD", tipoCambio: "3.700", baseGravada: "0.00", igv: "0.00",
        descuentoBase: "-37.00", descuentoIgv: "-6.66", total: "-43.66",
      }),
    ]);
    expect(r.igvEstimado.igvVentas).toBe("173.34"); // 180.00 − 6.66
    expect(r.ventana.find((x: any) => x.periodo === M)).toMatchObject({ gravadas: "963.00" }); // 1000.00 − 37.00
  });
});
