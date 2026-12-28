/** Filas de la propuesta del SIRE que produce el lector del archivo (movidas de `sunat/src/puertos.ts`, 044 T1). */

/**
 * Datos para SUNAT que trae una fila de la propuesta (spec 043, CA-7; mismo tipo que `DatosOficiales` del dominio). Fechas
 * AAAA-MM-DD y el año de la DAM como TEXTO (nunca `number`). Solo existe si la fila trae alguno (nunca `{}`). En compras: CAR,
 * vencimiento o pago, año de la DAM y documento modificado (con `dam`); en ventas: vencimiento, documento modificado (sin `dam`) y
 * nombre del cliente. Un dato que falta del documento modificado queda en «».
 */
export type DatosOficialesSire = {
  car?: string;
  fechaVencimiento?: string;
  damAnio?: string;
  modificado?: { fecha: string; tipo: string; serie: string; numero: string; dam?: string };
  nombreContraparte?: string;
};

/**
 * Fila de la propuesta de compras del SIRE. Montos como cadenas decimales.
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
  /** Spec 043: CAR, vencimiento, DAM y documento modificado cuando el export los trae. */
  datosOficiales?: DatosOficialesSire;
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
  /** Spec 060a (R-1): cada monto en su columna, con su signo; 0.00 si la celda está vacía. */
  exportacion: string;
  descuentoBase: string;
  descuentoIgv: string;
  baseIvap: string;
  ivap: string;
  /** 060a: informativos (no suman al total). Ausentes = sin dato, nunca 0.00. */
  valorFob?: string;
  opGratuitas?: string;
  total: string;
  /** Spec 043: nombre del cliente, vencimiento y documento modificado cuando el export los trae. */
  datosOficiales?: DatosOficialesSire;
}
