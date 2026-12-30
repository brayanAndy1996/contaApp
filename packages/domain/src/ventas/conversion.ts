// Conversión de montos USD a soles (spec 013, D11; 010 D7), compartida por el resumen de ventas de 013, los meses
// SIRE de la prorrata (spec 026, R-2) y las altas (072, R-7): `redondearSunat(columna × tc)` fila a fila.
// Uso interno de packages/domain (no se exporta en ventas/index).
import { Money, TipoCambio, redondearSunat } from "../dinero/index";
import { COMPONENTES_VENTA } from "./columnas";
import type { ColumnaVenta, MontosVenta } from "./columnas";

/** Tipo de cambio utilizable de una fila USD, o `null` si falta o no es válido. */
export function tipoCambioUtil(tc: unknown): TipoCambio | null {
  if (typeof tc !== "string" || tc === "") return null;
  try {
    return TipoCambio.desde(tc);
  } catch {
    // TipoCambio.desde solo lanza FactorInvalidoError: un tipo de cambio ilegible equivale a no tenerlo.
    return null;
  }
}

/** Una columna USD (cadena canónica) × tc, redondeada con redondearSunat y reexpresada en PEN. */
export function columnaUsdEnSoles(columna: string, tc: TipoCambio): Money {
  // redondearSunat conserva la moneda (USD): se reexpresa en PEN por su cadena canónica.
  return Money.desde(redondearSunat(Money.desde(columna, "USD").por(tc)).toString(), "PEN");
}

/** Cada componente × tc con `columnaUsdEnSoles`; el total es la suma de los componentes convertidos, no el total × tc. */
export function ventaUsdEnSoles(v: MontosVenta, tc: TipoCambio): Readonly<Record<ColumnaVenta, Money>> {
  const m = {} as Record<ColumnaVenta, Money>;
  for (const c of COMPONENTES_VENTA) m[c] = columnaUsdEnSoles(v[c], tc);
  m.total = Money.suma(
    COMPONENTES_VENTA.map((c) => m[c]),
    "PEN",
  );
  return m;
}
