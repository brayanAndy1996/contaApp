import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import * as shared from "../index.js";

// Spec 058a · T1 (rojo). Contratos de la grilla de compras (plan «Contratos · shared»; CA-3, CA-4, R-1 a R-4). Se leen por
// nombre del índice del paquete para que el typecheck no dependa de que ya existan:
//  - motivoExclusionSchema: sin caracteres de control → trim → 1 a 200, con algo visible (no solo \p{Z} o \p{Cf}).
//  - excluirCompraSchema y masivaExcluirSchema exigen `motivo` (con ese esquema).
//  - filaCompraVistaSchema suma glosa: {texto ≤ 200, mas: entero ≥ 0} | null (por defecto null) y corregida (por defecto false).
//  - estadoDeCompra(fila): "excluida" | "con_observacion" | "ok"; origenDeCompra(fila): "a_mano" | "sunat" | "sunat_corregida".
//  - ORDENES_COMPRAS; listarComprasSchema suma orden (por defecto "fecha") y sentido (por defecto "asc").
//  - totalesComprasQuerySchema: los filtros, sin cursor, limite, orden ni sentido.
//  - totalesComprasSchema: {n, casilleros, porConfirmar, sinConvertir}, los tres contadores enteros ≥ 0.
type Resultado = { success: boolean; data?: unknown; error?: { issues: { path: PropertyKey[] }[] } };
const exportado = <T>(nombre: string): T => {
  const v = (shared as Record<string, unknown>)[nombre];
  if (v === undefined) throw new Error(`@contapp/shared aun no exporta ${nombre} (implementacion pendiente, T2)`);
  return v as T;
};
const analizar = (nombre: string, v: unknown): Resultado => exportado<{ safeParse: (v: unknown) => Resultado }>(nombre).safeParse(v);
const ok = (nombre: string, v: unknown) => analizar(nombre, v).success;
const datos = (nombre: string, v: unknown) => {
  const r = analizar(nombre, v);
  expect(r.success).toBe(true);
  return r.data as Record<string, unknown>;
};

const ITEMS = [{ compraId: randomUUID(), versionBase: 1 }];
const CUERPOS = [
  ["excluirCompraSchema", { versionBase: 1 }],
  ["masivaExcluirSchema", { items: ITEMS }],
] as const;

describe("motivoExclusionSchema (R-4)", () => {
  it.each([
    ["un carácter", "a", "a"],
    ["200 caracteres", "a".repeat(200), "a".repeat(200)],
    ["recortado", "  gasto personal  ", "gasto personal"],
    ["200 rodeados de espacios", `  ${"a".repeat(200)}  `, "a".repeat(200)],
    ["texto con un invisible en medio", "no\u200bva", "no\u200bva"],
    ["tildes y comillas", "No es del giro: «zapatilla»", "No es del giro: «zapatilla»"],
    ["solo un signo", "-", "-"],
  ])("acepta %s", (_n, entrada, salida) => {
    const r = analizar("motivoExclusionSchema", entrada);
    expect(r.success).toBe(true);
    expect(r.data).toBe(salida);
  });

  it.each([
    ["vacío", ""],
    ["solo espacios", "     "],
    ["solo separadores Unicode", "\u00a0\u3000\u2003"],
    ["solo invisibles de formato", "\u200b\u00ad\u2060"],
    ["invisibles y espacios", " \u200b \u200e "],
    ["201 caracteres", "a".repeat(201)],
    ["salto de línea al inicio (se rechaza antes de recortar)", "\nmotivo"],
    ["tabulación al final", "motivo\t"],
    ["NUL", "mo\u0000tivo"],
    ["un número", 5],
    ["null", null],
    ["ausente", undefined],
  ])("rechaza %s", (_n, entrada) => {
    expect(ok("motivoExclusionSchema", entrada)).toBe(false);
  });
});

describe.each(CUERPOS)("%s: motivo obligatorio (CA-4)", (esquema, base) => {
  it.each([
    ["sin motivo", base],
    ["motivo vacío", { ...base, motivo: "" }],
    ["motivo de espacios", { ...base, motivo: "   " }],
    ["motivo invisible", { ...base, motivo: "\u200b\u200b" }],
    ["motivo null", { ...base, motivo: null }],
    ["201 caracteres", { ...base, motivo: "a".repeat(201) }],
  ])("rechaza %s, señalando el motivo", (_n, cuerpo) => {
    const r = analizar(esquema, cuerpo);
    expect(r.success).toBe(false);
    expect(r.error?.issues.some((i) => i.path[0] === "motivo")).toBe(true);
  });

  it("acepta 200 y entrega el motivo recortado", () => {
    expect(datos(esquema, { ...base, motivo: "  no es del giro " }).motivo).toBe("no es del giro");
    expect(ok(esquema, { ...base, motivo: "a".repeat(200) })).toBe(true);
  });
});

const CERO = "0.00";
const montos = () =>
  Object.fromEntries(
    ["biDg", "igvDg", "biDgng", "igvDgng", "biDng", "igvDng", "noGravado", "isc", "icbper", "otrosTributos", "total"].map((c) => [c, CERO]),
  );
const fila = (o: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  origen: "sire",
  tipo: "01",
  serie: "F001",
  numero: "1",
  proveedor: { tipo: "6", numero: "20100070970", razonSocial: "PROVEEDOR SINTETICO SAC" },
  fecha: "2026-10-05",
  moneda: "PEN",
  tipoCambio: null,
  version: 1,
  montos: montos(),
  excluida: false,
  motivo: null,
  clasificada: false,
  proveedorNuevo: false,
  hallazgos: [],
  ...o,
});
const hallazgo = {
  regla: "R-ISC",
  destino: null,
  explicacion: "texto",
  sugerencia: null,
  requiereConfirmacion: false,
  dato: null,
  masiva: false,
};

describe("filaCompraVistaSchema: glosa y corregida (CA-3)", () => {
  it("sin ellas (servidor anterior): glosa null y corregida false, también en listado y detalle", () => {
    expect(datos("filaCompraVistaSchema", fila())).toMatchObject({ glosa: null, corregida: false });
    const l = datos("listadoComprasSchema", { filas: [fila()], siguiente: null }) as { filas: unknown[] };
    expect(l.filas[0]).toMatchObject({ glosa: null, corregida: false });
  });

  it("con ellas las conserva", () => {
    const glosa = { texto: "Zapatillas", mas: 2 };
    expect(datos("filaCompraVistaSchema", fila({ glosa, corregida: true }))).toMatchObject({ glosa, corregida: true });
    expect(datos("filaCompraVistaSchema", fila({ glosa: null })).glosa).toBeNull();
    expect(ok("filaCompraVistaSchema", fila({ glosa: { texto: "a".repeat(200), mas: 0 } }))).toBe(true);
  });

  it.each([
    ["glosa de 201", { glosa: { texto: "a".repeat(201), mas: 0 } }],
    ["mas negativo", { glosa: { texto: "x", mas: -1 } }],
    ["mas decimal", { glosa: { texto: "x", mas: 1.5 } }],
    ["glosa sin mas", { glosa: { texto: "x" } }],
    ["glosa como texto", { glosa: "x" }],
    ["corregida como texto", { corregida: "true" }],
  ])("rechaza %s", (_n, o) => {
    // La fila sin el cambio es válida: lo que falla es el campo nuevo.
    expect(ok("filaCompraVistaSchema", fila())).toBe(true);
    expect(ok("filaCompraVistaSchema", fila(o))).toBe(false);
  });
});

describe("estadoDeCompra (R-1)", () => {
  const estado = (o: Record<string, unknown>) =>
    exportado<(f: unknown) => string>("estadoDeCompra")(datos("filaCompraVistaSchema", fila(o)));

  it.each([
    ["sin hallazgos y en soles", {}, "ok"],
    ["con hallazgos", { hallazgos: [hallazgo] }, "con_observacion"],
    ["montos por confirmar", { moneda: "USD", estadoMontos: "por_confirmar" }, "con_observacion"],
    ["montos por revisar", { moneda: "USD", estadoMontos: "por_revisar" }, "con_observacion"],
    ["excluida", { excluida: true }, "excluida"],
    ["excluida con hallazgos y por revisar", { excluida: true, hallazgos: [hallazgo], estadoMontos: "por_revisar" }, "excluida"],
  ])("%s", (_n, o, quiero) => {
    expect(estado(o)).toBe(quiero);
  });
});

describe("origenDeCompra (R-1, CA-3)", () => {
  const origen = (o: Record<string, unknown>) =>
    exportado<(f: unknown) => string>("origenDeCompra")(datos("filaCompraVistaSchema", fila(o)));

  it.each([
    ["agregada", { origen: "agregada" }, "a_mano"],
    ["agregada marcada como corregida", { origen: "agregada", corregida: true }, "a_mano"],
    ["de SUNAT", {}, "sunat"],
    ["de SUNAT corregida", { corregida: true }, "sunat_corregida"],
    ["de SUNAT deshecha la corrección", { corregida: false, version: 3 }, "sunat"],
  ])("%s", (_n, o, quiero) => {
    expect(origen(o)).toBe(quiero);
  });
});

const ORDENES = [
  "tipo",
  "comprobante",
  "proveedor",
  "fecha",
  "vencimiento",
  "tipoCambio",
  "glosa",
  "estado",
  "origen",
  "moneda",
  "destino",
  "alertas",
  "biDg",
  "igvDg",
  "biDgng",
  "igvDgng",
  "biDng",
  "igvDng",
  "noGravado",
  "isc",
  "icbper",
  "otrosTributos",
  "total",
];

describe("ORDENES_COMPRAS y listarComprasSchema (R-3)", () => {
  it("son las 23 columnas ordenables, sin repetir", () => {
    expect([...exportado<readonly string[]>("ORDENES_COMPRAS")].sort()).toEqual([...ORDENES].sort());
  });

  it("por defecto, fecha ascendente", () => {
    expect(datos("listarComprasSchema", {})).toEqual({ orden: "fecha", sentido: "asc" });
  });

  it.each(ORDENES)("acepta orden %s en ambos sentidos", (orden) => {
    for (const sentido of ["asc", "desc"]) expect(datos("listarComprasSchema", { orden, sentido })).toMatchObject({ orden, sentido });
  });

  it.each(["", "id", "serie", "BIDG", "total desc", "fecha;drop table compra", 1, null, ["total"]])("rechaza orden %j", (orden) => {
    expect(ok("listarComprasSchema", { orden })).toBe(false);
  });

  it.each(["", "ASC", "ascendente", "-1", 1, null])("rechaza sentido %j", (sentido) => {
    expect(ok("listarComprasSchema", { sentido })).toBe(false);
  });
});

describe("totalesComprasQuerySchema (R-2)", () => {
  const filtros = {
    vista: "excluidas",
    alertas: "true",
    proveedorNuevo: "false",
    segunHistorial: "true",
    regla: "R-STD",
    montos: "por_revisar",
    q: "F001",
  };

  it("sin filtros es un objeto vacío", () => {
    expect(datos("totalesComprasQuerySchema", {})).toEqual({});
  });

  it("acepta los mismos filtros que el listado, con sus conversiones", () => {
    expect(datos("totalesComprasQuerySchema", filtros)).toEqual({ ...filtros, alertas: true, proveedorNuevo: false, segunHistorial: true });
  });

  it("descarta cursor, limite, orden y sentido", () => {
    expect(datos("totalesComprasQuerySchema", { cursor: "abc", limite: "10", orden: "total", sentido: "desc", q: "x" })).toEqual({ q: "x" });
  });

  it.each([{ vista: "todas" }, { alertas: "1" }, { regla: "R-XXX" }, { montos: "en_soles" }, { q: "a\u0000" }, { q: "a".repeat(101) }])(
    "rechaza %j",
    (q) => {
      expect(ok("totalesComprasQuerySchema", q)).toBe(false);
    },
  );
});

describe("totalesComprasSchema (R-2, CA-1)", () => {
  const totales = (o: Record<string, unknown> = {}) => ({ n: 3, casilleros: montos(), porConfirmar: 1, sinConvertir: 0, ...o });

  it("acepta la respuesta completa", () => {
    expect(datos("totalesComprasSchema", totales())).toEqual(totales());
  });

  it.each([
    ["sin n", { n: undefined }],
    ["n negativo", { n: -1 }],
    ["porConfirmar decimal", { porConfirmar: 1.5 }],
    ["sin sinConvertir", { sinConvertir: undefined }],
    ["un monto como number", { casilleros: { ...montos(), total: 420 } }],
    ["sin un casillero", { casilleros: { ...montos(), isc: undefined } }],
  ])("rechaza %s", (_n, o) => {
    expect(ok("totalesComprasSchema", totales())).toBe(true);
    expect(ok("totalesComprasSchema", totales(o))).toBe(false);
  });
});
