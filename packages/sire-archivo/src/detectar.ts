/**
 * Detección del formato del archivo subido (spec 044, plan «Contratos»). STUB de T2: las pruebas de `detectar.spec.ts`
 * fallan porque falta la lógica (T3 la implementa).
 */
export type FormatoArchivoSire = "sire-ventas" | "sire-compras" | "zip-sire" | "xlsx" | "texto";

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- stub de T2
export function detectarFormato(_bytes: Uint8Array): FormatoArchivoSire {
  throw new Error("detectarFormato: no implementado (spec 044, T3)");
}
