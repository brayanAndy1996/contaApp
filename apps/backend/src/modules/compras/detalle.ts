// Detalle de la lupa (spec 016, D-6, D-9, plan «DetalleCompraDto»): de lo leído de la BD al DTO. Puro: sin IO. Se arma del
// `detalle` jsonb guardado (CA-18): nunca se re-parsea el XML. Los montos salen como cadenas decimales (`Money`), nunca `number`.
import { autorDe, type Autores } from "./autor.js";
import type { CompraHistorialProveedor, DetalleXmlLeido, XmlVigente } from "@contapp/db";
import { Money, difiereDelXml, monedaDeMontos, totalesEnSoles, type DetalleXml, type Moneda, type TotalesXml } from "@contapp/domain";
import {
  COLUMNAS_COMPARACION,
  type ColumnaComparacion,
  type ComparacionFila,
  type DetalleLupa,
  type EstadoXml,
  type HistorialProveedorFila,
  type HallazgoVista,
  type ItemXml,
} from "@contapp/shared";
import { fechasDe } from "./evaluable.js";
import { aHallazgoVista } from "./vistas.js";

/** Columnas que cada regla de 011 puede explicar cuando SIRE y XML difieren (D-9). R-NEW y R-GP no tocan montos. */
const COLUMNAS_DE_REGLA: Readonly<Record<string, readonly ColumnaComparacion[]>> = {
  "R-ISC": ["bi", "isc"],
  "R-MIX": ["bi", "noGravado"],
  "R-RED": ["total"],
};

/** Tipos con XML (01, 03, 07, 08) y proveedor con RUC (doc 6): fuera de eso el XML es `no_aplica`. */
const TIPOS_CON_XML: ReadonlySet<string> = new Set(["01", "03", "07", "08"]);
export const aplicaXml = (tipoDoc: string, docTipo: string): boolean => TIPOS_CON_XML.has(tipoDoc) && docTipo === "6";

/** El código del catálogo 07 de SUNAT que la pantalla sabe nombrar; lo que no tiene código claro viaja con su nombre. */
const CODIGO_AFECTACION: Readonly<Record<string, string>> = {
  gravado: "10",
  exonerado: "20",
  inafecto: "30",
  exportacion: "40",
};

export function aItems(detalle: DetalleXml | null): ItemXml[] {
  if (detalle === null) return [];
  return detalle.items.map((i) => ({
    descripcion: i.descripcion,
    cantidad: i.cantidad,
    unidad: i.unidad,
    precioUnitario: i.precioUnitario,
    valor: i.valor,
    afectacion: CODIGO_AFECTACION[i.afectacion] ?? i.afectacion,
    igv: i.igv,
    isc: i.isc,
    icbper: i.icbper,
  }));
}

/** XML en dólares frente a montos en soles (072, R-11): sus totales convertidos, o `null` si no se puede. */
export interface EnSoles {
  readonly totales: TotalesXml | null;
}

/** Las columnas de la compra que forman cada cifra que se compara. */
const COLUMNAS_DE: Readonly<Record<Exclude<ColumnaComparacion, "total">, readonly (keyof DetalleXmlLeido["compra"]["montos"])[]>> = {
  bi: ["biDg", "biDgng", "biDng"],
  igv: ["igvDg", "igvDgng", "igvDng"],
  noGravado: ["noGravado"],
  isc: ["isc"],
  icbper: ["icbper"],
  otrosTributos: ["otrosTributos"],
};

/**
 * Las 7 columnas de D-9 en orden fijo: Σ BI contra el gravado del XML, Σ IGV contra su IGV y el resto una a una. Sin XML, `xml`
 * es `null` y nada difiere. Una columna que difiere lleva la regla y la explicación del primer hallazgo vigente que la cubre.
 * Con `enSoles` (072, R-11) `xml` va convertido y `xmlOriginal` trae sus dólares, y se admite ±0.01 por cada columna de la fila distinta
 * de 0.00 que forma la cifra; si no se pudo convertir, `xml` queda como viene y nada difiere.
 */
export function comparar(
  montos: DetalleXmlLeido["compra"]["montos"],
  moneda: Moneda,
  detalle: DetalleXml | null,
  hallazgos: readonly HallazgoVista[],
  enSoles: EnSoles | null = null,
): ComparacionFila[] {
  const m = (v: string): Money => Money.desde(v, moneda);
  const partes = (columna: ColumnaComparacion): Money[] =>
    (columna === "total" ? Object.values(COLUMNAS_DE).flat() : COLUMNAS_DE[columna]).map((c) => m(montos[c]));
  const original = detalle === null ? null : porColumna(detalle.totales);
  const convertido = enSoles === null || enSoles.totales === null ? null : porColumna(enSoles.totales);
  const xml = convertido ?? original;
  return COLUMNAS_COMPARACION.map((columna): ComparacionFila => {
    const sire = columna === "total" ? m(montos.total) : Money.suma(partes(columna), moneda);
    const delXml = xml === null ? null : m(xml[columna]);
    const base: ComparacionFila = {
      columna,
      sire: sire.toString(),
      xml: delXml === null ? null : delXml.toString(),
      ...(convertido === null || original === null ? {} : { xmlOriginal: original[columna] }),
      difiere: false,
    };
    if (delXml === null) return base;
    let difiere = !delXml.igual(sire);
    if (enSoles !== null) difiere = convertido !== null && difiereDelXml(sire, delXml, partes(columna).filter((x) => !x.esCero()).length);
    if (!difiere) return base;
    const cubre = hallazgos.find((h) => COLUMNAS_DE_REGLA[h.regla]?.includes(columna) === true);
    return cubre === undefined ? { ...base, difiere } : { ...base, difiere, regla: cubre.regla, explicacion: cubre.explicacion };
  });
}

const porColumna = (t: TotalesXml): Record<ColumnaComparacion, string> => ({
  bi: t.gravado,
  igv: t.igv,
  noGravado: t.noGravado,
  isc: t.isc,
  icbper: t.icbper,
  otrosTributos: t.otros,
  total: t.total,
});

/**
 * Estado del XML (D-8): `disponible` (con quién lo subió y el aviso de moneda), `pendiente`, `no_disponible` (por el resultado
 * de la obtención o por `no_aplica`) o `sin_solicitar`. `no_aplica` se decide por la compra y no necesita fila de obtención.
 */
export function estadoXml(d: DetalleXmlLeido): EstadoXml {
  const { xml, obtencion, compra } = d;
  if (xml !== null) return disponible(xml, compra.moneda);
  if (!aplicaXml(compra.tipoDoc, compra.docTipo)) return { estado: "no_disponible", codigo: "no_aplica" };
  if (obtencion === null) return { estado: "sin_solicitar" };
  if (obtencion.estado === "pendiente") return { estado: "pendiente" };
  return { estado: "no_disponible", codigo: obtencion.estado };
}

function disponible(xml: XmlVigente, monedaFila: Moneda): EstadoXml {
  const monedaXml = (xml.detalle as DetalleXml).moneda;
  return {
    estado: "disponible",
    origen: xml.origen,
    ...(xml.origen === "subido" && xml.subidoPor !== null
      ? { subidoPor: xml.subidoPor, subidoEn: xml.creadaEn.toISOString() }
      : {}),
    ...(monedaXml !== monedaFila ? { avisoMoneda: { monedaXml, monedaFila } } : {}),
  };
}

const origenSerie = (serie: string): "E" | "F" | null => {
  const inicial = serie.charAt(0).toUpperCase();
  return inicial === "E" || inicial === "F" ? inicial : null;
};

/** D-12: agrega `autor` al XML subido por una persona (el simulado o el real no tienen `subidoPor` ni `autor`). */
export function conAutorXml(dto: DetalleLupa, autores: Autores): DetalleLupa {
  const xml = dto.xml;
  if (xml.estado !== "disponible" || xml.subidoPor === undefined) return dto;
  return { ...dto, xml: { ...xml, autor: autorDe(autores, xml.subidoPor)! } };
}

/** 072 (R-11): el comprobante y su XML están en dólares y los montos de la fila, en soles: el XML se convierte con el TC vigente. */
function xmlEnSoles(compra: DetalleXmlLeido["compra"], detalle: DetalleXml | null): EnSoles | null {
  if (detalle?.moneda !== "USD" || compra.moneda !== "USD" || monedaDeMontos(compra) !== "PEN") return null;
  return { totales: totalesEnSoles(detalle, compra.tipoCambio ?? "") };
}

/** El DTO de la lupa (`detalleLupaSchema`). Ni la ruta de storage, ni el hash, ni el tenant salen. */
export function aDetalleLupa(d: DetalleXmlLeido, historial: readonly CompraHistorialProveedor[]): DetalleLupa {
  const { compra } = d;
  const detalle = d.xml === null ? null : (d.xml.detalle as DetalleXml);
  const fechas = fechasDe(compra);
  const hallazgos = d.hallazgos.map((h) => aHallazgoVista(h, fechas));
  const enSoles = xmlEnSoles(compra, detalle);
  return {
    cabecera: {
      ruc: compra.docNumero,
      razonSocial: compra.razonSocial,
      proveedorNuevo: d.proveedorNuevo,
      tipo: compra.tipoDoc,
      serie: compra.serie,
      numero: compra.numero,
      fecha: compra.fecha,
      moneda: compra.moneda,
      tipoCambio: compra.tipoCambio,
      origenSerie: origenSerie(compra.serie),
    },
    items: aItems(detalle),
    comparacion: comparar(compra.montos, monedaDeMontos(compra), detalle, hallazgos, enSoles),
    comparable: enSoles === null || enSoles.totales !== null,
    hallazgos,
    historialProveedor: historial.map((h): HistorialProveedorFila => ({ ...h })),
    xml: estadoXml(d),
  };
}
