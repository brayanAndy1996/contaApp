// Fila de la BD -> DTO de respuesta (spec 014). Ni la clave interna, ni la propuesta, ni el usuario del estudio salen. Los montos
// son las cadenas exactas de la BD; la explicación, el destino y el dato de cada hallazgo los reconstruye el dominio.
import type {
  CompraLeida,
  CompraListada,
  DetalleCompraLeido,
  EstadoMontos,
  ExtrasGrillaCompra,
  HallazgoGuardadoCompra,
  SegunHistorialCompra,
  VersionHistorialCompra,
} from "@contapp/db";
import { detallarHallazgo, type FechasTasa } from "@contapp/domain";
import { autorDe, type Autores } from "./autor.js";
import { fechasDe } from "./evaluable.js";
import type {
  DetalleCompra,
  FilaCompraVista,
  HallazgoVista,
  SugerenciaVista,
  VersionCompraVista,
} from "@contapp/shared";

export function aHallazgoVista(h: HallazgoGuardadoCompra, fechas: FechasTasa): HallazgoVista {
  const d = detallarHallazgo(h, fechas);
  return {
    regla: h.regla as HallazgoVista["regla"],
    destino: d.destino,
    explicacion: d.explicacion,
    sugerencia: h.sugerencia as SugerenciaVista | null,
    requiereConfirmacion: h.requiereConfirmacion,
    dato: d.dato,
    masiva: d.masiva,
  };
}

/**
 * `extras` es obligatorio (spec 058, R-1): toda respuesta con fila trae `corregida` y `glosa`, o la grilla borraría esas celdas al actuar
 * sobre la fila.
 */
export function aFilaVista(
  c: CompraLeida,
  proveedorNuevo: boolean,
  hallazgos: HallazgoGuardadoCompra[],
  segunHistorial: SegunHistorialCompra | null,
  estadoMontos: EstadoMontos,
  extras: ExtrasGrillaCompra,
): FilaCompraVista {
  const fechas = fechasDe(c);
  return {
    id: c.id,
    origen: c.origen,
    tipo: c.tipoDoc,
    serie: c.serie,
    numero: c.numero,
    proveedor: { tipo: c.docTipo, numero: c.docNumero, razonSocial: c.razonSocial },
    fecha: c.fecha,
    moneda: c.moneda,
    tipoCambio: c.tipoCambio,
    version: c.version,
    montos: { ...c.montos },
    excluida: c.excluida,
    motivo: c.motivo,
    clasificada: c.clasificada,
    proveedorNuevo,
    segunHistorial: segunHistorial === null ? null : { reglaId: segunHistorial.reglaId },
    hallazgos: hallazgos.map((h) => aHallazgoVista(h, fechas)),
    estadoMontos,
    corregida: extras.corregida,
    glosa: extras.glosa,
    // Spec 043: datos para SUNAT de la versión vigente; la propiedad no existe si la compra no tiene ninguno (CA-12).
    ...(c.datosOficiales === undefined ? {} : { datosOficiales: c.datosOficiales }),
  };
}

export const aFilaListada = (l: CompraListada, extras: ExtrasGrillaCompra): FilaCompraVista =>
  aFilaVista(l.compra, l.proveedorNuevo, l.hallazgos, l.segunHistorial, l.estadoMontos, extras);

/** La fila vigente de un detalle ya leído. */
export const aFilaDetalle = (d: DetalleCompraLeido, extras: ExtrasGrillaCompra): FilaCompraVista =>
  aFilaVista(d.compra, d.proveedorNuevo, d.hallazgos, d.segunHistorial, d.estadoMontos, extras);

export function aVersionVista(v: VersionHistorialCompra, autores: Autores): VersionCompraVista {
  return {
    n: v.n,
    accion: v.accion as VersionCompraVista["accion"],
    operacionId: v.operacionId,
    usuarioId: v.usuarioId,
    autor: autorDe(autores, v.usuarioId),
    creadaEn: v.creadaEn.toISOString(),
    excluida: v.excluida,
    motivo: v.motivo,
    clasificada: v.clasificada,
    montos: { ...v.montos },
    fecha: v.fecha,
    tipoCambio: v.tipoCambio,
  };
}

export function aDetalleVista(d: DetalleCompraLeido, autores: Autores, extras: ExtrasGrillaCompra): DetalleCompra {
  const vigente = aFilaDetalle(d, extras);
  const versiones = d.versiones.map((v) => aVersionVista(v, autores));
  return { original: versiones[0]!, vigente, versiones, hallazgos: vigente.hallazgos };
}
