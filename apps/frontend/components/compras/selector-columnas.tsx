"use client";

// Stub de T6 (spec 058a, R-3): botón «Columnas» con una casilla por columna no fija. Lo implementa T8.

export interface PropsSelectorColumnas {
  ocultas: readonly string[];
  alCambiar: (ocultas: string[]) => void;
}

export function SelectorColumnas(props: PropsSelectorColumnas) {
  void props;
  return null;
}
