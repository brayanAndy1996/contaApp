// Detalle de la lupa de ventas (spec 034, D-2, D-5): de lo leído de la BD al `DetalleVentaDto`. Puro: sin IO. Se arma del `detalle`
// jsonb guardado: nunca se re-parsea el XML. Los montos salen como cadenas decimales (`Money`), nunca `number`. Las notas de crédito
// no se tocan: la venta del SIRE y el XML (`CreditNote`) ya traen sus montos en negativo, y se comparan con su signo.
import type { VentaFila, XmlVigente } from "@contapp/db";
import {
  cuadraVenta,
  difiereDelXml,
  monedaDeMontosVenta,
  Money,
  totalesEnSoles,
  type ColumnaVenta,
  type DetalleXml,
  type TotalesXml,
} from "@contapp/domain";
import {
  COLUMNAS_COMPARACION_VENTA,
  type ColumnaComparacionVenta,
  type ComparacionVentaFila,
  type DetalleVentaDto,
  type XmlVenta,
} from "@contapp/shared";
import { aItems, type EnSoles } from "../compras/detalle.js";

/** Tipos con XML (01, 03, 07, 08): fuera de eso el XML es `no_aplica`. */
const TIPOS_CON_XML: ReadonlySet<string> = new Set(["01", "03", "07", "08"]);
export const aplicaXmlVenta = (tipo: string): boolean => TIPOS_CON_XML.has(tipo);

/** Consumidor final (013 D25(5)): documento `-` o tipo de documento `0`. No se compara el receptor del XML. */
export const esConsumidorFinal = (tipoDoc: string, doc: string): boolean => doc.trim() === "-" || tipoDoc.trim() === "0";

const origenSerie = (serie: string): "E" | "F" | null => {
  const inicial = serie.charAt(0).toUpperCase();
  return inicial === "E" || inicial === "F" ? inicial : null;
};

/** 060a (R-8): el lector de XML no las totaliza. */
const SIN_COMPARAR = ["exportacion", "baseIvap", "ivap"] as const satisfies readonly ColumnaComparacionVenta[];
type SinComparar = (typeof SIN_COMPARAR)[number];
const vaSinComparar = (c: ColumnaComparacionVenta): c is SinComparar => (SIN_COMPARAR as readonly string[]).includes(c);

/** Las columnas de la venta que suman cada cifra; el total suma las doce. `bi` e `igv` incluyen su descuento: el XML trae el neto (060a, R-8). */
const COLUMNAS_DE: Readonly<Record<Exclude<ColumnaComparacionVenta, "total">, readonly Exclude<ColumnaVenta, "total">[]>> = {
  bi: ["baseGravada", "descuentoBase"],
  igv: ["igv", "descuentoIgv"],
  exportacion: ["exportacion"],
  baseIvap: ["baseIvap"],
  ivap: ["ivap"],
  noGravado: ["exonerada", "inafecta"],
  isc: ["isc"],
  icbper: ["icbper"],
  otrosTributos: ["otros"],
};

const porColumna = (t: TotalesXml): Record<Exclude<ColumnaComparacionVenta, SinComparar>, string> => ({
  bi: t.gravado,
  igv: t.igv,
  noGravado: t.noGravado,
  isc: t.isc,
  icbper: t.icbper,
  otrosTributos: t.otros,
  total: t.total,
});

/** 072 (R-11): el comprobante y su XML están en dólares y los montos de la venta, en soles: el XML se convierte con el TC de la venta. */
function xmlEnSoles(venta: VentaFila, detalle: DetalleXml | null): EnSoles | null {
  if (detalle?.moneda !== "USD" || venta.moneda !== "USD" || monedaDeMontosVenta(venta) !== "PEN") return null;
  return { totales: totalesEnSoles(detalle, venta.tipoCambio ?? "") };
}

/**
 * Las 10 columnas en orden fijo. `noGravado` del SIRE es exonerada + inafecta (el XML suma 9997 + 9998); `otrosTributos` es `otros`.
 * 060a (R-8): `bi` e `igv` incluyen su descuento, porque el XML trae el neto; exportación e IVAP van sin comparar, tampoco con XML.
 * Con `enSoles` (072, R-11), como en compras: `xml` va convertido, `xmlOriginal` trae sus dólares y se admite ±0.01 por cada columna de la
 * venta distinta de 0.00 que forma la cifra; si no se pudo convertir, `xml` queda como viene y nada difiere.
 * Sin XML, `xml` es `null` y nada difiere. Sin regla ni explicación: la diferencia se resalta con texto en el frontend (D-2).
 */
export function compararVenta(venta: VentaFila, detalle: DetalleXml | null, enSoles: EnSoles | null = null): ComparacionVentaFila[] {
  const moneda = monedaDeMontosVenta(venta);
  const m = (v: string): Money => Money.desde(v, moneda);
  const partes = (columna: ColumnaComparacionVenta): Money[] =>
    (columna === "total" ? Object.values(COLUMNAS_DE).flat() : COLUMNAS_DE[columna]).map((c) => m(venta[c]));
  const original = detalle === null ? null : porColumna(detalle.totales);
  const convertido = enSoles === null || enSoles.totales === null ? null : porColumna(enSoles.totales);
  const xml = convertido ?? original;
  return COLUMNAS_COMPARACION_VENTA.map((columna): ComparacionVentaFila => {
    const sire = columna === "total" ? m(venta.total) : Money.suma(partes(columna), moneda);
    if (vaSinComparar(columna)) return { columna, sire: sire.toString(), xml: null, difiere: false, sinComparar: true };
    if (xml === null) return { columna, sire: sire.toString(), xml: null, difiere: false };
    const delXml = m(xml[columna]);
    let difiere = !delXml.igual(sire);
    if (enSoles !== null) difiere = convertido !== null && difiereDelXml(sire, delXml, partes(columna).filter((x) => !x.esCero()).length);
    return {
      columna,
      sire: sire.toString(),
      xml: delXml.toString(),
      ...(convertido === null || original === null ? {} : { xmlOriginal: original[columna] }),
      difiere,
    };
  });
}

/** Estado del XML (D-2): `disponible` (con quién y cuándo lo subió y el aviso de moneda), `sin_xml` o `no_aplica` por el tipo. */
export function estadoXmlVenta(venta: VentaFila, xml: XmlVigente | null): XmlVenta {
  if (xml !== null) {
    const monedaXml = (xml.detalle as DetalleXml).moneda;
    return {
      estado: "disponible",
      origen: xml.origen,
      ...(xml.origen === "subido" && xml.subidoPor !== null
        ? { subidoPor: xml.subidoPor, subidoEn: xml.creadaEn.toISOString() }
        : {}),
      ...(monedaXml !== venta.moneda ? { avisoMoneda: { monedaXml, monedaFila: venta.moneda } } : {}),
    };
  }
  return aplicaXmlVenta(venta.tipo) ? { estado: "sin_xml" } : { estado: "no_aplica" };
}

/** El DTO de la lupa de ventas. Ni la ruta de storage, ni el hash, ni el tenant, ni la clave interna salen. */
export function aDetalleVenta(venta: VentaFila, rucCliente: string, xml: XmlVigente | null): DetalleVentaDto {
  const detalle = xml === null ? null : (xml.detalle as DetalleXml);
  const enSoles = xmlEnSoles(venta, detalle);
  return {
    cabecera: {
      ruc: rucCliente,
      contraparte: {
        docTipo: venta.tipoDocContraparte,
        docNumero: venta.docContraparte,
        razonSocial: null,
        consumidorFinal: esConsumidorFinal(venta.tipoDocContraparte, venta.docContraparte),
      },
      tipo: venta.tipo,
      serie: venta.serie,
      numero: venta.numero,
      fecha: venta.fecha,
      moneda: venta.moneda,
      tipoCambio: venta.tipoCambio,
      origen: venta.origen,
      origenSerie: origenSerie(venta.serie),
      noCuadra: !cuadraVenta(venta, monedaDeMontosVenta(venta)),
      excluida: venta.exclusion !== null,
      corregida: venta.corregida,
    },
    items: aItems(detalle),
    comparacion: compararVenta(venta, detalle, enSoles),
    comparable: enSoles === null || enSoles.totales !== null,
    informativos: { valorFob: venta.valorFob ?? null, opGratuitas: venta.opGratuitas ?? null },
    xml: estadoXmlVenta(venta, xml),
  };
}
