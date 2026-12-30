// Catálogo fijo de explicaciones (plan 011, Decisiones: "Ratificación de contratos").
// Las cifras son el toString() canónico de Money, con signo. Nunca texto del XML (027: la de R-GP es fija).
import type { Acumulado } from "../dinero/acumulado";
import type { ColumnaCompra } from "../comprobante/index";
import { Money } from "../dinero/index";
import type { TipoCambio, VigenciaTasa } from "../dinero/index";
import type { ConversionXml } from "./tipos";

const t = (m: Money | Acumulado): string => m.toString();

/** TC con tres decimales ("3.750"): el texto exacto de 1.00 × tc, completado con ceros. */
export function textoTc(tc: TipoCambio): string {
  const [entero, decimales = ""] = Money.desde("1.00", "USD").por(tc).toString().split(".");
  return `${entero}.${decimales.padEnd(3, "0")}`;
}

/** Cifra del XML en la moneda de la fila; si se convirtió (072, R-11), con sus dólares y el TC. */
const delXml = (m: Money, c: ConversionXml | undefined): string =>
  c === undefined ? t(m) : `${t(m)}, de US$ ${t(c.dolares)} con TC ${c.tipoCambio}`;

/** Los nombres de las columnas en la grilla de compras. */
const NOMBRE_COLUMNA: Readonly<Record<ColumnaCompra, string>> = {
  biDg: "Base DG",
  igvDg: "IGV DG",
  biDgng: "Base DGNG",
  igvDgng: "IGV DGNG",
  biDng: "Base DNG",
  igvDng: "IGV DNG",
  noGravado: "No gravado",
  isc: "ISC",
  icbper: "ICBPER",
  otrosTributos: "Otros tributos",
};

/** 072 (R-11): va al final si se mueve la columna entera (`monto`) en vez de lo que falta según el XML (`dif`), a un céntimo. */
export const sufijoColumnaEntera = (origen: ColumnaCompra, monto: Money, dif: Money): string =>
  monto.igual(dif) ? "" : `; se mueve todo lo de «${NOMBRE_COLUMNA[origen]}» (${t(monto)}): el céntimo es redondeo`;

// ---------------------------------------------------------------- R-ISC
export const iscSinXml = (bi: Money): string => `Base gravada ${t(bi)} con IGV 0: posible ISC`;
export const ISC_XML_EXACTO = "Base gravada con IGV 0: el XML indica ISC";
export const iscXmlExacto = (isc: Money, c: ConversionXml | undefined): string =>
  c === undefined ? ISC_XML_EXACTO : `${ISC_XML_EXACTO} ${delXml(isc, c)}`;
export const iscXmlSinIsc = (bi: Money): string => `Base gravada ${t(bi)} con IGV 0. XML sin ISC: revisar`;
export const iscXmlNoCabe = (bi: Money, isc: Money, c?: ConversionXml): string =>
  `Base gravada ${t(bi)} con IGV 0: el ISC del XML (${delXml(isc, c)}) no cabe en un solo destino: revisar`;
export const MARCA_ISC_SIN_XML = "Proveedor emisor de ISC: revisar con el XML";
export const marcaIscConXml = (isc: Money, c?: ConversionXml): string =>
  `Proveedor emisor de ISC: el XML indica ISC ${delXml(isc, c)}`;

// ---------------------------------------------------------------- R-ICB (033)
export const icbperXmlExacto = (dif: Money): string => `El XML indica ICBPER ${t(dif)} que no está en su columna`;
/** 072: con el XML convertido; `dif` es lo que falta en la columna (menos que `icbper` si la fila ya tiene parte). */
export const icbperXmlConvertido = (icbper: Money, dif: Money, c: ConversionXml): string =>
  `El XML indica ICBPER ${delXml(icbper, c)}: ${t(dif)} no está en su columna`;
export const ICBPER_XML_NO_CABE = "El ICBPER del XML difiere del de la fila y no cabe en una sola columna: revisar";
export const MARCA_ICBPER_SIN_XML = "Proveedor emisor de ICBPER sin ICBPER en la fila: revisar con el XML";

// ---------------------------------------------------------------- R-MIX (base + sufijo)
/** 053 (R-6): nombra las tasas vigentes para el comprobante: «1.61 no es 18 % ni 10.5 % de 21.48». */
export const mix = (igv: Money | Acumulado, bi: Money | Acumulado, tasas: readonly VigenciaTasa[]): string =>
  `${t(igv)} no es ${tasas.map((v) => v.texto).join(" ni ")} de ${t(bi)}`;
export const sufijoMixExacto = (g: Money, c?: ConversionXml): string => `; el XML indica gravado ${delXml(g, c)}`;
export const sufijoMixGravadoFuera = (g: Money, c?: ConversionXml): string =>
  `; el gravado del XML (${delXml(g, c)}) no produce ese IGV: confirma el monto`;
export const sufijoMixIgvDistinto = (igvXml: Money, c?: ConversionXml): string =>
  `; el IGV del XML (${delXml(igvXml, c)}) es distinto: confirma el monto`;
export const SUFIJO_MIX_RANGO_VACIO = " y no se puede separar: revisar";
/** T10: XML con varios destinos con BI ≠ 0 (su gravado e IGV no se asignan a un destino). */
export const SUFIJO_MIX_VARIOS_DESTINOS = "; el XML no separa por destino: confirma el monto";
export const sufijoMixVariosDestinos = (g: Money, c: ConversionXml | undefined): string =>
  c === undefined ? SUFIJO_MIX_VARIOS_DESTINOS : `; el XML (gravado ${delXml(g, c)}) no separa por destino: confirma el monto`;

// ---------------------------------------------------------------- R-RED, R-NEW, R-GP (T10)
export const red = (suma: Money, total: Money): string =>
  `La suma de componentes (${t(suma)}) no es igual al total (${t(total)}): diferencia ${t(total.restar(suma))}`;
/** T10: Σ o total − Σ exceden NUMERIC(14,2): no hay cifra canónica que mostrar. */
export const RED_FUERA_DE_RANGO = "La suma de componentes no es igual al total y excede el rango de montos: revisar";
export const SUFIJO_RED_XML = "; el XML indica el monto correcto";
export const redUsd = (tc: string): string =>
  `Los montos en PEN no coinciden con la conversión por componente con TC ${tc}`;
export const PROVEEDOR_NUEVO = "Proveedor nuevo: elige la clasificación";
/** 027 (D-1): fija; la palabra, la categoría, el puntaje y las señales van en la sugerencia. */
export const GASTO_NO_DEDUCIBLE = "Posible gasto no deducible";

// ---------------------------------------------------------------- R-STD (025, D-8)
export const MODO_ESTANDAR = "DNG por perfil del cliente";

// ---------------------------------------------------------------- avisos
export const AVISO_XML_AJENO = "El XML no corresponde a este comprobante";
export const AVISO_XML_MONEDA = "El XML está en otra moneda que la fila";
