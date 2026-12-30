import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import * as shared from "../index.js";

// Spec 072, corte 2 · B2 (rojo). Contratos HTTP de las ventas en dólares (plan-corte2 «HTTP»). Los esquemas se leen por nombre para
// que la falta de uno no tumbe el resto. Nombres que fijan estas pruebas para B5 (como los de compras):
//  - vistaSolesVentaSchema: {moneda: "USD", tipoCambio (> 0), montos: subconjunto de los 12 componentes}; descarta lo demás,
//    también el total. vistaSolesVentaRespuestaSchema: {montos: los 12 y el total}.
//  - monedaMontosVentaSchema (`POST …/ventas/:id/moneda-montos`): ESTRICTO, {versionBase, decision: "convertir"|"ya_en_soles"}.
//  - ESTADOS_MONTOS_VENTA = en_soles, por_confirmar (el `estadoMontos` de `VentaDto`).
//  - resumenVentasSchema.porConfirmar: entero >= 0, 0 si no viene.
//  - versionVentaSchema.monedaMontos: "PEN"|"USD", la moneda de los montos de esa versión; "PEN" si no viene.
//  - Lupa de ventas: comparacion[].xmlOriginal opcional y `comparable`, true si no viene.
interface Esquema {
  safeParse: (v: unknown) => { success: boolean; data?: unknown };
}
const exportado = <T>(nombre: string): T => {
  const v = (shared as unknown as Record<string, unknown>)[nombre];
  if (v === undefined) throw new Error(`@contapp/shared aún no exporta ${nombre} (B5)`);
  return v as T;
};
const ok = (nombre: string, v: unknown) => exportado<Esquema>(nombre).safeParse(v).success;
const datos = (nombre: string, v: unknown) => {
  const r = exportado<Esquema>(nombre).safeParse(v);
  expect(r.success).toBe(true);
  return r.data as Record<string, unknown>;
};

const COMPONENTES = [
  "baseGravada", "igv", "exonerada", "inafecta", "isc", "icbper", "otros", "exportacion", "descuentoBase", "descuentoIgv",
  "baseIvap", "ivap",
] as const;
const montos = (o: Record<string, string> = {}) => ({ ...Object.fromEntries([...COMPONENTES, "total"].map((c) => [c, "0.00"])), ...o });

describe("POST …/ventas/vista-soles", () => {
  const cuerpo = { moneda: "USD", tipoCambio: "3.750", montos: { baseGravada: "100.03", igv: "18.01" } };

  it("acepta dólares con tipo de cambio y montos parciales como cadenas", () => {
    expect(datos("vistaSolesVentaSchema", cuerpo)).toEqual(cuerpo);
  });

  it.each(COMPONENTES)("conserva el componente %s", (c) => {
    const v = { ...cuerpo, montos: { [c]: "-20.00" } };
    expect(datos("vistaSolesVentaSchema", v)).toEqual(v);
  });

  it("descarta el total y las claves ajenas (no viajan)", () => {
    const d = datos("vistaSolesVentaSchema", { ...cuerpo, tenantId: randomUUID(), montos: { ...cuerpo.montos, total: "1.00" } });
    expect(d).toEqual(cuerpo);
  });

  it.each([
    ["moneda PEN", { moneda: "PEN" }],
    ["sin tipo de cambio", { tipoCambio: undefined }],
    ["tipo de cambio cero", { tipoCambio: "0.000" }],
    ["tipo de cambio number", { tipoCambio: 3.75 }],
    ["tipo de cambio con 4 decimales", { tipoCambio: "3.7501" }],
    ["monto number", { montos: { baseGravada: 100 } }],
    ["monto con 3 decimales", { montos: { exportacion: "533.335" } }],
    ["sin montos", { montos: undefined }],
  ])("rechaza %s", (_caso, cambio) => {
    expect(ok("vistaSolesVentaSchema", cuerpo)).toBe(true);
    expect(ok("vistaSolesVentaSchema", { ...cuerpo, ...cambio })).toBe(false);
  });

  it("la respuesta trae los 12 componentes y el total como cadenas", () => {
    const r = { montos: montos({ baseGravada: "375.11", igv: "67.54", total: "442.65" }) };
    expect(datos("vistaSolesVentaRespuestaSchema", r)).toEqual(r);
    expect(ok("vistaSolesVentaRespuestaSchema", { montos: { ...r.montos, total: 442.65 } })).toBe(false);
    const sinIvap = Object.fromEntries(Object.entries(r.montos).filter(([k]) => k !== "ivap"));
    expect(ok("vistaSolesVentaRespuestaSchema", { montos: sinIvap })).toBe(false);
  });
});

describe("POST …/ventas/:id/moneda-montos", () => {
  it.each(["convertir", "ya_en_soles"])("acepta la decisión %s", (decision) => {
    expect(datos("monedaMontosVentaSchema", { versionBase: 1, decision })).toEqual({ versionBase: 1, decision });
  });

  it.each([undefined, "", "confirmar", "CONVERTIR", true, null])("rechaza decision = %j", (decision) => {
    expect(ok("monedaMontosVentaSchema", { versionBase: 1, decision: "convertir" })).toBe(true);
    expect(ok("monedaMontosVentaSchema", { versionBase: 1, decision })).toBe(false);
  });

  it.each([
    ["sin versión base", { versionBase: undefined }],
    ["versión 0", { versionBase: 0 }],
    ["con tipo de cambio", { tipoCambio: "3.750" }],
    ["con montos", { montos: {} }],
    ["con el estudio", { tenantId: randomUUID() }],
  ])("es estricto: rechaza %s", (_caso, cambio) => {
    expect(ok("monedaMontosVentaSchema", { versionBase: 1, decision: "convertir" })).toBe(true);
    expect(ok("monedaMontosVentaSchema", { versionBase: 1, decision: "convertir", ...cambio })).toBe(false);
  });
});

describe("estado de los montos en el listado, el resumen y el historial", () => {
  it("una venta está en soles o por confirmar (no hay «por revisar»)", () => {
    expect([...exportado<readonly string[]>("ESTADOS_MONTOS_VENTA")].sort()).toEqual(["en_soles", "por_confirmar"]);
  });

  const resumen = (o: Record<string, unknown> = {}) => ({
    porTipo: [],
    total: { ...montos(), cantidad: 0 },
    sinConvertir: [],
    avisos: [],
    estado: "abierto",
    por: null,
    autor: null,
    en: null,
    excluidas: 0,
    columnasEnUso: [],
    ...o,
  });

  it("resumen: porConfirmar es 0 si no viene y se conserva", () => {
    expect(datos("resumenVentasSchema", resumen()).porConfirmar).toBe(0);
    expect(datos("resumenVentasSchema", resumen({ porConfirmar: 3 })).porConfirmar).toBe(3);
  });

  it.each([-1, 1.5, "2", null])("resumen: rechaza porConfirmar = %j", (porConfirmar) => {
    expect(ok("resumenVentasSchema", resumen())).toBe(true);
    expect(ok("resumenVentasSchema", resumen({ porConfirmar }))).toBe(false);
  });

  const version = (o: Record<string, unknown> = {}) => ({
    n: 2,
    accion: "convertir",
    montos: montos(),
    autor: null,
    en: "2026-12-30T10:00:00.000Z",
    ...o,
  });

  it.each(["convertir", "confirmar"])("la versión con accion %s es válida", (accion) => {
    expect(ok("versionVentaSchema", version({ accion }))).toBe(true);
  });

  it("cada versión dice en qué moneda están sus montos; PEN si no viene", () => {
    expect(datos("versionVentaSchema", version({ accion: "original" })).monedaMontos).toBe("PEN");
    expect(datos("versionVentaSchema", version({ accion: "original", monedaMontos: "USD" })).monedaMontos).toBe("USD");
    expect(ok("versionVentaSchema", version({ accion: "original", monedaMontos: "EUR" }))).toBe(false);
  });
});

describe("lupa de ventas: el XML en dólares convertido (R-11, CA-15)", () => {
  const detalle = (o: Record<string, unknown> = {}) => ({
    cabecera: {
      ruc: "20700000011",
      contraparte: { docTipo: "0", docNumero: "-", razonSocial: null, consumidorFinal: true },
      tipo: "03",
      serie: "B001",
      numero: "291",
      fecha: "2026-10-05",
      moneda: "USD",
      tipoCambio: "3.750",
      origen: "sire",
      origenSerie: null,
      noCuadra: false,
      excluida: false,
    },
    items: [],
    comparacion: [{ columna: "bi", sire: "375.11", xml: "375.11", difiere: false }],
    xml: { estado: "sin_xml" },
    ...o,
  });

  it("conserva xmlOriginal (dólares) junto a xml (soles)", () => {
    const comparacion = [{ columna: "bi", sire: "375.11", xml: "375.11", xmlOriginal: "100.03", difiere: false }];
    expect(datos("detalleVentaSchema", detalle({ comparacion })).comparacion).toEqual(comparacion);
    expect(ok("detalleVentaSchema", detalle({ comparacion: [{ ...comparacion[0], xmlOriginal: 100.03 }] }))).toBe(false);
  });

  it("comparable es true si no viene y conserva false", () => {
    expect(datos("detalleVentaSchema", detalle()).comparable).toBe(true);
    expect(datos("detalleVentaSchema", detalle({ comparable: false })).comparable).toBe(false);
    expect(ok("detalleVentaSchema", detalle({ comparable: "false" }))).toBe(false);
  });
});
