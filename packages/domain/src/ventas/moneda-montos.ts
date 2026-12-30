// En qué moneda están los montos guardados de una venta (spec 072, corte 2: R-1, R-2, R-6 a R-8). `moneda` y TC son los del
// documento; los montos van en soles salvo en una agregada en USD sin marca o en una venta del SIRE sin TC. Toda lectura arma los
// montos con `monedaDeMontosVenta`, nunca con `moneda`; la única conversión al entrar es `ventaEnSoles`.
import { Money, TipoCambio } from "../dinero/index";
import type { DocumentoMoneda, Moneda } from "../dinero/index";
import { COLUMNAS_VENTA } from "./columnas";
import type { ColumnaVenta, MontosVenta } from "./columnas";
import { ventaUsdEnSoles } from "./conversion";

export interface MontosVentaGuardados extends DocumentoMoneda {
  readonly origen: "sire" | "manual";
  /** Marca de la versión (`moneda_montos`): `null` en las del SIRE y en lo guardado antes del corte 2. */
  readonly monedaMontos: "PEN" | null;
}

/**
 * Moneda en que ESTÁN los montos. ÚNICO sitio que supone P-1: el SIRE los entrega en soles si publica el TC. Si la comparación con el
 * PDF lo desmiente, cambia solo esta función: lo agregado, convertido o corregido lleva la marca `PEN` y no depende de ella.
 */
export function monedaDeMontosVenta(v: MontosVentaGuardados): Moneda {
  if (v.monedaMontos === "PEN" || v.moneda === "PEN") return "PEN";
  return v.origen === "sire" && v.tipoCambio !== null ? "PEN" : "USD";
}

/** `ventaPorConfirmar` sobre los montos ya leídos que mira quien llama (la prorrata solo usa cuatro). Uso interno de packages/domain. */
export function montosVentaPorConfirmar(v: MontosVentaGuardados, montos: readonly Money[]): boolean {
  return v.origen === "manual" && monedaDeMontosVenta(v) === "USD" && montos.some((m) => !m.esCero());
}

/** R-8: agregada con montos en dólares; hay que convertirlos o decir que ya están en soles. En 0.00 no hay nada que confirmar. */
export function ventaPorConfirmar(v: MontosVentaGuardados & MontosVenta): boolean {
  return montosVentaPorConfirmar(
    v,
    COLUMNAS_VENTA.map((c) => Money.desde(v[c], "USD")),
  );
}

/**
 * Única conversión al entrar (R-2, R-7): los doce componentes × TC y total = suma (010 D7). `m` está en la moneda del documento: en uno
 * en soles vuelve igual. Lanza DineroError si es en USD sin un TC válido o si algún monto se sale de rango. No mira si `m` ya se
 * convirtió (son cadenas): quien llama guarda el resultado con la marca `PEN`.
 */
export function ventaEnSoles(m: MontosVenta, d: DocumentoMoneda): MontosVenta {
  if (d.moneda === "PEN") return m;
  // Sin TC, `desde("")` lanza el mismo FactorInvalidoError que con uno mal escrito.
  const soles = ventaUsdEnSoles(m, TipoCambio.desde(d.tipoCambio ?? ""));
  const textos = {} as Record<ColumnaVenta, string>;
  for (const c of COLUMNAS_VENTA) textos[c] = soles[c].toString();
  return Object.freeze(textos);
}
