import {
  TASA_IGV_10,
  TASA_IGV_10_5,
  TASA_IGV_15,
  TASA_IGV_18,
  type TasaIgv,
  igvCuadra,
} from "./igv";
import type { DocumentoMoneda } from "./documento";
import type { Moneda } from "./moneda";
import type { Money } from "./money";
import type { Tolerancia } from "./tolerancia";

export interface VigenciaTasa {
  readonly tasa: TasaIgv;
  readonly texto: string;
  /** AAAA-MM-DD inclusivo; null = sin límite. */
  readonly desde: string | null;
  readonly hasta: string | null;
}

/**
 * Fechas AAAA-MM-DD del comprobante; `modificado` es la del documento que modifica una nota. Ausente o
 * vacía (así llega una columna NULL) = desconocida.
 */
export interface FechasTasa {
  readonly tipo: string;
  readonly emision: string;
  readonly modificado?: string;
}

const vigencia = (
  tasa: TasaIgv,
  texto: string,
  desde: string | null,
  hasta: string | null,
): VigenciaTasa => Object.freeze({ tasa, texto, desde, hasta });

/**
 * Spec 053 R-1: la general primero y las especiales MYPE por fecha. Desde 2028 no hay tasa
 * especial publicada (P-4); el inicio del 10 % es el de la Ley 31556 (P-2).
 */
export const TABLA_TASAS_IGV: readonly VigenciaTasa[] = Object.freeze([
  vigencia(TASA_IGV_18, "18 %", null, null),
  vigencia(TASA_IGV_10, "10 %", "2022-09-01", "2025-12-31"),
  vigencia(TASA_IGV_10_5, "10.5 %", "2026-01-01", "2026-12-31"),
  vigencia(TASA_IGV_15, "15 %", "2027-01-01", "2027-12-31"),
]);

const TIPOS_NOTA: ReadonlySet<string> = new Set(["07", "08", "87", "88"]);

// Las fechas AAAA-MM-DD se ordenan como texto.
const iniciada = (v: VigenciaTasa, fecha: string): boolean =>
  v.desde === null || v.desde <= fecha;
const vigenteEn = (v: VigenciaTasa, fecha: string): boolean =>
  iniciada(v, fecha) && (v.hasta === null || fecha <= v.hasta);

/**
 * R-2/R-3: tasas válidas para un comprobante según su fecha de emisión (nunca el periodo), en el
 * orden de la tabla y sin repetir. En una nota valen también las del documento modificado; si no
 * se conoce su fecha, todas las iniciadas hasta la fecha de la nota (P-3).
 */
export function tasasIgvDe(
  { tipo, emision, modificado }: FechasTasa,
  tabla: readonly VigenciaTasa[] = TABLA_TASAS_IGV,
): readonly VigenciaTasa[] {
  const vale = (v: VigenciaTasa): boolean => {
    if (!TIPOS_NOTA.has(tipo)) return vigenteEn(v, emision);
    // Aquí y no en los llamadores: «» como fecha dejaría solo el 18 % y volvería la falsa alarma.
    if (!modificado) return iniciada(v, emision);
    return vigenteEn(v, emision) || vigenteEn(v, modificado);
  };
  // Una misma tasa puede ocupar dos filas de la tabla (vigencias separadas).
  const porTexto = new Map<string, VigenciaTasa>();
  for (const v of tabla) {
    if (vale(v) && !porTexto.has(v.texto)) porTexto.set(v.texto, v);
  }
  return [...porTexto.values()];
}

/** ¿El IGV está a ±0.01 de alguna de las tasas? Solo la tolerancia: la decisión de R-4 es `igvAceptable`. */
export function igvCuadraConAlguna(
  bi: Money,
  igv: Money,
  tasas: readonly VigenciaTasa[],
): boolean {
  return tasas.some((v) => igvCuadra(bi, igv, v.tasa));
}

/**
 * R-4: única decisión de si un IGV cuadra con su base; la usan R-MIX, la prevalidación de compras y ventas y la edición de
 * celdas. Aceptable: exactamente 0.00 (012 D18; en compras lo mira R-ISC), o con base distinta de cero, del mismo signo que la
 * base y a alguna de `tasas`. La tolerancia no salva un IGV sin base ni uno de signo contrario (H-012-1, H-053-1). Uso interno
 * de packages/domain (no se exporta en dinero/index).
 */
export function igvAceptable(
  bi: Money,
  igv: Money,
  tasas: readonly VigenciaTasa[],
): boolean {
  if (igv.esCero()) return true;
  if (bi.esCero() || bi.esNegativo() !== igv.esNegativo()) return false;
  return igvCuadraConAlguna(bi, igv, tasas);
}

/** Stub 072 (T1); lo implementa T2. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function toleranciaIgv(_montos: Moneda, _d: DocumentoMoneda): Tolerancia {
  throw new Error("072 T2: toleranciaIgv sin implementar");
}
