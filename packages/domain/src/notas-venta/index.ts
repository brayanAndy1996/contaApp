// Spec 059a (R-13): empareja cada nota de crédito o débito vigente con la venta del periodo que modifica.
// La usan el previo (`archivos/preparar.ts`) y la correlatividad del backend (avisos de los diálogos de excluir y de poner en 0.00). Pura.
import { claveNormalizada } from "../clave-comprobante/index";
import { esNota } from "../formatos/condiciones";
import type { FilaReemplazoVenta } from "../prevalidacion/index";
import { COLUMNAS_VENTA } from "../ventas/columnas";

/** Lo que hace falta de cada venta. `estado: "excluida"` y los montos vigentes en 0.00 sacan a una nota de los pares; a la venta modificada, no. */
export type VentaConNota = Pick<FilaReemplazoVenta, "id" | "estado" | "comprobante" | "montos" | "datosOficiales">;

export interface ParNotaVenta {
  readonly notaId: string;
  readonly ventaId: string;
}

/** 059b (P-8): una nota con todos sus montos vigentes en 0.00 ya no suma, así que no hay de qué avisar. */
const enCero = ({ montos }: VentaConNota): boolean => COLUMNAS_VENTA.every((c) => montos[c].esCero());

/**
 * Pares `{ notaId, ventaId }` en el orden de las notas recibidas. La venta modificada es OTRA de la lista con el mismo tipo, serie y
 * número normalizados como la numeración; la fecha del modificado no decide. Sin tipo, serie o número no hay par, y con varios
 * comprobantes consignados en la nota tampoco (no coinciden con la clave de ninguna venta).
 */
export function notasDeVentas(ventas: readonly VentaConNota[]): ParNotaVenta[] {
  const porClave = new Map<string, string>();
  for (const { id, comprobante } of ventas) porClave.set(claveNormalizada(comprobante.tipo, comprobante.serie, comprobante.numero), id);

  const pares: ParNotaVenta[] = [];
  for (const nota of ventas) {
    if (nota.estado === "excluida" || !esNota(nota.comprobante.tipo) || enCero(nota)) continue;
    const mod = nota.datosOficiales?.modificado;
    // Un dato ausente llega como propiedad ausente (lectura de la BD) o como «» (copia de la prevalidación).
    if (!mod?.tipo || !mod.serie || !mod.numero) continue;
    const ventaId = porClave.get(claveNormalizada(mod.tipo, mod.serie, mod.numero));
    if (ventaId !== undefined && ventaId !== nota.id) pares.push({ notaId: nota.id, ventaId });
  }
  return pares;
}
