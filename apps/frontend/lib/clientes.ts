import type {
  ClienteDto,
  CrearClienteInput,
  EditarClienteInput,
  EliminacionClienteDto,
  EstadoCredencial,
  FiltrosClientes,
  LecturaBuzonDto,
  LecturaCompletaInput,
} from "@contapp/shared";
import { api, type RespuestaApi } from "./api";
import { MENSAJES, mensajeDeError } from "./acceso";

// Llamadas HTTP de clientes (spec 007a, D7, D10). Solo envía y recibe lo del contrato de
// `@contapp/shared`; no calcula nada de negocio. Los errores `{codigo}` llegan tal cual a la pantalla.

export type { ClienteDto, EliminacionClienteDto, EstadoCredencial, FiltrosClientes, LecturaBuzonDto };

/** Texto visible de cada estado de credencial (solo estado; nunca un secreto). */
export const ETIQUETA_ESTADO: Record<EstadoCredencial, string> = {
  no_configurada: "No configurada",
  configurada: "Configurada",
  verificada: "Verificada",
  invalida: "Inválida",
};

export const OPCIONES_CREDENCIAL: readonly EstadoCredencial[] = [
  "no_configurada",
  "configurada",
  "verificada",
  "invalida",
];

export const Q_MAX = 100;

/** Query string de los filtros activos: sin parámetros vacíos ni `archivados=0` (D7). */
export function consultaDeFiltros(filtros: FiltrosClientes): string {
  const params = new URLSearchParams();
  if (filtros.responsable) params.set("responsable", filtros.responsable);
  if (filtros.credencial) params.set("credencial", filtros.credencial);
  if (filtros.archivados) params.set("archivados", "1");
  if (filtros.conMensajesNuevos) params.set("conMensajesNuevos", "1");
  const q = filtros.q?.trim().slice(0, Q_MAX);
  if (q) params.set("q", q);
  const texto = params.toString();
  return texto ? `?${texto}` : "";
}

export const listarClientes = (
  filtros: FiltrosClientes = {},
): Promise<RespuestaApi<ClienteDto[]>> =>
  api<ClienteDto[]>(`/clientes${consultaDeFiltros(filtros)}`);

export const obtenerCliente = (id: string): Promise<RespuestaApi<ClienteDto>> =>
  api<ClienteDto>(`/clientes/${encodeURIComponent(id)}`);

export const crearCliente = (
  datos: CrearClienteInput,
): Promise<RespuestaApi<ClienteDto>> =>
  api<ClienteDto>("/clientes", { method: "POST", body: datos });

export const editarCliente = (
  id: string,
  datos: EditarClienteInput,
): Promise<RespuestaApi<ClienteDto>> =>
  api<ClienteDto>(`/clientes/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: datos,
  });

export const archivarCliente = (id: string): Promise<RespuestaApi<ClienteDto>> =>
  api<ClienteDto>(`/clientes/${encodeURIComponent(id)}/archivar`, {
    method: "POST",
  });

export const reactivarCliente = (
  id: string,
): Promise<RespuestaApi<ClienteDto>> =>
  api<ClienteDto>(`/clientes/${encodeURIComponent(id)}/reactivar`, {
    method: "POST",
  });

/** Casilla «Activar buzón» (spec 075). El permiso, la confirmación y la auditoría los valida el backend. */
export const fijarLecturaCompleta = (
  id: string,
  datos: LecturaCompletaInput,
): Promise<RespuestaApi<LecturaBuzonDto>> =>
  api<LecturaBuzonDto>(`/clientes/${encodeURIComponent(id)}/buzon/lectura-completa`, {
    method: "PUT",
    body: datos,
  });

// Eliminación definitiva de un cliente archivado (spec 037, CA-12, D-1, D-3). El plazo y la fecha de purga los calcula el
// backend; aquí solo se envía y se muestra.

export const MENSAJES_ELIMINACION = {
  boton: "Eliminar definitivamente",
  titulo: "¿Eliminar definitivamente este cliente?",
  aviso:
    "Se borrarán los datos del cliente de forma permanente. Tienes 7 días para cancelar la eliminación; pasado ese plazo ya no se podrá deshacer.",
  campoRuc: "Escribe el RUC del cliente para confirmar",
  confirmar: "Confirmar eliminación",
  cancelar: "Cancelar",
  bannerTitulo: "Eliminación programada",
  bannerCuerpo: (fecha: string) => `Este cliente se eliminará definitivamente el ${fecha} salvo que se cancele.`,
  cancelarEliminacion: "Cancelar eliminación",
  rucNoCoincide: "El RUC no coincide con el del cliente.",
  noArchivado: "Solo se puede eliminar un cliente archivado.",
  vencida: "El plazo de 7 días ya venció: la eliminación ya no se puede cancelar.",
  inexistente: "Esta eliminación ya no está programada.",
} as const;

const codigoDe = (datos: unknown): string | undefined =>
  (datos as { codigo?: string } | null)?.codigo;

/** Texto de pantalla de un error de las rutas de eliminación; nunca el código ni texto del servidor. */
export function mensajeDeEliminacion(status: number, datos: unknown): string {
  const codigo = codigoDe(datos);
  if (status === 422 && codigo === "ruc_no_coincide") return MENSAJES_ELIMINACION.rucNoCoincide;
  if (status === 409 && codigo === "cliente_no_archivado") return MENSAJES_ELIMINACION.noArchivado;
  if (status === 409 && codigo === "eliminacion_vencida") return MENSAJES_ELIMINACION.vencida;
  if (status === 409 && codigo === "eliminacion_inexistente") return MENSAJES_ELIMINACION.inexistente;
  if (status === 403 || status === 404 || status === 409) return mensajeDeError(status, datos);
  return MENSAJES.errorGeneral;
}

export const solicitarEliminacion = (
  id: string,
  ruc: string,
): Promise<RespuestaApi<EliminacionClienteDto>> =>
  api<EliminacionClienteDto>(`/clientes/${encodeURIComponent(id)}/eliminacion`, {
    method: "POST",
    body: { ruc },
  });

export const cancelarEliminacion = (id: string): Promise<RespuestaApi<ClienteDto>> =>
  api<ClienteDto>(`/clientes/${encodeURIComponent(id)}/eliminacion`, {
    method: "DELETE",
  });
