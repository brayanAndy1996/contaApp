// Stub de T6 (spec 058a, P-6): preferencia de columnas ocultas de la grilla de compras, pura y por navegador.
// Lo implementa T8 sobre `localStorage["contapp.compras.columnas"] = {"v":1,"ocultas":[…]}`.

export function leerColumnasOcultas(): string[] {
  return [];
}

export function guardarColumnasOcultas(ocultas: readonly string[]): void {
  void ocultas;
}
