// Tipos de los repositorios de ventas (spec 013). Los montos y el tipo de cambio son CADENAS decimales ("118.00", "3.456"),
// nunca `number` (CLAUDE.md: Money/decimal.js y NUMERIC(14,2)); la fecha, "AAAA-MM-DD"; las marcas de tiempo, Date.
import type { EstadoPeriodoCompras } from "../compras/tipos";
import type { DatosOficialesDb } from "../datos-oficiales";

export type MonedaVenta = "PEN" | "USD";
export type OrigenVenta = "sire" | "manual";
/** Spec 072 (0117): `moneda_montos`. */
export type MarcaMonedaVenta = "PEN" | null;

/** Una venta lista para guardar (ya validada y con su clave normalizada, D17). */
export interface VentaNueva {
  clave: string;
  tipo: string;
  serie: string;
  numero: string;
  fecha: string;
  tipoDocContraparte: string;
  docContraparte: string;
  moneda: MonedaVenta;
  tipoCambio: string | null;
  baseGravada: string;
  igv: string;
  exonerada: string;
  inafecta: string;
  isc: string;
  icbper: string;
  otros: string;
  /** Spec 060a (0116): suman al total, cada uno con su signo; «0.00» si la venta no los usa. */
  descuentoBase: string;
  descuentoIgv: string;
  exportacion: string;
  baseIvap: string;
  ivap: string;
  total: string;
  /** Spec 060a: informativos del SIRE. No suman, no se corrigen ni se comparan. `null` o ausente = sin dato, nunca «0.00». */
  valorFob?: string | null;
  opGratuitas?: string | null;
  /**
   * Spec 043: datos para SUNAT de la venta (vencimiento, documento modificado sin `dam`, nombre del cliente). Ausente si no hay
   * ninguno (nunca `{}`); en una lectura, la propiedad no existe si todas las columnas son NULL (CA-12).
   */
  datosOficiales?: DatosOficialesDb;
}

export type VentaFila = VentaNueva & {
  id: string;
  clienteId: string;
  periodo: string;
  propuestaId: string | null;
  origen: OrigenVenta;
  /** Entero si `numero` tiene de 1 a 8 dígitos; `null` si no es evaluable. */
  numeroN: number | null;
  creadaPor: string | null;
  creadaEn: Date;
  /**
   * Spec 072 (0117): la marca de los montos de esta fila (los vigentes o los de `venta`, según la lectura). «PEN» = en soles; `null` = sin
   * marca. No dice por sí sola en qué moneda están ni si están por confirmar: eso lo decide el dominio con el origen y el TC.
   */
  monedaMontos: MarcaMonedaVenta;
  /** Spec 012b (D12): la exclusión vigente de la venta; `null` si nunca se excluyó o se restauró. */
  exclusion: ExclusionLeida | null;
  /** Spec 059b: la versión de los montos de esta fila: la mayor `n` de `venta_version`, o 1 (los de `venta`) si no tiene ninguna. */
  version: number;
  /**
   * Spec 059b (R-10): algún monto vigente difiere del original. No es «tiene versiones»: al volver al original es `false`. Tampoco lo es una
   * convertida a soles (072): como en compras, cambió la moneda de los montos, no la venta.
   */
  corregida: boolean;
  /**
   * Spec 072 (R-8): los montos vigentes o, en una venta en dólares, su marca difieren de los de `venta`: hay a qué volver, también tras
   * convertir o confirmar. En soles la marca no dice nada y no cuenta. Toda lectura la trae; ausente vale `corregida`.
   */
  puedeVolverAlOriginal?: boolean;
};

/** Los 13 montos de una venta (12 componentes y el total), como cadenas. */
export type MontosVentaDb = Pick<
  VentaNueva,
  | "baseGravada"
  | "igv"
  | "exonerada"
  | "inafecta"
  | "isc"
  | "icbper"
  | "otros"
  | "descuentoBase"
  | "descuentoIgv"
  | "exportacion"
  | "baseIvap"
  | "ivap"
  | "total"
>;

// Spec 059b (R-7 a R-9): versiones de los montos. La 1 es la fila de `venta`.
// 072: «convertir» («Convertir a soles») y «confirmar» («Ya están en soles») sacan de «por confirmar» a una agregada en dólares.
export type AccionVersionVenta = "corregir" | "cero" | "original" | "convertir" | "confirmar";

export interface DatosVersionVenta {
  clienteId: string;
  periodo: string;
  ventaId: string;
  /** La versión que vio quien corrige: se inserta la siguiente y, si ya no es la vigente, se rechaza (23505). */
  versionBase: number;
  usuarioId: string;
}

export interface VersionVenta {
  n: number;
  accion: AccionVersionVenta;
  montos: MontosVentaDb;
  /** Spec 072 (0117): la marca de esta versión; en la 1, la de `venta`. */
  monedaMontos: MarcaMonedaVenta;
  /** En la 1, quien agregó la venta a mano; `null` si bajó del SIRE. */
  usuarioId: string | null;
  creadaEn: Date;
}

/** La exclusión vigente de una venta, como la lleva `VentaFila` (sin el motivo en logs ni errores). */
export interface ExclusionLeida {
  motivo: string;
  por: string;
  en: Date;
}

/** Contexto de una inserción de filas del SIRE o de una importación. */
export interface ContextoInsercionVentas {
  clienteId: string;
  periodo: string;
  propuestaId: string;
}

/**
 * Lo ya guardado de un comprobante, para `planificarComplemento` (D16). `campos` lleva fecha, moneda, tipoCambio,
 * tipoDocContraparte, docContraparte y los montos como cadenas (sin razón social; los de la 060a, solo si no son 0.00). Un tipo de cambio
 * ausente se representa con la cadena vacía.
 */
export interface ExistenteVenta {
  clave: string;
  origen: OrigenVenta;
  campos: Record<string, string>;
  /** Spec 060a (R-3): fecha del documento modificado, AAAA-MM-DD. Fuera de `campos`: no se compara, dice cómo comparar una nota. */
  modFecha?: string;
}

export interface FiltrosVentas {
  /** Desde 1. */
  pagina: number;
  tamano: 10 | 25 | 50 | "todas";
  q?: string;
  tipo?: string;
  serie?: string;
  /** Cadenas decimales comparadas como NUMERIC contra el total de la venta. */
  min?: string;
  max?: string;
}

export interface PaginaVentas {
  filas: VentaFila[];
  /** Filas que cumplen los filtros (no las de la página). */
  total: number;
  avisos: "todas_limitada"[];
}

export interface DatosJustificar {
  clienteId: string;
  periodo: string;
  tipo: string;
  serie: string;
  desde: number;
  hasta: number;
  comentario: string;
  usuarioId: string;
}

export interface Justificado {
  id: string;
  tipo: string;
  serie: string;
  desde: number;
  hasta: number;
  comentario: string;
  usuarioId: string;
  creadaEn: Date;
  revertidoPor: string | null;
  revertidoEn: Date | null;
}

// Spec 012b (P-1, P-9; 032, P-10): estado del periodo de ventas, con los mismos valores que el de compras (014) y también `enviado`. Es un
// alias para que las dos listas no se separen (H-059b-1). Sin fila equivale a `abierto`.
export type EstadoPeriodoVentas = EstadoPeriodoCompras;

export interface EstadoPeriodoVenta {
  estado: EstadoPeriodoVentas;
  marcadoPor: string | null;
  marcadoEn: Date | null;
}

// Spec 012b (P-8, D12; 059a R-1): exclusión de una venta del SIRE, con error o sin él.
export interface DatosExcluirVenta {
  clienteId: string;
  periodo: string;
  ventaId: string;
  /** De 1 a 200 caracteres (CHECK de la tabla). */
  motivo: string;
  usuarioId: string;
}

/** Una exclusión vigente (las cerradas no se devuelven). */
export interface ExclusionVenta {
  id: string;
  ventaId: string;
  motivo: string;
  excluidaPor: string;
  excluidaEn: Date;
  restauradaPor: null;
  restauradaEn: null;
}

/** Una venta excluida, para la lista del previo (comprobante y motivo). */
export interface ExcluidaVenta {
  ventaId: string;
  tipo: string;
  serie: string;
  numero: string;
  motivo: string;
}
