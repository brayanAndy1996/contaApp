// Validación estricta de la entrada de evaluarReglas (plan 011, Decisiones: "Entrada estricta" y
// "Contexto estricto"). Lee cada propiedad una sola vez y devuelve copias internas: lo recibido no
// se muta ni se congela. Las marcas de 010 se comprueban solo con su API pública.
import { montoEnSoles } from "../comprobante/convertir";
import { MontosComprobante } from "../comprobante/index";
import type { ColumnaCompra, Destino } from "../comprobante/index";
import { DineroError, Money, TipoCambio, tasasIgvDe } from "../dinero/index";
import type { DocumentoMoneda, Moneda, Tolerancia, VigenciaTasa } from "../dinero/index";
import { toleranciaIgv } from "../dinero/tasas-igv";
import { DiccionarioGlosas } from "../texto/index";
import { contextoGastosInterno, contextoGastosMinimo } from "../gastos/contexto";
import type { ContextoGastosInterno } from "../gastos/contexto";
import { esFechaIso } from "../gastos/feriados";
import { difiereDelXml } from "../ubl/en-soles";
import { invalida, leerArreglo, leerObjeto } from "./estricto";
import { AVISO_XML_AJENO, AVISO_XML_MONEDA, textoTc } from "./explicaciones";
import { ORDEN_REGLAS } from "./tipos";
import type {
  Aviso,
  CifraConvertida,
  CodigoAviso,
  CodigoRegla,
  CodigoReglaMotor,
  ContextoReglas,
  ConversionXml,
  DatoRequerido,
  FilaEvaluable,
  Hallazgo,
  MontosParciales,
  OrigenUsd,
  Sugerencia,
} from "./tipos";

// ---------------------------------------------------------------- tipos internos
export interface DocNormalizado {
  readonly tipo: string;
  readonly numero: string;
  /** tipo + ":" + numero normalizado. */
  readonly clave: string;
}

export interface XmlInterno {
  readonly moneda: Moneda;
  readonly gravado: Money;
  readonly igv: Money;
  readonly noGravado: Money;
  readonly isc: Money;
  readonly icbper: Money;
  readonly total: Money;
  readonly glosas: readonly string[];
  /** 027 (S4): fecha de emisión AAAA-MM-DD válida; null si falta o no es una fecha (el XML no es confiable). */
  readonly fechaEmision: string | null;
  /** 072 (R-11): de dónde salen los montos si el XML está en dólares y se convirtió a soles; null si están tal como vienen. */
  readonly convertido: XmlConvertido | null;
}

/** Los dólares del XML y el TC de la fila con que se convirtieron. */
interface XmlConvertido {
  readonly dolares: Readonly<Record<CifraConvertida, Money>>;
  readonly tipoCambio: string;
}

export interface FilaInterna {
  readonly id: string;
  readonly proveedor: DocNormalizado;
  /** Tasas de IGV del comprobante según sus fechas (053, R-2 y R-3). */
  readonly tasas: readonly VigenciaTasa[];
  /** Tolerancia del IGV según el documento y la moneda de los montos (072, R-5). */
  readonly tolerancia: Tolerancia;
  readonly montos: MontosComprobante;
  readonly origenUsd: OrigenUsd | null;
  /** XML válido: misma identidad y moneda que los montos, o en dólares y convertido (072, R-11); si no, null. */
  readonly xml: XmlInterno | null;
  /**
   * Glosas y fecha del XML propio en la moneda de los montos o en la del documento (072, R-4): un XML en dólares no respalda montos
   * en soles, pero su texto sí vale. Solo para R-GP.
   */
  readonly glosasXml: Pick<XmlInterno, "glosas" | "fechaEmision"> | null;
  readonly aviso: Aviso | null;
}

export interface ContextoInterno {
  readonly conocidos: ReadonlySet<string>;
  readonly isc: ReadonlySet<string>;
  /** Claves de los proveedores marcados como emisores de ICBPER (033, R-ICB); vacío si no se recibió. */
  readonly icbper: ReadonlySet<string>;
  readonly diccionario: DiccionarioGlosas;
  /** Reglas apagadas por el estudio (021, RF-089); vacío si no se recibió. */
  readonly apagadas: ReadonlySet<CodigoReglaMotor>;
  /** Modo estándar (025): R-STD solo se evalúa con él. */
  readonly modoEstandar: boolean;
  /** Claves de los proveedores con regla aprendida activa (025, R-STD). */
  readonly conRegla: ReadonlySet<string>;
  /** 027 (R-GP): el contexto de gastos validado; sin `ctx.gastos`, el de 011 (diccionario del contexto, umbral 3, sin señales). */
  readonly gastos: ContextoGastosInterno;
}

// ---------------------------------------------------------------- gramáticas
const ID_FILA = /^[A-Za-z0-9_-]{1,64}$/;
const TIPO_DOC = /^[0-9A-Z]$/;
const NUMERO_DOC = /^[0-9A-Za-z-]{1,15}$/;
const TIPO_COMPROBANTE = /^[0-9]{2}$/;
/** Serie recibida: ASCII alfanumérico; se compara en mayúsculas (T13, R1b-6). */
const SERIE = /^[0-9A-Za-z]{1,4}$/;
const DIGITOS = /^[0-9]{1,20}$/;
const NUMERO_COMPROBANTE = /^[0-9]{1,8}$/;
const ESPACIOS = /\s/g;
const CEROS_IZQUIERDA = /^0+/;
/** Cota previa a cualquier transformación de los strings de identidad recibidos. */
const LARGO_MAX_TEXTO_ID = 64;

const CLAVES_FILA = ["id", "proveedor", "comprobante", "montos", "origenUsd", "xml", "fechaEmision", "fechaModificado", "documento"];
const REQUERIDAS_FILA = ["id", "proveedor", "comprobante", "fechaEmision", "montos", "documento"];
const CLAVES_DOCUMENTO = ["moneda", "tipoCambio"];
const CLAVES_DOC = ["tipo", "numero"];
const CLAVES_COMPROBANTE = ["tipo", "serie", "numero"];
const CLAVES_ORIGEN = ["montos", "tipoCambio"];
const MONTOS_XML = ["gravado", "igv", "noGravado", "isc", "icbper", "total"];
const REQUERIDAS_XML = ["proveedor", "comprobante", "moneda", ...MONTOS_XML, "glosas"];
const CLAVES_XML = [...REQUERIDAS_XML, "fechaEmision"];
const CLAVES_CONTEXTO = [
  "proveedoresConocidos",
  "proveedoresIsc",
  "proveedoresIcbper",
  "diccionario",
  "reglasApagadas",
  "modoEstandar",
  "proveedoresConRegla",
  "gastos",
];
const REQUERIDAS_CONTEXTO = ["proveedoresConocidos", "proveedoresIsc", "diccionario"];
/** Códigos que el estudio puede apagar (021): los de `ORDEN_REGLAS` y R-HIS, sin normalizar caja ni espacios. */
const CODIGOS_MOTOR: readonly CodigoReglaMotor[] = Object.freeze([...ORDEN_REGLAS, "R-HIS"]);

export { leerArreglo, leerObjeto } from "./estricto";

// ---------------------------------------------------------------- marcas de 010 y 011
export function esMoneda(m: unknown): m is Moneda {
  return m === "PEN" || m === "USD";
}

/** Money real (marca privada de 010) en `moneda`: Money.suma valida la marca y la moneda. */
export function esMoneyDe(x: unknown, moneda: Moneda): x is Money {
  try {
    Money.suma([x as Money], moneda);
    return true;
  } catch {
    // Con una instancia real estas llamadas no lanzan: cualquier error es una marca ausente.
    return false;
  }
}

/** Money real (marca privada de 010) en cualquier moneda soportada. */
export function esMoneyReal(x: unknown): x is Money {
  if (typeof x !== "object" || x === null) return false;
  const moneda: unknown = (x as { moneda?: unknown }).moneda;
  return esMoneda(moneda) && esMoneyDe(x, moneda);
}

/**
 * MontosComprobante real (marca privada de 010) y de la misma moneda que declara. Antes lo comprobaba una suma `decimal.js`
 * contra un cero; la marca privada y la moneda son exactamente lo que esa suma validaba, sin aritmética (022, RP-6).
 */
export function esMontosReal(x: unknown): x is MontosComprobante {
  if (typeof x !== "object" || x === null) return false;
  const moneda: unknown = (x as { moneda?: unknown }).moneda;
  return esMoneda(moneda) && MontosComprobante.esDeMoneda(x, moneda);
}

/** TipoCambio real: prototipo de TipoCambio (un Factor congelado no lo tiene) y marca privada. */
function esTipoCambioReal(x: unknown): x is TipoCambio {
  if (!(x instanceof TipoCambio)) return false;
  try {
    Money.cero("USD").por(x);
    return true;
  } catch {
    // Con una instancia real estas llamadas no lanzan: cualquier error es una marca ausente.
    return false;
  }
}

/** DiccionarioGlosas real: su `buscar` lee el campo privado y lanza TypeError si no lo tiene. */
function esDiccionarioReal(x: unknown): x is DiccionarioGlosas {
  if (typeof x !== "object" || x === null) return false;
  try {
    DiccionarioGlosas.prototype.buscar.call(x, ["abc"]);
    return true;
  } catch {
    // Con una instancia real estas llamadas no lanzan: cualquier error es una marca ausente.
    return false;
  }
}

// ---------------------------------------------------------------- documentos
/**
 * Qué hacer con un campo de identidad fuera de gramática o de longitud: en la fila (y en el
 * contexto) es una entrada inválida; en el XML, el XML es ajeno (T15, CA-11: no aborta el lote).
 */
type SiFuera = "lanza" | "nula";

function fuera(si: SiFuera): null {
  return si === "lanza" ? invalida() : null;
}

/** String (si no, forma inválida en cualquier caso) dentro de la cota previa a transformarlo. */
function textoId(x: unknown, si: SiFuera): string | null {
  if (typeof x !== "string") invalida();
  return (x as string).length > LARGO_MAX_TEXTO_ID ? fuera(si) : (x as string);
}

function docProveedor(o: unknown, si: SiFuera): DocNormalizado | null {
  const v = leerObjeto(o, CLAVES_DOC);
  const tipo = textoId(v.get("tipo"), si);
  const crudo = textoId(v.get("numero"), si);
  if (tipo === null || crudo === null) return null;
  const numero = crudo.replace(ESPACIOS, "");
  if (!TIPO_DOC.test(tipo) || !NUMERO_DOC.test(numero)) return fuera(si);
  const n = numero.toUpperCase();
  return Object.freeze({ tipo, numero: n, clave: `${tipo}:${n}` });
}

/** DocProveedor normalizado: numero sin espacios y en mayúsculas (solo ASCII antes de pasar). */
export function normalizarProveedor(o: unknown): DocNormalizado {
  return docProveedor(o, "lanza") as DocNormalizado;
}

interface ComprobanteNormalizado {
  readonly tipo: string;
  /** tipo-serie-numero normalizados. */
  readonly clave: string;
}

/**
 * Tipo y clave del comprobante: tipo, serie en mayúsculas y numero sin ceros a la izquierda. Un campo
 * fuera de gramática o de longitud: la fila es inválida; en el XML devuelve null (XML_AJENO sin
 * abortar el lote: R1b-6 para la serie, T15 para tipo y número).
 */
function leerComprobante(o: unknown, si: SiFuera): ComprobanteNormalizado | null {
  const v = leerObjeto(o, CLAVES_COMPROBANTE);
  const tipo = textoId(v.get("tipo"), si);
  const serie = textoId(v.get("serie"), si);
  const digitos = textoId(v.get("numero"), si);
  if (tipo === null || serie === null || digitos === null) return null;
  if (!TIPO_COMPROBANTE.test(tipo) || !DIGITOS.test(digitos) || !SERIE.test(serie)) return fuera(si);
  const numero = digitos.replace(CEROS_IZQUIERDA, "") || "0";
  if (!NUMERO_COMPROBANTE.test(numero)) return fuera(si);
  return { tipo, clave: `${tipo}-${serie.toUpperCase()}-${numero}` };
}

// ---------------------------------------------------------------- partes de la fila
function leerOrigenUsd(o: unknown, monedaFila: Moneda): OrigenUsd {
  const v = leerObjeto(o, CLAVES_ORIGEN);
  const montos = v.get("montos");
  const tipoCambio = v.get("tipoCambio");
  if (monedaFila !== "PEN" || !esMontosReal(montos) || montos.moneda !== "USD") invalida();
  if (!esTipoCambioReal(tipoCambio)) invalida();
  return Object.freeze({ montos: montos as MontosComprobante, tipoCambio: tipoCambio as TipoCambio });
}

/** Moneda y TC del documento (072). Un TC mal escrito no invalida la fila: lo señala la prevalidación. */
function leerDocumento(o: unknown): DocumentoMoneda {
  const v = leerObjeto(o, CLAVES_DOCUMENTO);
  const moneda = v.get("moneda");
  const tipoCambio = v.get("tipoCambio");
  if (!esMoneda(moneda) || (tipoCambio !== null && typeof tipoCambio !== "string")) return invalida();
  return { moneda, tipoCambio };
}

interface XmlLeido {
  /** null: documento fuera de gramática (XML ajeno). */
  readonly proveedor: string | null;
  /** null: tipo, serie o número fuera de gramática (XML ajeno). */
  readonly comprobante: string | null;
  /** Todos los montos están en `datos.moneda`. */
  readonly monedaUnica: boolean;
  readonly datos: XmlInterno;
}

function leerXml(o: unknown): XmlLeido {
  const v = leerObjeto(o, CLAVES_XML, REQUERIDAS_XML);
  const proveedor = docProveedor(v.get("proveedor"), "nula")?.clave ?? null;
  const comprobante = leerComprobante(v.get("comprobante"), "nula")?.clave ?? null;
  const moneda = v.get("moneda");
  if (!esMoneda(moneda)) return invalida();
  // Montos reales en cualquier moneda: un XML con montos en otra moneda que la fila (o mezclados)
  // no es una entrada inválida sino un XML_MONEDA.
  const montos = new Map<string, Money>();
  let monedaUnica = true;
  for (const k of MONTOS_XML) {
    const m = v.get(k);
    if (!esMoneyReal(m)) invalida();
    montos.set(k, m as Money);
    monedaUnica = monedaUnica && (m as Money).moneda === moneda;
  }
  const glosas: string[] = [];
  for (const g of leerArreglo(v.get("glosas"))) {
    if (typeof g !== "string") invalida();
    glosas.push(g as string);
  }
  const m = (k: string): Money => montos.get(k) as Money;
  // 027: opcional; si no es texto la forma es inválida; si es texto pero no una fecha, no hay fecha (S4 no suma).
  const fecha = v.get("fechaEmision");
  if (fecha !== undefined && typeof fecha !== "string") invalida();
  const fechaEmision = typeof fecha === "string" && esFechaIso(fecha) ? fecha : null;
  return {
    proveedor,
    comprobante,
    monedaUnica,
    datos: Object.freeze({
      moneda,
      gravado: m("gravado"),
      igv: m("igv"),
      noGravado: m("noGravado"),
      isc: m("isc"),
      icbper: m("icbper"),
      total: m("total"),
      glosas: Object.freeze(glosas),
      fechaEmision,
      convertido: null,
    }),
  };
}

/**
 * El XML en dólares de un documento en dólares con montos en soles, convertido con el TC de la fila (072, R-11), como
 * `totalesEnSoles`: cada cifra por separado y total = suma. `ResumenXml` no trae los otros tributos: son lo que falta para el total.
 * `null` si no hay TC válido o algo se sale de NUMERIC(14,2).
 */
function convertirXml(x: XmlInterno, tc: string | null): XmlInterno | null {
  try {
    const cambio = TipoCambio.desde(tc ?? "");
    const otros = x.total.restar(Money.suma([x.gravado, x.igv, x.noGravado, x.isc, x.icbper], x.moneda));
    const soles = {
      gravado: montoEnSoles(x.gravado, cambio),
      igv: montoEnSoles(x.igv, cambio),
      noGravado: montoEnSoles(x.noGravado, cambio),
      isc: montoEnSoles(x.isc, cambio),
      icbper: montoEnSoles(x.icbper, cambio),
    };
    const { gravado, igv, isc, icbper } = x;
    return Object.freeze({
      ...x,
      ...soles,
      moneda: "PEN",
      total: Money.suma([...Object.values(soles), montoEnSoles(otros, cambio)], "PEN"),
      convertido: Object.freeze({ dolares: Object.freeze({ gravado, igv, isc, icbper }), tipoCambio: textoTc(cambio) }),
    });
  } catch (e) {
    if (e instanceof DineroError) return null;
    throw e;
  }
}

function aviso(filaId: string, codigo: CodigoAviso, explicacion: string): Aviso {
  return Object.freeze({ filaId, codigo, explicacion });
}

function leerFila(o: unknown): FilaInterna {
  const v = leerObjeto(o, CLAVES_FILA, REQUERIDAS_FILA);
  const id = v.get("id");
  if (typeof id !== "string" || !ID_FILA.test(id)) return invalida();
  const proveedor = normalizarProveedor(v.get("proveedor"));
  const comprobante = leerComprobante(v.get("comprobante"), "lanza") as ComprobanteNormalizado;
  // 053: la fecha de emisión es obligatoria (plan D-1); sin ella la fila se miraría solo a 18 %.
  const emision = v.get("fechaEmision");
  const modificado = v.get("fechaModificado");
  if (typeof emision !== "string" || (modificado !== undefined && typeof modificado !== "string")) return invalida();
  const tasas = tasasIgvDe({ tipo: comprobante.tipo, emision, modificado });
  const montos = v.get("montos");
  if (!esMontosReal(montos)) return invalida();
  const documento = leerDocumento(v.get("documento"));
  const tolerancia = toleranciaIgv(montos.moneda, documento);
  const origenUsd = v.has("origenUsd") ? leerOrigenUsd(v.get("origenUsd"), montos.moneda) : null;

  let xml: XmlInterno | null = null;
  let glosasXml: XmlInterno | null = null;
  let av: Aviso | null = null;
  if (v.has("xml")) {
    const leido = leerXml(v.get("xml"));
    if (leido.proveedor !== proveedor.clave || leido.comprobante !== comprobante.clave) {
      av = aviso(id, "XML_AJENO", AVISO_XML_AJENO);
    } else if (!leido.monedaUnica || leido.datos.moneda !== montos.moneda) {
      if (leido.monedaUnica && leido.datos.moneda === documento.moneda) {
        glosasXml = leido.datos;
        // Montos en soles de un documento en dólares: el XML entra convertido.
        if (montos.moneda === "PEN") xml = convertirXml(leido.datos, documento.tipoCambio);
      }
      if (xml === null) av = aviso(id, "XML_MONEDA", AVISO_XML_MONEDA);
    } else {
      xml = leido.datos;
      glosasXml = xml;
    }
  }
  return Object.freeze({ id, proveedor, tasas, tolerancia, montos, origenUsd, xml, glosasXml, aviso: av });
}

// ---------------------------------------------------------------- API interna
/** Filas validadas (ids únicos), en el orden recibido. */
export function validarFilas(filas: readonly FilaEvaluable[]): FilaInterna[] {
  const ids = new Set<string>();
  const salida: FilaInterna[] = [];
  for (const o of leerArreglo(filas)) {
    const f = leerFila(o);
    if (ids.has(f.id)) invalida();
    ids.add(f.id);
    salida.push(f);
  }
  return salida;
}

function clavesDe(a: unknown): ReadonlySet<string> {
  const claves = new Set<string>();
  for (const d of leerArreglo(a)) claves.add(normalizarProveedor(d).clave);
  return claves;
}

/** `reglasApagadas` (021): ausente o `undefined` = ninguna; si no, arreglo de códigos de `CodigoReglaMotor` exactos. */
function leerApagadas(a: unknown): ReadonlySet<CodigoReglaMotor> {
  const apagadas = new Set<CodigoReglaMotor>();
  if (a === undefined) return apagadas;
  for (const c of leerArreglo(a)) {
    if (typeof c !== "string" || !CODIGOS_MOTOR.includes(c as CodigoReglaMotor)) invalida();
    apagadas.add(c as CodigoReglaMotor);
  }
  return apagadas;
}

/** `modoEstandar` (025): ausente o `undefined` = false; si no, booleano estricto. */
function leerModoEstandar(x: unknown): boolean {
  if (x === undefined) return false;
  if (typeof x !== "boolean") invalida();
  return x as boolean;
}

/**
 * Contexto validado: sin claves extra, documentos válidos, diccionario real, códigos apagados conocidos, (025) modo estándar
 * booleano con proveedores con regla válidos (ausentes = false y ninguno) y (027) contexto de gastos estricto.
 */
export function validarContexto(ctx: ContextoReglas): ContextoInterno {
  const v = leerObjeto(ctx, CLAVES_CONTEXTO, REQUERIDAS_CONTEXTO);
  const conocidos = clavesDe(v.get("proveedoresConocidos"));
  const isc = clavesDe(v.get("proveedoresIsc"));
  // 033: `proveedoresIcbper` ausente o `undefined` = ninguno; si no, documentos válidos como los de `proveedoresIsc`.
  const icbperCrudo = v.get("proveedoresIcbper");
  const icbper = icbperCrudo === undefined ? new Set<string>() : clavesDe(icbperCrudo);
  const diccionario = v.get("diccionario");
  if (!esDiccionarioReal(diccionario)) return invalida();
  const apagadas = leerApagadas(v.get("reglasApagadas"));
  const modoEstandar = leerModoEstandar(v.get("modoEstandar"));
  const conReglaCruda = v.get("proveedoresConRegla");
  const conRegla = conReglaCruda === undefined ? new Set<string>() : clavesDe(conReglaCruda);
  // 027: `gastos` ausente o `undefined` = la R-GP de 011; si no, el contexto estricto de `validarContextoGastos`.
  const gastosCrudo = v.get("gastos");
  const gastos = gastosCrudo === undefined ? contextoGastosMinimo(diccionario) : contextoGastosInterno(gastosCrudo);
  return Object.freeze({ conocidos, isc, icbper, diccionario, apagadas, modoEstandar, conRegla, gastos });
}

// ---------------------------------------------------------------- piezas internas de las reglas
export interface ParDestino {
  readonly destino: Destino;
  readonly bi: ColumnaCompra;
  readonly igv: ColumnaCompra;
}

/** Destinos en su orden de salida (DG, DGNG, DNG) con su par BI/IGV. */
export const PARES_DESTINO: readonly ParDestino[] = Object.freeze([
  Object.freeze({ destino: "DG", bi: "biDg", igv: "igvDg" }),
  Object.freeze({ destino: "DGNG", bi: "biDgng", igv: "igvDgng" }),
  Object.freeze({ destino: "DNG", bi: "biDng", igv: "igvDng" }),
] as const);

/** La cifra del XML no es la de la fila; si se convirtió, un céntimo es redondeo y no cuenta (072, R-11). */
export function difiereDeFila(xml: XmlInterno, fila: Money, delXml: Money): boolean {
  return xml.convertido === null ? !fila.igual(delXml) : difiereDelXml(fila, delXml, 1);
}

/**
 * Lo que se mueve desde `columna` si según el XML faltan `dif`: con el XML convertido, una columna a un céntimo de `dif` es ese mismo
 * monto y se mueve entera, sin dejar ni inventar el céntimo (072, R-11). Si no, `dif`.
 */
export function montoAMover(xml: XmlInterno, columna: Money, dif: Money): Money {
  return difiereDeFila(xml, columna, dif) ? dif : columna;
}

/** De dónde sale una cifra del XML, para la explicación y la sugerencia; `undefined` si no se convirtió. */
export function conversionDe(xml: XmlInterno, cifra: CifraConvertida): ConversionXml | undefined {
  const c = xml.convertido;
  return c === null ? undefined : Object.freeze({ cifra, dolares: c.dolares[cifra], tipoCambio: c.tipoCambio });
}

/** Hallazgo nuevo y congelado (también su sugerencia y sus lecturas). */
export function crearHallazgo(h: {
  filaId: string;
  regla: CodigoRegla;
  destino: Destino | null;
  explicacion: string;
  sugerencia: Sugerencia | null;
  requiereConfirmacion: boolean;
  dato: DatoRequerido | null;
  lecturas: MontosParciales;
}): Hallazgo {
  const sugerencia = h.sugerencia === null ? null : Object.freeze({ ...h.sugerencia });
  if (sugerencia !== null && sugerencia.tipo === "ajustar") {
    Object.freeze(sugerencia.valores);
  }
  return Object.freeze({
    filaId: h.filaId,
    regla: h.regla,
    destino: h.destino,
    explicacion: h.explicacion,
    sugerencia,
    requiereConfirmacion: h.requiereConfirmacion,
    dato: h.dato,
    lecturas: Object.freeze({ ...h.lecturas }),
  });
}
