import { z } from "zod";
import { MONEDAS_COMPRA, montoDecimalSchema, tipoCambioSchema } from "../compras/esquemas.js";
import { CAMPOS_XML_AJENO } from "./errores.js";
import { avisoMonedaSchema, itemsXmlSchema } from "./detalle.js";
import { origenDocumentoXmlSchema } from "./origen-documento.js";

// Spec 034 (D-2, D-5). `DetalleVentaDto`: lo que devuelve `GET .../ventas/:ventaId/detalle`. Los montos viajan como cadenas
// decimales. El emisor es siempre el cliente; la contraparte es el receptor (o «Consumidor final» si su documento es `-`).

/**
 * Filas de la comparación de ventas (D-2): las 7 claves de compras más exportación e IVAP (060a R-8), que van con `sinComparar`
 * porque el lector de XML no las totaliza. `bi` e `igv` incluyen su descuento.
 */
export const COLUMNAS_COMPARACION_VENTA = [
  "bi",
  "igv",
  "exportacion",
  "noGravado",
  "isc",
  "baseIvap",
  "ivap",
  "icbper",
  "otrosTributos",
  "total",
] as const;
export type ColumnaComparacionVenta = (typeof COLUMNAS_COMPARACION_VENTA)[number];

export const ORIGENES_VENTA = ["sire", "manual"] as const;

export const cabeceraVentaSchema = z.object({
  /** RUC del cliente (emisor). */
  ruc: z.string().min(1).max(15),
  contraparte: z.object({
    docTipo: z.string().max(2),
    docNumero: z.string().max(20),
    razonSocial: z.string().max(200).nullable(),
    consumidorFinal: z.boolean(),
  }),
  tipo: z.string().regex(/^[0-9]{2}$/),
  serie: z.string().min(1).max(10),
  numero: z.string().min(1).max(20),
  fecha: z.iso.date(),
  moneda: z.enum(MONEDAS_COMPRA),
  tipoCambio: tipoCambioSchema.nullable(),
  origen: z.enum(ORIGENES_VENTA),
  origenSerie: z.enum(["E", "F"]).nullable(),
  /** Marca «No cuadra» (013 D26). */
  noCuadra: z.boolean(),
  /** Marca «Excluida» (012b). */
  excluida: z.boolean(),
  /** 059b: algún monto vigente difiere del original. Un servidor anterior no lo envía → false. */
  corregida: z.boolean().default(false),
});
export type CabeceraVenta = z.infer<typeof cabeceraVentaSchema>;

export const comparacionVentaFilaSchema = z.object({
  columna: z.enum(COLUMNAS_COMPARACION_VENTA),
  sire: montoDecimalSchema,
  /** `null` cuando el comprobante no tiene XML. */
  xml: montoDecimalSchema.nullable(),
  /** Spec 072 (R-11): los dólares del XML si `xml` se convirtió a soles con el TC de la fila; si no, no viene. */
  xmlOriginal: montoDecimalSchema.optional(),
  difiere: z.boolean(),
  /** 060a: solo en las filas que no se comparan (`xml` null y `difiere` false). */
  sinComparar: z.boolean().optional(),
});
export type ComparacionVentaFila = z.infer<typeof comparacionVentaFilaSchema>;

export const xmlVentaSchema = z.discriminatedUnion("estado", [
  z.object({
    estado: z.literal("disponible"),
    origen: origenDocumentoXmlSchema,
    subidoPor: z.uuid().optional(),
    subidoEn: z.iso.datetime().optional(),
    avisoMoneda: avisoMonedaSchema.optional(),
  }),
  z.object({ estado: z.literal("sin_xml") }),
  /** Tipo fuera de 01/03/07/08: no admite XML. */
  z.object({ estado: z.literal("no_aplica") }),
]);
export type XmlVenta = z.infer<typeof xmlVentaSchema>;

/** 060a: montos del SIRE que solo se muestran (no suman ni se comparan). `null` = sin dato, nunca 0.00 inventado. */
export const informativosVentaSchema = z.object({
  valorFob: montoDecimalSchema.nullable(),
  opGratuitas: montoDecimalSchema.nullable(),
});
export type InformativosVenta = z.infer<typeof informativosVentaSchema>;

export const detalleVentaSchema = z.object({
  cabecera: cabeceraVentaSchema,
  items: itemsXmlSchema,
  comparacion: z.array(comparacionVentaFilaSchema),
  /** Un servidor anterior no lo envía → sin dato. */
  informativos: informativosVentaSchema.default(() => ({ valorFob: null, opGratuitas: null })),
  xml: xmlVentaSchema,
  /** Spec 072: `false` si los montos están en soles y el XML en dólares no se pudo convertir; entonces ninguna fila «difiere». */
  comparable: z.boolean().default(true),
});
export type DetalleVentaDto = z.infer<typeof detalleVentaSchema>;

/** 422 al subir un XML que no es de esta venta: solo los nombres de los campos (D-3). */
export const errorXmlAjenoVentaSchema = z.object({
  codigo: z.literal("xml_ajeno"),
  campos: z
    .array(z.enum(CAMPOS_XML_AJENO))
    .min(1)
    .refine((c) => new Set(c).size === c.length, { message: "campos sin repetir" }),
});
export type ErrorXmlAjenoVenta = z.infer<typeof errorXmlAjenoVentaSchema>;
