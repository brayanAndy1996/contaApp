import { z } from "zod";

// Spec 043 (plan, «Contratos»: DTO zod en `packages/shared` para el alta y la edición de compras y el alta de ventas). Datos que pide
// el formato oficial de importación del RCE (Anexo 11) y del RVIE (Anexo 3): CAR, fecha de vencimiento o pago, año de la DAM,
// documento modificado de una NC o ND y, en ventas, el nombre del cliente. TODOS opcionales y siempre TEXTO (fechas AAAA-MM-DD, el
// año como cadena de 4 dígitos): ningún `number`. Un esquema es `strictObject`: una clave desconocida (`nombreContraparte` en una
// compra, `car` o `damAnio` en una venta) es 400, no se descarta en silencio. Que el dato exista según el tipo de comprobante lo
// decide la prevalidación de 012 (R-4), no este esquema.

/** CAR: 27 caracteres como máximo, solo 0-9 y A-Z (el CHECK de `compra_version.car` de 0100). */
export const CAR_COMPRA = /^[0-9A-Z]{1,27}$/;
/** Año de la DAM: 4 dígitos y mayor que 1981 (el CHECK de `compra_version.dam_anio`). */
const ANIO_DAM = /^[0-9]{4}$/;
export const ANIO_DAM_MINIMO = 1982;
const FECHA = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/;
/** Texto de una línea sin `|` ni caracteres de control (el NUL no cabe en `text` y el `|` rompería la línea del TXT). */
const SIN_CONTROLES = /^[^|\u0000-\u001f\u007f]+$/;

/** AAAA-MM-DD existente en el calendario (sin depender de la zona horaria). */
export function esFechaCalendario(valor: string): boolean {
  const m = FECHA.exec(valor);
  if (m === null) return false;
  const [anio, mes, dia] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const f = new Date(Date.UTC(anio, mes - 1, dia));
  return anio >= 1 && f.getUTCFullYear() === anio && f.getUTCMonth() === mes - 1 && f.getUTCDate() === dia;
}

const fechaSchema = z.string().refine(esFechaCalendario);
const carSchema = z.string().regex(CAR_COMPRA);
const damAnioSchema = z.string().regex(ANIO_DAM).refine((v) => Number(v) >= ANIO_DAM_MINIMO);

/** Documento que modifica una NC o ND: completo (fecha, tipo, serie y número) o no existe. */
const modificadoBase = {
  fecha: fechaSchema,
  tipo: z.string().regex(/^[0-9]{2}$/),
  serie: z.string().regex(/^[0-9A-Z]{1,20}$/),
  numero: z.string().regex(/^[0-9A-Za-z-]{1,20}$/),
};
/** Compras: con el código de aduana (3 dígitos) cuando el modificado es una DAM o DSI. */
export const documentoModificadoCompraSchema = z.strictObject({ ...modificadoBase, dam: z.string().regex(/^[0-9]{3}$/).optional() });
/** Ventas: sin código de aduana. */
export const documentoModificadoVentaSchema = z.strictObject(modificadoBase);

/** Datos para SUNAT de una compra (alta manual y respuesta). */
export const datosOficialesCompraSchema = z.strictObject({
  car: carSchema.optional(),
  fechaVencimiento: fechaSchema.optional(),
  damAnio: damAnioSchema.optional(),
  modificado: documentoModificadoCompraSchema.optional(),
});
export type DatosOficialesCompra = z.infer<typeof datosOficialesCompraSchema>;

const algunDato = (o: Record<string, unknown>): boolean => Object.values(o).some((v) => v !== undefined);

/**
 * Edición de una compra (014): una MEZCLA por dato. Lo que viene se cambia, lo que no viene queda como estaba y `null` borra ese dato;
 * `modificado` se reemplaza entero (o `null` lo borra). Vacío ({}) no es un cambio.
 */
export const datosOficialesCompraEdicionSchema = z
  .strictObject({
    car: carSchema.nullable().optional(),
    fechaVencimiento: fechaSchema.nullable().optional(),
    damAnio: damAnioSchema.nullable().optional(),
    modificado: documentoModificadoCompraSchema.nullable().optional(),
  })
  .refine(algunDato, { message: "datosOficiales debe traer al menos un dato" });
export type DatosOficialesCompraEdicion = z.infer<typeof datosOficialesCompraEdicionSchema>;

/** Datos para SUNAT de una venta (alta manual y respuesta): vencimiento, documento modificado y nombre del cliente (hasta 200). */
export const datosOficialesVentaSchema = z.strictObject({
  fechaVencimiento: fechaSchema.optional(),
  modificado: documentoModificadoVentaSchema.optional(),
  nombreContraparte: z.string().min(1).max(200).regex(SIN_CONTROLES).optional(),
});
export type DatosOficialesVenta = z.infer<typeof datosOficialesVentaSchema>;
