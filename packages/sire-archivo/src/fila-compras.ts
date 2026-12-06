// Validación de una fila de la propuesta de compras del SIRE (spec 014 D-3, DU-24; movida aquí desde el persistidor del worker en la
// spec 044 sin cambiar su lógica):
// la usan el persistidor de compras del worker (descarga e importación) y la vista previa de «Importar propuesta» del backend, así
// una fila que el trabajo rechazaría sale como error en la vista previa. Puro: ni IO ni el contenido de la fila en un error.
import { claveComprobante, Money, TipoCambio } from "@contapp/domain";
import { validarDatosOficiales } from "./datos-oficiales.js";
import type { DatosOficialesSire } from "./filas.js";

/** Tipo de documento del proveedor cuando no se informa: RUC. */
const TIPO_DOC_PROVEEDOR_AUSENTE = "6";
const MAX_RAZON_SOCIAL = 200;

const TIPO = /^[0-9]{2}$/;
const SERIE = /^[0-9A-Za-z]{1,4}$/;
const NUMERO = /^[0-9A-Za-z]{1,20}$/;
const TIPO_DOC = /^[0-9A-Za-z]$/;
const DOCUMENTO = /^[0-9A-Za-z][0-9A-Za-z-]{0,19}$/;
const FECHA = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/;
const MINUSCULA_ASCII = /[a-z]/g;

/** Columnas de monto de la tabla de compras (la décima se llama `otros` en la propuesta) y el total. */
export type ColumnaMontoSire =
  | "biDg"
  | "igvDg"
  | "biDgng"
  | "igvDgng"
  | "biDng"
  | "igvDng"
  | "noGravado"
  | "isc"
  | "icbper"
  | "otrosTributos"
  | "total";

/** [campo de la propuesta, columna de la tabla]: las 10 de monto y el total. */
const COLUMNAS: ReadonlyArray<readonly [string, ColumnaMontoSire]> = [
  ["biDg", "biDg"],
  ["igvDg", "igvDg"],
  ["biDgng", "biDgng"],
  ["igvDgng", "igvDgng"],
  ["biDng", "biDng"],
  ["igvDng", "igvDng"],
  ["noGravado", "noGravado"],
  ["isc", "isc"],
  ["icbper", "icbper"],
  ["otros", "otrosTributos"],
  ["total", "total"],
];

/** Una fila legible, normalizada (serie y documento en mayúsculas, montos de `Money`). */
export interface FilaCompraSireValida {
  clave: string;
  tipo: string;
  serie: string;
  numero: string;
  docTipo: string;
  docNumero: string;
  razonSocial: string | null;
  fecha: string;
  moneda: "PEN" | "USD";
  /** Tal como llegó (ya validado con `TipoCambio`); `null` en PEN o sin valor. La escala de la tabla la pone quien guarda. */
  tipoCambio: string | null;
  montos: Record<ColumnaMontoSire, string>;
  /**
   * Spec 043: CAR, vencimiento, DAM y documento modificado, validados y normalizados (CAR y serie del modificado en mayúsculas, el año
   * de la DAM como texto). La propiedad no existe si la fila no trae ninguno (CA-12).
   */
  datosOficiales?: DatosOficialesSire;
}

/** Señal interna de fila ilegible: nunca sale de este módulo. */
class Ilegible extends Error {}
const ilegible = (): never => {
  throw new Ilegible();
};

const enMayusculas = (s: string): string => s.replace(MINUSCULA_ASCII, (c) => c.toUpperCase());

/** Solo propiedades propias: un valor heredado de Object.prototype no cuenta. */
function leer(o: object, nombre: string): unknown {
  return Object.hasOwn(o, nombre) ? (o as Record<string, unknown>)[nombre] : undefined;
}

function texto(o: object, nombre: string, patron: RegExp): string {
  const v = leer(o, nombre);
  return typeof v === "string" && patron.test(v) ? v : ilegible();
}

/** AAAA-MM-DD existente en el calendario (sin depender de la zona horaria). */
function fechaReal(o: object): string {
  const v = leer(o, "fechaEmision");
  const m = typeof v === "string" ? FECHA.exec(v) : null;
  if (m === null) return ilegible();
  const [anio, mes, dia] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(Date.UTC(anio, mes - 1, dia));
  if (anio < 1 || d.getUTCFullYear() !== anio || d.getUTCMonth() !== mes - 1 || d.getUTCDate() !== dia) return ilegible();
  return v as string;
}

function monto(v: unknown, moneda: "PEN" | "USD"): string {
  if (typeof v !== "string") return ilegible();
  try {
    return Money.desde(v, moneda).toString();
  } catch {
    // Solo errores de dinero (cadena mal formada o fuera de NUMERIC(14,2)); no se repite el valor.
    return ilegible();
  }
}

/** Tipo de cambio validado, o `null` si no hay. En PEN no se guarda (la compra no se convierte). */
function tipoCambio(o: object, moneda: "PEN" | "USD"): string | null {
  const v = leer(o, "tipoCambio");
  if (moneda === "PEN" || v === undefined || v === null || v === "") return null;
  try {
    TipoCambio.desde(v as string);
  } catch {
    return ilegible();
  }
  return v as string;
}

function razonSocial(o: object): string | null {
  const v = leer(o, "razonSocialContraparte");
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string") return ilegible();
  // DU-24 (H-014-4): PostgreSQL no admite el NUL en `text` (22021): se rechaza la fila en vez de limpiarla.
  if (v.includes("\u0000")) return ilegible();
  // La tabla limita a 200 caracteres; una razón social más larga se recorta y no tumba la descarga.
  const puntos = Array.from(v);
  return puntos.length > MAX_RAZON_SOCIAL ? puntos.slice(0, MAX_RAZON_SOCIAL).join("") : v;
}

function validar(cruda: unknown): FilaCompraSireValida {
  if (typeof cruda !== "object" || cruda === null || Array.isArray(cruda)) return ilegible();
  const tipo = texto(cruda, "tipo", TIPO);
  const serie = enMayusculas(texto(cruda, "serie", SERIE));
  const numero = texto(cruda, "numero", NUMERO);
  const docNumero = enMayusculas(texto(cruda, "rucContraparte", DOCUMENTO));
  const tipoDocCruda = leer(cruda, "tipoDocContraparte");
  const docTipo =
    tipoDocCruda === undefined || tipoDocCruda === null || tipoDocCruda === ""
      ? TIPO_DOC_PROVEEDOR_AUSENTE
      : texto(cruda, "tipoDocContraparte", TIPO_DOC);
  const fecha = fechaReal(cruda);
  const monedaCruda = leer(cruda, "moneda");
  if (monedaCruda !== "PEN" && monedaCruda !== "USD") return ilegible();
  const moneda = monedaCruda;
  const tc = tipoCambio(cruda, moneda);

  const montos = {} as Record<ColumnaMontoSire, string>;
  for (const [propuesta, columna] of COLUMNAS) montos[columna] = monto(leer(cruda, propuesta), moneda);

  const clave = claveComprobante({ tipo, serie, numero }, { tipo: docTipo, numero: docNumero });
  // Las tres primeras partes las lee `partesDeClave` (013): una `|` dentro de alguna rompería la clave. Los patrones ya las
  // excluyen; esta comprobación deja la garantía junto a la clave.
  if (clave.split("|").length !== 5) return ilegible();

  // Un dato para SUNAT ilegible vuelve ilegible la fila: la BD (CHECK de 0100) nunca ve un valor que tumbaría toda la descarga.
  const datos = validarDatosOficiales("compras", leer(cruda, "datosOficiales"));
  if (datos === null) return ilegible();

  return {
    clave,
    tipo,
    serie,
    numero,
    docTipo,
    docNumero,
    razonSocial: razonSocial(cruda),
    fecha,
    moneda,
    tipoCambio: tc,
    montos,
    ...(datos === undefined ? {} : { datosOficiales: datos }),
  };
}

/** La fila validada y normalizada, o `null` si es ilegible (sin decir qué campo ni repetir su valor). */
export function validarFilaCompraSire(cruda: unknown): FilaCompraSireValida | null {
  try {
    return validar(cruda);
  } catch (e) {
    if (e instanceof Ilegible) return null;
    throw e;
  }
}
