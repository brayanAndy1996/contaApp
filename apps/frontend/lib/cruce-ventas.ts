import {
  cruceVentasSchema,
  type CruceVentasDto,
  type EmitidoDto,
  type VentaAgregarInput,
} from "@contapp/shared";
import { MENSAJES } from "./acceso";
import { api, type RespuestaApi } from "./api";
import { MENSAJES_CREDENCIALES } from "./credenciales";
import { fechaHoraLima } from "./fechas";
import { MENSAJES_VENTAS } from "./ventas";

// Cruce de las ventas con los emitidos en SOL (spec 035, D-7, D-8). Cliente HTTP y textos de la tarjeta «Cruce con SOL».
// Solo envía y recibe lo del contrato de `@contapp/shared`; los montos son cadenas del servidor y no se calculan aquí.

export type { CruceVentasDto, EmitidoDto };

/** Tipo del trabajo que encola `POST …/ventas/cruce-sol` (se sigue con el lector de 008). */
export const TIPO_TRABAJO_CRUCE = "sol.ventas.cruzar";

export const MENSAJES_CRUCE = {
  titulo: "Cruce con SOL",
  cruzar: "Cruzar con SOL",
  agregar: "Agregar",
  sinCruce: "Aún no se cruzó este periodo con SOL.",
  /** La hora de Lima se muestra con espacios comunes. */
  ultimoCruce: (iso: string): string =>
    `Último cruce: ${fechaHoraLima(iso)}`.replace(/\s+/g, " "),
  cruzando: "Cruzando con SOL…",
  cruceFallido: "No se pudo cruzar con SOL. Inténtalo de nuevo.",
  errorCarga: "No se pudo cargar el cruce con SOL. Inténtalo de nuevo.",
  todoEnPropuesta: "Todo lo emitido en SOL está en la propuesta",
  listaFaltantes: "Emitidos en SOL que faltan en la propuesta",
  listaAnulados: "Anulados en SOL",
  /** 059a (P-4): emitidos vigentes de una venta que el contador excluyó. */
  listaExcluidas: (n: number) => `Emitidas y excluidas por ti: ${n}`,
  sinAnulados: "No hay comprobantes anulados en SOL.",
  /** Cuando SOL no da un componente, el formulario lo prellena en «0.00» y el contador lo completa. */
  componenteVacio: "0.00",
} as const;

const rutaCruce = (clienteId: string, periodo: string): string =>
  `/clientes/${encodeURIComponent(clienteId)}/periodos/${encodeURIComponent(periodo)}/ventas/cruce-sol`;

/** `GET …/ventas/cruce-sol`: `null` si la respuesta no cumple el contrato. */
export async function leerCruce(
  clienteId: string,
  periodo: string,
): Promise<{ ok: boolean; status: number; cruce: CruceVentasDto | null }> {
  const r = await api<unknown>(rutaCruce(clienteId, periodo));
  if (!r.ok) return { ok: false, status: r.status, cruce: null };
  const p = cruceVentasSchema.safeParse(r.datos);
  return p.success
    ? { ok: true, status: r.status, cruce: p.data }
    : { ok: false, status: r.status, cruce: null };
}

/** `POST …/ventas/cruce-sol`: 202 `{trabajoId}`. */
export const cruzarConSol = (
  clienteId: string,
  periodo: string,
): Promise<RespuestaApi<{ trabajoId: string }>> =>
  api<{ trabajoId: string }>(rutaCruce(clienteId, periodo), { method: "POST" });

const codigoDe = (datos: unknown): string | undefined =>
  (datos as { codigo?: string } | null)?.codigo;

/** Texto visible de un rechazo del POST de cruce; nunca el código ni el cuerpo. */
export function mensajeDeErrorCruce(status: number, datos: unknown): string {
  if (status === 403) return MENSAJES.sinPermiso;
  if (status === 409) {
    const codigo = codigoDe(datos);
    if (codigo === "cliente_archivado") return MENSAJES_VENTAS.clienteArchivado;
    if (codigo === "credencial_no_configurada")
      return MENSAJES_CREDENCIALES.noConfigurada;
    if (codigo === "credencial_invalida")
      return MENSAJES_CREDENCIALES.avisoClaveSol;
  }
  return MENSAJES.errorGeneral;
}

/**
 * Datos del formulario «Agregar venta» (013) desde un emitido de SOL (D-7): los componentes que SOL no da quedan en «0.00»,
 * el tipo de documento nulo no viaja y el tipo de cambio solo con USD. Las cadenas pasan tal cual.
 */
export function prellenadoDe(e: EmitidoDto): VentaAgregarInput {
  const cero = MENSAJES_CRUCE.componenteVacio;
  return {
    tipo: e.tipo,
    serie: e.serie,
    numero: e.numero,
    fechaEmision: e.fechaEmision,
    moneda: e.moneda,
    ...(e.moneda === "USD" && e.tipoCambio !== null
      ? { tipoCambio: e.tipoCambio }
      : {}),
    ...(e.tipoDocReceptor !== null
      ? { tipoDocContraparte: e.tipoDocReceptor }
      : {}),
    docContraparte: e.docReceptor === "" ? "-" : e.docReceptor,
    baseGravada: e.baseGravada ?? cero,
    igv: e.igv ?? cero,
    exonerada: e.exonerada ?? cero,
    inafecta: e.inafecta ?? cero,
    isc: e.isc ?? cero,
    icbper: e.icbper ?? cero,
    otros: e.otros ?? cero,
    total: e.total,
  };
}
