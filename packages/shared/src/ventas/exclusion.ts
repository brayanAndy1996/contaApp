import { z } from "zod";
import { estadoPeriodoRespuestaSchema, MOTIVO_EXCLUSION_MAX, montoDecimalSchema, textoDeUnaLinea } from "../compras/esquemas.js";

// Spec 012b (D12, P-8). Excluir y restaurar ventas del SIRE con error de fila; `exclusion` en `VentaDto`; resumen con estado.

/** `POST …/ventas/:id/excluir`. Estricto; el motivo se recorta y queda de 1 a 200 caracteres en una sola línea. */
export const excluirVentaSchema = z.strictObject({
  motivo: z.string().trim().min(1).max(MOTIVO_EXCLUSION_MAX).refine(textoDeUnaLinea),
});
export type ExcluirVentaInput = z.infer<typeof excluirVentaSchema>;

/** `POST …/ventas/:id/restaurar`: cuerpo vacío y estricto. */
export const restaurarVentaSchema = z.strictObject({});

const exclusionVigenteSchema = z.object({ motivo: z.string(), por: z.uuid(), en: z.iso.datetime() });
export type ExclusionVenta = z.infer<typeof exclusionVigenteSchema>;
/** Lo que lleva `VentaDto.exclusion`: la exclusión vigente o null. */
export const exclusionVentaSchema = exclusionVigenteSchema.nullable();

/** Spec 072: `usd_sin_comprobar` avisa que hay ventas en dólares cuyos montos no se sabe si ya vienen en soles. */
export const AVISOS_RESUMEN_VENTAS = ["usd_sin_tipo_cambio", "usd_sin_comprobar"] as const;
export type AvisoResumenVentas = (typeof AVISOS_RESUMEN_VENTAS)[number];

const montosResumenSchema = z.object({
  baseGravada: montoDecimalSchema,
  igv: montoDecimalSchema,
  exonerada: montoDecimalSchema,
  inafecta: montoDecimalSchema,
  isc: montoDecimalSchema,
  icbper: montoDecimalSchema,
  otros: montoDecimalSchema,
  total: montoDecimalSchema,
});
const cantidad = z.number().int().min(0);

/**
 * `GET …/ventas/resumen`: la forma de `ResumenVentasDto` (013) más `excluidas` (cantidad; no suman) y el bloque de estado de
 * revisar y reabrir (`estadoPeriodoRespuestaSchema`, spec 017 P-1): `estado`, `por`, `autor` y `en`.
 */
export const resumenVentasSchema = z.object({
  porTipo: z.array(montosResumenSchema.extend({ tipo: z.string(), cantidad })),
  total: montosResumenSchema.extend({ cantidad }),
  sinConvertir: z.array(z.object({ clave: z.string(), moneda: z.string() })),
  avisos: z.array(z.enum(AVISOS_RESUMEN_VENTAS)),
  ...estadoPeriodoRespuestaSchema.shape,
  excluidas: cantidad,
});
export type ResumenVentasVista = z.infer<typeof resumenVentasSchema>;
