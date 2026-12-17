import { trabajoDe } from "./credenciales";
import { rutaSesion } from "./acceso";
import { instalarFetchFalso, type FetchFalso, type Manejador } from "./soporte";

// Soporte de las pruebas de la pantalla de envío a SUNAT (spec 032, T6, en rojo). Fija el contrato de
// `components/envios/*` y `lib/envios.ts` (plan 032: HTTP, «Contratos fijados por la oleada 1»; spec R-5, R-6, R-8, P-11):
// los textos de abajo son los que la pantalla debe mostrar, literales y no importados del código de producción.
// Las formas de las respuestas son las de `@contapp/shared` (vistas-032.spec.ts de T3); aquí van como objetos planos
// porque esos tipos aún no existen. Solo datos sintéticos (RUC 20700000002); los montos son SIEMPRE cadenas.

export const CLIENTE_ID = "00000000-0000-4000-8000-0000000000c1";
export const PERIODO = "202610";
export const BASE = `/api/clientes/${CLIENTE_ID}/periodos/${PERIODO}/compras/envios`;
export const BASE_VENTAS = `/api/clientes/${CLIENTE_ID}/periodos/${PERIODO}/ventas/envios`;

export const RUC = "20700000002";
export const ENVIO_ID = "00000000-0000-4000-8000-0000000000e1";
export const CONFIRMACION_ID = "00000000-0000-4000-8000-0000000000d1";
export const JOB_ID = "00000000-0000-4000-8000-0000000000b1";
export const VERSION_ID = "00000000-0000-4000-8000-0000000000f2";
export const USUARIO_ID = "00000000-0000-4000-8000-0000000000a1";
export const SHA_ZIP = "d".repeat(64);
export const NOMBRE_ZIP = "LE20700000002202610080400021112.zip";
export const TEXTO_HOSTIL = `<img src=x onerror=alert(1)>`;
export const TICKET = "20260000012345";

/** Textos fijados por T6. Los avisos por código son los de `CODIGOS_ERROR_ENVIO` (shared) más los genéricos de 005. */
export const MENSAJES_ENVIO = {
  // Botón (BotonEnviar)
  enviar: "Enviar a SUNAT",
  aceptar: "Aceptar propuesta en SUNAT",
  preliminar: "Registrar preliminar en SUNAT",
  preparando: "Preparando…",
  sinVersion: "Genera el archivo antes de enviarlo a SUNAT.",
  versionProvisional: "La versión es provisional: no se puede enviar a SUNAT.",
  periodoNoGenerado: "El periodo debe estar generado para enviar.",
  // Modal (ConfirmarEnvio)
  tituloConfirmar: "Confirmar envío a SUNAT",
  tituloConfirmarAceptar: "Confirmar aceptación de la propuesta",
  tituloConfirmarPreliminar: "Confirmar registro del preliminar",
  advertencia: "Esto reemplaza lo registrado en SUNAT con el archivo indicado. No se puede deshacer.",
  etiquetaPeriodo: "Escribe el periodo para confirmar (AAAAMM)",
  confirmar: "Confirmar envío",
  confirmando: "Enviando…",
  cancelar: "Cancelar",
  resumen: {
    ruc: "RUC",
    razonSocial: "Razón social",
    periodo: "Periodo",
    libro: "Libro",
    version: "Versión",
    archivo: "Archivo",
    filas: "Filas",
    modificadas: "Modificadas",
    excluidas: "Excluidas",
    agregadas: "Agregadas",
    impactoIgv: "Impacto en el IGV",
    sha256: "SHA-256",
  },
  libros: { compras: "Compras", ventas: "Ventas" },
  // Errores por código (409/422), y 403/404 de 005
  errores: {
    escritura_apagada: "El envío a SUNAT está apagado para este estudio.",
    version_no_vigente: "La versión ya no es la vigente: vuelve a abrir el archivo.",
    formato_no_oficial: "El formato del archivo aún no es el oficial de SUNAT.",
    envio_en_curso: "Ya hay un envío en curso de este periodo.",
    version_provisional: "La versión es provisional: no se puede enviar a SUNAT.",
    periodo_no_generado: "El periodo debe estar generado para enviar.",
    sha256_distinto: "El archivo cambió desde que lo viste: vuelve a preparar el envío.",
    periodo_escrito_distinto: "El periodo escrito no coincide con el del envío.",
    confirmacion_vencida: "La confirmación venció: vuelve a preparar el envío.",
    confirmacion_ajena: "Esa confirmación no corresponde a este envío: vuelve a prepararlo.",
    confirmacion_usada: "Esa confirmación ya se usó: revisa el estado del envío.",
    estado_no_verificable: "Este envío ya no se puede verificar.",
    hay_cambios_pendientes: "El resumen tiene cambios pendientes: no se puede aceptar la propuesta.",
    sin_ticket_sin_errores: "Antes debe haber un envío procesado sin errores de este periodo.",
  } as Readonly<Record<string, string>>,
  sinPermiso: "No tienes permiso para realizar esta acción.",
  noEncontrado: "No se encontró lo que buscas.",
  errorGeneral: "Ocurrió un error. Inténtalo de nuevo.",
  // Estado (EstadoEnvio)
  cargando: "Cargando el envío…",
  ticket: (numTicket: string) => `Ticket ${numTicket}`,
  estados: {
    pendiente: "Pendiente de envío",
    subiendo: "Subiendo el archivo a SUNAT…",
    en_proceso: "En proceso en SUNAT",
    sin_errores: "Procesado por SUNAT",
    con_errores: "Procesado con errores",
    rechazado: "Rechazado por SUNAT",
    incierto: "Envío incierto: no se sabe si SUNAT recibió el archivo",
    sin_respuesta: "SUNAT no respondió en 24 horas",
    cancelado: "Envío cancelado",
    requiere_no_domiciliados: "SUNAT pide completar los no domiciliados: hazlo en el portal.",
    estado_desconocido: "SUNAT devolvió un estado desconocido",
  } as Readonly<Record<string, string>>,
  verificar: "Verificar en SUNAT",
  consultarDeNuevo: "Consultar de nuevo",
  reenviar: "Reenviar a SUNAT", // D-13: la misma etiqueta en `EstadoEnvio` (acción) y en `BotonEnviar` con `reenvio`
  verificando: "Consultando a SUNAT. El estado se actualizará solo.",
  verificarAntesDeReenviar: "Verifica en SUNAT antes de reenviar.",
  sinCoincidencia: "SUNAT no tiene ningún envío de este archivo: puedes reenviarlo.",
  // U-4: la verificación halló VARIOS envíos con el nombre (D-8, ambiguo): sigue `incierto`, no se puede «Reenviar».
  variosEnvios: "Hay varios envíos con este nombre en SUNAT: revísalo en el portal.",
  // Errores de SUNAT (ErroresEnvio)
  tituloErrores: "Errores de SUNAT",
  error: (cod: string, mensaje: string) => `${cod} · ${mensaje}`,
  linea: (n: number) => `Línea ${n}`,
  erroresOmitidos: (n: number) => (n === 1 ? "Y 1 error más que no se muestra." : `Y ${n} errores más que no se muestran.`),
  descargarReporte: "Descargar reporte de errores",
  errorReporte: "No se pudo descargar el reporte de errores.",
} as const;

/** `GET /acceso/escritura-sire` (D-11), con el prefijo `/api` del frontend. */
export const RUTA_ESCRITURA_SIRE = "/api/acceso/escritura-sire";

/** `GET …/envios/:id` en la forma de `envioDetalleSchema` (vistas-032.spec.ts). */
export function detalleDe(parcial: Record<string, unknown> = {}) {
  return {
    id: ENVIO_ID,
    libro: "compras",
    periodo: PERIODO,
    operacion: "reemplazar",
    estado: "en_proceso",
    numTicket: TICKET,
    codEstadoSunat: "02",
    nombreArchivo: NOMBRE_ZIP,
    version: 2,
    creadoPor: USUARIO_ID,
    autor: { id: USUARIO_ID, nombre: "Ana Torres", activo: true },
    creadoEn: "2026-12-08T14:30:00.000Z",
    actualizadoEn: "2026-12-08T14:30:05.000Z",
    proximaConsulta: "2026-12-08T14:35:00.000Z",
    sinCoincidenciaEn: null,
    errores: [] as unknown[],
    erroresOmitidos: 0,
    hayReporte: false,
    ...parcial,
  };
}

export function errorSunat(parcial: Record<string, unknown> = {}) {
  return { cod: "1024", mensaje: "El archivo fue previamente enviado", linea: null, ...parcial };
}

/** `prepararEnvioRespuestaSchema`: lo que devuelve `POST …/envios/preparar` (200). */
export function preparacionDe(parcial: Record<string, unknown> = {}) {
  return {
    confirmacionId: CONFIRMACION_ID,
    expiraEn: "2026-12-08T14:35:00.000Z",
    resumen: {
      ruc: RUC,
      razonSocial: "Estudio Sintético SAC",
      periodo: PERIODO,
      libro: "compras",
      operacion: "reemplazar",
      version: 2,
      nombreArchivo: NOMBRE_ZIP,
      filas: 14,
      resumen: {
        modificadas: 2,
        excluidas: 1,
        agregadas: 0,
        impactoIgv: { DG: "-12.30", DGNG: null, DNG: null, total: "-12.30" },
        filasSinConvertir: [],
      },
      sha256Abreviado: "dddddddddddd",
    },
    ...parcial,
  };
}

/** La versión vigente de `archivo_generado` (012b) que el botón envía; `sha256Zip` es el que se confirma. */
export function versionEnviable(parcial: Record<string, unknown> = {}) {
  return { id: VERSION_ID, version: 2, provisional: false, sha256Zip: SHA_ZIP, nombreZip: NOMBRE_ZIP, ...parcial };
}

export type TipoTrabajoEnvio =
  | "sire.reemplazo.enviar"
  | "sire.ticket.consultar"
  | "sire.propuesta.aceptar"
  | "sire.preliminar.registrar";

/** Evento del stream de trabajos (007b) de un trabajo de envío. */
export function trabajoEnvio(
  n: number,
  tipo: TipoTrabajoEnvio = "sire.ticket.consultar",
  estado: "en_cola" | "ejecutando" | "completado" | "error" | "cancelado" = "completado",
  clienteId = CLIENTE_ID,
) {
  return trabajoDe({ id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, tipo, estado, clienteId });
}

/** `fetch` simulado: sesión más las rutas de la prueba (`extra`, clave `"METODO /api/ruta"`). */
export function instalarFetchEnvios(extra: Record<string, Manejador> = {}): FetchFalso {
  return instalarFetchFalso({ ...rutaSesion(), ...extra });
}
