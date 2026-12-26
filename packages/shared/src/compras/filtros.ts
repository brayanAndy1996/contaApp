import { z } from "zod";
import { COLUMNAS_MONTO_COMPRA, reglaCompraSchema, sinControles } from "./esquemas.js";

// Spec 014 (D-13). Query string de GET …/compras: todo llega como texto y aquí se convierte. Los booleanos
// no usan `coerce`: "false" no puede dar true.

export const VISTAS_COMPRAS = ["con_igv", "sin_igv", "excluidas"] as const;
export type VistaCompras = (typeof VISTAS_COMPRAS)[number];

/** Spec 072: filtro por el estado de los montos. `en_soles` no es un filtro. */
export const FILTROS_MONTOS_COMPRA = ["por_confirmar", "por_revisar"] as const;
export type FiltroMontosCompra = (typeof FILTROS_MONTOS_COMPRA)[number];

/** Spec 058a (R-3): columnas por las que se ordena el listado. Lista cerrada: el servidor tiene una sentencia por cada una. */
export const ORDENES_COMPRAS = [
  "tipo",
  "comprobante",
  "proveedor",
  "fecha",
  "vencimiento",
  "tipoCambio",
  "glosa",
  "estado",
  "origen",
  "moneda",
  "destino",
  "alertas",
  ...COLUMNAS_MONTO_COMPRA,
  "total",
] as const;
export type OrdenCompras = (typeof ORDENES_COMPRAS)[number];

export const SENTIDOS_ORDEN = ["asc", "desc"] as const;
export type SentidoOrden = (typeof SENTIDOS_ORDEN)[number];

export const LIMITE_MAX_LISTADO = 5000;
export const CURSOR_MAX = 1024;
export const BUSQUEDA_MAX = 100;

const limiteSchema = z
  .union([z.number(), z.string().regex(/^[0-9]{1,5}$/).transform((s) => Number(s))])
  .pipe(z.number().int().min(1).max(LIMITE_MAX_LISTADO));

const booleanoSchema = z.union([z.boolean(), z.enum(["true", "false"]).transform((s) => s === "true")]);

export const listarComprasSchema = z.object({
  /** Opaco: el esquema no lo interpreta; decodificarlo y rechazar uno mal formado es del servicio. */
  cursor: z.string().min(1).max(CURSOR_MAX).optional(),
  limite: limiteSchema.optional(),
  vista: z.enum(VISTAS_COMPRAS).optional(),
  alertas: booleanoSchema.optional(),
  proveedorNuevo: booleanoSchema.optional(),
  /** Spec 021: solo las filas cuya versión vigente viene del historial. */
  segunHistorial: booleanoSchema.optional(),
  /** Spec 025: solo las filas con un hallazgo de esa regla (la grilla filtra por `R-STD`). */
  regla: reglaCompraSchema.optional(),
  /** Spec 072: solo las filas con los montos por confirmar o por revisar. */
  montos: z.enum(FILTROS_MONTOS_COMPRA).optional(),
  /**
   * Prefijo de RUC, fragmento de razón social o serie-número. Los comodines los escapa el repositorio. No se guarda: admite U+2028 y U+2029
   * para encontrar una razón social antigua que los tenga (H-058-3).
   */
  q: z.string().max(BUSQUEDA_MAX).refine(sinControles).optional(),
  /** Spec 058a (R-3): sin ellos, el orden de siempre (fecha, serie, número). */
  orden: z.enum(ORDENES_COMPRAS).default("fecha"),
  sentido: z.enum(SENTIDOS_ORDEN).default("asc"),
});
export type ListarCompras = z.infer<typeof listarComprasSchema>;

/** Spec 058a (R-2): `GET …/compras/totales` suma todo lo filtrado; la paginación y el orden no cambian la suma. */
export const totalesComprasQuerySchema = listarComprasSchema.omit({ cursor: true, limite: true, orden: true, sentido: true });
export type TotalesComprasQuery = z.infer<typeof totalesComprasQuerySchema>;
