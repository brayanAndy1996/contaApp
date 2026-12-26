import { COLUMNAS_MONTO_COMPRA } from "@contapp/shared";
import { MENSAJES_COMPRAS as M } from "./compras";

// Columnas de la grilla de compras (spec 058a, R-1 y R-3; P-6): cuáles hay, cuáles son fijas y cuáles oculta el
// usuario. La preferencia es por navegador: `localStorage["contapp.compras.columnas"] = {"v":1,"ocultas":[…]}`.

/**
 * Columnas fijas (015 P-8). Es la única definición: lo que no está aquí se puede ocultar. Las columnas fijas entre
 * 1024 y 1440 px esperan una decisión del usuario; se cambian aquí.
 */
export const COLUMNAS_FIJAS = {
  inicio: ["seleccionar", "tipo", "comprobante", "proveedor"],
  fin: ["total", "lupa", "acciones"],
} as const satisfies Record<"inicio" | "fin", readonly string[]>;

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

const FIJAS: ReadonlySet<string> = new Set([...COLUMNAS_FIJAS.inicio, ...COLUMNAS_FIJAS.fin]);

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
