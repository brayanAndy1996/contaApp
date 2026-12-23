import { z } from "zod";
import { autorSchema } from "../autor.js";
import { avisosMonedaMontosSchema, resumenArchivoSchema } from "../archivos/respuestas.js";
import { MAX_ERRORES_ENVIO, MAX_MENSAJE_ERROR_ENVIO, estadoEnvioSchema, operacionEnvioSchema } from "./esquemas.js";

// Spec 032 (plan, Contratos: HTTP; R-5, R-8, D-4). DTO de respuesta del envío a SUNAT. `z.object` descarta cualquier clave desconocida:
// ninguna vista lleva ruta del storage, SHA-256 completo, token, clave SOL, cabeceras ni cuerpo de SUNAT. Los montos nunca son `number`.

const fechaIso = z.iso.datetime({ offset: true });
const entero = z.number().int().min(0);
const libroSchema = z.enum(["compras", "ventas"]);
const periodoSchema = z.string().regex(/^[0-9]{4}(0[1-9]|1[0-2])$/);

/** Lo que ve el usuario antes de confirmar (R-5). `sha256Abreviado` nunca es el SHA-256 completo. */
export const resumenEnvioSchema = z.object({
  ruc: z.string().regex(/^[0-9]{11}$/),
  razonSocial: z.string(),
  periodo: periodoSchema,
  libro: libroSchema,
  operacion: operacionEnvioSchema,
  version: z.number().int().min(1),
  nombreArchivo: z.string().min(1),
  filas: entero,
  resumen: resumenArchivoSchema,
  sha256Abreviado: z.string().regex(/^[0-9a-f]{8,16}$/),
  /** Spec 072: avisos de moneda del archivo que se va a enviar. */
  avisosMoneda: avisosMonedaMontosSchema.optional(),
});
export type ResumenEnvioDto = z.infer<typeof resumenEnvioSchema>;

/** `POST …/envios/preparar` (200). */
export const prepararEnvioRespuestaSchema = z.object({ confirmacionId: z.uuid(), expiraEn: fechaIso, resumen: resumenEnvioSchema });
export type PrepararEnvioRespuestaDto = z.infer<typeof prepararEnvioRespuestaSchema>;

/** `POST …/envios/confirmar` y `…/verificar` (202). */
export const confirmarEnvioRespuestaSchema = z.object({ envioId: z.uuid(), jobId: z.uuid() });
export type ConfirmarEnvioRespuestaDto = z.infer<typeof confirmarEnvioRespuestaSchema>;

/** Un error de SUNAT, sanitizado (R-8). */
export const errorSunatEnvioSchema = z.object({
  cod: z.string().min(1).max(20),
  mensaje: z.string().max(MAX_MENSAJE_ERROR_ENVIO),
  linea: z.number().int().min(1).nullable(),
});
export type ErrorSunatEnvioDto = z.infer<typeof errorSunatEnvioSchema>;

/** `GET …/envios` (un elemento). `sinCoincidenciaEn` ≠ null: la verificación de un `incierto` no halló coincidencia y se puede «Reenviar» (D-4). */
export const envioVistaSchema = z.object({
  id: z.uuid(),
  libro: libroSchema,
  periodo: periodoSchema,
  operacion: operacionEnvioSchema,
  estado: estadoEnvioSchema,
  numTicket: z.string().nullable(),
  /** Último código de SUNAT: 01/02/05 mientras está en proceso; al terminar, el final (04/06, 03 o el desconocido; T21b, D-32). */
  codEstadoSunat: z.string().nullable(),
  nombreArchivo: z.string().nullable(),
  version: z.number().int().min(1).nullable(),
  creadoPor: z.uuid(),
  autor: autorSchema,
  creadoEn: fechaIso,
  actualizadoEn: fechaIso,
  proximaConsulta: fechaIso.nullable(),
  sinCoincidenciaEn: fechaIso.nullable(),
  avisosMoneda: avisosMonedaMontosSchema.optional(),
});
export type EnvioVistaDto = z.infer<typeof envioVistaSchema>;

/** `GET …/envios/:envioId`. */
export const envioDetalleSchema = envioVistaSchema.extend({
  errores: z.array(errorSunatEnvioSchema).max(MAX_ERRORES_ENVIO),
  erroresOmitidos: entero,
  hayReporte: z.boolean(),
});
export type EnvioDetalleDto = z.infer<typeof envioDetalleSchema>;

/** D-11: `GET /acceso/escritura-sire` (bandera de escritura del estudio activo). Estricto: no viaja nada más. */
export const escrituraSireVistaSchema = z.object({ habilitada: z.boolean() }).strict();
export type EscrituraSireVistaDto = z.infer<typeof escrituraSireVistaSchema>;
