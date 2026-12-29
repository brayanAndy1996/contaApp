/**
 * Cadena de errores que lanza el lector del archivo del SIRE (044, T1). Vive aquí desde `packages/sunat/src/errores.ts`
 * (spec 041) porque el lector no puede importar `sunat`; `sunat` los reexporta con los mismos nombres y códigos.
 */

/** Motivos con los que un error de SUNAT agota el flujo de un trabajo (catálogo de `shared`). */
export type MotivoSunat =
  | "sunat_no_responde"
  | "credencial_invalida"
  | "datos_invalidos"
  | "portal_cambio"
  /** 046 (T14-3) · ALERTA del buzón SOL: SUNAT marcó leído un mensaje al abrirlo (la regla de leído falló). */
  | "marcado_por_sunat";

/** `marcado` (046 T14-3): la alerta `marcado_por_sunat`; como `portal`, no se reintenta, pero con su propio motivo. */
export type ClaseError = "transitorio" | "credencial" | "datos" | "portal" | "marcado";

/**
 * Base de los errores del adaptador SUNAT. El `message` es fijo por clase: la causa (error crudo,
 * respuesta o datos de entrada) se descarta a propósito para que nunca llegue a un log, a un
 * `JSON.stringify` ni al `stack` (CA-16). `_causa` solo existe para la firma del constructor.
 */
export abstract class ErrorSunat extends Error {
  abstract readonly codigo: MotivoSunat;
  abstract readonly clase: ClaseError;

  protected constructor(mensaje: string, causa?: unknown) {
    super(mensaje);
    void causa; // descartada a propósito
    this.name = new.target.name;
  }
}

/** Datos rechazados por SUNAT (4xx de negocio); no se reintenta. */
export class ErrorDatos extends ErrorSunat {
  readonly codigo = "datos_invalidos";
  readonly clase = "datos";
  constructor(causa?: unknown) {
    super("SUNAT rechazó los datos enviados", causa);
  }
}

/** El portal cambió de contrato o de forma; no se reintenta. */
export class ErrorPortal extends ErrorSunat {
  readonly codigo = "portal_cambio";
  readonly clase = "portal";
  constructor(causa?: unknown) {
    super("El portal de SUNAT cambió", causa);
  }
}

export type DetalleDatosSire = "respuesta_ajena" | "fila_invalida" | "columna_no_soportada" | "rango_no_soportado" | "ticket_con_errores" | "sin_datos";
export type DetallePortalSire =
  | "encabezado"
  | "zip_invalido"
  | "codificacion"
  | "respuesta_inesperada"
  | "estado_desconocido"
  | "nombre_archivo"
  | "solicitud_rechazada";
/** Columnas de compras sin equivalente en el puerto: nombres fijos de ContApp, nunca el texto del encabezado del archivo. */
export type ColumnaSinEquivalente = "IMB" | "Nro Final (Rango)";
/**
 * `ErrorDatos` del SIRE con un `detalle` literal (nunca datos de la respuesta). `columna` (060a, T23): solo en
 * `columna_no_soportada`, la columna que trae el dato.
 */
export class ErrorDatosSire extends ErrorDatos {
  declare readonly columna?: ColumnaSinEquivalente;

  constructor(
    readonly detalle: DetalleDatosSire,
    columna?: ColumnaSinEquivalente,
  ) {
    super();
    if (columna !== undefined) this.columna = columna;
  }
}

/** Código de error de SUNAT que puede viajar en un `ErrorPortalSire` (solo dígitos; nunca el `msg`). */
const GRAMATICA_COD_SUNAT = /^\d{1,6}$/;
/** Tope de códigos de SUNAT por error. */
const MAX_CODIGOS_SUNAT = 5;

/**
 * `ErrorPortal` del SIRE con un `detalle` literal (nunca datos de la respuesta). `codigosSunat` (plan 041, P-3): solo en
 * `solicitud_rechazada`, los `cod` del cuerpo de error filtrados a `^\d{1,6}$` y con tope de 5; es una copia congelada.
 */
export class ErrorPortalSire extends ErrorPortal {
  readonly codigosSunat: readonly string[];

  constructor(
    readonly detalle: DetallePortalSire,
    codigosSunat?: readonly string[],
  ) {
    super();
    this.codigosSunat = Object.freeze(detalle === "solicitud_rechazada" ? filtrarCodigosSunat(codigosSunat) : []);
  }
}

function filtrarCodigosSunat(codigos: readonly unknown[] | undefined): string[] {
  const r: string[] = [];
  for (const c of codigos ?? []) {
    if (r.length >= MAX_CODIGOS_SUNAT) break;
    if (typeof c === "string" && GRAMATICA_COD_SUNAT.test(c)) r.push(c);
  }
  return r;
}

