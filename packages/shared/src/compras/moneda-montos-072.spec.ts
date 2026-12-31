import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import * as shared from "../index.js";

// Spec 072 · T3 (rojo). Contratos HTTP (plan 072, «Contratos: HTTP»). Todo campo nuevo es opcional o tiene valor por defecto.
// Nombres que fijan estas pruebas (T5): `masivaMonedaMontosSchema` {items, decision: "convertir"|"ya_en_soles"},
// `vistaSolesSchema` {moneda: "USD", tipoCambio, montos}, `vistaSolesRespuestaSchema` {montos: 10 columnas y total}.
interface Esquema {
  safeParse: (v: unknown) => { success: boolean; data?: unknown };
}
const esquema = (nombre: string): Esquema => {
  const s = (shared as unknown as Record<string, unknown>)[nombre];
  if (s === undefined) throw new Error(`@contapp/shared aún no exporta ${nombre} (T5)`);
  return s as Esquema;
};
const ok = (nombre: string, v: unknown) => esquema(nombre).safeParse(v).success;
const datos = (nombre: string, v: unknown) => {
  const r = esquema(nombre).safeParse(v);
  expect(r.success).toBe(true);
  return r.data as Record<string, unknown>;
};

const CERO = "0.00";
const montos = (o: Record<string, string> = {}) => ({
  biDg: CERO,
  igvDg: CERO,
  biDgng: CERO,
  igvDgng: CERO,
  biDng: CERO,
  igvDng: CERO,
  noGravado: CERO,
  isc: CERO,
  icbper: CERO,
  otrosTributos: CERO,
  total: CERO,
  ...o,
});
const item = () => ({ compraId: randomUUID(), versionBase: 1 });
const fila = (o: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  origen: "agregada",
  tipo: "01",
  serie: "F001",
  numero: "1",
  proveedor: { tipo: "6", numero: "20701000260", razonSocial: "PROVEEDOR SINTETICO SAC" },
  fecha: "2026-10-05",
  moneda: "USD",
  tipoCambio: "3.750",
  version: 1,
  montos: montos({ biDg: "100.00", igvDg: "18.00", total: "118.00" }),
  excluida: false,
  motivo: null,
  clasificada: false,
  proveedorNuevo: false,
  hallazgos: [],
  ...o,
});
const version = (o: Record<string, unknown> = {}) => ({
  n: 2,
  accion: "original",
  operacionId: null,
  usuarioId: null,
  autor: null,
  creadaEn: "2026-11-06T12:00:00.000Z",
  excluida: false,
  motivo: null,
  clasificada: false,
  montos: montos(),
  ...o,
});

describe("acciones y rechazos nuevos", () => {
  it.each(["convertir_soles", "confirmar_soles"])("la versión con accion %s es válida", (accion) => {
    expect(shared.ACCIONES_VERSION).toContain(accion);
    expect(ok("versionCompraVistaSchema", version({ accion }))).toBe(true);
  });
  it("el informe de una masiva admite montos_ya_confirmados", () => {
    const informe = { operacionId: null, aplicadas: 0, rechazadas: [{ compraId: randomUUID(), codigo: "montos_ya_confirmados" }] };
    expect(ok("informeMasivaSchema", informe)).toBe(true);
  });
});

describe("POST …/compras/masivas/moneda-montos", () => {
  it.each(["convertir", "ya_en_soles"])("acepta decision %s y descarta claves ajenas", (decision) => {
    const d = datos("masivaMonedaMontosSchema", { items: [item()], decision, tenantId: randomUUID(), tipoCambio: "9.999" });
    expect(Object.keys(d).sort()).toEqual(["decision", "items"]);
    expect(d.decision).toBe(decision);
  });
  it.each([undefined, "", "soles", "CONVERTIR", true, null])("rechaza decision = %j", (decision) => {
    expect(ok("masivaMonedaMontosSchema", { items: [item()], decision })).toBe(false);
  });
  it("de 1 a 5.000 filas sin compraId repetido", () => {
    const lote = (n: number) => ({ items: Array.from({ length: n }, item), decision: "convertir" });
    expect(ok("masivaMonedaMontosSchema", lote(5000))).toBe(true);
    expect(ok("masivaMonedaMontosSchema", lote(5001))).toBe(false);
    expect(ok("masivaMonedaMontosSchema", lote(0))).toBe(false);
    const uno = item();
    expect(ok("masivaMonedaMontosSchema", { items: [uno, { ...uno, versionBase: 2 }], decision: "convertir" })).toBe(false);
  });
});

describe("POST …/compras/vista-soles", () => {
  const cuerpo = { moneda: "USD", tipoCambio: "3.750", montos: { biDg: "100.00", igvDg: "18.00" } };
  it("acepta dólares con tipo de cambio y montos parciales como cadenas", () => {
    expect(datos("vistaSolesSchema", cuerpo)).toEqual(cuerpo);
  });
  it.each([
    ["moneda PEN", { moneda: "PEN" }],
    ["sin tipo de cambio", { tipoCambio: undefined }],
    ["tipo de cambio cero", { tipoCambio: "0.000" }],
    ["tipo de cambio number", { tipoCambio: 3.75 }],
    ["tipo de cambio con 4 decimales", { tipoCambio: "3.7501" }],
    ["monto number", { montos: { biDg: 100 } }],
    ["monto con 3 decimales", { montos: { biDg: "100.005" } }],
    ["sin montos", { montos: undefined }],
  ])("rechaza %s", (_caso, cambio) => {
    expect(ok("vistaSolesSchema", cuerpo)).toBe(true);
    expect(ok("vistaSolesSchema", { ...cuerpo, ...cambio })).toBe(false);
  });
  it("la respuesta trae las 10 columnas y el total como cadenas", () => {
    const r = { montos: montos({ biDg: "375.00", igvDg: "67.50", total: "442.50" }) };
    expect(datos("vistaSolesRespuestaSchema", r)).toEqual(r);
    expect(ok("vistaSolesRespuestaSchema", { montos: { ...r.montos, total: 442.5 } })).toBe(false);
  });
});

describe("GET …/compras: filtro montos y estadoMontos", () => {
  it.each(["por_confirmar", "por_revisar"])("el filtro admite %s", (m) => {
    expect(datos("listarComprasSchema", { montos: m }).montos).toBe(m);
  });
  it.each(["en_soles", "", "todos", true])("el filtro rechaza montos = %j", (m) => {
    expect(ok("listarComprasSchema", { montos: m })).toBe(false);
  });
  it("sin filtro no aparece la clave", () => {
    expect("montos" in datos("listarComprasSchema", {})).toBe(false);
  });
  it("estadoMontos es en_soles por defecto, también en el listado y el detalle", () => {
    expect(datos("filaCompraVistaSchema", fila()).estadoMontos).toBe("en_soles");
    const l = datos("listadoComprasSchema", { filas: [fila()], siguiente: null }) as { filas: { estadoMontos: string }[] };
    expect(l.filas[0]?.estadoMontos).toBe("en_soles");
    const d = datos("detalleCompraSchema", { original: version({ n: 1 }), vigente: fila(), versiones: [], hallazgos: [] }) as {
      vigente: { estadoMontos: string };
    };
    expect(d.vigente.estadoMontos).toBe("en_soles");
  });
  it.each(["en_soles", "por_confirmar", "por_revisar"])("la fila conserva estadoMontos %s", (estadoMontos) => {
    expect(datos("filaCompraVistaSchema", fila({ estadoMontos })).estadoMontos).toBe(estadoMontos);
  });
  it("rechaza un estadoMontos desconocido", () => {
    expect(ok("filaCompraVistaSchema", fila({ estadoMontos: "dolares" }))).toBe(false);
  });
});

describe("GET …/compras/resumen: montosUsd", () => {
  const casilleros = montos();
  const resumen = (o: Record<string, unknown> = {}) => ({
    estado: "abierto",
    por: null,
    autor: null,
    en: null,
    casilleros: { original: casilleros, vigente: casilleros, diferencia: casilleros },
    conIgv: { n: 0, casilleros },
    sinIgv: { n: 0, casilleros },
    filasSinConvertir: [],
    ...o,
  });
  it("por defecto es cero", () => {
    expect(datos("resumenComprasSchema", resumen()).montosUsd).toEqual({ porConfirmar: 0, porRevisar: 0 });
  });
  it("conserva los conteos", () => {
    const montosUsd = { porConfirmar: 2, porRevisar: 4 };
    expect(datos("resumenComprasSchema", resumen({ montosUsd })).montosUsd).toEqual(montosUsd);
  });
  it.each([{ porConfirmar: -1, porRevisar: 0 }, { porConfirmar: 1.5, porRevisar: 0 }, { porConfirmar: 1 }, null])(
    "rechaza montosUsd = %j",
    (montosUsd) => {
      expect(ok("resumenComprasSchema", resumen({ montosUsd }))).toBe(false);
    },
  );
});

describe("lupa: comparable", () => {
  const detalle = (o: Record<string, unknown> = {}) => ({
    cabecera: {
      ruc: "20701000260",
      razonSocial: null,
      proveedorNuevo: false,
      tipo: "01",
      serie: "F001",
      numero: "1",
      fecha: "2026-10-05",
      moneda: "USD",
      tipoCambio: "3.750",
      origenSerie: "F",
    },
    items: [],
    comparacion: [],
    hallazgos: [],
    historialProveedor: [],
    xml: { estado: "sin_solicitar" },
    ...o,
  });
  it("es true por defecto y conserva false", () => {
    expect(datos("detalleLupaSchema", detalle()).comparable).toBe(true);
    expect(datos("detalleLupaSchema", detalle({ comparable: false })).comparable).toBe(false);
  });
  it("rechaza un comparable que no es booleano", () => {
    expect(ok("detalleLupaSchema", detalle({ comparable: "false" }))).toBe(false);
  });
});

describe("versiones y envíos: avisosMoneda opcional", () => {
  const HEX = "a".repeat(64);
  const resumenArchivo = {
    modificadas: 0,
    excluidas: 0,
    agregadas: 1,
    impactoIgv: { DG: "18.00", DGNG: "0.00", DNG: "0.00", total: "18.00" },
    filasSinConvertir: [],
  };
  const autor = { id: randomUUID(), nombre: "Usuario Sintetico", email: "usuario@ejemplo.test", activo: true };
  const versionArchivo = {
    id: randomUUID(),
    version: 1,
    generadoEn: "2026-11-06T12:00:00.000Z",
    generadoPor: autor.id,
    autor,
    formato: { id: "RCE-REEMPLAZO", version: "1" },
    provisional: false,
    nombreZip: "a.zip",
    sha256Txt: HEX,
    sha256Zip: HEX,
    bytesZip: 10,
    lineas: 1,
    resumen: resumenArchivo,
    avisos: {},
  };
  const envio = {
    id: randomUUID(),
    libro: "compras",
    periodo: "202610",
    operacion: "reemplazo",
    estado: "en_cola",
    numTicket: null,
    codEstadoSunat: null,
    nombreArchivo: "a.zip",
    version: 1,
    creadoPor: autor.id,
    autor,
    creadoEn: "2026-11-06T12:00:00.000Z",
    actualizadoEn: "2026-11-06T12:00:00.000Z",
    proximaConsulta: null,
    sinCoincidenciaEn: null,
  };
  const resumenEnvio = {
    ruc: "20701000260",
    razonSocial: "CLIENTE SINTETICO SAC",
    periodo: "202610",
    libro: "compras",
    operacion: "reemplazo",
    version: 1,
    nombreArchivo: "a.zip",
    filas: 1,
    resumen: resumenArchivo,
    sha256Abreviado: "a".repeat(8),
  };
  const casos: [string, Record<string, unknown>][] = [
    ["versionArchivoSchema", versionArchivo],
    ["envioVistaSchema", envio],
    ["envioDetalleSchema", { ...envio, errores: [], erroresOmitidos: 0, hayReporte: false }],
    ["resumenEnvioSchema", resumenEnvio],
  ];
  const operaciones = shared as unknown as { operacionEnvioSchema?: { options: string[] }; estadoEnvioSchema?: { options: string[] } };

  describe.each(casos)("%s", (nombre, base) => {
    const valido = () => ({
      ...base,
      ...("operacion" in base ? { operacion: operaciones.operacionEnvioSchema!.options[0] } : {}),
      ...("estado" in base ? { estado: operaciones.estadoEnvioSchema!.options[0] } : {}),
    });
    it("sin avisosMoneda sigue siendo válido y no aparece la clave", () => {
      expect("avisosMoneda" in datos(nombre, valido())).toBe(false);
    });
    it("conserva avisosMoneda", () => {
      const avisosMoneda = { agregadasEnDolares: true, impactoInexacto: false };
      expect(datos(nombre, { ...valido(), avisosMoneda }).avisosMoneda).toEqual(avisosMoneda);
    });
    it.each([{ agregadasEnDolares: true }, { agregadasEnDolares: 1, impactoInexacto: false }, "si"])("rechaza %j", (avisosMoneda) => {
      expect(ok(nombre, { ...valido(), avisosMoneda })).toBe(false);
    });
  });
});

// Corte 2 (plan-corte2, «Entrega B · Dominio»): ya no es «sin comprobar» (todo), sino «por confirmar» (solo las agregadas antiguas).
describe("avisos de ventas en dólares por confirmar", () => {
  const cero = {
    baseGravada: CERO,
    igv: CERO,
    exonerada: CERO,
    inafecta: CERO,
    isc: CERO,
    icbper: CERO,
    otros: CERO,
    total: CERO,
    // Spec 060a: el resumen de ventas exige además estos 5 y `columnasEnUso`.
    exportacion: CERO,
    descuentoBase: CERO,
    descuentoIgv: CERO,
    baseIvap: CERO,
    ivap: CERO,
  };
  it("resumen de ventas: usd_por_confirmar, junto al de sin tipo de cambio; el de antes ya no existe", () => {
    const avisos = ["usd_sin_tipo_cambio", "usd_por_confirmar"];
    const r = {
      porTipo: [],
      total: { ...cero, cantidad: 0 },
      sinConvertir: [],
      avisos,
      estado: "abierto",
      por: null,
      autor: null,
      en: null,
      excluidas: 0,
      columnasEnUso: [],
    };
    expect(datos("resumenVentasSchema", r).avisos).toEqual(avisos);
    expect(ok("resumenVentasSchema", { ...r, avisos: ["usd_sin_comprobar"] })).toBe(false);
  });
  it("prorrata, mes: usd_por_confirmar", () => {
    const mes = {
      periodo: "202610",
      origen: "sire",
      gravadas: CERO,
      exportaciones: CERO,
      noGravadas: CERO,
      total: CERO,
      avisos: ["usd_por_confirmar"],
      declaracion: null,
      manual: null,
      versionManual: 0,
      sireCargado: true,
    };
    expect(datos("mesVistaSchema", mes).avisos).toEqual(["usd_por_confirmar"]);
    expect(ok("mesVistaSchema", { ...mes, avisos: ["usd_sin_comprobar"] })).toBe(false);
  });
  it("prorrata, IGV estimado: ventas_usd_por_confirmar", () => {
    const igv = {
      estado: "calculado",
      igvVentas: CERO,
      creditoDg: CERO,
      igvDgng: CERO,
      creditoDgng: CERO,
      igvDng: CERO,
      resultado: CERO,
      situacion: "cero",
      estadoPeriodoCompras: "abierto",
      avisos: ["ventas_usd_por_confirmar"],
    };
    expect(datos("igvEstimadoVistaSchema", igv).avisos).toEqual(["ventas_usd_por_confirmar"]);
    expect(ok("igvEstimadoVistaSchema", { ...igv, avisos: ["ventas_usd_sin_comprobar"] })).toBe(false);
  });
});
