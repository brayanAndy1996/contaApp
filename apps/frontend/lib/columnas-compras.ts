import { COLUMNAS_MONTO_COMPRA } from "@contapp/shared";
import { useSyncExternalStore } from "react";
import { MENSAJES_COMPRAS as M } from "./compras";

// Columnas de la grilla de compras (spec 058a, R-1 y R-3; P-6): cuáles hay, cuáles son fijas y cuáles oculta el
// usuario. La preferencia es por navegador: `localStorage["contapp.compras.columnas"] = {"v":1,"ocultas":[…]}`.

/**
 * Columnas fijas según el ancho de la ventana. Es la única definición. `amplia` (más de 1440 px) es 015 P-8 y decide,
 * a cualquier ancho, qué se puede ocultar: lo que no está en ella. `media` (1024 a 1440 px, decisión del usuario del
 * 2026-12-26) deja sitio al resto; bajo 1024 px no se fija nada (015 T23a-1).
 */
export const COLUMNAS_FIJAS = {
  amplia: { inicio: ["seleccionar", "tipo", "comprobante", "proveedor"], fin: ["total", "lupa", "acciones"] },
  media: { inicio: ["seleccionar", "comprobante"], fin: ["total"] },
  angosta: { inicio: [], fin: [] },
} as const satisfies Record<string, Record<"inicio" | "fin", readonly string[]>>;
export type RangoAncho = keyof typeof COLUMNAS_FIJAS;

/** Ancho máximo de cada rango, de menor a mayor; por encima del último es `amplia`. */
const CORTES: readonly (readonly [RangoAncho, string])[] = [
  ["angosta", "(max-width: 1023px)"],
  ["media", "(max-width: 1440px)"],
];

const hayMatchMedia = (): boolean => typeof window !== "undefined" && typeof window.matchMedia === "function";

/** Sin `matchMedia` (servidor, pruebas sin simular) se asume `amplia`. */
const leerRango = (): RangoAncho =>
  (hayMatchMedia() ? CORTES.find(([, consulta]) => window.matchMedia(consulta).matches)?.[0] : undefined) ?? "amplia";

function suscribirRango(alCambiar: () => void): () => void {
  if (!hayMatchMedia()) return () => undefined;
  const listas = CORTES.map(([, consulta]) => window.matchMedia(consulta));
  for (const lista of listas) lista.addEventListener("change", alCambiar);
  return () => {
    for (const lista of listas) lista.removeEventListener("change", alCambiar);
  };
}

/** Rango del ancho de la ventana; el primer pintado en el navegador ya trae el correcto. */
export function useRangoAncho(): RangoAncho {
  return useSyncExternalStore(suscribirRango, leerRango, () => "amplia");
}

/** Todas las columnas en el orden en que se ven (spec 058a, «Columnas»). */
export const COLUMNAS_GRILLA = [
  "seleccionar",
  "tipo",
  "comprobante",
  "proveedor",
  "fecha",
  "vencimiento",
  "moneda",
  "tipoCambio",
  "glosa",
  "origen",
  "destino",
  "estado",
  "alertas",
  ...COLUMNAS_MONTO_COMPRA,
  "total",
  "lupa",
  "acciones",
] as const;
export type IdColumnaCompras = (typeof COLUMNAS_GRILLA)[number];

/** Nombre completo de cada columna: casillas de «Columnas», lista «Ordenar por» y lectores de pantalla. */
export const NOMBRES_COLUMNAS: Readonly<Record<IdColumnaCompras, string>> = {
  ...M.casilleros,
  seleccionar: M.columnas.seleccionar,
  tipo: M.columnas.tipo,
  comprobante: M.columnas.comprobante,
  proveedor: M.columnas.proveedor,
  fecha: M.columnas.fecha,
  vencimiento: M.columnas.vencimiento,
  moneda: M.columnas.moneda,
  tipoCambio: M.columnas.tipoCambio,
  glosa: M.columnas.glosa,
  origen: M.columnas.origen,
  destino: M.columnas.destino,
  estado: M.columnas.estado,
  alertas: M.conAlerta,
  lupa: M.columnas.lupa,
  acciones: M.columnas.acciones,
};

const FIJAS: ReadonlySet<string> = new Set([...COLUMNAS_FIJAS.amplia.inicio, ...COLUMNAS_FIJAS.amplia.fin]);

export const COLUMNAS_OCULTABLES: readonly IdColumnaCompras[] = COLUMNAS_GRILLA.filter((id) => !FIJAS.has(id));

const CLAVE = "contapp.compras.columnas";
/** Las que no se ven hasta que el usuario las marque (P-6). */
export const OCULTAS_INICIALES: readonly IdColumnaCompras[] = ["tipoCambio", "glosa", "origen"];

/** Solo tiene valor si el navegador no dejó guardar: la preferencia vale entonces mientras dure la página. */
let enMemoria: string[] | null = null;

/** Solo ids de columnas que se pueden ocultar, sin repetir: los desconocidos y los fijos se ignoran. */
function validas(ids: readonly unknown[]): string[] {
  const ocultables: ReadonlySet<unknown> = new Set(COLUMNAS_OCULTABLES);
  return [...new Set(ids.filter((id): id is string => ocultables.has(id)))];
}

/** Columnas ocultas; con JSON roto, otra versión o sin almacenamiento, los valores iniciales. */
export function leerColumnasOcultas(): string[] {
  if (enMemoria) return [...enMemoria];
  try {
    const guardado: unknown = JSON.parse(window.localStorage.getItem(CLAVE) ?? "null");
    if (typeof guardado === "object" && guardado !== null) {
      const { v, ocultas } = guardado as { v?: unknown; ocultas?: unknown };
      if (v === 1 && Array.isArray(ocultas)) return validas(ocultas);
    }
  } catch {
    // Almacenamiento bloqueado o JSON roto: valen las iniciales.
  }
  return [...OCULTAS_INICIALES];
}

export function guardarColumnasOcultas(ocultas: readonly string[]): void {
  const limpias = validas(ocultas);
  try {
    window.localStorage.setItem(CLAVE, JSON.stringify({ v: 1, ocultas: limpias }));
    enMemoria = null;
  } catch {
    enMemoria = limpias;
  }
}
