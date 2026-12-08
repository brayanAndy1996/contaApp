import { z } from "zod";
import { sha256HexSchema } from "../archivos/esquemas.js";

// Spec 032 (plan, Contratos: HTTP; R-1, R-5, R-8, P-7, P-11). Operaciones, estados, cuerpos de petición y códigos de error del envío a SUNAT.
// El cliente, el periodo y el libro salen de la ruta; el estudio, del token: los cuerpos son estrictos y no llevan ni un estudio, ni un RUC,
// ni un permiso, ni un secreto.

export const OPERACIONES_ENVIO = ["reemplazar", "aceptar", "preliminar"] as const;
export type OperacionEnvio = (typeof OPERACIONES_ENVIO)[number];
export const operacionEnvioSchema = z.enum(OPERACIONES_ENVIO);

/** P-11: ocupan el único parcial «un no final por (cliente, periodo, libro)» (R-2) y activan R-7. */
export const ESTADOS_ENVIO_NO_FINALES = ["pendiente", "subiendo", "en_proceso", "incierto", "sin_respuesta", "estado_desconocido"] as const;
/** P-11: el envío terminó (con o sin éxito); ya no bloquea reabrir ni generar. */
export const ESTADOS_ENVIO_FINALES = ["con_errores", "sin_errores", "rechazado", "cancelado", "requiere_no_domiciliados"] as const;
export const ESTADOS_ENVIO = [...ESTADOS_ENVIO_NO_FINALES, ...ESTADOS_ENVIO_FINALES] as const;
export type EstadoEnvio = (typeof ESTADOS_ENVIO)[number];
export type EstadoEnvioNoFinal = (typeof ESTADOS_ENVIO_NO_FINALES)[number];
export type EstadoEnvioFinal = (typeof ESTADOS_ENVIO_FINALES)[number];
export const estadoEnvioSchema = z.enum(ESTADOS_ENVIO);

/** R-8: tope de errores de SUNAT que viajan al cliente y largo máximo de cada mensaje. */
export const MAX_ERRORES_ENVIO = 200;
export const MAX_MENSAJE_ERROR_ENVIO = 500;

/** `POST …/envios/preparar`. */
export const prepararEnvioSchema = z.object({ versionId: z.uuid(), operacion: operacionEnvioSchema }).strict();
export type PrepararEnvio = z.infer<typeof prepararEnvioSchema>;

/** AAAAMM con mes 01-12: lo que el usuario escribe en la doble confirmación (R-5). */
const PERIODO_ESCRITO = /^[0-9]{4}(0[1-9]|1[0-2])$/;

/** `POST …/envios/confirmar`. Que coincida con la ruta y con la confirmación lo decide el servidor. */
export const confirmarEnvioSchema = z
  .object({ confirmacionId: z.uuid(), sha256Zip: sha256HexSchema, periodoEscrito: z.string().regex(PERIODO_ESCRITO) })
  .strict();
export type ConfirmarEnvio = z.infer<typeof confirmarEnvioSchema>;

/** Códigos `{codigo}` de error del envío. `solicitud_invalida` y `permiso_denegado` ya existen en 005/007. */
export const CODIGOS_ERROR_ENVIO = [
  "escritura_apagada",
  "version_no_vigente",
  "formato_no_oficial",
  "envio_en_curso",
  "version_provisional",
  "periodo_no_generado",
  "sha256_distinto",
  "periodo_escrito_distinto",
  "confirmacion_vencida",
  "confirmacion_ajena",
  "confirmacion_usada",
  "estado_no_verificable",
  "hay_cambios_pendientes",
  "sin_ticket_sin_errores",
] as const;
export type CodigoErrorEnvio = (typeof CODIGOS_ERROR_ENVIO)[number];
export const codigoErrorEnvioSchema = z.enum(CODIGOS_ERROR_ENVIO);
export const errorEnvioSchema = z.object({ codigo: codigoErrorEnvioSchema }).strict();
export type ErrorEnvio = z.infer<typeof errorEnvioSchema>;
