import { z } from "zod";
import { conAlgoVisible, estadoPeriodoRespuestaSchema, montoDecimalSchema, motivoExclusionSchema } from "../compras/esquemas.js";

// Spec 012b (D12) y 059a (R-1, R-2). Excluir y restaurar cualquier venta del SIRE; `exclusion` en `VentaDto`; resumen con estado.

/** `POST …/ventas/:id/excluir`. Estricto; el motivo sigue la misma regla que el de compras (`motivoExclusionSchema`). */
export const excluirVentaSchema = z.strictObject({ motivo: motivoExclusionSchema });
export type ExcluirVentaInput = z.infer<typeof excluirVentaSchema>;

/** Cómo se lee un motivo guardado: uno anterior a la 059a puede no tener nada visible. El registro no se reescribe. */
export const motivoLegible = (motivo: string): string => (conAlgoVisible(motivo) ? motivo : "Sin motivo registrado");

/** `POST …/ventas/:id/restaurar`: cuerpo vacío y estricto. */
export const restaurarVentaSchema = z.strictObject({});

const exclusionVigenteSchema = z.object({ motivo: z.string(), por: z.uuid(), en: z.iso.datetime() });
export type ExclusionVenta = z.infer<typeof exclusionVigenteSchema>;
/** Lo que lleva `VentaDto.exclusion`: la exclusión vigente o null. */
export const exclusionVentaSchema = exclusionVigenteSchema.nullable();

/** Spec 072: `usd_por_confirmar` avisa que hay ventas en dólares agregadas cuyos montos faltan confirmar. */
export const AVISOS_RESUMEN_VENTAS = ["usd_sin_tipo_cambio", "usd_por_confirmar"] as const;
export type AvisoResumenVentas = (typeof AVISOS_RESUMEN_VENTAS)[number];

/** 060a: componentes que un periodo puede no usar; la grilla y el resumen los muestran solo si están en `columnasEnUso`. */
export const COLUMNAS_VENTA_OPCIONALES = ["exportacion", "descuentoBase", "descuentoIgv", "baseIvap", "ivap"] as const;
export type ColumnaVentaOpcional = (typeof COLUMNAS_VENTA_OPCIONALES)[number];

/** Los doce componentes y el total, todos cadenas decimales. */
export const montosVentaSchema = z.object({
  baseGravada: montoDecimalSchema,
  igv: montoDecimalSchema,
  exonerada: montoDecimalSchema,
  inafecta: montoDecimalSchema,
  isc: montoDecimalSchema,
  icbper: montoDecimalSchema,
  otros: montoDecimalSchema,
  exportacion: montoDecimalSchema,
  descuentoBase: montoDecimalSchema,
  descuentoIgv: montoDecimalSchema,
  baseIvap: montoDecimalSchema,
  ivap: montoDecimalSchema,
  total: montoDecimalSchema,
});
const cantidad = z.number().int().min(0);

/**
 * `GET …/ventas/resumen`: la forma de `ResumenVentasDto` (013) más `excluidas` (cantidad; no suman) y el bloque de estado de
 * revisar y reabrir (`estadoPeriodoRespuestaSchema`, spec 017 P-1): `estado`, `por`, `autor` y `en`.
 */
export const resumenVentasSchema = z.object({
  porTipo: z.array(montosVentaSchema.extend({ tipo: z.string(), cantidad })),
  total: montosVentaSchema.extend({ cantidad }),
  sinConvertir: z.array(z.object({ clave: z.string(), moneda: z.string() })),
  avisos: z.array(z.enum(AVISOS_RESUMEN_VENTAS)),
  ...estadoPeriodoRespuestaSchema.shape,
  excluidas: cantidad,
  /** Spec 072: ventas en dólares por confirmar; un servidor anterior no lo envía → 0. */
  porConfirmar: cantidad.default(0),
  /** 060a: columnas con algún monto distinto de 0.00 en el periodo entero, excluidas incluidas. */
  columnasEnUso: z.array(z.enum(COLUMNAS_VENTA_OPCIONALES)),
});
export type ResumenVentasVista = z.infer<typeof resumenVentasSchema>;
