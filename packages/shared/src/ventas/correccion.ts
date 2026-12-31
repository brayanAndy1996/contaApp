import { z } from "zod";
import { autorSchema } from "../autor.js";
import { MONEDAS } from "../clientes/esquemas.js";
import { versionBaseSchema, vistaSolesSchema } from "../compras/esquemas.js";
import { DECISIONES_MONEDA_MONTOS } from "../compras/masivas.js";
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

/** Spec 072: `POST …/ventas/vista-soles`. Montos en dólares que se quieren ver en soles; no escribe nada y el total no viaja. */
export const vistaSolesVentaSchema = vistaSolesSchema.extend({ montos: montosVentaSchema.omit({ total: true }).partial() });
export type VistaSolesVenta = z.infer<typeof vistaSolesVentaSchema>;

export const vistaSolesVentaRespuestaSchema = z.object({ montos: montosVentaSchema });
export type VistaSolesVentaRespuesta = z.infer<typeof vistaSolesVentaRespuestaSchema>;

/** Spec 072: `POST …/ventas/:id/moneda-montos`, «Convertir a soles» o «Ya están en soles». El tipo de cambio es el de la venta. */
export const monedaMontosVentaSchema = z.strictObject({ versionBase: versionBaseSchema, decision: z.enum(DECISIONES_MONEDA_MONTOS) });
export type MonedaMontosVenta = z.infer<typeof monedaMontosVentaSchema>;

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

export const ACCIONES_VERSION_VENTA = ["corregir", "cero", "original", "convertir", "confirmar"] as const;
export type AccionVersionVenta = (typeof ACCIONES_VERSION_VENTA)[number];

/** La 1 es la venta guardada, con acción «original»; su `autor` es null si vino del SIRE. */
export const versionVentaSchema = z.object({
  n: versionBaseSchema,
  accion: z.enum(ACCIONES_VERSION_VENTA),
  montos: montosVentaSchema,
  /** Spec 072: moneda en que están los montos de esta versión; un servidor anterior no la envía → `PEN`. */
  monedaMontos: z.enum(MONEDAS).default("PEN"),
  autor: autorSchema.nullable(),
  en: z.iso.datetime(),
});
export type VersionVenta = z.infer<typeof versionVentaSchema>;

/** `GET …/ventas/:id/versiones`; `version` es la vigente. */
export const versionesVentaSchema = z.object({ version: versionBaseSchema, versiones: z.array(versionVentaSchema) });
export type VersionesVenta = z.infer<typeof versionesVentaSchema>;
