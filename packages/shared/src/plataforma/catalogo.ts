import { z } from "zod";

/** Señales que el estudio ve sobre un RUC del catálogo (spec 033 D-4). */
export const SENALES_CATALOGO = ["DG", "DGNG", "DNG", "R-ISC", "R-ICB"] as const;
export type SenalCatalogo = (typeof SENALES_CATALOGO)[number];

/** k-anonimidad (D-4): nunca se devuelve una celda con menos de 3 estudios. */
export const UMBRAL_K_CATALOGO = 3;
export const RAZON_SOCIAL_CATALOGO_MAX = 200;
export const NOTA_CATALOGO_MAX = 500;
export const BUSQUEDA_CATALOGO_MAX = 200;
const ENTERO_MAX = 2_147_483_647;

/** Solo RUC 20 (persona jurídica); el RUC 10 no entra al catálogo (D-3). */
export const rucCatalogoSchema = z.string().regex(/^20\d{9}$/);

/**
 * Controles (Cc), formato (Cf: guion suave, ancho cero, bidi U+202A–202E y U+2066–2069, BOM, etiquetas) y separadores de línea y
 * párrafo (Zl U+2028, Zp U+2029); el mismo criterio que 0025 y que `auth.catalogo_crear/editar` (0092, H-3 y H-4). Tildes, ñ y
 * emojis de un solo carácter valen.
 */
const INVISIBLES_PROHIBIDOS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const textoVisible = (s: string): boolean => !INVISIBLES_PROHIBIDOS.test(s);

const razonSocialSchema = z.string().max(RAZON_SOCIAL_CATALOGO_MAX).refine(textoVisible);
const notaSchema = z.string().max(NOTA_CATALOGO_MAX).refine(textoVisible);
const versionSchema = z.number().int().min(1).max(ENTERO_MAX);

/** POST: alta de un proveedor global. */
export const crearProveedorGlobalSchema = z
  .object({
    ruc: rucCatalogoSchema,
    razonSocial: razonSocialSchema.nullable().optional(),
    emisorIsc: z.boolean(),
    emisorIcbper: z.boolean(),
    nota: notaSchema.nullable().optional(),
  })
  .strict();
export type CrearProveedorGlobal = z.infer<typeof crearProveedorGlobalSchema>;

/** PUT :ruc (el RUC va en la ruta): edición con control de versión (409 si no coincide). */
export const editarProveedorGlobalSchema = z
  .object({
    razonSocial: razonSocialSchema.nullable(),
    emisorIsc: z.boolean(),
    emisorIcbper: z.boolean(),
    nota: notaSchema.nullable(),
    activa: z.boolean(),
    version: versionSchema,
  })
  .strict();
export type EditarProveedorGlobal = z.infer<typeof editarProveedorGlobalSchema>;

/** GET ?busqueda= */
export const busquedaCatalogoSchema = z.object({ busqueda: z.string().max(BUSQUEDA_CATALOGO_MAX).optional() }).strict();
export type BusquedaCatalogo = z.infer<typeof busquedaCatalogoSchema>;

export const proveedorGlobalDtoSchema = z
  .object({
    ruc: rucCatalogoSchema,
    razonSocial: z.string().nullable(),
    emisorIsc: z.boolean(),
    emisorIcbper: z.boolean(),
    nota: z.string().nullable(),
    activa: z.boolean(),
    version: versionSchema,
  })
  .strict();
export type ProveedorGlobalDto = z.infer<typeof proveedorGlobalDtoSchema>;

export const ACCIONES_HISTORIAL_CATALOGO = ["creado", "editado", "activado", "desactivado"] as const;
export const historialCatalogoDtoSchema = z
  .object({
    ruc: rucCatalogoSchema,
    accion: z.enum(ACCIONES_HISTORIAL_CATALOGO),
    antes: z.record(z.string(), z.unknown()).nullable(),
    despues: z.record(z.string(), z.unknown()).nullable(),
    usuarioId: z.string().uuid(),
    ocurridaEn: z.string(),
  })
  .strict();
export type HistorialCatalogoDto = z.infer<typeof historialCatalogoDtoSchema>;

export const senalCatalogoDtoSchema = z
  .object({
    ruc: rucCatalogoSchema,
    senal: z.enum(SENALES_CATALOGO),
    n: z.number().int().min(UMBRAL_K_CATALOGO),
  })
  .strict();
export type SenalCatalogoDto = z.infer<typeof senalCatalogoDtoSchema>;
