// En qué moneda están los montos guardados de una compra (spec 072, R-1 a R-3). `moneda` y TC son los del documento; los montos
// van en soles salvo en una agregada «por confirmar» o en una fila del SIRE sin TC. Toda lectura arma los montos con
// `monedaDeMontos`, nunca con `moneda`; la única conversión al entrar es `altaEnSoles`.
import { MontosComprobante, convertirAPen } from "../comprobante/index";
import type { ColumnaCompra } from "../comprobante/index";
import { MonedaDistintaError, TipoCambio } from "../dinero/index";
import type { DocumentoMoneda, Moneda } from "../dinero/index";

export interface MontosGuardados extends DocumentoMoneda {
  readonly origen: "sire" | "agregada";
  /** Marca de la versión (`moneda_montos`): `null` en lo guardado antes de la 072. */
  readonly monedaMontos: "PEN" | null;
}

/** Moneda en que ESTÁN los montos: el SIRE los entrega en soles si publica el TC; una agregada USD sin marca los tiene en dólares. */
export function monedaDeMontos(c: MontosGuardados): Moneda {
  if (c.monedaMontos === "PEN" || c.moneda === "PEN") return "PEN";
  return c.origen === "sire" && c.tipoCambio !== null ? "PEN" : "USD";
}

/** Agregada con los montos en dólares: el contador debe convertirlos o decir que ya están en soles (P-2). */
export function montosPorConfirmar(c: MontosGuardados): boolean {
  return c.origen === "agregada" && monedaDeMontos(c) === "USD";
}

/**
 * Única conversión al entrar (R-2): por componente y con total = suma (`convertirAPen`, 010 D7). Lo que ya está en soles vuelve
 * igual, así que aplicarla dos veces no convierte dos veces. Lanza DineroError si hay dólares sin un TC válido, si no cuadran, si
 * se salen de rango o si el documento es en soles.
 */
export function altaEnSoles(m: MontosComprobante, d: DocumentoMoneda): MontosComprobante {
  if (m.moneda === "PEN") return m;
  if (d.moneda !== m.moneda) throw new MonedaDistintaError();
  // Sin TC, `desde("")` lanza el mismo FactorInvalidoError que con uno mal escrito.
  return convertirAPen(m, TipoCambio.desde(d.tipoCambio ?? ""));
}

/** Los montos guardados (cadenas) como MontosComprobante, en la moneda en que están. Uso interno de packages/domain. */
export function montosGuardados(
  c: MontosGuardados & { readonly montos: Readonly<Record<ColumnaCompra | "total", string>> },
): MontosComprobante {
  return MontosComprobante.desde(monedaDeMontos(c), c.montos);
}
