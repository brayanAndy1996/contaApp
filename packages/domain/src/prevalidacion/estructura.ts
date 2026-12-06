// Estructura de cada fila contra el formato (D13, CA-5; plan, Ratificación 2, 3, 10 y 11): cada
// campo del formato con validarCampo, con el mismo valor que escribe generarTxt (los textos sin
// recortar, normalizar ni transliterar; H-012-23), el RUC del proveedor con validarRuc cuando el
// documento es tipo 6, y la fecha de emisión.
import { validarCampo } from "../formatos/campos";
import type { CabeceraTxt, CampoTxt, CodigoCampo, FormatoTxt } from "../formatos/tipos";
import { contextoValor, valorDeCampo } from "../formatos/valores";
import type { ContextoValor } from "../formatos/valores";
import type { Entero } from "../texto/entero";
import { tipoCambioDe } from "./aritmetica";
import { esVentaCopia, monedaDe } from "./entrada";
import type { FilaTxt } from "./entrada";
import { crearError } from "./errores";
import { esFechaValida } from "./fecha";
import { erroresOficiales } from "./oficial";
import {
  FECHA_INVALIDA,
  caracterNoPermitido,
  fechaPosterior,
  longitud,
  obligatorio,
  patron,
  rucInvalido,
} from "./explicaciones";
import type { CodigoError, ErrorPrevalidacion } from "./tipos";

/** Códigos que son «error de estructura»: esas filas no pasan a evaluarReglas (Ratificación 10). */
export const CODIGOS_ESTRUCTURA: ReadonlySet<CodigoError> = new Set<CodigoError>([
  "CAMPO_OBLIGATORIO",
  "LONGITUD",
  "PATRON",
  "CARACTER_NO_PERMITIDO",
  "RUC_INVALIDO",
]);

/** Documento de identidad del proveedor que es RUC (se valida con su dígito verificador). */
const TIPO_DOC_RUC = "6";

/** `U+XXXX` del punto de código que empieza en `posicion`. */
export function puntoDeCodigo(valor: string, posicion: Entero): string {
  return `U+${(valor.codePointAt(posicion) as Entero).toString(16).toUpperCase().padStart(4, "0")}`;
}

/** Explicación de un error de validarCampo (o de validarRuc en la cabecera). */
export function explicarCampo(codigo: CodigoCampo, campo: CampoTxt, valor: string, posicion: Entero | null): string {
  switch (codigo) {
    case "CAMPO_OBLIGATORIO":
      return obligatorio(campo.nombre);
    case "LONGITUD":
      return longitud(campo.nombre, campo.longitudMax);
    case "PATRON":
      return patron(campo.nombre);
    case "RUC_INVALIDO":
      return rucInvalido(campo.nombre);
    case "CARACTER_NO_PERMITIDO":
      // validarCampo siempre da la posición del carácter ofensor con este código.
      return caracterNoPermitido(campo.nombre, posicion as Entero, puntoDeCodigo(valor, posicion as Entero));
  }
}

const tcValido = (tc: string | null): boolean => tc !== null && tipoCambioDe(tc) !== null;
const fechaMala = (fecha: string): boolean => fecha !== "" && !esFechaValida(fecha);

/**
 * Campos que salen de la cabecera y van igual en cada línea: se validan una sola vez, con `filaId: null`
 * (validarCabecera; el RUC del declarante, en prevalidarCopia).
 */
const CAMPOS_CABECERA: ReadonlySet<string> = new Set(["periodo", "rucDeclarante", "razonSocialDeclarante"]);

/**
 * Valor que generarTxt escribiría en el campo, o `null` si no se valida aquí: los de la cabecera, una
 * fecha o un TC de USD que ya tienen su propio error (FECHA_INVALIDA, USD_SIN_TC o TC_INVALIDO). Todo
 * campo registrado tiene valor (D21).
 */
function valorDe(f: FilaTxt, nombre: string, contexto: ContextoValor): string | null {
  if (CAMPOS_CABECERA.has(nombre)) return null;
  if (nombre === "fechaEmision" && !esFechaValida(f.fechaEmision)) return null;
  // 043 (H-043-4): una fecha de los datos oficiales que no es AAAA-MM-DD ya tiene su FECHA_INVALIDA (oficial.ts).
  if (nombre === "fechaVencimiento" && fechaMala(f.datosOficiales.fechaVencimiento)) return null;
  if (nombre === "modFecha" && fechaMala(f.datosOficiales.modificado.fecha)) return null;
  if (nombre === "tipoCambio" && monedaDe(f) === "USD" && !tcValido(f.tipoCambio)) return null;
  return valorDeCampo(nombre, contexto.cabecera.libro)(f, contexto);
}

/** Error de validarCampo de un campo del formato con su valor, o `null`. */
function errorDeCampo(filaId: string | null, campo: CampoTxt, valor: string, formato: FormatoTxt): ErrorPrevalidacion | null {
  const e = validarCampo(valor, campo, formato);
  if (e === null) return null;
  return crearError({ filaId, codigo: e.codigo, campo: campo.nombre, explicacion: explicarCampo(e.codigo, campo, valor, e.posicion) });
}

/**
 * Definición con la que se valida el campo en esta fila: el documento del proveedor tipo 6 se valida
 * como RUC, y la obligatoriedad de `tipoCambio` rige solo en USD (D23): en PEN el TC se escribe
 * «» (Ratificación 4) y un TC no nulo ya es TC_INVALIDO (Ratificación 8).
 */
function definicionPara(f: FilaTxt, campo: CampoTxt, formato: FormatoTxt): CampoTxt {
  if (campo.nombre === "numeroDocProveedor" && !esVentaCopia(f) && f.proveedor.tipo === TIPO_DOC_RUC) {
    return { ...campo, tipo: "ruc" };
  }
  // 043 (H-043-5): en el RVIE oficial el documento del cliente tipo 6 también es un RUC con dígito verificador.
  if (campo.nombre === "docContraparte" && formato.codigoLibro !== undefined && esVentaCopia(f) && f.contraparte.tipo === TIPO_DOC_RUC) {
    return { ...campo, tipo: "ruc" };
  }
  if (campo.nombre === "tipoCambio" && campo.obligatorio && monedaDe(f) !== "USD") return { ...campo, obligatorio: false };
  return campo;
}

/**
 * Errores de todos los campos de la fila contra el formato, en su orden: los textos tal como
 * llegaron y, además, fecha, moneda, TC, montos y total tal como se serializan (H-012-23).
 */
function camposDe(f: FilaTxt, formato: FormatoTxt, cabecera: CabeceraTxt): ErrorPrevalidacion[] {
  const errores: ErrorPrevalidacion[] = [];
  const contexto = contextoValor(cabecera, formato);
  for (const campo of formato.campos) {
    const valor = valorDe(f, campo.nombre, contexto);
    if (valor === null) continue;
    const definicion = definicionPara(f, campo, formato);
    const e = errorDeCampo(f.id, definicion, valor, formato);
    if (e !== null) errores.push(e);
  }
  return errores;
}

/**
 * Campos de la cabecera que van a cada línea (el periodo y, en los oficiales, la razón social del declarante),
 * una sola vez y con `filaId: null`. El RUC del declarante lo valida prevalidarCopia.
 */
export function validarCabecera(cabecera: CabeceraTxt, formato: FormatoTxt): ErrorPrevalidacion[] {
  const errores: ErrorPrevalidacion[] = [];
  for (const campo of formato.campos) {
    let valor: string;
    if (campo.nombre === "periodo") valor = cabecera.periodo;
    else if (campo.nombre === "razonSocialDeclarante") valor = cabecera.razonSocialDeclarante ?? "";
    else continue;
    const e = errorDeCampo(null, campo, valor, formato);
    if (e !== null) errores.push(e);
  }
  return errores;
}

// ---------------------------------------------------------------- fecha de emisión
export { esFechaValida } from "./fecha";

function fechaDe(f: FilaTxt, periodo: string): ErrorPrevalidacion[] {
  if (!esFechaValida(f.fechaEmision)) {
    return [crearError({ filaId: f.id, codigo: "FECHA_INVALIDA", campo: "fechaEmision", explicacion: FECHA_INVALIDA })];
  }
  // El día ya existe en su mes: basta comparar AAAAMM. Una fecha anterior al periodo es válida.
  const mes = f.fechaEmision.slice(0, 4) + f.fechaEmision.slice(5, 7);
  if (mes <= periodo) return [];
  return [
    crearError({
      filaId: f.id,
      codigo: "FECHA_POSTERIOR_AL_PERIODO",
      campo: "fechaEmision",
      explicacion: fechaPosterior(periodo),
    }),
  ];
}

/** Errores de estructura y de fecha de una fila no excluida (compras o ventas, 012b). */
export function validarEstructura(f: FilaTxt, formato: FormatoTxt, cabecera: CabeceraTxt): ErrorPrevalidacion[] {
  return [...camposDe(f, formato, cabecera), ...fechaDe(f, cabecera.periodo), ...erroresOficiales(f, formato, cabecera)];
}
