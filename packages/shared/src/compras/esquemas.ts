import { z } from "zod";
import { autorSchema } from "../autor.js";
import { datosOficialesCompraEdicionSchema, datosOficialesCompraSchema } from "../datos-oficiales.js";

// Spec 014 (plan, Contratos: HTTP). Cuerpos de las acciones de compras. Los montos viajan siempre como
// cadenas decimales de NUMERIC(14,2): ningún esquema acepta un `number` para dinero. `z.object` descarta
// las claves desconocidas, así que un tenantId, usuarioId, clienteId u origen del cuerpo nunca viaja.

/** Signo opcional, hasta 12 enteros sin ceros a la izquierda y hasta 2 decimales: ±999999999999.99. */
const GRAMATICA_MONTO = /^-?(0|[1-9][0-9]{0,11})(\.[0-9]{1,2})?$/;
/** Hasta 4 enteros y 3 decimales (como TipoCambio de 010); que sea mayor que cero se comprueba aparte. */
const GRAMATICA_TIPO_CAMBIO = /^(0|[1-9][0-9]{0,3})(\.[0-9]{1,3})?$/;
const PERIODO = /^[0-9]{4}(0[1-9]|1[0-2])$/;

export const montoDecimalSchema = z.string().max(16).regex(GRAMATICA_MONTO);
export type MontoDecimal = z.infer<typeof montoDecimalSchema>;

/** AAAAMM con mes 01 a 12. El rechazo de un periodo futuro es del servicio. */
export const periodoComprasSchema = z.string().regex(PERIODO);

/** n de la versión sobre la que el usuario actuó (D-2). */
export const versionBaseSchema = z.number().int().min(1);

export const DESTINOS_COMPRA = ["DG", "DGNG", "DNG"] as const;
export type DestinoCompra = (typeof DESTINOS_COMPRA)[number];
export const destinoCompraSchema = z.enum(DESTINOS_COMPRA);

/** Las 10 columnas de montos de 010, en su orden. El total no se edita: es Σ de ellas. */
export const COLUMNAS_MONTO_COMPRA = [
  "biDg",
  "igvDg",
  "biDgng",
  "igvDgng",
  "biDng",
  "igvDng",
  "noGravado",
  "isc",
  "icbper",
  "otrosTributos",
] as const;
export type ColumnaMontoCompra = (typeof COLUMNAS_MONTO_COMPRA)[number];
export const columnaMontoCompraSchema = z.enum(COLUMNAS_MONTO_COMPRA);

/** Subconjunto de las 10 columnas; una clave que no es columna (total incluido) se descarta. */
export const montosColumnasSchema = z.object({
  biDg: montoDecimalSchema.optional(),
  igvDg: montoDecimalSchema.optional(),
  biDgng: montoDecimalSchema.optional(),
  igvDgng: montoDecimalSchema.optional(),
  biDng: montoDecimalSchema.optional(),
  igvDng: montoDecimalSchema.optional(),
  noGravado: montoDecimalSchema.optional(),
  isc: montoDecimalSchema.optional(),
  icbper: montoDecimalSchema.optional(),
  otrosTributos: montoDecimalSchema.optional(),
});
export type MontosColumnas = z.infer<typeof montosColumnasSchema>;

export const CODIGOS_REGLA = ["R-ISC", "R-ICB", "R-MIX", "R-RED", "R-NEW", "R-GP", "R-STD"] as const;
export type CodigoReglaCompra = (typeof CODIGOS_REGLA)[number];
export const reglaCompraSchema = z.enum(CODIGOS_REGLA);

/**
 * H-014-3: texto sin caracteres de control (categoría Unicode Cc: C0, DEL y C1); PostgreSQL rechaza el NUL en `text` y daba 500. Basta para
 * lo que solo se busca. Lo que se guarda usa `textoDeUnaLinea`.
 */
export const sinControles = (s: string): boolean => !/\p{Cc}/u.test(s);

/**
 * Texto de una línea que se va a guardar (motivo de exclusión, razón social). A diferencia de los comentarios de 013 (un `textarea`), no
 * valen \t, \n ni \r (H-014-3), ni los saltos de línea de Unicode U+2028 y U+2029 (H-058-3): romperían la fila del Excel y del TXT.
 * Tampoco un sustituto UTF-16 suelto, el medio emoji que deja un corte (H-058-1): `jsonb` lo rechaza y daba 500. Un emoji completo sí vale.
 * Solo se comprueba al entrar: leer lo guardado antes no pasa por aquí.
 */
export const textoDeUnaLinea = (s: string): boolean => !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(s);

/**
 * Algo que se vea: ni separadores (\p{Z}), ni invisibles de formato (\p{Cf}), ni lo que Unicode manda no dibujar (\p{DI}: relleno
 * Hangul, selectores de variación, U+034F), ni el braille vacío U+2800 (H-058-2), ni lo que el Excel quita porque XML no lo admite:
 * U+FFFE, U+FFFF y los sustitutos sueltos (\p{Cs}) (H-059-2). `packages/db` usa la misma lista en `TEXTO_GLOSA`, sin los sustitutos,
 * que PostgreSQL no guarda.
 */
export const conAlgoVisible = (s: string): boolean => /[^\p{Cc}\p{Cs}\p{Z}\p{Cf}\p{DI}\u2800\uFFFE\uFFFF]/u.test(s);

export const MOTIVO_EXCLUSION_MAX = 200;
/**
 * Spec 058a (R-4): motivo de exclusión, el mismo para una fila y para un lote. Los controles y los saltos se rechazan ANTES de recortar
 * (un salto de línea al borde no se perdona) y el largo se mide ya recortado.
 */
export const motivoExclusionSchema = z
  .string()
  .refine(textoDeUnaLinea)
  .transform((s) => s.trim())
  .pipe(z.string().min(1).max(MOTIVO_EXCLUSION_MAX).refine(conAlgoVisible));

export const clasificarCompraSchema = z.object({ versionBase: versionBaseSchema, destino: destinoCompraSchema });
export type ClasificarCompra = z.infer<typeof clasificarCompraSchema>;

/**
 * DU-18: editar exige al menos una columna. Las claves que no son columna (total incluido) se descartan al analizar, así que
 * `{ total }` o `{ desconocida }` quedan vacíos y también se rechazan. `calcular` sigue aceptando `{}`: no escribe nada.
 */
const cambiosEdicionSchema = montosColumnasSchema
  // Spec 043: además de las columnas de monto, `datosOficiales` (CAR, vencimiento, DAM, documento modificado) con mezcla por dato.
  .extend({ datosOficiales: datosOficialesCompraEdicionSchema.optional() })
  .refine((c) => Object.values(c).some((v) => v !== undefined), {
    message: "cambios debe traer al menos una columna o un dato para SUNAT",
  });
export const editarCompraSchema = z.object({ versionBase: versionBaseSchema, cambios: cambiosEdicionSchema });
export type EditarCompra = z.infer<typeof editarCompraSchema>;

/** Vista previa (D-16): no lleva versionBase y no escribe nada. */
export const calcularCompraSchema = z.object({ cambios: montosColumnasSchema });
export type CalcularCompra = z.infer<typeof calcularCompraSchema>;

/** Lo que pide el 422 `requiere_dato`: el monto gravado (R-MIX) o el destino (R-NEW). */
export const datoSugerenciaSchema = z.union([
  z.object({ gravado: montoDecimalSchema }),
  z.object({ destino: destinoCompraSchema }),
]);
export type DatoSugerencia = z.infer<typeof datoSugerenciaSchema>;

export const aceptarSugerenciaSchema = z.object({
  versionBase: versionBaseSchema,
  regla: reglaCompraSchema,
  confirmar: z.boolean().optional(),
  dato: datoSugerenciaSchema.optional(),
});
export type AceptarSugerencia = z.infer<typeof aceptarSugerenciaSchema>;

export const excluirCompraSchema = z.object({ versionBase: versionBaseSchema, motivo: motivoExclusionSchema });
export type ExcluirCompra = z.infer<typeof excluirCompraSchema>;

export const restaurarCompraSchema = z.object({ versionBase: versionBaseSchema });
export type RestaurarCompra = z.infer<typeof restaurarCompraSchema>;

/** Solo vale para una compra agregada (409 `no_descartable` si no). */
export const descartarCompraSchema = z.object({ versionBase: versionBaseSchema });
export type DescartarCompra = z.infer<typeof descartarCompraSchema>;

export const MONEDAS_COMPRA = ["PEN", "USD"] as const;
export type MonedaCompra = (typeof MONEDAS_COMPRA)[number];

/** Tipo de cambio como texto (hasta 4 enteros y 3 decimales). Que sea mayor que cero lo comprueba `agregarCompraSchema`. */
export const tipoCambioSchema = z.string().regex(GRAMATICA_TIPO_CAMBIO);
const tipoCambioPositivo = (s: string): boolean => /[1-9]/.test(s);

/** Identidad de un comprobante (tipo, serie, número): gramática de la compra agregada a mano. */
export const identidadCompraSchema = z.object({
  tipo: z.string().regex(/^[0-9]{2}$/),
  serie: z.string().regex(/^[0-9A-Z]{1,4}$/),
  numero: z.string().regex(/^[0-9]{1,8}$/),
});

/** Proveedor de una compra agregada. La razón social es texto no confiable de una línea. */
export const proveedorCompraSchema = z.object({
  tipo: z.string().regex(/^[0-9A-Z]$/),
  numero: z.string().regex(/^[0-9A-Za-z]{1,15}$/),
  razonSocial: z.string().min(1).max(100).refine(textoDeUnaLinea),
});

/**
 * Agregar una compra a mano (D-7). La razón social es texto no confiable: se guarda tal cual y quien la
 * muestra la escapa. El total no se envía (es Σ de `montos`). USD exige tipo de cambio y PEN lo prohíbe.
 */
export const agregarCompraSchema = identidadCompraSchema
  .extend({
    proveedor: proveedorCompraSchema,
    fecha: z.iso.date(),
    moneda: z.enum(MONEDAS_COMPRA),
    tipoCambio: tipoCambioSchema.optional(),
    montos: montosColumnasSchema,
    /** Spec 043: datos para SUNAT de la versión 1 (CAR, vencimiento, DAM, documento modificado). */
    datosOficiales: datosOficialesCompraSchema.optional(),
  })
  .superRefine((v, ctx) => {
    if (v.moneda === "PEN") {
      if (v.tipoCambio !== undefined) ctx.addIssue({ code: "custom", path: ["tipoCambio"], message: "tipoCambio no va en PEN" });
      return;
    }
    if (v.tipoCambio === undefined) {
      ctx.addIssue({ code: "custom", path: ["tipoCambio"], message: "tipoCambio es obligatorio en USD" });
    } else if (!tipoCambioPositivo(v.tipoCambio)) {
      ctx.addIssue({ code: "custom", path: ["tipoCambio"], message: "tipoCambio debe ser mayor que cero" });
    }
  });
export type AgregarCompra = z.infer<typeof agregarCompraSchema>;

/** Spec 072: `POST …/compras/vista-soles`. Montos en dólares que se quieren ver en soles; no escribe nada. */
export const vistaSolesSchema = z.object({
  moneda: z.literal("USD"),
  tipoCambio: tipoCambioSchema.refine(tipoCambioPositivo, { message: "tipoCambio debe ser mayor que cero" }),
  montos: montosColumnasSchema,
});
export type VistaSoles = z.infer<typeof vistaSolesSchema>;

/** Spec 058b (R-7): recalcular los soles con el TC nuevo, o dejar los montos como están porque ya son los soles correctos. */
export const ELECCIONES_SOLES = ["convertir", "mantener"] as const;
export type EleccionSolesCompra = (typeof ELECCIONES_SOLES)[number];

/**
 * Spec 058b: `POST …/corregir/vista`, sin escribir. Aquí solo la forma: el rango del TC y de la fecha, que haya algún cambio y si la
 * fila admite `soles` los decide el dominio (`solicitud_invalida`).
 */
export const vistaCorregirCompraSchema = z.object({
  fecha: z.iso.date().optional(),
  tipoCambio: tipoCambioSchema.optional(),
  soles: z.enum(ELECCIONES_SOLES).optional(),
});
export type VistaCorregirCompra = z.infer<typeof vistaCorregirCompraSchema>;

/** Spec 058b: `POST …/corregir`. */
export const corregirCompraSchema = vistaCorregirCompraSchema.extend({ versionBase: versionBaseSchema });
export type CorregirCompra = z.infer<typeof corregirCompraSchema>;

/**
 * Spec 072: en qué estado están los montos de una compra. `por_confirmar`: agregada con montos en dólares; `por_revisar`: fila
 * del SIRE en dólares corregida antes de la 072.
 */
export const ESTADOS_MONTOS_COMPRA = ["en_soles", "por_confirmar", "por_revisar"] as const;
export type EstadoMontosCompra = (typeof ESTADOS_MONTOS_COMPRA)[number];

export const ESTADOS_PERIODO_COMPRAS = ["abierto", "revisado", "generado", "enviado"] as const;
export type EstadoPeriodoCompras = (typeof ESTADOS_PERIODO_COMPRAS)[number];
export const estadoPeriodoSchema = z.enum(ESTADOS_PERIODO_COMPRAS);

/** Respuesta de marcar revisado y de reabrir; `por` y `en` son null mientras nadie haya marcado el periodo. */
export const estadoPeriodoRespuestaSchema = z.object({
  estado: estadoPeriodoSchema,
  por: z.uuid().nullable(),
  autor: autorSchema.nullable(),
  en: z.iso.datetime().nullable(),
});
export type EstadoPeriodoRespuesta = z.infer<typeof estadoPeriodoRespuestaSchema>;

/**
 * DU-23: cuerpo de `POST …/estado/reabrir`. `estadoVisto` es el estado que vio quien lo pide; el servicio reabre solo si el
 * periodo sigue en ESE estado (compare-and-set). No admite `abierto`: no hay nada que reabrir.
 * 032 (U-3): `enviado` (SUNAT ya tiene esa versión) se reabre solo con `confirmarEnviado: true` (opcional; solo el literal
 * `true`); sin él el backend responde 409 `requiere_confirmacion_enviado`.
 */
export const reabrirPeriodoSchema = z.object({
  estadoVisto: z.enum(["revisado", "generado", "enviado"]),
  confirmarEnviado: z.literal(true).optional(),
});
export type ReabrirPeriodo = z.infer<typeof reabrirPeriodoSchema>;
