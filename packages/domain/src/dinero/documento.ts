import type { Moneda } from "./moneda";

/** Spec 072 (R-1): moneda y TC del documento; los montos viajan aparte. */
export interface DocumentoMoneda {
  readonly moneda: Moneda;
  readonly tipoCambio: string | null;
}
