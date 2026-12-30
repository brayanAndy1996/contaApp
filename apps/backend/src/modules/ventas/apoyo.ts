// Auxiliares comunes de las rutas de ventas (spec 013): el servicio de ventas y el de importación los comparten.
import {
  bloquearPeriodoLibro,
  clienteVisible,
  leerClienteDto,
  leerEstadoPeriodoVentas,
  leerFilaVenta,
  type Alcance,
  type EstadoPeriodoCompras,
  type EstadoPeriodoVentas,
  type PropuestaFila,
  type Tx,
  type VentaFila,
} from "@contapp/db";
import {
  cuadraVenta,
  DineroError,
  igvVentaCuadra,
  monedaDeMontosVenta,
  puedeEscribir,
  ventaEnSoles,
  ventaPorConfirmar,
  type DocumentoMoneda,
  type MontosVenta,
} from "@contapp/domain";
import { motivoLegible, type PropuestaVentasDto, type VentaDto } from "@contapp/shared";
import { AccesoError } from "../acceso/errores.js";
import type { PeticionAcceso } from "../acceso/guards/decoradores.js";
import { alcanceDe, esUuid } from "../clientes/contexto.js";
import { VentasError } from "./errores.js";

/** Periodo AAAAMM con mes 01 a 12. Lo futuro lo rechaza el catálogo de la cola al descargar (008/013 D2). */
const PERIODO = /^[0-9]{4}(?:0[1-9]|1[0-2])$/;

export function periodoDe(valor: string): string {
  if (!PERIODO.test(valor)) throw new AccesoError("solicitud_invalida");
  return valor;
}

const HUSO_LIMA_MS = 5 * 60 * 60 * 1000;

/** Mes en curso (hora de Lima, UTC-5) como AAAAMM; se evalúa en cada llamada. Mismo criterio que el catálogo de la cola. */
function periodoEnCurso(): string {
  const ahora = new Date(Date.now() - HUSO_LIMA_MS);
  return `${ahora.getUTCFullYear()}${String(ahora.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** `periodoDe` y, además, sin futuro (no posterior al mes en curso): el estado de un periodo que no ha ocurrido no se marca (012b P-1). */
export function periodoSinFuturoDe(valor: string): string {
  const periodo = periodoDe(valor);
  if (periodo > periodoEnCurso()) throw new AccesoError("solicitud_invalida");
  return periodo;
}

/**
 * Cliente del alcance (D5). `ClienteScopeGuard` ya filtró la ruta; esto lo repite dentro de la misma transacción
 * (`filtroAlcance` vía `clienteVisible`) y, en una escritura, rechaza al cliente archivado con 409.
 */
export async function exigirCliente(
  tx: Tx,
  clienteId: string,
  alcance: Alcance,
  escritura: boolean,
): Promise<void> {
  if (!(await clienteVisible(tx, clienteId, alcance))) throw new AccesoError("no_encontrado");
  if (!escritura) return;
  const cliente = await leerClienteDto(tx, clienteId);
  if (cliente === null) throw new AccesoError("no_encontrado");
  if (cliente.archivado) throw new AccesoError("cliente_archivado");
}

export function aPropuestaDto(p: PropuestaFila): PropuestaVentasDto {
  return {
    id: p.id,
    fuente: p.fuente,
    filasRecibidas: p.filasRecibidas,
    filasNuevas: p.filasNuevas,
    filasIguales: p.filasIguales,
    filasDistintas: p.filasDistintas,
    creadaEn: p.creadaEn.toISOString(),
  };
}

/** `[alcance, permisos]` de la sesión (005 D5; P-9 de 012b); sin acceso resuelto, la ruta no se atiende. */
export function accesoDe(req: PeticionAcceso): readonly [Alcance, ReadonlySet<string>] {
  if (req.acceso === undefined) throw new AccesoError("permiso_denegado");
  return [alcanceDe(req.acceso), req.acceso.permisos];
}

/**
 * `puedeEscribir` del dominio para cualquier estado de periodo, también `enviado` (032, P-10): SUNAT ya tiene esa versión, así que se
 * trata como `generado` (409 `periodo_generado`; nadie escribe hasta reabrir con confirmación). El dominio solo conoce los tres de 014.
 */
export function escrituraEnPeriodo(estado: EstadoPeriodoCompras, permisos: readonly string[]): ReturnType<typeof puedeEscribir> {
  return puedeEscribir(estado === "enviado" ? "generado" : estado, permisos);
}

/**
 * Estado del periodo de ventas para ESCRIBIR (012b, D5, P-9; ronda 1, H-012b-1). Como las escrituras de compras (014,
 * `exigirEscritura`): con `bloquear`, la fila de `venta_periodo` se crea `abierto` si falta y se lee `FOR SHARE` ANTES de decidir,
 * de modo que revisar, reabrir y generar (`FOR UPDATE`) esperan a la escritura en curso, o la escritura ve su resultado. Sin
 * `bloquear` (encolar la descarga: el worker lo repite bajo el bloqueo) solo se lee y no se crea nada.
 */
async function estadoParaEscribir(tx: Tx, clienteId: string, periodo: string, bloquear: boolean): Promise<EstadoPeriodoVentas> {
  return (await leerEstadoPeriodoVentas(tx, clienteId, periodo, bloquear ? { compartido: true } : {})).estado;
}

/**
 * Cliente del alcance (404 / 409 archivado), advisory del libro y estado del periodo con el permiso de la sesión: `revisado` solo
 * con `sire.aprobar_generar` (403 `periodo_revisado`), `generado` nadie (409 `periodo_generado`). Orden de bloqueo del plan:
 * advisory del libro, luego `venta_periodo` (`FOR SHARE`), luego las filas. Con `bloquear: false` (encolar la descarga: el worker
 * lo repite bajo el bloqueo) solo se lee.
 */
export async function exigirEscrituraVentas(
  tx: Tx,
  alcance: Alcance,
  permisos: ReadonlySet<string>,
  clienteId: string,
  periodo: string,
  o: { bloquear: boolean } = { bloquear: true },
): Promise<void> {
  await exigirCliente(tx, clienteId, alcance, true);
  if (o.bloquear) await bloquearPeriodoLibro(tx, clienteId, periodo, "ventas");
  const estado = await estadoParaEscribir(tx, clienteId, periodo, o.bloquear);
  const r = escrituraEnPeriodo(estado, [...permisos]);
  if (!r.ok) throw new VentasError(r.codigo);
}

/** Un id mal formado en la ruta es un recurso inexistente (404), igual que uno que no existe. */
export function idDe(valor: string): string {
  if (!esUuid(valor)) throw new AccesoError("no_encontrado");
  return valor;
}

/** La venta de ESTE cliente y periodo, como vale hoy; un id mal formado, ajeno o de otro periodo es un 404. */
export async function ventaDelPeriodo(tx: Tx, clienteId: string, periodo: string, ventaCruda: string): Promise<VentaFila> {
  const venta = await leerFilaVenta(tx, clienteId, periodo, idDe(ventaCruda));
  if (venta === null) throw new AccesoError("no_encontrado");
  return venta;
}

/** Los trece montos de una venta, sin lo demás (060a). El tipo obliga a nombrarlos todos: el DTO, el alta y la corrección usan esta lista. */
export const montosDe = (v: MontosVenta): MontosVenta => ({
  baseGravada: v.baseGravada,
  descuentoBase: v.descuentoBase,
  igv: v.igv,
  descuentoIgv: v.descuentoIgv,
  exportacion: v.exportacion,
  exonerada: v.exonerada,
  inafecta: v.inafecta,
  isc: v.isc,
  baseIvap: v.baseIvap,
  ivap: v.ivap,
  icbper: v.icbper,
  otros: v.otros,
  total: v.total,
});

/**
 * 072 (R-2, R-7): los trece montos de un documento, en soles. Es la única conversión del backend: el alta (también desde el cruce SOL), su
 * vista previa y «Convertir a soles»; en un documento en soles vuelven igual. Un tipo de cambio ausente o inválido, o unos soles que no caben
 * en NUMERIC(14,2), son un 400 sin montos en el error.
 */
export function montosEnSoles(m: MontosVenta, d: DocumentoMoneda): MontosVenta {
  try {
    return montosDe(ventaEnSoles(m, d));
  } catch (e) {
    if (e instanceof DineroError) throw new AccesoError("solicitud_invalida");
    throw e;
  }
}

/** 072 (R-8): por confirmar. La moneda se mira antes solo para no leer los montos de miles de ventas que ya están en soles. */
export const porConfirmar = (f: VentaFila): boolean => monedaDeMontosVenta(f) === "USD" && ventaPorConfirmar(f);

/** 072 (R-8): hay montos o marca originales a los que volver, también tras convertir o confirmar, que no dejan la venta «corregida». */
export const puedeVolver = (f: VentaFila): boolean => f.puedeVolverAlOriginal ?? f.corregida;

/**
 * Fila de la BD → `VentaDto`: ni la clave interna, ni la propuesta, ni el usuario, ni el estudio. `cuadra` se calcula
 * aquí con el dominio (D26): no hay columna; la fila se devuelve tal cual llegó aunque no cuadre (D3).
 */
export function aVentaDto(f: VentaFila): VentaDto {
  return {
    id: f.id,
    origen: f.origen,
    tipo: f.tipo,
    serie: f.serie,
    numero: f.numero,
    fechaEmision: f.fecha,
    tipoDocContraparte: f.tipoDocContraparte,
    docContraparte: f.docContraparte,
    moneda: f.moneda,
    tipoCambio: f.tipoCambio,
    ...montosDe(f),
    cuadra: cuadraVenta(f, monedaDeMontosVenta(f)),
    // 072: siempre viaja (ausente se leería «en soles»).
    estadoMontos: porConfirmar(f) ? "por_confirmar" : "en_soles",
    // 059b: la versión vigente; el IGV solo se señala en las corregidas, con la misma regla del previo.
    version: f.version,
    corregida: f.corregida,
    puedeVolverAlOriginal: puedeVolver(f),
    ...(f.corregida && !igvVentaCuadra(f, f.periodo) ? { igvNoCuadra: true as const } : {}),
    // 012b D12: la exclusión vigente (motivo, quién y cuándo) o null.
    exclusion:
      f.exclusion === null ? null : { motivo: motivoLegible(f.exclusion.motivo), por: f.exclusion.por, en: f.exclusion.en.toISOString() },
    // Spec 043: datos para SUNAT; la propiedad no existe si la venta no tiene ninguno (el DTO es el de siempre, CA-12).
    ...(f.datosOficiales === undefined ? {} : { datosOficiales: f.datosOficiales }),
  };
}
