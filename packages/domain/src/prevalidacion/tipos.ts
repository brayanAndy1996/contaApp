// Contratos públicos de prevalidacion/ (plan 012, Contratos). Montos siempre Money/MontosComprobante
// de 010; el resultado de prevalidar sale congelado.
import type { Destino, MontosComprobante } from "../comprobante/index";
import type { Moneda, Money } from "../dinero/index";
import type { CabeceraTxt } from "../formatos/tipos";
import type { ColumnaVenta } from "../ventas/columnas";
import type { RegistroFormatos } from "../formatos/registro";
import type { Entero } from "../texto/entero";
import type { ContextoReglas, DocProveedor, Hallazgo, IdComprobante, ResumenXml } from "../reglas/index";

export type EstadoFila = "original" | "modificada" | "agregada" | "excluida";

/** Documento que modifica una NC o ND (043): fecha AAAA-MM-DD; `dam` es el código de aduana (solo compras). */
export interface DocumentoModificado {
  readonly fecha: string;
  readonly tipo: string;
  readonly serie: string;
  readonly numero: string;
  readonly dam?: string;
}

/**
 * Datos que pide el formato oficial (043, Contratos), opcionales en las dos filas. Fechas AAAA-MM-DD y el
 * año de la DAM como texto (sin `number`). Un dato vacío («») cuenta como ausente. `car` y `damAnio` solo
 * se usan en compras; `nombreContraparte`, solo en ventas.
 */
export interface DatosOficiales {
  readonly car?: string;
  readonly fechaVencimiento?: string;
  readonly damAnio?: string;
  readonly modificado?: DocumentoModificado;
  readonly nombreContraparte?: string;
}

/** Fila del periodo a generar (D3). `moneda` y TC son los del documento; `montos` lleva la moneda en que están (072, R-1). */
export interface FilaReemplazo {
  /** ^[A-Za-z0-9_-]{1,64}$, único en la llamada. */
  readonly id: string;
  readonly estado: EstadoFila;
  readonly comprobante: IdComprobante;
  readonly proveedor: DocProveedor & { readonly razonSocial?: string };
  /** AAAA-MM-DD. */
  readonly fechaEmision: string;
  readonly montos: MontosComprobante;
  /** La del documento (la que va al TXT). Obligatoria: sin ella un documento en USD pasaría por uno en soles (072). */
  readonly moneda: Moneda;
  /** Obligatorio si el documento es USD; `null` si es PEN. */
  readonly tipoCambio: string | null;
  /** Solo en filas PEN que vienen de un comprobante en USD. */
  readonly origenUsd: { readonly montos: MontosComprobante; readonly tipoCambio: string } | null;
  readonly xml?: ResumenXml;
  /** Datos del formato oficial (043). */
  readonly datosOficiales?: DatosOficiales;
}

export type CodigoError =
  | "CAMPO_OBLIGATORIO"
  | "LONGITUD"
  | "PATRON"
  | "CARACTER_NO_PERMITIDO"
  | "RUC_INVALIDO"
  | "FECHA_INVALIDA"
  | "FECHA_POSTERIOR_AL_PERIODO"
  | "CUADRE"
  | "IGV"
  | "USD_SIN_TC"
  | "TC_INVALIDO"
  | "CONVERSION_USD"
  // 072 (P-2; en ventas, R-8): agregada con los montos en dólares, sin confirmar.
  | "MONTOS_POR_CONFIRMAR"
  // 072 (H-072-3): montos en dólares en una compra que debe llevarlos en soles.
  | "MONTOS_EN_DOLARES"
  | "DUPLICADO"
  | "SIN_FILAS"
  // 043 (R-4): condicionales de los formatos oficiales.
  | "FALTA_VENCIMIENTO"
  | "FALTA_DOC_MODIFICADO"
  | "DAM_ANIO"
  | "FALTA_NOMBRE_CLIENTE";

export interface ErrorPrevalidacion {
  readonly filaId: string | null;
  readonly codigo: CodigoError;
  readonly campo: string | null;
  readonly destino: Destino | null;
  readonly explicacion: string;
  /** Solo en CUADRE: total − Σ componentes, en la moneda de la fila. */
  readonly diferencia: Money | null;
  /** Hallazgo de 011 (R-MIX en IGV, R-RED en CUADRE o CONVERSION_USD) si se pasaron `reglas`. */
  readonly sugerencia: Hallazgo | null;
}

export type CodigoAvisoPrevalidacion = "R-ISC" | "R-NEW" | "R-GP";

export interface AvisoPrevalidacion {
  readonly filaId: string;
  readonly codigo: CodigoAvisoPrevalidacion;
  readonly explicacion: string;
  readonly hallazgo: Hallazgo;
}

export interface ResultadoPrevalidacion {
  readonly apto: boolean;
  readonly errores: readonly ErrorPrevalidacion[];
  readonly avisos: readonly AvisoPrevalidacion[];
  readonly formato: { readonly id: string; readonly version: string; readonly oficial: boolean };
}

export interface ContextoPrevalidacion {
  readonly cabecera: CabeceraTxt;
  readonly reglas?: ContextoReglas;
  readonly registro?: RegistroFormatos;
}

/** Resumen de cambios entre el original y el vigente (D12, CA-8). Montos en PEN. */
export interface ResumenCambios {
  readonly modificadas: Entero;
  readonly excluidas: Entero;
  readonly agregadas: Entero;
  /** Σ IGV de las vigentes no excluidas − Σ IGV de las originales, por destino; total = DG + DGNG + DNG. */
  readonly impactoIgv: { readonly DG: Money; readonly DGNG: Money; readonly DNG: Money; readonly total: Money };
  /** Ids de las filas USD que no se pudieron convertir a PEN (sin repetir, por unidades de código). */
  readonly filasSinConvertir: readonly string[];
}

// ---------------------------------------------------------------- ventas (spec 012b, D12; plan, Contratos: Dominio)
export type EstadoFilaVenta = "original" | "agregada" | "excluida";

/** Fila de ventas del periodo a generar. `moneda` y TC son los del documento; `montos` lleva la moneda en que están (072, R-1), la misma en las trece columnas. */
export interface FilaReemplazoVenta {
  /** ^[A-Za-z0-9_-]{1,64}$, único en la llamada. */
  readonly id: string;
  readonly estado: EstadoFilaVenta;
  readonly comprobante: IdComprobante;
  /** Sin `tipo` en el consumidor final (numero «-»). */
  readonly contraparte: { readonly tipo?: string; readonly numero: string };
  /** AAAA-MM-DD. */
  readonly fechaEmision: string;
  readonly montos: Readonly<Record<ColumnaVenta, Money>>;
  /** La del documento (la que va al TXT). Obligatoria: sin ella un documento en USD pasaría por uno en soles (072). */
  readonly moneda: Moneda;
  /** Obligatorio si el documento es USD; `null` si es PEN. */
  readonly tipoCambio: string | null;
  /** Datos del formato oficial (043): vencimiento, documento modificado y nombre del cliente. */
  readonly datosOficiales?: DatosOficiales;
}

/** Contexto de prevalidar con ventas: sin `reglas` (pasarlas lanza). */
export interface ContextoPrevalidacionVentas {
  readonly cabecera: CabeceraTxt;
  readonly registro?: RegistroFormatos;
}

/** Resumen de cambios de ventas. `modificadas`: las del SIRE no excluidas con algún monto corregido (059b). El impacto es solo el IGV total, en PEN. */
export interface ResumenCambiosVentas {
  readonly modificadas: Entero;
  readonly excluidas: Entero;
  readonly agregadas: Entero;
  readonly impactoIgv: { readonly total: Money };
  readonly filasSinConvertir: readonly string[];
}
