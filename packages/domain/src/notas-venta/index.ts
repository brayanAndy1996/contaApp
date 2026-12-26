// Spec 059a (R-13): empareja cada nota de crédito o débito vigente con la venta del periodo que modifica.
// Stub de T6b (pruebas en rojo): solo el contrato; la lógica es de T6c.
import type { FilaReemplazoVenta } from "../prevalidacion/index";

/** Lo que hace falta de cada venta. `estado: "excluida"` saca a una nota de los pares; a la venta modificada, no. */
export type VentaConNota = Pick<FilaReemplazoVenta, "id" | "estado" | "comprobante" | "datosOficiales">;

export interface ParNotaVenta {
  readonly notaId: string;
  readonly ventaId: string;
}

export function notasDeVentas(ventas: readonly VentaConNota[]): ParNotaVenta[] {
  void ventas;
  throw new Error("notasDeVentas: sin implementar (059a T6c)");
}
