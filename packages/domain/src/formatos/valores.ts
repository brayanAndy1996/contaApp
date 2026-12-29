// Valor de cada campo conocido en la línea del TXT (plan 012, Ratificación 4). Lo usan generarTxt,
// para serializar, y prevalidar, para validar contra el formato también los campos que no son
// texto de la fila (fecha, moneda, TC, montos y total; H-012-23): se valida lo mismo que se escribe.
// 043: campos de los formatos oficiales (Apéndice A), montos según `negativo` (D-3), CAR según `car`
// (R-6) y NC de periodo anterior en los campos 16 y 18 del RVIE (R-5).
import { COLUMNAS_COMPRA } from "../comprobante/index";
import { Acumulado } from "../dinero/acumulado";
import type { Money } from "../dinero/index";
import { esVentaCopia, monedaDe } from "../prevalidacion/entrada";
import type { FilaCopia, FilaTxt, FilaVentaCopia } from "../prevalidacion/entrada";
import { esFechaValida } from "../prevalidacion/fecha";
import { armarCar, emisorCar } from "./car";
import { esDam, esNcDePeriodoAnterior, esNota, llevaVencimiento, modificadoEsDam } from "./condiciones";
import { DefinicionFormatoInvalidaError } from "./errores";
import { montoOficial } from "./montos-oficial";
import type { CabeceraTxt, FormaNegativo, FormatoTxt, Libro, ModoCar, TipoCampo } from "./tipos";

/** Lo que un valor necesita además de la fila: la cabecera y los parámetros del formato (043). */
export interface ContextoValor {
  readonly cabecera: CabeceraTxt;
  readonly negativo: FormaNegativo;
  readonly car: ModoCar;
  /** El formato tiene la estructura de un anexo de SUNAT (`codigoLibro`): rigen R-5 y el documento «-» vacío. */
  readonly sunat: boolean;
}

export type Valor = (f: FilaTxt, c: ContextoValor) => string;

/** Contexto de los valores de una generación o prevalidación con `formato`. */
export function contextoValor(cabecera: CabeceraTxt, formato: FormatoTxt): ContextoValor {
  return Object.freeze({
    cabecera,
    negativo: formato.negativo,
    car: formato.car,
    sunat: formato.codigoLibro !== undefined,
  });
}

/** TC aceptado por TipoCambio.desde, completado con ceros a 3 decimales como texto (`3` → `3.000`). */
export function tcConTresDecimales(tc: string): string {
  const [entero, decimales = ""] = tc.split(".");
  return `${entero}.${decimales.padEnd(3, "0")}`;
}

/** AAAA-MM-DD (ya validada) → DD/MM/AAAA. */
function fechaTxt(fecha: string): string {
  return `${fecha.slice(8, 10)}/${fecha.slice(5, 7)}/${fecha.slice(0, 4)}`;
}

/**
 * Fecha opcional de los datos oficiales: «» sin dato; DD/MM/AAAA si es válida; si no, tal como llegó. Una fecha que
 * no es AAAA-MM-DD de calendario ya es FECHA_INVALIDA en la prevalidación (H-043-4), así que nunca se escribe.
 */
export function fechaOpcional(fecha: string): string {
  if (fecha === "") return "";
  return esFechaValida(fecha) ? fechaTxt(fecha) : fecha;
}

const CERO = "0.00";

/**
 * Montos que solo existen en una venta (spec 013, D14b): el resto (`isc`, `icbper`, `total`) es común a
 * los dos libros. Desde 012b se serializan.
 */
const COLUMNAS_SOLO_VENTAS = Object.freeze(["baseGravada", "igv", "exonerada", "inafecta", "otros"] as const);

/**
 * La fila como compra. Un campo propio de compras con una fila de ventas (o sin fila) no tiene valor:
 * es un formato mal definido para ese libro, no un dato que el contador corrija.
 */
function compra(f: FilaTxt | undefined): FilaCopia {
  if (typeof f !== "object" || f === null || esVentaCopia(f)) throw new DefinicionFormatoInvalidaError();
  return f;
}

/** La fila como venta (012b); con una fila de compras (o sin fila) lanza, como `compra`. */
function venta(f: FilaTxt | undefined): FilaVentaCopia {
  if (typeof f !== "object" || f === null || !esVentaCopia(f)) throw new DefinicionFormatoInvalidaError();
  return f;
}

const monto = (m: Money, c: ContextoValor): string => montoOficial(m, c.negativo);

/** Documento del consumidor final en una venta (013). */
const CONSUMIDOR_FINAL = "-";

/** Valor fijo de un campo propio de un libro: con una fila del otro libro (o sin fila) lanza, como `compra`. */
function fijoEn(libro: (f: FilaTxt | undefined) => FilaTxt, valor: string): Valor {
  return (f) => {
    libro(f);
    return valor;
  };
}

/** Monto común a los dos libros (`isc`, `icbper`, `total`). */
function comun(columna: "isc" | "icbper" | "total"): Valor {
  return (f, c) => {
    if (esVentaCopia(f)) return monto(f.montos[columna], c);
    return monto(columna === "total" ? f.montos.total : f.montos.obtener(columna), c);
  };
}

/** Libro de la fila. */
const libroDe = (f: FilaTxt): Libro => (esVentaCopia(f) ? "ventas" : "compras");

/** Dato del documento modificado: solo en NC y ND (en otro tipo no se escribe aunque venga). */
function modificado(dato: "tipo" | "serie" | "numero"): Valor {
  return (f) => (esNota(f.comprobante.tipo) ? f.datosOficiales.modificado[dato] : "");
}

/**
 * CAR del campo 4 (R-6): en ventas siempre vacío; en compras, vacío con `car: "vacio"` y, con `"propuesta"`,
 * el de la propuesta tal cual o, si falta, el armado por la Tabla 7.
 */
function carDe(f: FilaTxt, c: ContextoValor): string {
  if (esVentaCopia(f) || c.car !== "propuesta") return "";
  if (f.datosOficiales.car !== "") return f.datosOficiales.car;
  const { tipo, serie, numero } = f.comprobante;
  return armarCar(emisorCar(tipo, f.proveedor.numero, c.cabecera.rucDeclarante), tipo, serie, numero);
}

/** 043 R-5 y 060 R-3: en una NC de periodo anterior del RVIE, base e IGV pasan a los campos 16 y 18, sumados a sus descuentos. */
const vaADescuento = (f: FilaVentaCopia, c: ContextoValor): boolean =>
  c.sunat && esNcDePeriodoAnterior(f.comprobante.tipo, f.datosOficiales.modificado.fecha, c.cabecera.periodo);

/** Campo 15 o 17: el monto, o 0.00 si pasa a su descuento. */
const montoPropio = (columna: "baseGravada" | "igv"): Valor => (f, c) => (vaADescuento(venta(f), c) ? CERO : monto(venta(f).montos[columna], c));

/**
 * Campo 16 o 18: el descuento, más `columna` en una NC de periodo anterior. Una suma que no cabe en NUMERIC(14,2) sale con sus dígitos: el
 * patrón del campo la rechaza en la prevalidación, así que nunca se escribe.
 */
const montoDescuento =
  (descuento: "descuentoBase" | "descuentoIgv", columna: "baseGravada" | "igv"): Valor =>
  (f, c) => {
    const { montos, moneda } = venta(f);
    if (!vaADescuento(venta(f), c)) return monto(montos[descuento], c);
    const suma = Acumulado.de(montos[columna]).mas(Acumulado.de(montos[descuento]));
    return suma.cabe() ? monto(suma.acotado(moneda), c) : suma.toString();
  };

/** Valor de cada campo conocido; el texto va tal como llegó. */
export const VALORES: ReadonlyMap<string, Valor> = new Map<string, Valor>([
  ["periodo", (_f, c) => c.cabecera.periodo],
  ["tipoComprobante", (f) => f.comprobante.tipo],
  ["serie", (f) => f.comprobante.serie],
  ["numero", (f) => f.comprobante.numero],
  ["fechaEmision", (f) => fechaTxt(f.fechaEmision)],
  ["tipoDocProveedor", (f) => compra(f).proveedor.tipo],
  ["numeroDocProveedor", (f) => compra(f).proveedor.numero],
  ["razonSocial", (f) => compra(f).proveedor.razonSocial ?? ""],
  ["moneda", (f) => monedaDe(f)],
  // En PEN va vacío, también con origenUsd (Ratificación 4).
  ["tipoCambio", (f) => (monedaDe(f) === "USD" ? tcConTresDecimales(f.tipoCambio as string) : "")],
  ...COLUMNAS_COMPRA.filter((columna) => columna !== "isc" && columna !== "icbper").map(
    (columna): [string, Valor] => [columna, (f, c) => monto(compra(f).montos.obtener(columna), c)],
  ),
  ["isc", comun("isc")],
  ["icbper", comun("icbper")],
  ["total", comun("total")],
  // 043: comunes a los dos anexos (A.1 y A.2).
  ["rucDeclarante", (_f, c) => c.cabecera.rucDeclarante],
  ["razonSocialDeclarante", (_f, c) => c.cabecera.razonSocialDeclarante ?? ""],
  ["car", carDe],
  [
    "fechaVencimiento",
    (f) => (llevaVencimiento(libroDe(f), f.comprobante.tipo) ? fechaOpcional(f.datosOficiales.fechaVencimiento) : ""),
  ],
  ["numeroFinal", () => ""],
  ["modFecha", (f) => (esNota(f.comprobante.tipo) ? fechaOpcional(f.datosOficiales.modificado.fecha) : "")],
  ["modTipo", modificado("tipo")],
  ["modSerie", modificado("serie")],
  ["modNumero", modificado("numero")],
  ["idProyecto", () => ""],
]);

/**
 * Campos que solo existen en el RCE oficial (043, Apéndice A.1): año de la DAM, aduana del modificado y los
 * que van vacíos o en 0.00 por el alcance (F-3, campo 36 y CAR original).
 */
const VALORES_COMPRAS: ReadonlyMap<string, Valor> = new Map<string, Valor>([
  ["damAnio", (f) => (esDam(compra(f).comprobante.tipo) ? f.datosOficiales.damAnio : "")],
  [
    "modDam",
    (f) => {
      const { tipo, dam } = compra(f).datosOficiales.modificado;
      return esNota(f.comprobante.tipo) && modificadoEsDam(tipo) ? dam : "";
    },
  ],
  ["clasificacion", fijoEn(compra, "")],
  ["porcentajeParticipacion", fijoEn(compra, "")],
  ["imb", fijoEn(compra, CERO)],
  ["carOriginal", fijoEn(compra, "")],
]);

/**
 * Valor de los campos que solo existen en una venta (012b): el documento de la contraparte y su tipo
 * (el consumidor final va sin tipo) y los montos propios. 043: nombre del cliente y R-5. 060: descuentos,
 * exportación e IVAP.
 */
const VALORES_VENTAS: ReadonlyMap<string, Valor> = new Map<string, Valor>([
  // En el anexo el consumidor final («-») va sin documento y sin tipo, aunque la fila traiga un tipo (H-043-6).
  [
    "tipoDocContraparte",
    (f, c) => {
      const { tipo, numero } = venta(f).contraparte;
      return c.sunat && numero === CONSUMIDOR_FINAL ? "" : (tipo ?? "");
    },
  ],
  [
    "docContraparte",
    (f, c) => {
      const numero = venta(f).contraparte.numero;
      return c.sunat && numero === CONSUMIDOR_FINAL ? "" : numero;
    },
  ],
  ...COLUMNAS_SOLO_VENTAS.filter((columna) => columna !== "baseGravada" && columna !== "igv").map((columna): [string, Valor] => [columna, (f, c) => monto(venta(f).montos[columna], c)]),
  ["baseGravada", montoPropio("baseGravada")],
  ["igv", montoPropio("igv")],
  ["descuentoBase", montoDescuento("descuentoBase", "baseGravada")],
  ["descuentoIgv", montoDescuento("descuentoIgv", "igv")],
  ["nombreContraparte", (f) => venta(f).datosOficiales.nombreContraparte],
  ["valorExportacion", (f, c) => monto(venta(f).montos.exportacion, c)],
  ["biIvap", (f, c) => monto(venta(f).montos.baseIvap, c)],
  ["ivap", (f, c) => monto(venta(f).montos.ivap, c)],
]);

/**
 * Tipo de cada campo de valor fijo: lo escribe el sistema (periodo, fecha, moneda, TC, montos y
 * total), no el texto de la fila, así que su `tipo` solo puede ser el de ese valor. Uno distinto
 * (p. ej. un monto `ruc`) haría fallar toda fila con un error que nadie puede corregir (H-012-61).
 * Los campos de texto de la fila (serie, documento, razón social…) no tienen un tipo fijo.
 */
export const TIPOS_FIJOS: ReadonlyMap<string, TipoCampo> = new Map<string, TipoCampo>([
  ["periodo", "codigo"],
  ["fechaEmision", "fecha"],
  ["moneda", "codigo"],
  ["tipoCambio", "tc"],
  ...COLUMNAS_COMPRA.map((columna): [string, TipoCampo] => [columna, "monto"]),
  ["total", "monto"],
  // Solo los ventas reconocen estos cinco (valorDeCampo los rechaza en compras).
  ...COLUMNAS_SOLO_VENTAS.map((columna): [string, TipoCampo] => [columna, "monto"]),
  // 043.
  ["rucDeclarante", "ruc"],
  ["fechaVencimiento", "fecha"],
  ["modFecha", "fecha"],
  ["imb", "monto"],
  ["descuentoBase", "monto"],
  ["descuentoIgv", "monto"],
  ["valorExportacion", "monto"],
  ["biIvap", "monto"],
  ["ivap", "monto"],
]);

/**
 * Serializador del campo `nombre`. Lanza DefinicionFormatoInvalidaError si generarTxt no sabe
 * escribirlo: RegistroFormatos.desde lo usa para rechazar ese campo al registrar, así que todo
 * campo de un formato registrado tiene valor y «apto» siempre quiere decir «genera» (D21, H-012-24).
 */
export function valorDeCampo(nombre: string, libro: Libro = "compras"): Valor {
  const valor = VALORES.get(nombre);
  if (valor !== undefined) return valor;
  // Los campos propios de cada libro solo valen en él (013; 043 para los del RCE oficial).
  const propio = (libro === "ventas" ? VALORES_VENTAS : VALORES_COMPRAS).get(nombre);
  if (propio !== undefined) return propio;
  throw new DefinicionFormatoInvalidaError();
}
