// Contratos públicos de reglas/ (plan 011, Contratos). Montos siempre Money/MontosComprobante
// de 010; los resultados de evaluarReglas salen congelados.
import type { ColumnaCompra, Destino, MontosComprobante } from "../comprobante/index";
import type { DocumentoMoneda, Money, Moneda, TipoCambio } from "../dinero/index";
import type { ContextoGastos } from "../gastos/contexto";
import type { Senal } from "../gastos/puntaje";
import type { DiccionarioGlosas, Entero } from "../texto/index";

export type CodigoRegla = "R-ISC" | "R-ICB" | "R-MIX" | "R-RED" | "R-NEW" | "R-GP" | "R-STD";

/** Reglas que el estudio puede apagar (021, RF-089): las de 011, R-STD (025) y R-HIS; la prevalidación de 012 nunca. */
export type CodigoReglaMotor = CodigoRegla | "R-HIS";

/** Regla aprendida viva y activa de un cliente (021, D-2): proveedor y destino. */
export interface ReglaAprendidaEvaluable {
  readonly id: string;
  readonly proveedor: DocProveedor;
  readonly destino: Destino;
}

/** Orden de salida de los hallazgos de una misma fila. */
export const ORDEN_REGLAS: readonly CodigoRegla[] = Object.freeze([
  "R-ISC",
  "R-ICB",
  "R-MIX",
  "R-RED",
  "R-NEW",
  "R-GP",
  "R-STD",
] as const);

/** tipo ^[0-9A-Z]$; numero ^[0-9A-Z-]{1,15}$ tras quitar espacios y pasar a mayúsculas. */
export interface DocProveedor {
  readonly tipo: string;
  readonly numero: string;
}

/** ^[0-9]{2}$ · ^[0-9A-Z]{1,4}$ · ^[0-9]{1,8}$ (los ceros a la izquierda no cuentan). */
export interface IdComprobante {
  readonly tipo: string;
  readonly serie: string;
  readonly numero: string;
}

/** Resumen del XML del comprobante (lo produce 016; mock en 009). */
export interface ResumenXml {
  readonly proveedor: DocProveedor;
  readonly comprobante: IdComprobante;
  readonly moneda: Moneda;
  readonly gravado: Money;
  readonly igv: Money;
  /** exonerado + inafecto */
  readonly noGravado: Money;
  readonly isc: Money;
  readonly icbper: Money;
  readonly total: Money;
  /** Descripción de cada ítem. */
  readonly glosas: readonly string[];
  /** 027 (S4): `IssueDate` del XML (AAAA-MM-DD). Ausente o no válida: S4 no suma. */
  readonly fechaEmision?: string;
}

export interface OrigenUsd {
  /** Montos en USD. */
  readonly montos: MontosComprobante;
  readonly tipoCambio: TipoCambio;
}

export interface FilaEvaluable {
  /** ^[A-Za-z0-9_-]{1,64}$, único en la llamada. */
  readonly id: string;
  readonly proveedor: DocProveedor;
  readonly comprobante: IdComprobante;
  /** Emisión AAAA-MM-DD: decide las tasas de IGV (053, R-2). Obligatoria (053, plan D-1). */
  readonly fechaEmision: string;
  /** Spec 053 (R-3): fecha del documento modificado de una nota; ausente o «» = desconocida. */
  readonly fechaModificado?: string;
  readonly montos: MontosComprobante;
  /** Moneda y TC del documento (072, R-1); los de `montos` pueden ser soles aunque sea USD. Obligatorio: decide la tolerancia del IGV. */
  readonly documento: DocumentoMoneda;
  /** Solo si `montos` está en PEN. */
  readonly origenUsd?: OrigenUsd;
  readonly xml?: ResumenXml;
}

export interface ContextoReglas {
  /** Historial del cliente (sin el periodo actual). */
  readonly proveedoresConocidos: readonly DocProveedor[];
  /** Marca "emisor de ISC" (R1: dato del llamador). */
  readonly proveedoresIsc: readonly DocProveedor[];
  /** 033 (D-6): marca "emisor de ICBPER" del catálogo. Ausente = ninguno (los contextos ajenos no cambian). */
  readonly proveedoresIcbper?: readonly DocProveedor[];
  readonly diccionario: DiccionarioGlosas;
  /** Reglas apagadas por el estudio (021, RF-089): no se evalúan. Un código fuera de CodigoReglaMotor es inválido. */
  readonly reglasApagadas?: readonly CodigoReglaMotor[];
  /** Modo estándar (025, U-4: `cumpleModoEstandar` del perfil). Ausente = false; si no, booleano estricto. */
  readonly modoEstandar?: boolean;
  /** Proveedores con regla aprendida activa (025, D-8): R-STD no los sugiere. Ausente = ninguno. */
  readonly proveedoresConRegla?: readonly DocProveedor[];
  /**
   * Contexto de la R-GP completa (027, D-5; `validarContextoGastos`). Ausente = la R-GP de 011: `diccionario`, umbral 3 y sin
   * CIIU, historial ni ajuste de categorías (solo S1 y S5).
   */
  readonly gastos?: ContextoGastos;
}

/**
 * Lo mismo que recibió evaluarReglas (T15). Con él, aplicar re-evalúa la fila del hallazgo con los
 * montos actuales y solo aplica si sale el mismo hallazgo; si no, SugerenciaObsoletaError.
 */
export interface EntornoEvaluacion {
  readonly filas: readonly FilaEvaluable[];
  readonly contexto: ContextoReglas;
}

/** Columnas (y total) con su monto: lecturas de un hallazgo y valores de `ajustar`. */
export type MontosParciales = Readonly<Partial<Record<ColumnaCompra | "total", Money>>>;

/** Cifras del XML que una regla puede nombrar o mover. */
export type CifraConvertida = "gravado" | "igv" | "isc" | "icbper";

/**
 * 072 (R-11): la cifra del XML en dólares, convertida a soles con el TC de la fila, que respalda la sugerencia. Va en la sugerencia para
 * que la explicación se reconstruya de lo guardado y para que otro TC u otro XML la deje obsoleta. Ausente si el XML no se convirtió.
 */
export interface ConversionXml {
  readonly cifra: CifraConvertida;
  /** En USD. */
  readonly dolares: Money;
  /** Con tres decimales («3.750»). */
  readonly tipoCambio: string;
}

export interface SugerenciaMover {
  tipo: "mover";
  origen: ColumnaCompra;
  destino: ColumnaCompra;
  monto: Money;
  conversion?: ConversionXml;
}
/** R-MIX: gravado en `columnaBi`; el resto va a noGravado. Siempre min ≤ max numéricamente. */
export interface SugerenciaSeparar {
  tipo: "separar";
  columnaBi: ColumnaCompra;
  min: Money;
  max: Money;
  estimado: Money;
  exacto: Money | null;
  conversion?: ConversionXml;
}
export interface SugerenciaAjustar {
  tipo: "ajustar";
  valores: MontosParciales;
}
export interface SugerenciaClasificar {
  tipo: "clasificar";
}
/**
 * R-GP (027, D-1): `palabra` y `categoria` son las de S1, `puntaje` la suma de `senales`. Desde T21a (decisión del usuario
 * 2026-11-22) no hay hallazgo sin S1, así que la evaluación ya no produce `palabra` null; el tipo lo admite para leer hallazgos
 * guardados antes. Un hallazgo guardado antes de 027 no trae `puntaje` ni `senales` (se sigue leyendo).
 */
export interface SugerenciaExcluir {
  tipo: "excluir";
  palabra: string | null;
  categoria: string | null;
  puntaje?: Entero;
  senales?: readonly Senal[];
}
export type Sugerencia =
  | SugerenciaMover
  | SugerenciaSeparar
  | SugerenciaAjustar
  | SugerenciaClasificar
  | SugerenciaExcluir;

export type DatoRequerido = "gravado" | "destino";

export interface Hallazgo {
  readonly filaId: string;
  readonly regla: CodigoRegla;
  readonly destino: Destino | null;
  /** Catálogo fijo de explicaciones.ts; nunca texto del XML salvo la palabra del diccionario. */
  readonly explicacion: string;
  /** null = solo aviso (rango vacío, descuadre grande, XML sin ISC…). */
  readonly sugerencia: Sugerencia | null;
  /** false solo si la sugerencia la respalda el XML sin convertir (072, R-11: convertido, siempre true). */
  readonly requiereConfirmacion: boolean;
  /** Lo que aplicar necesita del contador. */
  readonly dato: DatoRequerido | null;
  /** Columnas leídas, para detectar obsolescencia. */
  readonly lecturas: MontosParciales;
}

export type CodigoAviso = "XML_AJENO" | "XML_MONEDA";

export interface Aviso {
  readonly filaId: string;
  readonly codigo: CodigoAviso;
  readonly explicacion: string;
}

export type Confirmacion = { gravado: Money } | { destino: Destino };

export interface ResultadoEvaluacion {
  readonly hallazgos: readonly Hallazgo[];
  readonly avisos: readonly Aviso[];
}

export interface ResultadoAplicar {
  readonly montos: MontosComprobante;
  readonly excluir: boolean;
}

export interface EntradaMasiva {
  montos: MontosComprobante;
  hallazgo: Hallazgo;
  confirmacion?: Confirmacion;
}

export interface ResultadoMasivo {
  readonly aplicadas: readonly { filaId: string; montos: MontosComprobante; excluir: boolean }[];
  readonly rechazadas: readonly { filaId: string; regla: CodigoRegla; codigo: string }[];
}
