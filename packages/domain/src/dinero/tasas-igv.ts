// Spec 053 · Tasas de IGV con vigencia. STUB de la tarea T1 (pruebas en rojo): la tabla y las dos
// funciones se implementan en T2 (contratos en docs/specs/053-tasas-igv/plan.md).
import type { TasaIgv } from "./igv";
import type { Money } from "./money";

export interface VigenciaTasa {
  readonly tasa: TasaIgv;
  readonly texto: string;
  /** AAAA-MM-DD inclusivo; null = sin límite. */
  readonly desde: string | null;
  readonly hasta: string | null;
}

export interface FechasTasa {
  readonly tipo: string;
  readonly emision: string;
  readonly modificado?: string;
}

export const TABLA_TASAS_IGV: readonly VigenciaTasa[] = [];

export function tasasIgvDe(
  _fechas: FechasTasa,
  _tabla: readonly VigenciaTasa[] = TABLA_TASAS_IGV,
): readonly VigenciaTasa[] {
  throw new Error(`053 T2: tasasIgvDe sin implementar (${_tabla.length})`);
}

export function igvCuadraConAlguna(
  _bi: Money,
  _igv: Money,
  _tasas: readonly VigenciaTasa[],
): boolean {
  throw new Error(
    `053 T2: igvCuadraConAlguna sin implementar (${[_bi, _igv, _tasas.length].join()})`,
  );
}
