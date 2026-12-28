import { z } from "zod";
import { autorSchema } from "../autor.js";
import { versionBaseSchema } from "../compras/esquemas.js";
import { montosVentaSchema } from "./exclusion.js";

// Spec 059b (R-7 a R-9). Corregir los montos de una venta, ponerla en 0.00, volver al original e historial. Los cuerpos son estrictos.

/** Los doce componentes, todos obligatorios (060a R-6: si falta uno se rechaza, nunca 0.00); el total no se edita: es su suma. */
const componentesVentaSchema = z.strictObject(montosVentaSchema.omit({ total: true }).shape);

/** `POST …/ventas/:id/corregir/vista`: no escribe, así que no lleva `versionBase`. */
export const vistaCorregirVentaSchema = z.strictObject({ montos: componentesVentaSchema });
export type VistaCorregirVenta = z.infer<typeof vistaCorregirVentaSchema>;

/** `POST …/ventas/:id/corregir`. `versionBase` es la versión que vio quien corrige. */
export const corregirVentaSchema = z.strictObject({ versionBase: versionBaseSchema, montos: componentesVentaSchema });
export type CorregirVenta = z.infer<typeof corregirVentaSchema>;

/** `POST …/ventas/:id/cero`. */
export const ponerVentaEnCeroSchema = z.strictObject({ versionBase: versionBaseSchema });
export type PonerVentaEnCero = z.infer<typeof ponerVentaEnCeroSchema>;

/** `POST …/ventas/:id/original`. */
export const volverVentaAlOriginalSchema = z.strictObject({ versionBase: versionBaseSchema });
export type VolverVentaAlOriginal = z.infer<typeof volverVentaAlOriginalSchema>;

/** Avisan sin impedir guardar. */
export const AVISOS_CORRECCION_VENTA = ["nota_en_positivo", "venta_en_negativo", "ivap_no_cuadra", "descuento_sin_igv"] as const;

/** `bloqueos`: los errores de la venta corregida que impedirían generar el archivo; tampoco impiden guardar. */
export const vistaCorregirVentaRespuestaSchema = z.object({
  antes: montosVentaSchema,
  despues: montosVentaSchema,
  bloqueos: z.array(z.object({ codigo: z.string(), campo: z.string().nullable(), explicacion: z.string() })),
  avisos: z.array(z.enum(AVISOS_CORRECCION_VENTA)),
});
export type VistaCorregirVentaRespuesta = z.infer<typeof vistaCorregirVentaRespuestaSchema>;

export const ACCIONES_VERSION_VENTA = ["corregir", "cero", "original"] as const;
export type AccionVersionVenta = (typeof ACCIONES_VERSION_VENTA)[number];

/** La 1 es la venta guardada, con acción «original»; su `autor` es null si vino del SIRE. */
export const versionVentaSchema = z.object({
  n: versionBaseSchema,
  accion: z.enum(ACCIONES_VERSION_VENTA),
  montos: montosVentaSchema,
  autor: autorSchema.nullable(),
  en: z.iso.datetime(),
});
export type VersionVenta = z.infer<typeof versionVentaSchema>;

/** `GET …/ventas/:id/versiones`; `version` es la vigente. */
export const versionesVentaSchema = z.object({ version: versionBaseSchema, versiones: z.array(versionVentaSchema) });
export type VersionesVenta = z.infer<typeof versionesVentaSchema>;
