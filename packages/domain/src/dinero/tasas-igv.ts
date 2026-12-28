import {
  TASA_IGV_10,
  TASA_IGV_10_5,
  TASA_IGV_15,
  TASA_IGV_18,
  type TasaIgv,
  igvCuadra,
} from "./igv";
import type { Acumulado } from "./acumulado";
import { D } from "./decimal";
import type { DocumentoMoneda } from "./documento";
import { FactorInvalidoError } from "./errores";
import type { Moneda } from "./moneda";
import type { Money } from "./money";
import { centimosDeExacto, exactoDesdeDecimal } from "./monto-exacto";
import { TipoCambio, decimalDeMultiplicador } from "./tipo-cambio";
import { TOLERANCIA_CUADRE, TOLERANCIA_IGV, Tolerancia, dentroDeTolerancia, textoTolerancia } from "./tolerancia";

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

/** ¿El IGV está a ±`tol` (por defecto 0.01) de alguna de las tasas? Solo la tolerancia: la decisión de R-4 es `igvAceptable`. */
export function igvCuadraConAlguna(
  bi: Money,
  igv: Money,
  tasas: readonly VigenciaTasa[],
  tol: Tolerancia = TOLERANCIA_IGV,
): boolean {
  return tasas.some((v) => igvCuadra(bi, igv, v.tasa, tol));
}

/**
 * R-4: única decisión de si un IGV cuadra con su base; la usan R-MIX, la prevalidación de compras y ventas y la edición de
 * celdas. Aceptable: exactamente 0.00 (012 D18; en compras lo mira R-ISC), o con base distinta de cero, del mismo signo que la
 * base y a alguna de `tasas`. La tolerancia no salva un IGV sin base ni uno de signo contrario (H-012-1, H-053-1). `tol` es
 * obligatoria: compras pasa `toleranciaIgv` (072, R-5) y ventas `TOLERANCIA_IGV`. Uso interno de packages/domain (no se exporta
 * en dinero/index).
 */
export function igvAceptable(
  bi: Money,
  igv: Money,
  tasas: readonly VigenciaTasa[],
  tol: Tolerancia,
): boolean {
  if (igv.esCero()) return true;
  if (bi.esCero() || bi.esNegativo() !== igv.esNegativo()) return false;
  return igvCuadraConAlguna(bi, igv, tasas, tol);
}

/**
 * 060 (P-6): la misma decisión que `igvAceptable`, con ±0.01, sobre sumas que pueden no caber en NUMERIC(14,2). Exacta: nunca lanza por
 * rango. Uso interno de packages/domain.
 */
export function igvAceptableSuma(
  bi: Acumulado,
  igv: Acumulado,
  tasas: readonly VigenciaTasa[],
): boolean {
  const base = new D(bi.toString());
  const suIgv = new D(igv.toString());
  if (suIgv.isZero()) return true;
  if (base.isZero() || base.isNegative() !== suIgv.isNegative()) return false;
  const exacta = exactoDesdeDecimal(base, "PEN");
  return tasas.some((v) =>
    dentroDeTolerancia(suIgv.minus(centimosDeExacto(exacta.por(v.tasa))), TOLERANCIA_IGV),
  );
}

/**
 * 072 R-5: tolerancia del IGV. SUNAT convierte y redondea la base y el IGV por separado, así que en un documento en USD con los
 * montos en soles es 0.015 × TC + 0.01, hacia arriba. En los demás casos (también con un TC inválido, que ya es un error propio),
 * `TOLERANCIA_IGV`. Uso interno de packages/domain.
 */
export function toleranciaIgv(montos: Moneda, d: DocumentoMoneda): Tolerancia {
  if (montos !== "PEN" || d.moneda !== "USD" || d.tipoCambio === null)
    return TOLERANCIA_IGV;
  try {
    const tc = decimalDeMultiplicador(TipoCambio.desde(d.tipoCambio));
    return Tolerancia.desde(
      tc.times("0.015").plus("0.01").toDecimalPlaces(2, D.ROUND_UP).toFixed(2),
    );
  } catch (e) {
    if (e instanceof FactorInvalidoError) return TOLERANCIA_IGV;
    throw e;
  }
}

/**
 * Holgura del rango del gravado de R-MIX, a partir de la tolerancia de la fila (`toleranciaIgv`). Con montos convertidos de dólares es
 * esa misma: el rango acepta exactamente lo que acepta `igvAceptable` al editar (H-072-2). Con `TOLERANCIA_IGV` el rango sigue siendo
 * el del IGV exacto (011 CA-4: 21.48 / 1.61 da 8.92 a 8.97). Uso interno de packages/domain.
 */
export function holguraRango(tolerancia: Tolerancia): Tolerancia {
  return textoTolerancia(tolerancia) === textoTolerancia(TOLERANCIA_IGV) ? TOLERANCIA_CUADRE : tolerancia;
}
