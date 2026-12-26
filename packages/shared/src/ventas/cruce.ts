import { z } from "zod";

// Spec 035 (D-6). DTO del cruce de las ventas con los emitidos que lista SOL. Los montos viajan SIEMPRE como cadenas decimales
// (nunca `number`; 013) y las claves desconocidas se descartan (z.object).

/** Cadena decimal canónica de NUMERIC(14,2): signo opcional (la 07 va en negativo), sin ceros a la izquierda, hasta 2 decimales. */
const MONTO = /^-?(0|[1-9]\d{0,11})(\.\d{1,2})?$/;
/** Tipo de cambio: 1 a 4 enteros y hasta 3 decimales (la escala de `TipoCambio`, spec 010). */
const TIPO_CAMBIO = /^(0|[1-9]\d{0,3})(\.\d{1,3})?$/;
const FECHA = /^(\d{4})-(\d{2})-(\d{2})$/;

function esFechaReal(valor: string): boolean {
  const m = FECHA.exec(valor);
  if (m === null) return false;
  const [anio, mes, dia] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const f = new Date(Date.UTC(anio, mes - 1, dia));
  return f.getUTCFullYear() === anio && f.getUTCMonth() === mes - 1 && f.getUTCDate() === dia;
}

const monto = z.string().regex(MONTO);
const montoOpcional = monto.nullable();
const entero = z.number().int().min(0);

/** Un comprobante emitido en SOL (campos del puerto en cadenas) y su `clave` normalizada `tipo|SERIE|numero`. */
export const emitidoDtoSchema = z.object({
  tipo: z.string().regex(/^\d{2}$/),
  serie: z.string().min(1),
  numero: z.string().regex(/^\d{1,8}$/),
  clave: z.string().min(1),
  fechaEmision: z.string().refine(esFechaReal),
  tipoDocReceptor: z.string().nullable(),
  docReceptor: z.string(),
  nombreReceptor: z.string().nullable(),
  moneda: z.enum(["PEN", "USD"]),
  tipoCambio: z.string().regex(TIPO_CAMBIO).nullable(),
  baseGravada: montoOpcional,
  igv: montoOpcional,
  exonerada: montoOpcional,
  inafecta: montoOpcional,
  isc: montoOpcional,
  icbper: montoOpcional,
  otros: montoOpcional,
  total: monto,
  estado: z.enum(["vigente", "anulado"]),
  fuente: z.enum(["portal", "sistema_propio"]),
});
export type EmitidoDto = z.infer<typeof emitidoDtoSchema>;

/** `GET .../ventas/cruce-sol`: sin cruce todavía, o el último cruce con lo que falta en la propuesta, lo anulado y lo excluido. */
export const cruceVentasSchema = z.discriminatedUnion("estado", [
  z.object({ estado: z.literal("sin_cruce") }),
  z.object({
    estado: z.literal("listo"),
    ejecutadoEn: z.string().min(1),
    conteos: z.object({ emitidos: entero, vigentes: entero, anulados: entero, faltantes: entero }),
    faltantes: z.array(emitidoDtoSchema),
    anulados: z.array(emitidoDtoSchema),
    /** 059a (R-4): vigentes en SOL que están en la propuesta como venta excluida; `conteos` no las cuenta aparte. */
    excluidas: z.array(emitidoDtoSchema).default([]),
  }),
]);
export type CruceVentasDto = z.infer<typeof cruceVentasSchema>;

/** `POST .../ventas/cruce-sol` (202): el trabajo que el cliente sigue. */
export const solicitudCruceSchema = z.object({ trabajoId: z.string().uuid() });
export type SolicitudCruceDto = z.infer<typeof solicitudCruceSchema>;
