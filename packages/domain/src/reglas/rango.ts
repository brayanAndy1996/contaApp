// Rango del gravado de R-MIX (plan 011, Decisiones: "Rango de R-MIX"; spec D-3, D-7, CA-4).
// Sin `number`: paso de 0.01 en 0.01 en una vecindad acotada.
import { Money, igvEsperado, redondearSunat } from "../dinero/index";
import type { TasaIgv, Tolerancia } from "../dinero/index";
import { textoTolerancia } from "../dinero/tolerancia";

/** Gravados posibles, con el signo de la BI; siempre min ≤ max numéricamente. */
export interface RangoGravado {
  readonly min: Money;
  readonly max: Money;
  /** redondearSunat(|IGV| / tasa) acotado al rango. */
  readonly estimado: Money;
}

/**
 * Pasos máximos desde el estimado de un IGV hasta el último gravado con ese IGV: son ≤ 0.01 / tasa (6 céntimos a 18 %, 10 a 10 %,
 * la menor de la tabla de 053). Cota de seguridad; con las tasas de 010 nunca se alcanza.
 */
const PASOS_MAX = 12;

/** a ≤ b */
const menorOIgual = (a: Money, b: Money): boolean => a.comparar(b) <= 0;

/** redondearSunat(IGV / tasa): su IGV esperado es `igv`, porque |e − IGV/tasa| ≤ 0.005 ⇒ |tasa·e − IGV| < 0.005. */
const estimar = (igv: Money, tasa: TasaIgv): Money => redondearSunat(igv.entre(tasa));

/** Último gravado cuyo IGV esperado es `igv` (> 0), yendo desde el estimado de `paso` en `paso` (±0.01). */
function extremo(igv: Money, tasa: TasaIgv, paso: Money): Money {
  let g = estimar(igv, tasa);
  for (let i = 0; i < PASOS_MAX; i++) {
    const siguiente = g.sumar(paso);
    if (!igvEsperado(siguiente, tasa).igual(igv)) break;
    g = siguiente;
  }
  return g;
}

/**
 * `{g : |igvEsperado(g, tasa) − |IGV|| ≤ holgura} ∩ [0.01, |BI|]` con el signo de la BI; null si es vacío, si la BI o el IGV son 0 o
 * si tienen signo distinto. BI e IGV deben estar en la misma moneda. `holgura` sale de `holguraRango` (072, H-072-2): 0.00 en soles,
 * la de R-5 en un documento en dólares.
 *
 * Contrato: solo para un IGV que no cuadra a `tasa` con toda la BI (R-MIX solo llama si `igvAceptable` es falso con las tasas
 * vigentes). Si toda la BI ya entra en la holgura no hay mezcla que separar (toda la BI es gravada) y también devuelve null.
 */
export function rangoGravado(bi: Money, igv: Money, tasa: TasaIgv, holgura: Tolerancia): RangoGravado | null {
  if (bi.esCero() || igv.esCero() || bi.esNegativo() !== igv.esNegativo()) return null;
  const objetivo = igv.abs();
  const deTodaLaBase = igvEsperado(bi.abs(), tasa);
  const h = Money.desde(textoTolerancia(holgura), bi.moneda);
  // igvEsperado es monótono en g: si con |BI| no pasa de |IGV|, ningún gravado < |BI| lo alcanza; si pasa por no más que la holgura,
  // toda la BI vale.
  if (menorOIgual(deTodaLaBase, objetivo) || menorOIgual(deTodaLaBase.restar(objetivo), h)) return null;

  const centimo = Money.desde("0.01", bi.moneda);
  // Los extremos se buscan desde el estimado de |IGV| ± holgura y no céntimo a céntimo: con un tipo de cambio alto el rango es ancho.
  // |IGV| + holgura < igvEsperado(|BI|): ni la suma ni el gravado (< |BI|) desbordan.
  const hi = extremo(objetivo.sumar(h), tasa, centimo);
  // Con |IGV| ≤ holgura vale hasta el gravado más pequeño. Si no, bajar se detiene a más tardar en 0.00 (IGV esperado 0): lo ≥ 0.01.
  const lo = menorOIgual(objetivo, h) ? centimo : extremo(objetivo.restar(h), tasa, centimo.negar());
  // Su IGV esperado es |IGV|: siempre está en [lo, hi].
  const estimado = estimar(objetivo, tasa);
  if (!bi.esNegativo()) return Object.freeze({ min: lo, max: hi, estimado });
  return Object.freeze({ min: hi.negar(), max: lo.negar(), estimado: estimado.negar() });
}

/** min ≤ g ≤ max (misma moneda; si no, MonedaDistintaError de 010). */
export function enRango(g: Money, r: RangoGravado): boolean {
  return menorOIgual(r.min, g) && menorOIgual(g, r.max);
}
