"use client";

import type { OrdenListado } from "../../lib/compras";

// Stub de T6 (spec 058a, R-3): listas «Ordenar por» y «Sentido». Lo implementa T8.

export type PropsOrdenarPor = OrdenListado & { alCambiar: (orden: OrdenListado) => void };

export function OrdenarPor(props: PropsOrdenarPor) {
  void props;
  return null;
}
