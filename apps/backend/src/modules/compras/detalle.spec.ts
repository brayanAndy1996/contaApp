// Spec 016 (T13): el DTO de la lupa sin BD. La integración con HTTP la cubren detalle.int.spec.ts y xml.int.spec.ts.
import { describe, expect, it } from "vitest";
import type { DetalleXmlLeido } from "@contapp/db";
import type { DetalleXml } from "@contapp/domain";
import { detalleLupaSchema, type HallazgoVista } from "@contapp/shared";
import { aDetalleLupa, aplicaXml, comparar, estadoXml } from "./detalle.js";

const CERO = { biDg: "0.00", igvDg: "0.00", biDgng: "0.00", igvDgng: "0.00", biDng: "0.00", igvDng: "0.00", noGravado: "0.00", isc: "0.00", icbper: "0.00", otrosTributos: "0.00", total: "0.00" };
const DETALLE_XML: DetalleXml = {
  raiz: "Invoice",
  identidad: {
    tipo: "01",
    serie: "F001",
    numero: "2056",
    emisor: { ruc: "20700000045", razonSocial: "PROVEEDOR" },
    receptor: { tipoDoc: "6", numero: "20701000260" },
  },
  fecha: "2026-10-05",
  moneda: "PEN",
  monedaUnica: true,
  totales: { gravado: "8.97", igv: "1.61", noGravado: "12.51", isc: "0.00", icbper: "0.00", otros: "0.00", total: "23.09" },
  items: [
    { descripcion: "Gravado", cantidad: "1", unidad: "NIU", precioUnitario: "8.97", valor: "8.97", afectacion: "gravado", igv: "1.61", isc: "0.00", icbper: "0.00" },
    { descripcion: "Gratis", cantidad: "1", unidad: "NIU", precioUnitario: "0", valor: "0.00", afectacion: "gratuito", igv: "0.00", isc: "0.00", icbper: "0.00" },
  ],
};
const MIX: HallazgoVista = {
  regla: "R-MIX",
  destino: "DG",
  explicacion: "Explicación de R-MIX",
  sugerencia: null,
  requiereConfirmacion: true,
  dato: "gravado",
  masiva: false,
};

const leido = (o: { xml?: Partial<NonNullable<DetalleXmlLeido["xml"]>> | null; compra?: Partial<DetalleXmlLeido["compra"]>; obtencion?: DetalleXmlLeido["obtencion"] } = {}): DetalleXmlLeido => ({
  compra: {
    id: "0190a000-0000-7000-8000-0000000000a1",
    clienteId: "c",
    periodo: "202610",
    propuestaId: null,
    origen: "sire",
    clave: "k",
    tipoDoc: "01",
    serie: "F001",
    numero: "2056",
    docTipo: "6",
    docNumero: "20700000045",
    razonSocial: "PROVEEDOR",
    fecha: "2026-10-05",
    fechaOriginal: "2026-10-05",
    moneda: "PEN",
    tipoCambio: null,
    tipoCambioOriginal: null,
    monedaMontos: null,
    version: 1,
    excluida: false,
    motivo: null,
    clasificada: false,
    montos: { ...CERO, biDg: "21.48", igvDg: "1.61", total: "23.09" },
    ...o.compra,
  },
  proveedorNuevo: false,
  segunHistorial: null,
  versiones: [],
  hallazgos: [],
  identidad: { rucEmisor: "20700000045", tipo: "01", serie: "F001", numero: "2056" },
  xml:
    o.xml === null
      ? null
      : {
          id: "0190a000-0000-7000-8000-0000000000b1",
          n: 1,
          origen: "subido",
          detalle: DETALLE_XML,
          ruta: "xml/TENANT-SECRETO/CLIENTE/ARCHIVO.xml",
          sha256: "ab".repeat(32),
          tamano: 100,
          subidoPor: "0190a000-0000-7000-8000-0000000000c1",
          creadaEn: new Date("2026-11-01T10:00:00Z"),
          ...o.xml,
        },
  obtencion: o.obtencion ?? null,
});

describe("aDetalleLupa", () => {
  it("caso feliz: cumple detalleLupaSchema y no deja salir la ruta de storage, el hash ni el tenant", () => {
    const dto = aDetalleLupa(leido(), []);
    expect(detalleLupaSchema.safeParse(dto).success).toBe(true);
    const texto = JSON.stringify(dto);
    for (const prohibido of ["TENANT-SECRETO", "ARCHIVO.xml", "ruta", "sha256", "abab", "tenant"]) expect(texto).not.toContain(prohibido);
    expect(Object.keys(dto.xml).sort()).toEqual(["estado", "origen", "subidoEn", "subidoPor"]);
  });

  it("aunque la lectura traiga claves de más, el esquema las descarta", () => {
    const dto = aDetalleLupa(leido(), []);
    const conBasura = { ...dto, tenantId: "t", xml: { ...dto.xml, ruta: "xml/t/c/a.xml", sha256: "ab" } };
    const r = detalleLupaSchema.parse(conBasura);
    expect(JSON.stringify(r)).not.toMatch(/tenantId|ruta|sha256/);
  });

  it("los ítems llevan el código de afectación del catálogo y, sin código claro, la palabra", () => {
    expect(aDetalleLupa(leido(), []).items.map((i) => i.afectacion)).toEqual(["10", "gratuito"]);
  });

  it("origenSerie: E, F o null", () => {
    const de = (serie: string) => aDetalleLupa(leido({ compra: { serie } }), []).cabecera.origenSerie;
    expect([de("E001"), de("f001"), de("B001")]).toEqual(["E", "F", null]);
  });

  // 072 (R-11, corte 2): el XML en dólares se convierte si la fila está en soles; en el corte 1 esas dos primeras filas eran `false`.
  it.each([
    ["SIRE en dólares (en soles) con XML en dólares", { moneda: "USD" as const, tipoCambio: "3.300" }, "USD"],
    ["agregada en dólares ya marcada `PEN`", { origen: "agregada" as const, moneda: "USD" as const, tipoCambio: "3.300", monedaMontos: "PEN" as const }, "USD"],
    ["agregada en dólares por confirmar (montos en dólares)", { origen: "agregada" as const, moneda: "USD" as const, tipoCambio: "3.300" }, "USD"],
    ["comprobante en soles con XML en dólares", {}, "USD"],
    ["comprobante en dólares con XML en soles", { moneda: "USD" as const, tipoCambio: "3.300" }, "PEN"],
  ])("072 · %s: comparable", (_n, compra, monedaXml) => {
    const detalle = { ...DETALLE_XML, moneda: monedaXml } as DetalleXml;
    const dto = aDetalleLupa(leido({ compra, xml: { detalle } }), []);
    expect(dto.comparable).toBe(true);
    expect(dto.comparacion.some((x) => x.difiere)).toBe(true);
  });
});

// Spec 072 · corte 2 (A1, rojo): CA-15. `xml` en soles, `xmlOriginal` en dólares, ±0.01 por cada columna distinta de 0.00 que
// forma la cifra. Cifras inventadas.
describe("072 · lupa con el XML en dólares convertido (CA-15)", () => {
  const ceros = DETALLE_XML.totales;
  const usd = (t: Partial<DetalleXml["totales"]>, o: Partial<DetalleXml> = {}): DetalleXml => ({
    ...DETALLE_XML,
    moneda: "USD",
    totales: { ...ceros, gravado: "0.00", igv: "0.00", noGravado: "0.00", total: "0.00", ...t },
    ...o,
  });
  const XML = usd({ gravado: "100.03", igv: "18.01", total: "118.04" });
  const lupa = (montos: Partial<typeof CERO>, o: Partial<DetalleXmlLeido["compra"]> = {}, detalle: DetalleXml = XML) =>
    aDetalleLupa(leido({ compra: { moneda: "USD", tipoCambio: "3.750", montos: { ...CERO, ...montos }, ...o }, xml: { detalle } }), []);
  const difieren = (dto: ReturnType<typeof lupa>): string[] => dto.comparacion.filter((x) => x.difiere).map((x) => x.columna);
  const de = (dto: ReturnType<typeof lupa>, columna: string) => dto.comparacion.find((x) => x.columna === columna)!;
  const FILA = { biDg: "375.11", igvDg: "67.54", total: "442.65" };

  it("375.11 + 67.54 = 442.65 y US$ 100.03 + 18.01: nada difiere; muestra soles y dólares", () => {
    const dto = lupa(FILA);
    expect(dto.comparable).toBe(true);
    expect(difieren(dto)).toEqual([]);
    expect(de(dto, "bi")).toEqual({ columna: "bi", sire: "375.11", xml: "375.11", xmlOriginal: "100.03", difiere: false });
    expect(de(dto, "igv")).toEqual({ columna: "igv", sire: "67.54", xml: "67.54", xmlOriginal: "18.01", difiere: false });
    expect(de(dto, "total")).toEqual({ columna: "total", sire: "442.65", xml: "442.65", xmlOriginal: "118.04", difiere: false });
    expect(de(dto, "isc")).toMatchObject({ xml: "0.00", xmlOriginal: "0.00" });
  });

  it("el esquema de la respuesta conserva xmlOriginal", () => {
    const dto = detalleLupaSchema.parse(lupa(FILA));
    expect(dto.comparacion[0]).toMatchObject({ xml: "375.11", xmlOriginal: "100.03" });
  });

  it.each([
    ["375.12", "442.66", []],
    ["375.10", "442.64", []],
    ["375.13", "442.67", ["bi"]],
    ["375.14", "442.68", ["bi", "total"]],
  ])("base %s, total %s → difieren %j (una columna en la base, dos en el total)", (biDg, total, columnas) => {
    expect(difieren(lupa({ biDg, igvDg: "67.54", total }))).toEqual(columnas);
  });

  it.each([
    ["125.06", []],
    ["125.07", ["bi"]],
  ])("base repartida en tres destinos (±0.03), la tercera %s → difieren %j", (biDng, columnas) => {
    // Σ BI = 125.04 + 125.04 + biDng contra 375.11; el total del XML sigue en 442.65 y admite ±0.04.
    const total = biDng === "125.06" ? "442.68" : "442.69";
    expect(difieren(lupa({ biDg: "125.04", biDgng: "125.04", biDng, igvDg: "67.54", total }))).toEqual(columnas);
  });

  it("una columna en 0.00 en la fila y con monto en el XML difiere, ya en soles", () => {
    const dto = lupa({ biDg: "1000.00", total: "1000.00" }, {}, usd({ gravado: "216.67", isc: "50.00", total: "266.67" }));
    expect(de(dto, "isc")).toMatchObject({ sire: "0.00", xml: "187.50", xmlOriginal: "50.00", difiere: true });
  });

  it("caso real redondeo USD (F001-4062, TC 3.300): 0.50 + 0.10 = 0.60 no difiere", () => {
    const dto = lupa({ biDg: "0.50", igvDg: "0.10", total: "0.60" }, { tipoCambio: "3.300" }, usd({ gravado: "0.15", igv: "0.03", total: "0.18" }));
    expect(dto.comparable).toBe(true);
    expect(difieren(dto)).toEqual([]);
    expect(de(dto, "total")).toMatchObject({ sire: "0.60", xml: "0.60", xmlOriginal: "0.18" });
  });

  it("nota de crédito: negativos, nada difiere", () => {
    const nota = usd({ gravado: "-100.03", igv: "-18.01", total: "-118.04" });
    expect(difieren(lupa({ biDg: "-375.11", igvDg: "-67.54", total: "-442.65" }, { tipoDoc: "07" }, nota))).toEqual([]);
  });

  it("si el XML no cuadra, su total es total × TC y difiere", () => {
    const dto = lupa(FILA, {}, usd({ gravado: "100.03", igv: "18.01", total: "120.00" }));
    expect(de(dto, "total")).toMatchObject({ xml: "450.00", xmlOriginal: "120.00", difiere: true });
    expect(difieren(dto)).toEqual(["total"]);
  });

  it("TC corregido (058b): usa el TC vigente de la fila, no el original", () => {
    const dto = lupa(FILA, { tipoCambio: "3.800", tipoCambioOriginal: "3.750" });
    expect(de(dto, "bi")).toMatchObject({ xml: "380.11", difiere: true });
  });

  it.each([
    ["agregada por confirmar: los dos en dólares", { biDg: "100.03", igvDg: "18.01", total: "118.04" }, { origen: "agregada" as const }, XML],
    ["SIRE sin tipo de cambio: los montos siguen en dólares", { biDg: "100.03", igvDg: "18.01", total: "118.04" }, { tipoCambio: null }, XML],
    ["compra en soles con XML en dólares (sin cambios)", { biDg: "100.03", igvDg: "18.01", total: "118.04" }, { moneda: "PEN" as const, tipoCambio: null }, XML],
  ])("sin convertir · %s", (_n, montos, o, detalle) => {
    const dto = lupa(montos, o, detalle);
    expect(dto.comparable).toBe(true);
    expect(de(dto, "bi").xml).toBe("100.03");
    expect(dto.comparacion.every((x) => !("xmlOriginal" in x))).toBe(true);
  });

  it("sin convertir la comparación sigue siendo exacta: un céntimo difiere", () => {
    const dto = lupa({ biDg: "100.04", igvDg: "18.01", total: "118.05" }, { moneda: "PEN", tipoCambio: null }, XML);
    expect(difieren(dto)).toEqual(["bi", "total"]);
  });

  it.each([
    ["monedas mezcladas", usd({ gravado: "100.03", igv: "18.01", total: "118.04" }, { monedaUnica: false }), "3.750"],
    ["la conversión desborda NUMERIC(14,2)", usd({ gravado: "999999999.99", total: "999999999.99" }), "9999.999"],
  ])("no convertible · %s: comparable = false, sin diferencias y sin lanzar", (_n, detalle, tipoCambio) => {
    const dto = lupa(FILA, { tipoCambio }, detalle);
    expect(dto.comparable).toBe(false);
    expect(difieren(dto)).toEqual([]);
    expect(dto.comparacion.every((x) => !("xmlOriginal" in x))).toBe(true);
  });
});

describe("comparar", () => {
  it("sin XML: 7 columnas en orden fijo, xml nulo y nada difiere", () => {
    const c = comparar({ ...CERO, biDg: "21.48" }, "PEN", null, []);
    expect(c.map((x) => x.columna)).toEqual(["bi", "igv", "noGravado", "isc", "icbper", "otrosTributos", "total"]);
    expect(c.every((x) => x.xml === null && !x.difiere)).toBe(true);
  });

  it("Σ BI suma las tres bases y la diferencia lleva la regla y la explicación del hallazgo que la cubre", () => {
    const c = comparar({ ...CERO, biDg: "10.00", biDgng: "11.48", igvDg: "1.61", total: "23.09" }, "PEN", DETALLE_XML, [MIX]);
    expect(c[0]).toEqual({ columna: "bi", sire: "21.48", xml: "8.97", difiere: true, regla: "R-MIX", explicacion: "Explicación de R-MIX" });
    expect(c[2]).toMatchObject({ columna: "noGravado", difiere: true, regla: "R-MIX" });
    expect(c[1]).toEqual({ columna: "igv", sire: "1.61", xml: "1.61", difiere: false });
  });

  it("una diferencia sin hallazgo que la cubra no lleva regla", () => {
    const c = comparar({ ...CERO, biDg: "21.48", igvDg: "1.61", total: "23.09" }, "PEN", DETALLE_XML, []);
    expect(c[0]).toEqual({ columna: "bi", sire: "21.48", xml: "8.97", difiere: true });
  });
});

describe("estadoXml", () => {
  it("sin XML: sin_solicitar, pendiente, no_disponible por resultado y no_aplica por la compra", () => {
    const ob = (estado: "pendiente" | "credencial") => ({ estado, intentos: 1, actualizadoEn: new Date() });
    expect(estadoXml(leido({ xml: null }))).toEqual({ estado: "sin_solicitar" });
    expect(estadoXml(leido({ xml: null, obtencion: ob("pendiente") }))).toEqual({ estado: "pendiente" });
    expect(estadoXml(leido({ xml: null, obtencion: ob("credencial") }))).toEqual({ estado: "no_disponible", codigo: "credencial" });
    expect(estadoXml(leido({ xml: null, compra: { tipoDoc: "14" } }))).toEqual({ estado: "no_disponible", codigo: "no_aplica" });
    expect(aplicaXml("01", "1")).toBe(false);
  });

  it("disponible simulado no dice quién lo subió; con otra moneda trae el aviso", () => {
    const s = estadoXml(leido({ xml: { origen: "simulado", subidoPor: null }, compra: { moneda: "USD", tipoCambio: "3.300" } }));
    expect(s).toEqual({ estado: "disponible", origen: "simulado", avisoMoneda: { monedaXml: "PEN", monedaFila: "USD" } });
  });
});
