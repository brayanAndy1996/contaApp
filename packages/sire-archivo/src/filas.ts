/** Filas de la propuesta del SIRE que produce el lector del archivo (movidas de `sunat/src/puertos.ts`, 044 T1). */

/**
 * Fila de la propuesta del SIRE. Montos como cadenas decimales. En ventas solo se usan `biDg`, `igvDg`,
 * `noGravado`, `isc`, `icbper`, `otros` y `total`.
 */
export interface FilaPropuestaSire {
  tipo: string;
  serie: string;
  numero: string;
  rucContraparte: string;
  /** Tipo de documento del proveedor (catálogo 06). Ausente = «6» (RUC). */
  tipoDocContraparte?: string;
  /** Razón social del proveedor. */
  razonSocialContraparte?: string;
  /** AAAA-MM-DD */
  fechaEmision: string;
  moneda: "PEN" | "USD";
  tipoCambio?: string;
  biDg: string;
  igvDg: string;
  biDgng: string;
  igvDgng: string;
  biDng: string;
  igvDng: string;
  noGravado: string;
  isc: string;
  icbper: string;
  otros: string;
  total: string;
}

/**
 * Fila de la propuesta de ventas del SIRE (RVIE). Montos como cadenas decimales (nunca `number`). Las
 * columnas son las del layout provisional de 013 (D14b) y no las de compras: `docContraparte` es el
 * documento del cliente (`-` en una boleta de consumidor final) y los tres tipos de venta no gravada van
 * separados (`exonerada`, `inafecta`, `otros`).
 */
export interface FilaVentaSire {
  tipo: string;
  serie: string;
  numero: string;
  tipoDocContraparte?: string;
  docContraparte: string;
  /** AAAA-MM-DD */
  fechaEmision: string;
  moneda: "PEN" | "USD";
  tipoCambio?: string;
  baseGravada: string;
  igv: string;
  exonerada: string;
  inafecta: string;
  isc: string;
  icbper: string;
  otros: string;
  total: string;
}
