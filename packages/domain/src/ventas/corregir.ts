// Corregir los montos de una venta, siempre en soles (spec 059b, R-7, R-8; 060, R-2, R-4, R-6; 072, R-9). Una sola función para guardar y para la vista previa.
import { MontoFueraDeRangoError, Money } from "../dinero/index";
import { ivapCuadra } from "../dinero/ivap";
import { toleranciaIgv } from "../dinero/tasas-igv";
import { esNotaCredito } from "../formatos/condiciones";
import { COLUMNAS_VENTA, COMPONENTES_VENTA } from "./columnas";
import type { ColumnaVenta, ComponenteVenta, MontosVenta } from "./columnas";
import { tipoCambioUtil } from "./conversion";
import { descuentoSinIgv, esNotaAnterior } from "./igv";
import { ventaPorConfirmar } from "./moneda-montos";
import type { MontosVentaGuardados } from "./moneda-montos";

/** La venta vigente: una fila leída de la BD entra tal cual. */
export interface VentaCorregible extends MontosVenta, MontosVentaGuardados {
  readonly tipo: string;
  /** La fecha del modificado decide si una nota de crédito es de un periodo anterior (060, P-7). */
  readonly datosOficiales?: { readonly modificado?: { readonly fecha?: string } };
}

/** Los doce componentes nuevos; el total no se edita: es su suma. */
export type MontosCorregirVenta = Readonly<Record<ComponenteVenta, string>>;

export type AvisoCorreccionVenta = "nota_en_positivo" | "venta_en_negativo" | "ivap_no_cuadra" | "descuento_sin_igv";
export type RechazoCorreccionVenta = "montos_sin_confirmar" | "venta_sin_tipo_cambio" | "sin_cambios" | "fuera_de_rango";

export type ResultadoCorreccionVenta =
  | { readonly ok: true; readonly montos: MontosVenta; readonly avisos: readonly AvisoCorreccionVenta[] }
  | { readonly ok: false; readonly rechazo: RechazoCorreccionVenta };

const rechazar = (rechazo: RechazoCorreccionVenta): ResultadoCorreccionVenta => Object.freeze({ ok: false, rechazo });

const esPositivo = (m: Money): boolean => !m.esCero() && !m.esNegativo();
const esMenorQueCero = (m: Money): boolean => !m.esCero() && m.esNegativo();

/** 060 (R-2): un descuento va en negativo en cualquier comprobante. */
const esDescuento = (c: ColumnaVenta): boolean => c === "descuentoBase" || c === "descuentoIgv";

/** Una nota de crédito resta: va en negativo. Los demás comprobantes, en positivo (P-10), salvo sus descuentos. */
function avisosDeSigno(tipo: string, nuevos: Record<ColumnaVenta, Money>): AvisoCorreccionVenta[] {
  if (esNotaCredito(tipo)) return COLUMNAS_VENTA.some((c) => esPositivo(nuevos[c])) ? ["nota_en_positivo"] : [];
  return COLUMNAS_VENTA.some((c) => !esDescuento(c) && esMenorQueCero(nuevos[c])) ? ["venta_en_negativo"] : [];
}

function avisosDe(venta: VentaCorregible, nuevos: Record<ColumnaVenta, Money>, periodo: string | undefined): AvisoCorreccionVenta[] {
  const avisos = avisosDeSigno(venta.tipo, nuevos);
  if (!ivapCuadra(nuevos.baseIvap, nuevos.ivap, toleranciaIgv("PEN", venta))) avisos.push("ivap_no_cuadra");
  const notaAnterior = esNotaAnterior(venta.tipo, venta.datosOficiales?.modificado?.fecha, periodo);
  if (descuentoSinIgv(nuevos, notaAnterior)) avisos.push("descuento_sin_igv");
  return avisos;
}

/** Los doce componentes y su suma, o `null` si alguno no cabe en NUMERIC(14,2). */
function conTotal(montos: MontosCorregirVenta): Record<ColumnaVenta, Money> | null {
  try {
    const nuevos = {} as Record<ColumnaVenta, Money>;
    for (const c of COMPONENTES_VENTA) nuevos[c] = Money.desde(montos[c], "PEN");
    nuevos.total = Money.suma(COMPONENTES_VENTA.map((c) => nuevos[c]), "PEN");
    return nuevos;
  } catch (e) {
    if (e instanceof MontoFueraDeRangoError) return null;
    throw e;
  }
}

/**
 * Montos corregidos en soles, con el total = suma de los doce; se guardan con la marca `PEN`. La moneda y el TC del documento no cambian:
 * una venta en USD se rechaza si está por confirmar (antes se confirma, también si además le falta el TC) o si no tiene un TC válido. «Sin cambios» compara también el total: reenviar los mismos componentes de una
 * venta que no cuadraba la corrige. Los avisos no bloquean: una nota de crédito que queda con algún monto positivo suma en vez de
 * restar; otro comprobante con algún monto negativo (sin contar sus descuentos) resta ventas e IGV; el IVAP no es el 4 % de su base; hay
 * descuento de base y no de IGV. Para esto último, `periodo` (AAAAMM) es el del libro y todo código de producción lo pasa: en una nota de
 * crédito de un periodo anterior cuenta también el IGV de su columna (060, P-6 y P-7).
 * Un componente ausente o que no es un monto lanza el error de dinero, nunca vale 0.00: el esquema HTTP ya lo rechazó.
 */
export function corregirVenta(venta: VentaCorregible, montos: MontosCorregirVenta, periodo?: string): ResultadoCorreccionVenta {
  if (ventaPorConfirmar(venta)) return rechazar("montos_sin_confirmar");
  if (venta.moneda !== "PEN" && tipoCambioUtil(venta.tipoCambio) === null) return rechazar("venta_sin_tipo_cambio");
  const nuevos = conTotal(montos);
  if (nuevos === null) return rechazar("fuera_de_rango");
  if (COLUMNAS_VENTA.every((c) => nuevos[c].igual(Money.desde(venta[c], "PEN")))) return rechazar("sin_cambios");

  const textos = {} as Record<ColumnaVenta, string>;
  for (const c of COLUMNAS_VENTA) textos[c] = nuevos[c].toString();
  const avisos = avisosDe(venta, nuevos, periodo);
  return Object.freeze({ ok: true, montos: Object.freeze(textos), avisos: Object.freeze(avisos) });
}
