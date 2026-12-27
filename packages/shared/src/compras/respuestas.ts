import { z } from "zod";
import { autorSchema } from "../autor.js";
import { datosOficialesCompraSchema } from "../datos-oficiales.js";
import {
  COLUMNAS_MONTO_COMPRA,
  columnaMontoCompraSchema,
  destinoCompraSchema,
  ESTADOS_MONTOS_COMPRA,
  estadoPeriodoRespuestaSchema,
  montoDecimalSchema,
  MONEDAS_COMPRA,
  reglaCompraSchema,
  versionBaseSchema,
} from "./esquemas.js";

// Spec 014 (plan, Contratos: HTTP). Formas de las respuestas. `shared` no depende de `domain`: las formas
// repiten las de los tipos de dominio (Money → cadena decimal). Los montos nunca son `number`.

const fechaIso = z.iso.datetime();
const entero = z.number().int().min(0);

/** Las 10 columnas y el total, todos cadenas decimales. */
export const montosCompraSchema = z.object({
  biDg: montoDecimalSchema,
  igvDg: montoDecimalSchema,
  biDgng: montoDecimalSchema,
  igvDgng: montoDecimalSchema,
  biDng: montoDecimalSchema,
  igvDng: montoDecimalSchema,
  noGravado: montoDecimalSchema,
  isc: montoDecimalSchema,
  icbper: montoDecimalSchema,
  otrosTributos: montoDecimalSchema,
  total: montoDecimalSchema,
});
export type MontosCompra = z.infer<typeof montosCompraSchema>;

/** Cuadre por celda: una por columna de IGV, con su explicación si no cuadra (D-5, HU-16). */
export const celdaCuadreSchema = z.object({
  columna: columnaMontoCompraSchema,
  cuadra: z.boolean(),
  explicacion: z.string().nullable(),
});
export type CeldaCuadre = z.infer<typeof celdaCuadreSchema>;

export const cuadreCompraSchema = z.object({ cuadra: z.boolean(), celdas: z.array(celdaCuadreSchema) });
export type CuadreCompra = z.infer<typeof cuadreCompraSchema>;

const montosParcialesSchema = z.partialRecord(z.enum([...COLUMNAS_MONTO_COMPRA, "total"]), montoDecimalSchema);

/**
 * Señal del puntaje de R-GP (spec 027, R-3, R-5): `S1` a `S7`, con sus puntos (S7 es negativa). Nunca lleva texto del XML:
 * solo la palabra del diccionario, su categoría y cuántos ítems coinciden.
 */
export const senalGastoSchema = z
  .object({
    codigo: z.enum(["S1", "S2", "S3", "S4", "S5", "S6", "S7"]),
    puntos: z.number().int(),
    palabra: z.string().optional(),
    categoria: z.string().optional(),
    items: z
      .object({ coinciden: z.number().int().min(1), total: z.number().int().min(1) })
      .strict()
      .refine((i) => i.coinciden <= i.total)
      .optional(),
  })
  .strict();
export type SenalGasto = z.infer<typeof senalGastoSchema>;

/**
 * `excluir`: forma de 027 (con puntaje y señales; `palabra` y `categoria` son null sin S1) y forma de 011 (guardada sin puntaje,
 * se sigue leyendo). No se mezclan: la vieja es estricta y no admite null.
 */
const sugerenciaExcluirSchema = z.union([
  z.object({
    tipo: z.literal("excluir"),
    palabra: z.string().nullable(),
    categoria: z.string().nullable(),
    puntaje: z.number().int(),
    senales: z.array(senalGastoSchema),
  }),
  z.object({ tipo: z.literal("excluir"), palabra: z.string(), categoria: z.string() }).strict(),
]);

/** La sugerencia de 011 con sus montos como cadenas. */
export const sugerenciaVistaSchema = z.union([
  sugerenciaExcluirSchema,
  z.discriminatedUnion("tipo", [
  z.object({ tipo: z.literal("mover"), origen: columnaMontoCompraSchema, destino: columnaMontoCompraSchema, monto: montoDecimalSchema }),
  z.object({
    tipo: z.literal("separar"),
    columnaBi: columnaMontoCompraSchema,
    min: montoDecimalSchema,
    max: montoDecimalSchema,
    estimado: montoDecimalSchema,
    exacto: montoDecimalSchema.nullable(),
  }),
  z.object({ tipo: z.literal("ajustar"), valores: montosParcialesSchema }),
  z.object({ tipo: z.literal("clasificar") }),
  ]),
]);
export type SugerenciaVista = z.infer<typeof sugerenciaVistaSchema>;

export const hallazgoVistaSchema = z.object({
  regla: reglaCompraSchema,
  destino: destinoCompraSchema.nullable(),
  explicacion: z.string(),
  sugerencia: sugerenciaVistaSchema.nullable(),
  requiereConfirmacion: z.boolean(),
  dato: z.enum(["gravado", "destino"]).nullable(),
  /** `sugerenciaEsMasiva` de dominio: entra en la aceptación en bloque (D-15). */
  masiva: z.boolean(),
});
export type HallazgoVista = z.infer<typeof hallazgoVistaSchema>;

export const ACCIONES_VERSION = [
  "original",
  "agregada",
  "clasificar",
  "editar",
  "sugerencia",
  "excluir",
  "restaurar",
  "deshacer",
  "rehacer",
  "historial",
  // Spec 072: «Convertir a soles» y «Ya están en soles».
  "convertir_soles",
  "confirmar_soles",
  // Spec 058b: fecha o tipo de cambio.
  "corregir",
] as const;
export type AccionVersion = (typeof ACCIONES_VERSION)[number];

/** Una versión de la compra (historial). La 1 es la fila tal como la trajo el SIRE. */
export const versionCompraVistaSchema = z.object({
  n: versionBaseSchema,
  accion: z.enum(ACCIONES_VERSION),
  operacionId: z.uuid().nullable(),
  usuarioId: z.uuid().nullable(),
  autor: autorSchema.nullable(),
  creadaEn: fechaIso,
  excluida: z.boolean(),
  motivo: z.string().nullable(),
  clasificada: z.boolean(),
  montos: montosCompraSchema,
  /** Spec 058b (R-11): fecha y TC de esa versión. Un servidor anterior no los envía. */
  fecha: z.iso.date().optional(),
  tipoCambio: z.string().nullable().optional(),
});
export type VersionCompraVista = z.infer<typeof versionCompraVistaSchema>;

/** Fila de la lista y del detalle (versión vigente). La razón social es texto no confiable: se escapa al mostrar. */
export const filaCompraVistaSchema = z.object({
  id: z.uuid(),
  origen: z.enum(["sire", "agregada"]),
  tipo: z.string(),
  serie: z.string(),
  numero: z.string(),
  proveedor: z.object({ tipo: z.string(), numero: z.string(), razonSocial: z.string().nullable() }),
  fecha: z.iso.date(),
  moneda: z.enum(MONEDAS_COMPRA),
  tipoCambio: z.string().nullable(),
  version: versionBaseSchema,
  montos: montosCompraSchema,
  excluida: z.boolean(),
  motivo: z.string().nullable(),
  clasificada: z.boolean(),
  proveedorNuevo: z.boolean(),
  /** Spec 021: la versión vigente viene de una regla aprendida; solo viaja su id. Filas de antes de 021 → null. */
  segunHistorial: z.object({ reglaId: z.uuid() }).nullable().default(null),
  hallazgos: z.array(hallazgoVistaSchema),
  /** Spec 043: datos para SUNAT de la versión vigente; la propiedad no existe si la compra no tiene ninguno. */
  datosOficiales: datosOficialesCompraSchema.optional(),
  /** Spec 072: un servidor anterior no lo envía → `en_soles`. */
  estadoMontos: z.enum(ESTADOS_MONTOS_COMPRA).default("en_soles"),
  /**
   * Spec 058a (R-1): primer ítem del XML vigente no simulado y cuántos ítems más hay; texto no confiable. Un servidor anterior
   * no la envía → null.
   */
  glosa: z.object({ texto: z.string().max(200), mas: entero }).nullable().default(null),
  /** Spec 058a (R-1): fila del SIRE con algún monto distinto del de la versión 1. Un servidor anterior no lo envía → false. */
  corregida: z.boolean().default(false),
});
export type FilaCompraVista = z.infer<typeof filaCompraVistaSchema>;

export type EstadoCompra = "excluida" | "con_observacion" | "ok";
export type OrigenCompra = "a_mano" | "sunat" | "sunat_corregida";

/** Spec 058a (R-1): excluida manda; con observación si hay hallazgos o los montos están por confirmar o por revisar. */
export function estadoDeCompra(f: Pick<FilaCompraVista, "excluida" | "hallazgos" | "estadoMontos">): EstadoCompra {
  if (f.excluida) return "excluida";
  return f.hallazgos.length > 0 || f.estadoMontos !== "en_soles" ? "con_observacion" : "ok";
}

/** Spec 058a (R-1): una agregada es siempre «a mano», aunque después se haya editado. */
export function origenDeCompra(f: Pick<FilaCompraVista, "origen" | "corregida">): OrigenCompra {
  if (f.origen === "agregada") return "a_mano";
  return f.corregida ? "sunat_corregida" : "sunat";
}

/** GET …/compras */
export const listadoComprasSchema = z.object({ filas: z.array(filaCompraVistaSchema), siguiente: z.string().nullable() });
export type ListadoCompras = z.infer<typeof listadoComprasSchema>;

/**
 * GET …/compras/totales (spec 058a, R-2): pie de la grilla, de todo lo filtrado. `porConfirmar` cuenta las compras sumadas ya
 * convertidas que faltan confirmar y `sinConvertir`, las que no suman por no tener tipo de cambio.
 */
export const totalesComprasSchema = z.object({
  n: entero,
  casilleros: montosCompraSchema,
  porConfirmar: entero,
  sinConvertir: entero,
});
export type TotalesCompras = z.infer<typeof totalesComprasSchema>;

/** GET …/compras/:compraId */
export const detalleCompraSchema = z.object({
  original: versionCompraVistaSchema,
  vigente: filaCompraVistaSchema,
  versiones: z.array(versionCompraVistaSchema),
  hallazgos: z.array(hallazgoVistaSchema),
});
export type DetalleCompra = z.infer<typeof detalleCompraSchema>;

/** Respuesta de clasificar, editar, aceptar sugerencia, excluir, restaurar y agregar. */
export const accionCompraRespuestaSchema = z.object({ fila: filaCompraVistaSchema, cuadre: cuadreCompraSchema });
export type AccionCompraRespuesta = z.infer<typeof accionCompraRespuestaSchema>;

/** POST …/calcular (D-16): sin escribir. */
export const calcularRespuestaSchema = z.object({ total: montoDecimalSchema, cuadre: cuadreCompraSchema });
export type CalcularRespuesta = z.infer<typeof calcularRespuestaSchema>;

/** Spec 072: `POST …/compras/vista-soles`, los montos ya en soles. */
export const vistaSolesRespuestaSchema = z.object({ montos: montosCompraSchema });
export type VistaSolesRespuesta = z.infer<typeof vistaSolesRespuestaSchema>;

const estadoCorreccionSchema = z.object({ fecha: z.iso.date(), tipoCambio: z.string().nullable(), montos: montosCompraSchema });

/**
 * Spec 058b: `POST …/corregir/vista`. Si falta elegir qué hacer con los soles, `eleccion` dice por qué y `despues`, `dolares` y `cuadre`
 * son `null`. `dolares` también es `null` si los soles no se recalculan.
 */
export const vistaCorregirRespuestaSchema = z.object({
  antes: estadoCorreccionSchema,
  despues: estadoCorreccionSchema.nullable(),
  dolares: montosCompraSchema.nullable(),
  eleccion: z.enum(["sin_tc", "soles_editados"]).nullable(),
  cuadre: cuadreCompraSchema.nullable(),
  avisos: z.array(z.enum(["igv_no_cuadra", "revisa_tipo_cambio"])),
});
export type VistaCorregirRespuesta = z.infer<typeof vistaCorregirRespuestaSchema>;

const casillerosSchema = montosCompraSchema;

/**
 * GET …/compras/resumen (D-8). Spec 017 (P-1): además del `estado`, el mismo bloque que devuelven revisar y reabrir
 * (`estadoPeriodoRespuestaSchema`): `por` (id), `autor` (con nombre, D-12) y `en` (ISO), `null` mientras nadie haya marcado el periodo.
 */
export const resumenComprasSchema = z.object({
  ...estadoPeriodoRespuestaSchema.shape,
  casilleros: z.object({ original: casillerosSchema, vigente: casillerosSchema, diferencia: casillerosSchema }),
  conIgv: z.object({ n: entero, casilleros: casillerosSchema }),
  sinIgv: z.object({ n: entero, casilleros: casillerosSchema }),
  filasSinConvertir: z.array(z.string()),
  /** Spec 072: compras en dólares con montos por confirmar o por revisar. */
  montosUsd: z.object({ porConfirmar: entero, porRevisar: entero }).default(() => ({ porConfirmar: 0, porRevisar: 0 })),
});
export type ResumenComprasVista = z.infer<typeof resumenComprasSchema>;

export const CODIGOS_RECHAZO_MASIVA = [
  "version_obsoleta",
  "requiere_dato",
  "revisar_de_nuevo",
  "fila_excluida",
  "no_masiva",
  "no_excluida",
  "solicitud_invalida",
  "no_encontrada",
  // Spec 072: «Convertir» o «Ya están en soles» sobre una compra que no lo admite.
  "montos_ya_confirmados",
] as const;
export type CodigoRechazoMasiva = (typeof CODIGOS_RECHAZO_MASIVA)[number];

/** Informe de una masiva (D-15): `operacionId` es null si no se aplicó ninguna fila. */
export const informeMasivaSchema = z.object({
  operacionId: z.uuid().nullable(),
  aplicadas: entero,
  rechazadas: z.array(z.object({ compraId: z.uuid(), codigo: z.enum(CODIGOS_RECHAZO_MASIVA) })),
});
export type InformeMasiva = z.infer<typeof informeMasivaSchema>;

/** POST …/deshacer y …/rehacer: la operación creada y los ids de las compras que cambiaron. */
export const deshacerRespuestaSchema = z.object({ operacionId: z.uuid(), filas: z.array(z.uuid()) });
export type DeshacerRespuesta = z.infer<typeof deshacerRespuestaSchema>;

/** Tope de claves del `resultado` del trabajo de descarga (4 KB, DU-13). */
export const CLAVES_MAX = 40;

/**
 * `resultado` del trabajo de descarga, tal como lo deja el procesador común de 013 (D-18): la propuesta creada, cuántas filas
 * se recibieron, cuántas son nuevas, iguales o distintas de lo guardado, hasta 40 claves de las distintas y si la lista se
 * recortó (la completa queda en `propuesta_diferencia`). Sin montos ni razones sociales.
 */
export const informeDescargaSchema = z.object({
  propuestaId: z.uuid(),
  recibidas: entero,
  nuevas: entero,
  iguales: entero,
  distintas: entero,
  claves: z.array(z.string()).max(CLAVES_MAX),
  truncado: z.boolean(),
});
export type InformeDescarga = z.infer<typeof informeDescargaSchema>;

// Cuerpos de error con datos (el resto es solo `{codigo}`).
export const errorVersionObsoletaSchema = z.object({ codigo: z.literal("version_obsoleta"), versionVigente: versionBaseSchema });
export const errorRequiereDatoSchema = z.object({ codigo: z.literal("requiere_dato"), dato: z.enum(["gravado", "destino"]) });
export const errorFilaCambiadaSchema = z.object({ codigo: z.literal("fila_cambiada"), ids: z.array(z.uuid()) });
export const errorDuplicadoSchema = z.object({ codigo: z.literal("duplicado"), id: z.uuid() });

/** GET …/compras/propuestas (DU-19): una descarga de compras del periodo, la más reciente primero. Mismos campos que `PropuestaVentasDto`. */
export const propuestaComprasSchema = z.object({
  id: z.uuid(),
  fuente: z.enum(["api", "importacion"]),
  filasRecibidas: entero,
  filasNuevas: entero,
  filasIguales: entero,
  filasDistintas: entero,
  creadaEn: fechaIso,
});
export type PropuestaComprasDto = z.infer<typeof propuestaComprasSchema>;

/** GET …/compras/propuestas/:propuestaId/diferencias (DU-19): lo que el SIRE trajo distinto de lo guardado. Mismos campos que `DiferenciaVentasDto`. */
export const diferenciaComprasSchema = z.object({
  clave: z.string(),
  tipo: z.string(),
  serie: z.string(),
  numero: z.string(),
  /** `agregada` se informa como `manual` (013, punto 8). */
  origenExistente: z.enum(["sire", "manual"]),
  campos: z.array(z.string()),
  valoresSire: z.record(z.string(), z.string()),
});
export type DiferenciaComprasDto = z.infer<typeof diferenciaComprasSchema>;
