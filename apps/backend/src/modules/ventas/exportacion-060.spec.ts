// Spec 060a · T8 (rojo): ramas nuevas sin BD. Lupa (R-8), errores del lector al importar (R-9) y la vista de corregir con los doce
// componentes (R-6). Datos inventados; RUC de `fixtures/rucs-prueba.json`.
import "reflect-metadata";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@contapp/db", async (original) => ({
  ...(await original<typeof import("@contapp/db")>()),
  clienteVisible: vi.fn(async () => true),
  leerClienteDto: vi.fn(async () => ({ archivado: false, ruc: "20700000002", razonSocial: "PRUEBA CONTRIBUYENTE S.A.C." })),
  leerFilaVenta: vi.fn(),
}));
vi.mock("./apoyo.js", async (original) => ({
  ...(await original<typeof import("./apoyo.js")>()),
  exigirEscrituraVentas: vi.fn().mockResolvedValue(undefined),
}));

import { leerFilaVenta, type Alcance, type VentaFila } from "@contapp/db";
import type { DetalleXml } from "@contapp/domain";
import { detalleVentaSchema, vistaCorregirVentaRespuestaSchema } from "@contapp/shared";
import { CERO_13, DISTINTOS, VENTAS_060 } from "../../../test/soporte-060.js";
import { conCelda, enZip, fixtureSire } from "../../../test/soporte-sire-archivo.js";
import type { SesionResuelta } from "../auth/auth.service.js";
import { CorreccionVentasService } from "./correccion.service.js";
import { aDetalleVenta, compararVenta } from "./detalle-venta.js";
import { ImportarPropuestaService } from "./importar-propuesta.service.js";

const sesion = { tenantActivo: "t-1", usuarioId: "u-1" } as SesionResuelta;
const alcance: Alcance = { tipo: "global" };
const CLIENTE = "0190a000-0000-7000-8000-0000000000c1";
const VENTA = "0190a000-0000-7000-8000-0000000000d1";

const venta = (o: Partial<VentaFila> = {}): VentaFila => ({
  id: VENTA,
  clienteId: CLIENTE,
  periodo: "202610",
  propuestaId: null,
  origen: "sire",
  clave: "01|F001|1",
  tipo: "01",
  serie: "F001",
  numero: "1",
  numeroN: 1,
  fecha: "2026-10-05",
  tipoDocContraparte: "6",
  docContraparte: "20700000096",
  moneda: "PEN",
  tipoCambio: null,
  ...CERO_13,
  valorFob: null,
  opGratuitas: null,
  creadaPor: null,
  creadaEn: new Date("2026-10-06T00:00:00Z"),
  exclusion: null,
  version: 1,
  monedaMontos: null, // 072
  corregida: false,
  ...o,
});

const xml = (totales: Partial<DetalleXml["totales"]> = {}): DetalleXml =>
  ({
    moneda: "PEN",
    items: [],
    totales: { gravado: "0.00", igv: "0.00", noGravado: "0.00", isc: "0.00", icbper: "0.00", otros: "0.00", total: "0.00", ...totales },
  }) as unknown as DetalleXml;

describe("060 R-8 · compararVenta", () => {
  const COLUMNAS = ["bi", "igv", "exportacion", "noGravado", "isc", "baseIvap", "ivap", "icbper", "otrosTributos", "total"];

  it("base e IGV incluyen su descuento: una nota con descuentos no difiere del XML", () => {
    const nc = venta({ tipo: "07", descuentoBase: "-100.00", descuentoIgv: "-18.00", total: "-118.00" });
    const r = compararVenta(nc, xml({ gravado: "-100.00", igv: "-18.00", total: "-118.00" }));
    expect(r.map((f) => f.columna)).toEqual(COLUMNAS);
    expect(r.filter((f) => f.difiere)).toEqual([]);
    expect(r.slice(0, 2).map((f) => f.sire)).toEqual(["-100.00", "-18.00"]);
  });

  it("base y descuento se suman: 100.00 y −50.00 dan 50.00; 18.00 y −9.00 dan 9.00", () => {
    const r = compararVenta(venta(DISTINTOS), xml());
    expect(r.map((f) => [f.columna, f.sire])).toEqual([
      ["bi", "50.00"], ["igv", "9.00"], ["exportacion", "7.00"], ["noGravado", "8.00"], ["isc", "11.00"],
      ["baseIvap", "200.00"], ["ivap", "8.00"], ["icbper", "0.50"], ["otrosTributos", "1.00"], ["total", "294.50"],
    ]);
  });

  it.each([xml(), null])("exportación, base IVAP e IVAP van «sin comparar», con y sin XML (%#)", (d) => {
    const r = compararVenta(venta(DISTINTOS), d);
    expect(r.filter((f) => f.sinComparar === true).map((f) => [f.columna, f.xml, f.difiere])).toEqual([
      ["exportacion", null, false], ["baseIvap", null, false], ["ivap", null, false],
    ]);
  });

  it.each([
    ["sin dato", null, null],
    ["con dato", "1950.00", "25.50"],
    ["en cero, que no es «sin dato»", "0.00", "0.00"],
  ])("informativos %s", (_n, valorFob, opGratuitas) => {
    const dto = aDetalleVenta(venta({ valorFob, opGratuitas }), "20700000002", null);
    expect(dto.informativos).toEqual({ valorFob, opGratuitas });
    expect(detalleVentaSchema.safeParse(dto).success).toBe(true);
  });
});

describe("060 R-9 · importar con comprobantes por rango", () => {
  const archivo = conCelda(fixtureSire(VENTAS_060), 3, "Nro Final (Rango)", "7");
  const withTenant = vi.fn((_c: unknown, fn: (tx: unknown) => unknown) => Promise.resolve(fn({})));
  const servicio = new ImportarPropuestaService({ withTenant } as never);

  it.each([
    ["TXT", archivo],
    ["ZIP", enZip(archivo)],
  ])("%s: 422 rango_no_soportado en la vista previa y al confirmar", async (_n, bytes) => {
    for (const r of [
      servicio.vistaPrevia(sesion, alcance, CLIENTE, "202610", bytes),
      servicio.confirmar(sesion, alcance, new Set<string>(), CLIENTE, "202610", bytes),
    ]) {
      await expect(r).rejects.toMatchObject({ codigo: "rango_no_soportado", status: 422 });
    }
  });

  it("sin rango, las cinco filas del archivo son válidas y sin advertencias", async () => {
    const r = await servicio.vistaPrevia(sesion, alcance, CLIENTE, "202610", fixtureSire(VENTAS_060));
    expect(r).toMatchObject({ validas: 5, conError: 0, conAdvertencia: 0 });
  });
});

describe("060 R-6 · vista de corregir con los doce componentes", () => {
  const withTenant = vi.fn((_c: unknown, fn: (tx: unknown) => unknown) => Promise.resolve(fn({})));
  const servicio = new CorreccionVentasService({ withTenant } as never);
  const montos = Object.fromEntries(Object.entries(DISTINTOS).filter(([k]) => k !== "total"));

  beforeEach(() => vi.mocked(leerFilaVenta).mockResolvedValue(venta({ baseGravada: "100.00", igv: "18.00", total: "118.00" }) as never));

  it("antes y después llevan los trece montos, cada uno en su campo", async () => {
    const r = await servicio.vista(sesion, alcance, new Set<string>(), CLIENTE, "202610", VENTA, { montos });
    expect(r.despues).toEqual(DISTINTOS);
    expect(r.antes).toEqual({ ...CERO_13, baseGravada: "100.00", igv: "18.00", total: "118.00" });
    expect(vistaCorregirVentaRespuestaSchema.safeParse(r).success).toBe(true);
  });
});
