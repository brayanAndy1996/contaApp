import {
  ESTADOS_ENVIO_NO_FINALES,
  confirmarEnvioRespuestaSchema,
  confirmarEnvioSchema,
  envioDetalleSchema,
  envioVistaSchema,
  escrituraSireVistaSchema,
  prepararEnvioRespuestaSchema,
  prepararEnvioSchema,
  type ConfirmarEnvio,
  type ConfirmarEnvioRespuestaDto,
  type EnvioDetalleDto,
  type EnvioVistaDto,
  type EstadoEnvio,
  type OperacionEnvio,
  type PrepararEnvio,
  type PrepararEnvioRespuestaDto,
} from "@contapp/shared";
import { MENSAJES } from "./acceso";
import { api } from "./api";
import { obtenerSesion } from "./sesion";

// Cliente HTTP y textos de la pantalla «Enviar a SUNAT» (spec 032, T12; R-5, R-6, R-8, P-11; D-11, D-13).
// Habla con `/clientes/:clienteId/periodos/:periodo/{compras|ventas}/envios` y con `GET /acceso/escritura-sire`.
// Toda respuesta se valida con los esquemas de `@contapp/shared`: si no calza, error genérico y nada a medias.
// Aquí no se calcula nada de negocio: el estado, el ticket y los errores los decide el servidor. Nunca se muestra el
// SHA-256 completo ni nada de la respuesta cruda de SUNAT.

export type {
  ConfirmarEnvio,
  ConfirmarEnvioRespuestaDto,
  EnvioDetalleDto,
  EnvioVistaDto,
  EstadoEnvio,
  OperacionEnvio,
  PrepararEnvio,
  PrepararEnvioRespuestaDto,
};

export type LibroEnvio = "compras" | "ventas";

export const PERMISO_ENVIAR_SIRE = "sire.enviar";
/** `GET /acceso/escritura-sire` (D-11): `{ habilitada }` del estudio activo. */
export const RUTA_ESCRITURA_SIRE = "/acceso/escritura-sire";

/** Los 4 tipos de trabajo de la cola que mueven un envío (plan 032, catálogo). */
export const TIPOS_TRABAJO_ENVIO: ReadonlySet<string> = new Set([
  "sire.reemplazo.enviar",
  "sire.ticket.consultar",
  "sire.propuesta.aceptar",
  "sire.preliminar.registrar",
]);
/** El trabajo que consulta el ticket (lo que lanzan «Verificar en SUNAT» y «Consultar de nuevo»). */
export const TIPO_TRABAJO_CONSULTA = "sire.ticket.consultar";

const NO_FINALES: ReadonlySet<string> = new Set(ESTADOS_ENVIO_NO_FINALES);
/** ¿El envío sigue abierto (P-11)? Un no final ocupa el único lugar por (cliente, periodo, libro). */
export const esEnvioNoFinal = (estado: string): boolean => NO_FINALES.has(estado);

export const MENSAJES_ENVIO = {
  // Botón (BotonEnviar)
  enviar: "Enviar a SUNAT",
  aceptar: "Aceptar propuesta en SUNAT",
  preliminar: "Registrar preliminar en SUNAT",
  reenviar: "Reenviar a SUNAT",
  preparando: "Preparando…",
  sinVersion: "Genera el archivo antes de enviarlo a SUNAT.",
  versionProvisional: "La versión es provisional: no se puede enviar a SUNAT.",
  periodoNoGenerado: "El periodo debe estar generado para enviar.",
  // Modal (ConfirmarEnvio)
  tituloConfirmar: "Confirmar envío a SUNAT",
  tituloConfirmarAceptar: "Confirmar aceptación de la propuesta",
  tituloConfirmarPreliminar: "Confirmar registro del preliminar",
  advertencia: {
    reemplazar: "Esto reemplaza lo registrado en SUNAT con el archivo indicado. No se puede deshacer.",
    aceptar: "Esto acepta en SUNAT la propuesta tal como está, sin cambios. No se puede deshacer.",
    preliminar: "Esto registra el preliminar en SUNAT. El registro final se hace en el portal. No se puede deshacer.",
  } satisfies Record<OperacionEnvio, string>,
  etiquetaPeriodo: "Escribe el periodo para confirmar (AAAAMM)",
  confirmar: {
    reemplazar: "Confirmar envío",
    aceptar: "Confirmar aceptación",
    preliminar: "Confirmar registro",
  } satisfies Record<OperacionEnvio, string>,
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
  libros: { compras: "Compras", ventas: "Ventas" } satisfies Record<LibroEnvio, string>,
  operaciones: {
    reemplazar: "Reemplazo de la propuesta",
    aceptar: "Aceptar la propuesta",
    preliminar: "Registrar el preliminar",
  } satisfies Record<OperacionEnvio, string>,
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
  } satisfies Record<EstadoEnvio, string>,
  verificar: "Verificar en SUNAT",
  consultarDeNuevo: "Consultar de nuevo",
  verificando: "Consultando a SUNAT. El estado se actualizará solo.",
  verificarAntesDeReenviar: "Verifica en SUNAT antes de reenviar.",
  sinCoincidencia: "SUNAT no tiene ningún envío de este archivo: puedes reenviarlo.",
  // U-4: la verificación halló varios envíos con el nombre (ambiguo): sigue `incierto` y no se puede «Reenviar».
  variosEnvios: "Hay varios envíos con este nombre en SUNAT: revísalo en el portal.",
  // Errores de SUNAT (ErroresEnvio)
  tituloErrores: "Errores de SUNAT",
  error: (cod: string, mensaje: string) => `${cod} · ${mensaje}`,
  linea: (n: number) => `Línea ${n}`,
  erroresOmitidos: (n: number) =>
    n === 1 ? "Y 1 error más que no se muestra." : `Y ${n} errores más que no se muestran.`,
  descargarReporte: "Descargar reporte de errores",
  descargandoReporte: "Descargando…",
  errorReporte: "No se pudo descargar el reporte de errores.",
  // Sección dentro de la pantalla del archivo
  tituloSeccion: "Envío a SUNAT",
  tituloHistorial: "Envíos de este periodo",
  historialItem: (operacion: string, estado: string) => `${operacion} · ${estado}`,
  historialAutor: "por",
  errorHistorial: "No se pudo cargar el historial de envíos.",
  periodoEnviado: "El periodo ya se envió a SUNAT: reábrelo si necesitas corregirlo.",
  ayudaPreliminar: "El registro final se hace en el portal de SUNAT.",
} as const;

// -------------------------------------------------------------------------------------------------
// Utilidades puras
// -------------------------------------------------------------------------------------------------

/**
 * El envío que la pantalla sigue (D-13): el no final si existe (R-2 permite uno solo); si no, el más reciente por
 * `creadoEn`; lista vacía, `null`. No muta la lista ni inventa campos.
 */
export function envioActivo<T extends { estado: string; creadoEn: string }>(lista: readonly T[]): T | null {
  const abierto = lista.find((e) => esEnvioNoFinal(e.estado));
  if (abierto) return abierto;
  let reciente: T | null = null;
  for (const e of lista) {
    if (reciente === null || Date.parse(e.creadoEn) > Date.parse(reciente.creadoEn)) reciente = e;
  }
  return reciente;
}

/**
 * ¿Se ofrece «Reenviar a SUNAT» sobre este envío (D-13, P-11)? Con errores o rechazado; o `incierto` que la verificación
 * no halló en SUNAT (`sinCoincidenciaEn`). Tras `sin_errores` no se reenvía (U-1). El servidor decide si procede.
 */
export const admiteReenvio = (e: Pick<EnvioVistaDto, "estado" | "sinCoincidenciaEn">): boolean =>
  e.estado === "con_errores" ||
  e.estado === "rechazado" ||
  (e.estado === "incierto" && e.sinCoincidenciaEn !== null);

// -------------------------------------------------------------------------------------------------
// Peticiones
// -------------------------------------------------------------------------------------------------

export interface ErrorEnvioApi {
  ok: false;
  status: number;
  /** Código del servidor, `""` si no hubo, o `"respuesta_invalida"` si la respuesta no cumplió el esquema. */
  codigo: string;
  mensaje: string;
}
export type ResultadoEnvio<T> = { ok: true; status: number; datos: T } | ErrorEnvioApi;

const codigoDe = (datos: unknown): string => {
  const c = (datos as { codigo?: unknown } | null)?.codigo;
  return typeof c === "string" ? c : "";
};

/** Mensaje visible por código del servidor y, si no se conoce, por estado HTTP. Nunca muestra el cuerpo. */
export function mensajeDeErrorEnvio(status: number, datos: unknown): string {
  const codigo = codigoDe(datos);
  if (Object.hasOwn(MENSAJES_ENVIO.errores, codigo)) return MENSAJES_ENVIO.errores[codigo]!;
  if (status === 403) return MENSAJES.sinPermiso;
  if (status === 404) return MENSAJES.noEncontrado;
  return MENSAJES.errorGeneral;
}

const falla = (status: number, datos: unknown): ErrorEnvioApi => ({
  ok: false,
  status,
  codigo: codigoDe(datos),
  mensaje: mensajeDeErrorEnvio(status, datos),
});

const respuestaInvalida = (status: number): ErrorEnvioApi => ({
  ok: false,
  status,
  codigo: "respuesta_invalida",
  mensaje: MENSAJES.errorGeneral,
});

interface Esquema<T> {
  safeParse(valor: unknown): { success: boolean; data?: T };
}

async function pedir<T>(
  ruta: string,
  esquema: Esquema<T>,
  opciones: { method?: string; body?: unknown } = {},
): Promise<ResultadoEnvio<T>> {
  let r;
  try {
    r = await api<unknown>(ruta, opciones);
  } catch {
    return respuestaInvalida(0);
  }
  if (!r.ok) return falla(r.status, r.datos);
  const analizado = esquema.safeParse(r.datos);
  if (!analizado.success || analizado.data === undefined) return respuestaInvalida(r.status);
  return { ok: true, status: r.status, datos: analizado.data };
}

const esquemaLista: Esquema<EnvioVistaDto[]> = {
  safeParse(valor) {
    if (!Array.isArray(valor)) return { success: false };
    const datos: EnvioVistaDto[] = [];
    for (const elemento of valor as unknown[]) {
      const p = envioVistaSchema.safeParse(elemento);
      if (!p.success) return { success: false };
      datos.push(p.data);
    }
    return { success: true, data: datos };
  },
};

/** `/clientes/:clienteId/periodos/:periodo/{compras|ventas}/envios`. */
export const rutaEnvios = (clienteId: string, periodo: string, libro: LibroEnvio): string =>
  `/clientes/${encodeURIComponent(clienteId)}/periodos/${encodeURIComponent(periodo)}/${libro}/envios`;

/** `GET …/envios` (`clientes.ver`): historial del periodo. */
export const listarEnvios = (
  clienteId: string,
  periodo: string,
  libro: LibroEnvio,
): Promise<ResultadoEnvio<EnvioVistaDto[]>> => pedir(rutaEnvios(clienteId, periodo, libro), esquemaLista);

/** `GET …/envios/:envioId` (`clientes.ver`): estado, ticket y errores. */
export const obtenerEnvio = (
  clienteId: string,
  periodo: string,
  libro: LibroEnvio,
  envioId: string,
): Promise<ResultadoEnvio<EnvioDetalleDto>> =>
  pedir(`${rutaEnvios(clienteId, periodo, libro)}/${encodeURIComponent(envioId)}`, envioDetalleSchema);

/** `POST …/envios/preparar` (`sire.enviar`): 200 con el resumen y el `confirmacionId` de un solo uso (R-5). */
export function prepararEnvio(
  clienteId: string,
  periodo: string,
  libro: LibroEnvio,
  cuerpo: PrepararEnvio,
): Promise<ResultadoEnvio<PrepararEnvioRespuestaDto>> {
  const valido = prepararEnvioSchema.safeParse(cuerpo);
  if (!valido.success) return Promise.resolve(respuestaInvalida(0));
  return pedir(`${rutaEnvios(clienteId, periodo, libro)}/preparar`, prepararEnvioRespuestaSchema, {
    method: "POST",
    body: valido.data,
  });
}

/** `POST …/envios/confirmar` (`sire.enviar`): 202 `{envioId, jobId}`. El servidor vuelve a validar todo (R-5). */
export function confirmarEnvio(
  clienteId: string,
  periodo: string,
  libro: LibroEnvio,
  cuerpo: ConfirmarEnvio,
): Promise<ResultadoEnvio<ConfirmarEnvioRespuestaDto>> {
  const valido = confirmarEnvioSchema.safeParse(cuerpo);
  if (!valido.success) return Promise.resolve(respuestaInvalida(0));
  return pedir(`${rutaEnvios(clienteId, periodo, libro)}/confirmar`, confirmarEnvioRespuestaSchema, {
    method: "POST",
    body: valido.data,
  });
}

/** `POST …/envios/:envioId/verificar` (`sire.enviar`): encola la consulta del ticket (202 `{envioId, jobId}`). */
export const verificarEnvio = (
  clienteId: string,
  periodo: string,
  libro: LibroEnvio,
  envioId: string,
): Promise<ResultadoEnvio<ConfirmarEnvioRespuestaDto>> =>
  pedir(`${rutaEnvios(clienteId, periodo, libro)}/${encodeURIComponent(envioId)}/verificar`, confirmarEnvioRespuestaSchema, {
    method: "POST",
  });

/**
 * ¿Está encendida la escritura del estudio (D-11)? `true` solo con 200 `{ habilitada: true }`; en cualquier otro caso
 * `false`: ocultar el botón es comodidad, el backend vuelve a validar en `preparar` y `confirmar` (RNF-007).
 */
export async function leerEscrituraSire(): Promise<boolean> {
  try {
    const r = await api<unknown>(RUTA_ESCRITURA_SIRE);
    if (!r.ok) return false;
    const p = escrituraSireVistaSchema.safeParse(r.datos);
    return p.success && p.data.habilitada;
  } catch {
    return false;
  }
}

export type ResultadoReporte = { ok: true; archivo: Blob; nombre: string } | { ok: false; status: number };

/**
 * Reporte de errores de un envío (`clientes.ver`, P-8). `api()` solo lee JSON: esta ruta usa `fetch` con las mismas
 * cabeceras de sesión y entrega el adjunto como `Blob`; su contenido nunca se interpreta.
 */
export async function descargarReporteEnvio(
  clienteId: string,
  periodo: string,
  libro: LibroEnvio,
  envioId: string,
): Promise<ResultadoReporte> {
  try {
    const sesion = await obtenerSesion();
    if (!sesion) return { ok: false, status: 401 };
    const headers: Record<string, string> = {};
    if (sesion.estudioActivo) headers["X-Estudio"] = sesion.estudioActivo.id;
    const ruta = `/api${rutaEnvios(clienteId, periodo, libro)}/${encodeURIComponent(envioId)}/reporte`;
    const respuesta = await fetch(ruta, { method: "GET", credentials: "same-origin", headers });
    if (!respuesta.ok) return { ok: false, status: respuesta.status };
    const archivo = await respuesta.blob();
    const disposicion = respuesta.headers.get("content-disposition") ?? "";
    const nombre = /filename="([A-Za-z0-9._-]{1,100})"/.exec(disposicion)?.[1] ?? "reporte-errores.zip";
    return { ok: true, archivo, nombre };
  } catch {
    return { ok: false, status: 0 };
  }
}
