// Tipos de formatos/ (plan 012, Contratos). Conteos y longitudes con `Entero`, nunca dinero.
import type { Entero } from "../texto/entero";

/** Libro del registro. 013 agrega "ventas" (D13): solo la definición del formato; no se genera aún (012b). */
export type Libro = "compras" | "ventas";

export type Codificacion = "ascii" | "latin1" | "utf8";

export type FinDeLinea = "\r\n" | "\n";

export type TipoCampo = "texto" | "ruc" | "fecha" | "monto" | "tc" | "codigo";

export interface CampoTxt {
  readonly nombre: string;
  readonly obligatorio: boolean;
  /** En caracteres (en latin1 coincide con los bytes). */
  readonly longitudMax: Entero;
  /** Sin banderas `g` ni `y`; nunca acepta el separador del formato. */
  readonly patron?: RegExp;
  readonly tipo: TipoCampo;
}

export interface ComponentesNombre {
  readonly ruc: string;
  readonly periodo: string;
  /**
   * Indicador I del nombre oficial (043): `true` si el TXT tiene al menos una línea. El nombre oficial lo
   * exige (lanza si no es booleano); el provisional lo ignora. generarTxt siempre lo pasa.
   */
  readonly conInformacion?: boolean;
}

export interface NombresArchivo {
  readonly nombreTxt: string;
  readonly nombreZip: string;
}

export type FuncionNombre = (c: ComponentesNombre) => NombresArchivo;

/** Código del libro en el nombre oficial (043): RCE 080400, RVIE 140400. */
export type CodigoLibro = "080400" | "140400";

/** Forma del monto negativo (043 R-2): `-12.34` o `- 12.34`. */
export type FormaNegativo = "pegado" | "con-espacio";

/** Campo 4 del RCE (043 R-6): vacío, como dice el Anexo 11, o el CAR de la propuesta (o el armado por la Tabla 7). */
export type ModoCar = "vacio" | "propuesta";

export interface FormatoTxt {
  readonly id: string;
  readonly libro: Libro;
  readonly version: string;
  /** AAAAMM desde el que rige (D5). */
  readonly vigenteDesde: string;
  readonly oficial: boolean;
  readonly codificacion: Codificacion;
  readonly separador: string;
  readonly finDeLinea: FinDeLinea;
  readonly campos: readonly CampoTxt[];
  /** El provisional no incluye las excluidas (D14). */
  readonly incluyeExcluidas: boolean;
  readonly nombre: FuncionNombre;
  /**
   * Solo los formatos con la estructura de los anexos de SUNAT (043). Con él rigen las reglas del anexo: texto sin
   * `/` ni `\`, condicionales (R-4), NC de periodo anterior (R-5) y documento «-» escrito vacío.
   */
  readonly codigoLibro?: CodigoLibro;
  /** Parámetros por confirmar con el PVSIRE (043 R-2, R-6). En los provisionales: false, pegado, vacio. */
  readonly palotFinal: boolean;
  readonly negativo: FormaNegativo;
  readonly car: ModoCar;
  /** Con `true`, 0 filas generables es un TXT vacío y no SIN_FILAS (043 R-3, D-7). */
  readonly permiteVacio: boolean;
}

export interface CabeceraTxt {
  readonly rucDeclarante: string;
  readonly periodo: string;
  readonly libro: Libro;
  /** Campo 2 de los formatos oficiales (043): obligatorio con ellos; el provisional no lo usa. */
  readonly razonSocialDeclarante?: string;
}

export type CodigoCampo = "CAMPO_OBLIGATORIO" | "LONGITUD" | "PATRON" | "CARACTER_NO_PERMITIDO" | "RUC_INVALIDO";

/** Resultado de `validarCampo` cuando el valor no es válido. */
export interface ErrorCampo {
  readonly codigo: CodigoCampo;
  /** Índice UTF-16 desde 0 del primer carácter ofensor; `null` si el error no es de un carácter. */
  readonly posicion: Entero | null;
}
