// Validación de los datos para SUNAT de una fila de la propuesta (spec 043, CA-7, CA-9; plan D-6, apéndice A.4): CAR, fecha de
// vencimiento o pago, año de la DAM, documento modificado y, en ventas, el nombre del cliente. La usan el mapeo del TXT (`mapearCompras`
// y `mapearVentas`), la validación de la fila de compras (`validarFilaCompraSire`: descarga 041, importación 044 y su vista previa) y
// el persistidor de ventas del worker, así los tres rechazan y normalizan igual.
//
// Pura y síncrona. Un dato ilegible (CAR fuera de `^[0-9A-Z]{1,27}$`, año de la DAM <= 1981 o que no es texto de 4 dígitos, fecha
// imposible, tipo del modificado de más de 2 caracteres, DAM de más de 3, serie o número de más de 20, o un `|` o un control) vuelve
// ilegible TODA la fila: jamás se recorta ni se limpia (lo único que se normaliza es el uso de mayúsculas del CAR y de la serie del
// modificado y el recorte a 200 del nombre del cliente, que ya recortan la razón social y la BD). Los límites son los de los CHECK y
// los largos de 0100, así que la BD nunca ve un valor que tumbaría toda la descarga. No guarda ni repite el valor de ninguna celda.
import type { DatosOficialesSire } from "./filas.js";

export type LibroDatosOficiales = "compras" | "ventas";

const CAR = /^[0-9A-Za-z]{1,27}$/;
const ANIO = /^[0-9]{4}$/;
const FECHA = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/;
// Texto de una línea sin `|` (el separador del TXT) ni controles (incluye el NUL, que PostgreSQL no admite en `text`).
const TEXTO_LINEA = /^[^|\u0000-\u001f\u007f]+$/;
const MINUSCULA_ASCII = /[a-z]/g;
const NOMBRE_MAX = 200;
const ANIO_MINIMO_DAM = 1981;

const CLAVES: Record<LibroDatosOficiales, readonly string[]> = {
  compras: ["car", "fechaVencimiento", "damAnio", "modificado"],
  ventas: ["fechaVencimiento", "modificado", "nombreContraparte"],
};
const CLAVES_MODIFICADO: Record<LibroDatosOficiales, readonly string[]> = {
  compras: ["fecha", "tipo", "serie", "numero", "dam"],
  ventas: ["fecha", "tipo", "serie", "numero"],
};

class Ilegible extends Error {}
const ilegible = (): never => {
  throw new Ilegible();
};

const enMayusculas = (s: string): string => s.replace(MINUSCULA_ASCII, (c) => c.toUpperCase());

/** Solo propiedades propias: un valor heredado de Object.prototype no cuenta. */
const leer = (o: object, nombre: string): unknown => (Object.hasOwn(o, nombre) ? (o as Record<string, unknown>)[nombre] : undefined);

function esObjeto(v: unknown): v is object {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Texto opcional: ausente, `undefined` o vacío = sin dato (`undefined`); lo que no es texto es ilegible. */
function textoOpcional(o: object, nombre: string): string | undefined {
  const v = leer(o, nombre);
  if (v === undefined || v === "") return undefined;
  return typeof v === "string" ? v : ilegible();
}

/** AAAA-MM-DD existente en el calendario (sin depender de la zona horaria). */
function fechaReal(v: string): string {
  const m = FECHA.exec(v);
  if (m === null) return ilegible();
  const [anio, mes, dia] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(Date.UTC(anio, mes - 1, dia));
  if (anio < 1 || d.getUTCFullYear() !== anio || d.getUTCMonth() !== mes - 1 || d.getUTCDate() !== dia) return ilegible();
  return v;
}

const linea = (v: string, max: number): string => (TEXTO_LINEA.test(v) && Array.from(v).length <= max ? v : ilegible());

function modificado(libro: LibroDatosOficiales, v: unknown): NonNullable<DatosOficialesSire["modificado"]> | undefined {
  if (v === undefined) return undefined;
  if (!esObjeto(v)) return ilegible();
  const permitidas = CLAVES_MODIFICADO[libro];
  if (Object.keys(v).some((k) => !permitidas.includes(k))) return ilegible();
  const fecha = textoOpcional(v, "fecha");
  const tipo = textoOpcional(v, "tipo");
  const serie = textoOpcional(v, "serie");
  const numero = textoOpcional(v, "numero");
  const dam = textoOpcional(v, "dam");
  if ([fecha, tipo, serie, numero, dam].every((x) => x === undefined)) return undefined;
  return {
    // Un dato que falta queda en «» (el documento modificado incompleto lo rechaza la prevalidación con FALTA_DOC_MODIFICADO).
    fecha: fecha === undefined ? "" : fechaReal(fecha),
    tipo: tipo === undefined ? "" : linea(tipo, 2),
    serie: serie === undefined ? "" : enMayusculas(linea(serie, 20)),
    numero: numero === undefined ? "" : linea(numero, 20),
    ...(dam === undefined ? {} : { dam: linea(dam, 3) }),
  };
}

function validar(libro: LibroDatosOficiales, crudo: unknown): DatosOficialesSire | undefined {
  if (crudo === undefined) return undefined;
  if (!esObjeto(crudo)) return ilegible();
  // Una clave que el libro no tiene (p. ej. `car` en ventas) no es un dato: se rechaza la fila.
  if (Object.keys(crudo).some((k) => !CLAVES[libro].includes(k))) return ilegible();
  const datos: { -readonly [K in keyof DatosOficialesSire]: DatosOficialesSire[K] } = {};

  const car = textoOpcional(crudo, "car");
  if (car !== undefined) datos.car = CAR.test(car) ? enMayusculas(car) : ilegible();

  const vencimiento = textoOpcional(crudo, "fechaVencimiento");
  if (vencimiento !== undefined) datos.fechaVencimiento = fechaReal(vencimiento);

  const anio = textoOpcional(crudo, "damAnio");
  if (anio !== undefined) datos.damAnio = ANIO.test(anio) && Number(anio) > ANIO_MINIMO_DAM ? anio : ilegible();

  const mod = modificado(libro, leer(crudo, "modificado"));
  if (mod !== undefined) datos.modificado = mod;

  const nombre = textoOpcional(crudo, "nombreContraparte");
  if (nombre !== undefined) {
    // Como la razón social de compras (DU-24): el NUL no se limpia (fila ilegible) y más de 200 se recorta, no tumba la descarga.
    if (nombre.includes("\u0000")) return ilegible();
    const puntos = Array.from(nombre);
    datos.nombreContraparte = puntos.length > NOMBRE_MAX ? puntos.slice(0, NOMBRE_MAX).join("") : nombre;
  }
  return Object.keys(datos).length === 0 ? undefined : datos;
}

/**
 * Los datos para SUNAT de una fila ya validados y normalizados; `undefined` si no trae ninguno (ausente, `{}` o todo vacío: la fila
 * no gana la propiedad); `null` si alguno es ilegible (la fila es ilegible, sin decir cuál ni repetir su valor).
 */
export function validarDatosOficiales(libro: LibroDatosOficiales, crudo: unknown): DatosOficialesSire | undefined | null {
  try {
    return validar(libro, crudo);
  } catch (e) {
    if (e instanceof Ilegible) return null;
    throw e;
  }
}
