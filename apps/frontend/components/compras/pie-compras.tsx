"use client";

import type { TotalesCompras } from "@contapp/shared";
import type { CSSProperties } from "react";
import type { EstadoTotales } from "../../lib/totales-compras";

// Stub de T6 (spec 058a, R-2): fila de totales al pie de la grilla, alineada con sus columnas. Lo implementa T8.

export interface PropsPieCompras {
  columnas: readonly { id: string; ancho: number; estilo?: CSSProperties }[];
  totales: TotalesCompras | null;
  estado: EstadoTotales;
  alReintentar: () => void;
}

export function PieCompras(props: PropsPieCompras) {
  void props;
  return null;
}
