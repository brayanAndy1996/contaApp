// Spec 059a · T1 (plan, «Excel»): una sola lectura (`leerFilasVentas`) repartida en «Ventas» y «Excluidas». Sin BD.
// Contrato: `ventas/exportar.service.ts` exporta `ExportarVentasService` (como `ExportarComprasService`): `new (db)` y
// `exportar(sesion, alcance, clienteId, periodo) -> { nombre, datos: Uint8Array }`, registrado como proveedor de `VentasModule`.
// La clase se toma de los proveedores del módulo: mientras no esté, cada prueba falla por eso y el paquete sigue compilando.
import "reflect-metadata";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@contapp/db", async (original) => ({
  ...(await original<typeof import("@contapp/db")>()),
  clienteVisible: vi.fn(),
  leerFilasVentas: vi.fn(),
}));

import { clienteVisible, leerFilasVentas, type Alcance } from "@contapp/db";
import type { SesionResuelta } from "../auth/auth.service.js";
import { VentasModule } from "./ventas.module.js";

type Servicio = new (db: unknown) => {
  exportar(sesion: SesionResuelta, alcance: Alcance, clienteId: string, periodo: string): Promise<{ nombre: string; datos: Uint8Array }>;
};

const CLIENTE = "0190a000-0000-7000-8000-0000000000c1";
const sesion = { tenantActivo: "0190a000-0000-7000-8000-0000000000a1", usuarioId: "0190a000-0000-7000-8000-0000000000b1" } as SesionResuelta;
const alcance: Alcance = { tipo: "global" };
const TX = { tx: true };

function armar() {
  const proveedores = Reflect.getMetadata("providers", VentasModule) as { name: string }[];
  const Clase = proveedores.find((p) => p.name === "ExportarVentasService") as unknown as Servicio | undefined;
  if (Clase === undefined) throw new Error("VentasModule aún no registra ExportarVentasService (059a T3)");
  const withTenant = vi.fn((_c: unknown, fn: (tx: unknown) => unknown) => Promise.resolve(fn(TX)));
  return new Clase({ withTenant });
}

const fila = (numero: string, exclusion: unknown) => ({
  id: `0190a000-0000-7000-8000-0000000000d${numero}`,
  origen: "sire",
  tipo: "03",
  serie: "B001",
  numero,
  fecha: "2026-10-05",
  tipoDocContraparte: "0",
  docContraparte: "-",
  moneda: "PEN",
  tipoCambio: null,
  baseGravada: "100.00",
  igv: "18.00",
  exonerada: "0.00",
  inafecta: "0.00",
  isc: "0.00",
  icbper: "0.00",
  otros: "0.00",
  exportacion: "0.00",
  descuentoBase: "0.00",
  descuentoIgv: "0.00",
  baseIvap: "0.00",
  ivap: "0.00",
  total: "118.00", version: 1,
  valorFob: null,
  opGratuitas: null,
  exclusion,
});

beforeEach(() => {
  vi.mocked(clienteVisible).mockReset().mockResolvedValue(true);
  vi.mocked(leerFilasVentas)
    .mockReset()
    .mockResolvedValue([fila("1", null), fila("2", { motivo: "x", por: sesion.usuarioId, en: new Date("2026-10-05T10:00:00Z") })] as never);
});

describe("059 · exportar ventas", () => {
  it("lee el periodo una sola vez con `leerFilasVentas` y nombra el archivo con el periodo", async () => {
    const r = await armar().exportar(sesion, alcance, CLIENTE, "202610");
    expect(r.nombre).toBe("ventas-202610.xlsx");
    expect(Buffer.from(r.datos.subarray(0, 2)).toString("latin1")).toBe("PK");
    expect(leerFilasVentas).toHaveBeenCalledTimes(1);
    expect(leerFilasVentas).toHaveBeenCalledWith(TX, CLIENTE, "202610");
  });

  it("un cliente fuera del alcance es 404 y no lee ventas", async () => {
    vi.mocked(clienteVisible).mockResolvedValue(false);
    const servicio = armar();
    await expect(servicio.exportar(sesion, alcance, CLIENTE, "202610")).rejects.toMatchObject({ codigo: "no_encontrado" });
    expect(leerFilasVentas).not.toHaveBeenCalled();
  });
});
