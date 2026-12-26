import type { TotalesCompras } from "@contapp/shared";
import type { FiltrosCompras } from "./compras";

// Stub de T6 (spec 058a, R-2): totales al pie de todo lo filtrado. Lo implementa T7: pide `GET …/compras/totales`
// con los filtros del listado y descarta las respuestas viejas.

export type EstadoTotales = "cargando" | "listo" | "error";

export interface OpcionesTotalesCompras {
  clienteId: string;
  periodo: string;
  activo: boolean;
  filtros: FiltrosCompras;
}

export interface UsoTotalesCompras {
  totales: TotalesCompras | null;
  estado: EstadoTotales;
  recargar: () => Promise<void>;
}

const SIN_IMPLEMENTAR: UsoTotalesCompras = {
  totales: null,
  estado: "cargando",
  recargar: async () => undefined,
};

export function useTotalesCompras(opciones: OpcionesTotalesCompras): UsoTotalesCompras {
  void opciones;
  return SIN_IMPLEMENTAR;
}
