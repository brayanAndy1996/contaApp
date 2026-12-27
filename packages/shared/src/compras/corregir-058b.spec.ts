import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import * as shared from "../index.js";

// Spec 058b · B1 (rojo). Contratos HTTP de corregir la fecha y el TC (plan «HTTP»; R-6, R-7, R-10, R-11). Los esquemas nuevos se
// leen por nombre del índice del paquete para que el typecheck no dependa de que ya existan:
//  - corregirCompraSchema: {versionBase, fecha?, tipoCambio?, soles?: "convertir" | "mantener"}; fecha AAAA-MM-DD real y
//    tipoCambio como cadena de hasta 3 decimales. El rango (1.000 a 9.999) y «sin cambios» los rechaza el dominio.
//  - vistaCorregirCompraSchema: lo mismo sin versionBase.
//  - vistaCorregirRespuestaSchema: {antes: {fecha, tipoCambio, montos}, despues (igual) | null, dolares: montos | null,
//    eleccion: "sin_tc" | "soles_editados" | null, cuadre | null, avisos: ("igv_no_cuadra" | "revisa_tipo_cambio")[]}.
//  - ACCIONES_VERSION suma "corregir"; versionCompraVistaSchema suma fecha? y tipoCambio? (string | null).
//  - CODIGOS_AVISO_ARCHIVO suma "FECHA_CORREGIDA" y "TC_CORREGIDO".
type Resultado = { success: boolean; data?: unknown };
const exportado = <T>(nombre: string): T => {
  const v = (shared as Record<string, unknown>)[nombre];
  if (v === undefined) throw new Error(`@contapp/shared aun no exporta ${nombre} (implementacion pendiente, B2)`);
  return v as T;
};
const analizar = (nombre: string, v: unknown): Resultado => exportado<{ safeParse: (v: unknown) => Resultado }>(nombre).safeParse(v);
const datos = (nombre: string, v: unknown) => {
  const r = analizar(nombre, v);
  expect(r.success).toBe(true);
  return r.data;
};

const montos = {
  biDg: "370.00", igvDg: "66.60", biDgng: "0.00", igvDgng: "0.00", biDng: "0.00", igvDng: "0.00",
  noGravado: "0.00", isc: "0.00", icbper: "0.00", otrosTributos: "0.00", total: "436.60",
};

describe.each([
  ["corregirCompraSchema", { versionBase: 1 }],
  ["vistaCorregirCompraSchema", {}],
])("%s", (nombre, base) => {
  it.each([
    { fecha: "2026-12-28" },
    { tipoCambio: "3.750" },
    { fecha: "2026-12-28", tipoCambio: "3.75", soles: "convertir" },
    { tipoCambio: "3.750", soles: "mantener" },
  ])("acepta %j", (cambios) => {
    expect(datos(nombre, { ...base, ...cambios })).toEqual({ ...base, ...cambios });
  });

  it.each([
    ["fecha con barras", { fecha: "28/12/2026" }],
    ["fecha que no existe", { fecha: "2026-02-30" }],
    ["TC como number", { tipoCambio: 3.75 }],
    ["TC con 4 decimales", { tipoCambio: "3.7501" }],
    ["TC con letras", { tipoCambio: "abc" }],
    ["elección desconocida", { tipoCambio: "3.750", soles: "recalcular" }],
  ])("rechaza %s", (_n, cambios) => {
    exportado(nombre);
    expect(analizar(nombre, { ...base, ...cambios }).success).toBe(false);
  });

  it("descarta lo que no es suyo: montos, tenantId u origen nunca viajan", () => {
    const cuerpo = { ...base, fecha: "2026-12-28", montos: { biDg: "1.00" }, tenantId: randomUUID(), origen: "agregada" };
    expect(datos(nombre, cuerpo)).toEqual({ ...base, fecha: "2026-12-28" });
  });
});

describe("versionBase", () => {
  it.each([{}, { versionBase: 0 }, { versionBase: "1" }])("corregir la exige: %j se rechaza", (base) => {
    exportado("corregirCompraSchema");
    expect(analizar("corregirCompraSchema", { ...base, fecha: "2026-12-28" }).success).toBe(false);
  });

  it("la vista no la lleva: se descarta", () => {
    expect(datos("vistaCorregirCompraSchema", { versionBase: 3, fecha: "2026-12-28" })).toEqual({ fecha: "2026-12-28" });
  });
});

describe("vistaCorregirRespuestaSchema", () => {
  const estado = { fecha: "2026-10-05", tipoCambio: "3.700", montos };
  const completa = {
    antes: estado,
    despues: { ...estado, tipoCambio: "3.750", montos: { ...montos, biDg: "375.00", igvDg: "67.50", total: "442.50" } },
    dolares: { ...montos, biDg: "100.00", igvDg: "18.00", total: "118.00" },
    eleccion: null,
    cuadre: { cuadra: true, celdas: [{ columna: "igvDg", cuadra: true, explicacion: null }] },
    avisos: ["igv_no_cuadra", "revisa_tipo_cambio"],
  };
  const pideEleccion = { antes: estado, despues: null, dolares: null, eleccion: "soles_editados", cuadre: null, avisos: [] };

  it.each([
    ["completa", completa],
    ["que pide elegir (soles editados)", pideEleccion],
    ["que pide elegir (sin TC)", { ...pideEleccion, antes: { ...estado, tipoCambio: null }, eleccion: "sin_tc" }],
  ])("acepta la %s", (_n, v) => {
    expect(datos("vistaCorregirRespuestaSchema", v)).toEqual(v);
  });

  it.each([
    ["un monto como number", { ...completa, dolares: { ...completa.dolares, total: 118 } }],
    ["una elección desconocida", { ...pideEleccion, eleccion: "otra" }],
    ["un aviso desconocido", { ...completa, avisos: ["otro"] }],
    ["sin antes", { ...pideEleccion, antes: undefined }],
  ])("rechaza %s", (_n, v) => {
    exportado("vistaCorregirRespuestaSchema");
    expect(analizar("vistaCorregirRespuestaSchema", v).success).toBe(false);
  });
});

describe("historial (R-11)", () => {
  const version = {
    n: 2, accion: "corregir", operacionId: randomUUID(), usuarioId: randomUUID(), autor: null,
    creadaEn: "2026-12-27T10:00:00.000Z", excluida: false, motivo: null, clasificada: false, montos,
  };

  it("ACCIONES_VERSION suma «corregir»", () => {
    expect(shared.ACCIONES_VERSION).toContain("corregir");
  });

  it.each([{ fecha: "2026-12-28", tipoCambio: "3.750" }, { fecha: "2026-12-28", tipoCambio: null }, {}])(
    "una versión conserva fecha y TC, que son opcionales: %j",
    (extra) => {
      expect(shared.versionCompraVistaSchema.parse({ ...version, ...extra })).toEqual({ ...version, ...extra });
    },
  );
});

describe("avisos del previo (P-2)", () => {
  it.each(["FECHA_CORREGIDA", "TC_CORREGIDO"])("el aviso %s es válido", (codigo) => {
    expect(shared.CODIGOS_AVISO_ARCHIVO).toContain(codigo);
    const aviso = { filaId: randomUUID(), comprobante: "F001-1", codigo, explicacion: "x" };
    expect(shared.avisoPrevioSchema.parse(aviso)).toEqual(aviso);
  });
});
