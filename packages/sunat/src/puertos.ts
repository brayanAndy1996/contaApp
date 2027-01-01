import type { OrigenXml } from "@contapp/shared";

export interface CredencialSire {
  clientId: string;
  clientSecret: string;
  usuarioSol: string;
  claveSol: string;
  ruc: string;
}

export interface TokenSire {
  token: string;
  expiraEn: Date;
}

/** Puerto de autenticación OAuth del SIRE. Solo el worker lo usa (el backend nunca llama a SUNAT). */
export interface SireAuth {
  obtenerToken(credencial: CredencialSire): Promise<TokenSire>;
}

export interface DatosRuc {
  razonSocial: string;
  estado: string;
  condicion: string;
  /** Clase CIIU (4 dígitos) de la actividad principal; `null` si el padrón no la informa (spec 027, R-14). */
  ciiu: string | null;
}

/**
 * Puerto de consulta de datos de un RUC (padrón). Solo el worker lo usa. Un fallo de red o 5xx es
 * `ErrorTransitorio`; un RUC que el padrón no acepta es `ErrorDatos`.
 */
export interface ConsultaRuc {
  consultar(ruc: string): Promise<DatosRuc>;
}

export interface CredencialSol {
  ruc: string;
  usuarioSol: string;
  claveSol: string;
}

/**
 * Puerto de verificación de la clave SOL contra el portal. Solo el worker lo usa. Resuelve sin valor si
 * la acepta; `ErrorCredencial` si la rechaza; `ErrorTransitorio` si el portal no responde.
 */
export interface SolAuth {
  verificar(credencial: CredencialSol): Promise<void>;
}

/** Metadatos de un mensaje del buzón SOL, tal como los lista el portal (spec 023, D-1). */
export interface MetadatosMensajeSol {
  idSunat: string;
  asunto: string;
  remitente: string;
  /** ISO 8601 con zona. */
  fecha: string;
  codigoTipo: string | null;
  leidoEnSunat: boolean;
  adjuntos: { idSunat: string; nombre: string }[];
  /**
   * (046 T14-2) Cuántos adjuntos declara el portal en el listado cuando no da sus nombres (SOL real: `cantidadArchAdj`; los
   * nombres solo vienen al abrir el mensaje). Si falta, vale `adjuntos.length`. Nunca se inventan nombres a partir de él.
   */
  adjuntosDeclarados?: number;
}

export interface PaginaMensajesSol {
  /** De los más recientes a los más antiguos. */
  mensajes: MetadatosMensajeSol[];
  siguiente: string | null;
}

export type AdjuntoSol =
  | { idSunat: string; nombre: string; bytes: Uint8Array }
  | { idSunat: string; nombre: string; omitido: "tamano" }
  /**
   * (046 T13) Solo metadatos: el adaptador no descarga el archivo (la forma real del pedido de descarga de SOL no se conoce).
   * `idSunat` es `numId` de SUNAT (vacío si no lo da); `tamanoKb` es el tamaño que declara SUNAT (o `null`). No hay bytes.
   */
  | { idSunat: string; nombre: string; descargable: false; tamanoKb: number | null };

export interface MensajeSol {
  idSunat: string;
  contenido: { formato: "texto" | "html"; cuerpo: string };
  adjuntos: AdjuntoSol[];
  /** `true` si abrir el mensaje lo marcó como leído en SUNAT (RF-126). */
  marcaLeido: boolean;
}

/**
 * Una presentación del PDT 621 de un periodo (spec 026, D-1). Layout PROVISIONAL: el mapeo a las casillas reales lo fija
 * el adaptador real. Montos como cadenas decimales (nunca `number`): hasta 12 enteros y 2 decimales, con signo.
 */
export interface Declaracion621 {
  /** AAAAMM del periodo tributario declarado. */
  periodo: string;
  /** Número de orden de la presentación: 1 a 15 dígitos. La vigente es la de mayor número (R-5). */
  numeroOrden: string;
  /** AAAA-MM-DD */
  fechaPresentacion: string;
  tipo: "original" | "rectificatoria";
  ventasGravadasBase: string;
  ventasGravadasIgv: string;
  exportaciones: string;
  /** Exoneradas + inafectas. */
  noGravadas: string;
  igvAdquisicionesDg: string;
  igvAdquisicionesDgng: string;
  /** Porcentaje de prorrata que el contribuyente usó, «NN.NN» (hasta 2 decimales), o `null` si el PDT no lo trae. */
  prorrataUsada: string | null;
}

/**
 * Puerto del buzón SOL y de las declaraciones. Solo el worker lo usa. `listarMensajes` nunca marca como leído;
 * `obtenerMensaje` sí puede hacerlo y lo declara en `marcaLeido`. `obtenerDeclaraciones621` devuelve TODAS las
 * presentaciones del periodo pedido (lista vacía = sin declaración). Lanza `ErrorCredencial`, `ErrorTransitorio`,
 * `ErrorDatos` o `ErrorPortal`.
 *
 * Spec 075 · `lecturaCompleta` (opcional): el estudio autorizó leer todo el buzón del cliente. Solo el valor `true`
 * (estricto) autoriza: con él `obtenerMensaje` abre también un no leído (queda leído en SUNAT y lo declara con
 * `marcaLeido: true`). Vale para ESA llamada, nunca para la siguiente. Sin ella, todo sigue como en 046.
 */
export interface SolPortal {
  listarMensajes(
    credencial: CredencialSol,
    opciones: { cursor: string | null; limite: number; lecturaCompleta?: boolean },
  ): Promise<PaginaMensajesSol>;
  obtenerMensaje(
    credencial: CredencialSol,
    idSunat: string,
    opciones: { maxBytesAdjunto: number; maxBytesMensaje: number; lecturaCompleta?: boolean },
  ): Promise<MensajeSol>;
  obtenerDeclaraciones621(
    credencial: CredencialSol,
    opciones: { periodo: string },
  ): Promise<Declaracion621[]>;
  /**
   * Spec 046 · Opcional: cierra la sesión del portal abierta para ESTE objeto `credencial` (una sesión por trabajo: el
   * procesador lo llama en `finally`). Idempotente y nunca lanza. El mock no lo implementa.
   */
  cerrarSesion?(credencial: CredencialSol): Promise<void>;
}

export type LibroSire = "compras" | "ventas";

/**
 * Datos de la fila del SIRE que el mock usa para fabricar un XML coherente cuando no hay fixture.
 * Montos como cadenas decimales (nunca `number`). El proveedor real ignora `referencia`.
 */
export interface ReferenciaXml {
  /** AAAA-MM-DD */
  fechaEmision: string;
  moneda: "PEN" | "USD";
  tipoCambio?: string;
  /** 072 (R-1): moneda en que ESTÁN los montos de esta referencia (soles en una fila del SIRE con tipo de cambio). */
  montosEn?: "PEN" | "USD";
  baseGravada: string;
  igv: string;
  noGravado: string;
  isc: string;
  icbper: string;
  otros: string;
  total: string;
  /**
   * RUC del cliente (el receptor del comprobante), 11 dígitos. El worker lo pasa para que el XML sintético sea el de ese
   * cliente (spec 016, D-3). Sin él, el mock deja el receptor sin identificar.
   */
  rucReceptor?: string;
}

export interface SolicitudXml {
  rucEmisor: string;
  /** Tipo de comprobante (catálogo 01 de SUNAT, p. ej. "01" factura, "03" boleta). */
  tipo: string;
  serie: string;
  numero: string;
  /** Solo la usa el mock; el proveedor real la ignora. */
  referencia?: ReferenciaXml;
}

export interface RespuestaXml {
  xml: string;
  origen: OrigenXml;
  fuente: "fixture" | "sintetico" | "inyectado";
}

/**
 * Puerto de obtención del XML de un comprobante. Solo el worker lo usa. Lanza `ErrorTransitorio`
 * (red/5xx), `ErrorCredencial` (acceso rechazado) o `ErrorDatos` (comprobante inexistente o solicitud
 * fuera de contrato). El proveedor real ignora `referencia`.
 */
export interface XmlProvider {
  obtener(solicitud: SolicitudXml): Promise<RespuestaXml>;
}

export interface SolicitudPropuesta {
  ruc: string;
  /** AAAAMM */
  periodo: string;
  libro: LibroSire;
  /**
   * Spec 041: clave opaca (p. ej. «{tenantId}:{clienteId}») con la que el adaptador real retoma un ticket pendiente.
   * Nunca llega a SUNAT; el mock la ignora.
   */
  claveReanudacion?: string;
}

/** Solicitud del registro presentado de compras (spec 025): sin `libro`, es solo de compras. */
export interface SolicitudRegistroPresentado {
  ruc: string;
  /** AAAAMM */
  periodo: string;
  /** Spec 041: igual que en `SolicitudPropuesta`. Nunca llega a SUNAT; el mock la ignora. */
  claveReanudacion?: string;
}

/** Registro presentado de compras de un periodo (spec 025): sus filas son `FilaPropuestaSire`. */
export interface RegistroPresentadoSire {
  libro: "compras";
  periodo: string;
  filas: FilaPropuestaSire[];
}

// Spec 044 (T1): las filas viven en `@contapp/sire-archivo` (las produce el lector del archivo); mismo nombre y forma.
export type { FilaPropuestaSire, FilaVentaSire } from "@contapp/sire-archivo";
import type { FilaPropuestaSire, FilaVentaSire } from "@contapp/sire-archivo";

/** Propuesta de compras: sus filas son `FilaPropuestaSire` (sin cambios desde 009). */
export interface PropuestaComprasSire {
  libro: "compras";
  periodo: string;
  filas: FilaPropuestaSire[];
}

/** Propuesta de ventas: sus filas son `FilaVentaSire` (013). */
export interface PropuestaVentasSire {
  libro: "ventas";
  periodo: string;
  filas: FilaVentaSire[];
}

/** Unión por `libro`: quien lea `filas` estrecha primero por `libro`. */
export type PropuestaSire = PropuestaComprasSire | PropuestaVentasSire;

/**
 * Puerto de descarga de la propuesta mensual del SIRE. Solo el worker lo usa (el backend nunca llama a
 * SUNAT). Lanza `ErrorCredencial` si el token no sirve, `ErrorTransitorio` si SUNAT no responde y
 * `ErrorDatos` si el RUC o el periodo no son válidos. No conserva el token.
 */
export interface SireApiClient {
  descargarPropuesta(token: TokenSire, solicitud: SolicitudPropuesta): Promise<PropuestaSire>;
  /**
   * Spec 025 (D-2): registro de compras YA presentado de un periodo, para deducir reglas del historial (layout provisional
   * hasta 032). Mismos errores que `descargarPropuesta`; `ErrorDatos` también si el periodo no tiene registro («sin datos»).
   */
  descargarRegistroPresentado(token: TokenSire, solicitud: SolicitudRegistroPresentado): Promise<RegistroPresentadoSire>;
}

/**
 * Comprobante emitido tal como lo lista SOL (spec 035, D-1), por FECHA DE EMISIÓN. Montos como cadenas decimales con el
 * signo del SIRE (la nota de crédito 07 en negativo); `null` = SOL no lo da. `tipoCambio` de 3 decimales o `null`.
 */
export interface ComprobanteEmitidoSol {
  tipo: string;
  serie: string;
  numero: string;
  /** AAAA-MM-DD */
  fechaEmision: string;
  tipoDocReceptor: string | null;
  docReceptor: string;
  nombreReceptor: string | null;
  moneda: "PEN" | "USD";
  tipoCambio: string | null;
  baseGravada: string | null;
  igv: string | null;
  exonerada: string | null;
  inafecta: string | null;
  isc: string | null;
  icbper: string | null;
  otros: string | null;
  total: string;
  estado: "vigente" | "anulado";
  fuente: "portal" | "sistema_propio";
}

/**
 * Puerto de los comprobantes emitidos que muestra SOL (spec 035; `SOL_PORTAL=mock`). Separado de `SolPortal` a propósito:
 * agregarle el método rompería los dobles de prueba ajenos. Solo el worker lo usa. `ErrorCredencial` si SOL rechaza la clave,
 * `ErrorTransitorio` si no responde, `ErrorDatos` si el RUC o el periodo no son válidos o la respuesta es defectuosa.
 * No conserva la credencial.
 */
export interface SolEmitidos {
  listarComprobantesEmitidos(
    credencial: CredencialSol,
    opciones: { periodo: string },
  ): Promise<ComprobanteEmitidoSol[]>;
}

// ── Spec 032 · escritura al SIRE ────────────────────────────────────────────────────────────────────────────

/**
 * Reemplazo de la propuesta con el archivo generado. `nombreArchivo` es el `nombreZip` de `archivo_generado`, oficial de
 * la 043: `LE{RUC}{AAAAMM}00{080400|140400}021{I}12.zip` (TXT interno `….TXT`); 032 no lo vuelve a armar.
 */
export interface SolicitudReemplazo {
  ruc: string;
  /** AAAAMM */
  periodo: string;
  libro: LibroSire;
  nombreArchivo: string;
  zip: Uint8Array;
}

/** Aceptar la propuesta o registrar el preliminar de un libro y periodo. */
export interface SolicitudOperacionSire {
  ruc: string;
  /** AAAAMM */
  periodo: string;
  libro: LibroSire;
}

export interface TicketSire {
  numTicket: string;
}

/** Archivo de reporte que SUNAT adjunta a un ticket con errores (P-8). */
export interface ArchivoReporteSire {
  nombre: string;
  codTipo: string | null;
}

/**
 * Estado de un ticket de escritura (R-6): 01/02/05 en proceso, 03 con errores, 04/06 sin errores; otro, desconocido.
 * T21b (D-32): `sin_errores` y `desconocido` traen el código de SUNAT cuando se conoce (`desconocido` solo si es legible,
 * `^[0-9A-Za-z]{1,8}$`), para guardar el código final y distinguir 04 de 06. Opcional: un puerto que no lo da sigue valiendo.
 */
export type EstadoTicketSire =
  | { estado: "en_proceso"; codigo: "01" | "02" | "05" }
  | { estado: "con_errores"; reportes: ArchivoReporteSire[] }
  | { estado: "sin_errores"; codigo?: "04" | "06" }
  | { estado: "desconocido"; codigo?: string };

/** Búsqueda del ticket de un envío por su nombre oficial (D-8). */
export interface BusquedaTicketSire {
  periodo: string;
  nomArchivoImportacion: string;
  /** Tickets ya conocidos que no cuentan como coincidencia (opcional; sin él, ninguno se descarta). */
  excluirTickets?: readonly string[];
}

/**
 * Puerto de ESCRITURA al SIRE (spec 032), separado de `SireApiClient` para que la lectura nunca escriba. Solo el worker lo
 * usa. No reintenta nada por su cuenta (R-3) ni conserva el token. Errores: `ErrorDatos` (entrada inválida, sin petición),
 * `TokenRechazadoError` (401), `ErrorCredencial` (403), `ErrorEnvioRechazado` (422 con la lista saneada),
 * `ErrorEnvioIncierto` (la petición salió y no se sabe si llegó: el ejecutor NO lo reintenta) y, en las lecturas,
 * `ErrorTransitorio`/`ErrorPortal`.
 */
export interface SireEscritura {
  /** Subida TUS del ZIP. `ErrorEnvioIncierto` si se cortó tras salir la primera petición. */
  reemplazarPropuesta(token: TokenSire, s: SolicitudReemplazo): Promise<TicketSire>;
  aceptarPropuesta(token: TokenSire, s: SolicitudOperacionSire): Promise<TicketSire>;
  /** `{ requiereNoDomiciliados: true }` si SUNAT pide completar no domiciliados antes (CA-9). */
  registrarPreliminar(token: TokenSire, s: SolicitudOperacionSire): Promise<TicketSire | { requiereNoDomiciliados: true }>;
  consultarTicket(token: TokenSire, s: { periodo: string; numTicket: string }): Promise<EstadoTicketSire>;
  /**
   * «Verificar» un envío incierto: revisa TODAS las páginas de tickets del periodo, descarta `excluirTickets` (los ya conocidos
   * del mismo cliente, periodo y libro; D-8) y entre los de `nomArchivoImportacion` IGUAL: 0 → `null`, 1 → ese ticket,
   * ≥ 2 → `ErrorPortalSire("respuesta_inesperada")` (ambiguo: no se afirma nada). `excluirTickets` no viaja a SUNAT.
   */
  buscarTicketPorArchivo(token: TokenSire, s: BusquedaTicketSire): Promise<TicketSire | null>;
  descargarReporte(
    token: TokenSire,
    s: { periodo: string; numTicket: string; reporte: ArchivoReporteSire },
  ): Promise<Uint8Array>;
}
