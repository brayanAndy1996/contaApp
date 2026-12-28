// Detalle de la lupa de ventas (spec 034, D-2, D-5): de lo leído de la BD al `DetalleVentaDto`. Puro: sin IO. Se arma del `detalle`
// jsonb guardado: nunca se re-parsea el XML. Los montos salen como cadenas decimales (`Money`), nunca `number`. Las notas de crédito
// no se tocan: la venta del SIRE y el XML (`CreditNote`) ya traen sus montos en negativo, y se comparan tal cual.
import type { VentaFila, XmlVigente } from "@contapp/db";
import { cuadraVenta, Money, type DetalleXml, type Moneda } from "@contapp/domain";
import {
  COLUMNAS_COMPARACION_VENTA,
  type ColumnaComparacionVenta,
  type ComparacionVentaFila,
  type DetalleVentaDto,
  type XmlVenta,
} from "@contapp/shared";
import { aItems } from "../compras/detalle.js";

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

/**
 * Las 10 columnas en orden fijo. `noGravado` del SIRE es exonerada + inafecta (el XML suma 9997 + 9998); `otrosTributos` es `otros`.
 * 060a (R-8): `bi` e `igv` incluyen su descuento, porque el XML trae el neto; exportación e IVAP van sin comparar, tampoco con XML.
 * Sin XML, `xml` es `null` y nada difiere. Sin regla ni explicación: la diferencia se resalta con texto en el frontend (D-2).
 */
export function compararVenta(venta: VentaFila, detalle: DetalleXml | null): ComparacionVentaFila[] {
  const moneda: Moneda = venta.moneda;
  const m = (v: string): Money => Money.desde(v, moneda);
  const sire: Record<ColumnaComparacionVenta, Money> = {
    bi: Money.suma([m(venta.baseGravada), m(venta.descuentoBase)], moneda),
    igv: Money.suma([m(venta.igv), m(venta.descuentoIgv)], moneda),
    exportacion: m(venta.exportacion),
    baseIvap: m(venta.baseIvap),
    ivap: m(venta.ivap),
    noGravado: Money.suma([m(venta.exonerada), m(venta.inafecta)], moneda),
    isc: m(venta.isc),
    icbper: m(venta.icbper),
    otrosTributos: m(venta.otros),
    total: m(venta.total),
  };
  const t = detalle?.totales;
  const xml: Record<Exclude<ColumnaComparacionVenta, SinComparar>, Money> | null =
    t === undefined
      ? null
      : {
          bi: m(t.gravado),
          igv: m(t.igv),
          noGravado: m(t.noGravado),
          isc: m(t.isc),
          icbper: m(t.icbper),
          otrosTributos: m(t.otros),
          total: m(t.total),
        };
  return COLUMNAS_COMPARACION_VENTA.map((columna): ComparacionVentaFila => {
    if (vaSinComparar(columna)) return { columna, sire: sire[columna].toString(), xml: null, difiere: false, sinComparar: true };
    const delXml = xml === null ? null : xml[columna];
    return {
      columna,
      sire: sire[columna].toString(),
      xml: delXml === null ? null : delXml.toString(),
      difiere: delXml !== null && !delXml.igual(sire[columna]),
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
      noCuadra: !cuadraVenta(venta, venta.moneda),
      excluida: venta.exclusion !== null,
      corregida: venta.corregida,
    },
    items: aItems(detalle),
    comparacion: compararVenta(venta, detalle),
    informativos: { valorFob: venta.valorFob ?? null, opGratuitas: venta.opGratuitas ?? null },
    xml: estadoXmlVenta(venta, xml),
  };
}
