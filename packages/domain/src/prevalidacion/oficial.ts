// Condicionales de los formatos oficiales (043 R-4, C-2 a C-4; plan, Apéndice A). Solo rigen con un formato que
// tiene `codigoLibro`. Cada dato que falta es un error con su código y el nombre de campo del anexo; nunca se
// inventa un valor. Un dato que viene con mala forma no se repite aquí: lo rechaza el patrón de su campo.
import { Money, redondearSunat } from "../dinero/index";
import {
  BOLETAS,
  esDam,
  esNcDePeriodoAnterior,
  esNota,
  exigeClienteSiempre,
  llevaVencimiento,
  mesDe,
  modificadoEsDam,
  periodoSiguiente,
} from "../formatos/condiciones";
import type { CabeceraTxt, FormatoTxt } from "../formatos/tipos";
import { tipoCambioDe } from "./aritmetica";
import { esVentaCopia } from "./entrada";
import type { FilaTxt, FilaVentaCopia } from "./entrada";
import { crearError } from "./errores";
import {
  DAM_ANIO_INVALIDO,
  FALTA_NOMBRE_CLIENTE,
  FALTA_VENCIMIENTO,
  descuentoPositivo,
  descuentoSinSigno,
  faltaDocModificado,
  fechaInvalidaEn,
  fechaPosteriorEn,
  obligatorio,
} from "./explicaciones";
import { esFechaValida } from "./fecha";
import type { CodigoError, ErrorPrevalidacion } from "./tipos";

/** Año de la DAM con forma válida; si no la tiene, el patrón ANIO del campo da el error. */
const ANIO = /^[0-9]{4}$/;
/** La DAM empieza en 1982 (A.1: «> 1981»). */
const PRIMER_ANIO_DAM = "1982";
/** Desde este total una boleta pide el cliente (C-3), en soles. */
const UMBRAL_CLIENTE = "700.00";
const CONSUMIDOR_FINAL = "-";

type Agregar = (codigo: CodigoError, campo: string, explicacion: string) => void;

/** Vencimiento o fecha de pago (C-2): falta, o es posterior al límite (14: mes siguiente; el resto: el periodo). */
function vencimiento(f: FilaTxt, cabecera: CabeceraTxt, agregar: Agregar): void {
  const tipo = f.comprobante.tipo;
  if (!llevaVencimiento(cabecera.libro, tipo)) return;
  const fecha = f.datosOficiales.fechaVencimiento;
  if (fecha === "") {
    agregar("FALTA_VENCIMIENTO", "fechaVencimiento", FALTA_VENCIMIENTO);
    return;
  }
  if (!esFechaValida(fecha)) {
    agregar("FECHA_INVALIDA", "fechaVencimiento", fechaInvalidaEn("fechaVencimiento"));
    return;
  }
  const limite = tipo === "14" ? periodoSiguiente(cabecera.periodo) : cabecera.periodo;
  if (mesDe(fecha) > limite) {
    agregar("FECHA_POSTERIOR_AL_PERIODO", "fechaVencimiento", fechaPosteriorEn("fechaVencimiento", limite));
  }
}

/** Documento modificado de NC y ND (C-4): un error por cada dato que falta; su fecha no pasa del periodo. */
function documentoModificado(f: FilaTxt, cabecera: CabeceraTxt, agregar: Agregar): void {
  if (!esNota(f.comprobante.tipo)) return;
  const m = f.datosOficiales.modificado;
  const datos: readonly (readonly [string, string])[] = [
    ["modFecha", m.fecha],
    ["modTipo", m.tipo],
    ["modSerie", m.serie],
    ["modNumero", m.numero],
  ];
  for (const [campo, valor] of datos) if (valor === "") agregar("FALTA_DOC_MODIFICADO", campo, faltaDocModificado(campo));
  // RCE campo 31: el código de aduana cuando lo modificado es una DAM (50 o 52).
  if (cabecera.libro === "compras" && modificadoEsDam(m.tipo) && m.dam === "") {
    agregar("FALTA_DOC_MODIFICADO", "modDam", faltaDocModificado("modDam"));
  }
  if (m.fecha !== "" && !esFechaValida(m.fecha)) agregar("FECHA_INVALIDA", "modFecha", fechaInvalidaEn("modFecha"));
  else if (m.fecha !== "" && mesDe(m.fecha) > cabecera.periodo) {
    agregar("FECHA_POSTERIOR_AL_PERIODO", "modFecha", fechaPosteriorEn("modFecha", cabecera.periodo));
  }
}

/** Año de la DAM o DSI (RCE 50 a 54): presente, > 1981 y no posterior al año del periodo. */
function anioDam(f: FilaTxt, cabecera: CabeceraTxt, agregar: Agregar): void {
  if (cabecera.libro !== "compras" || !esDam(f.comprobante.tipo)) return;
  const anio = f.datosOficiales.damAnio;
  const fueraDeRango = ANIO.test(anio) && (anio < PRIMER_ANIO_DAM || anio > cabecera.periodo.slice(0, 4));
  if (anio === "" || fueraDeRango) agregar("DAM_ANIO", "damAnio", DAM_ANIO_INVALIDO);
}

/**
 * Total de la venta en soles ≥ 700.00. En USD se convierte con su TC (punto [B] 6 del apéndice: el umbral en
 * USD se confirma con el PVSIRE); sin TC válido no se exige (la fila ya tiene su error de TC).
 */
function totalDesdeUmbral(f: FilaVentaCopia): boolean {
  const total = f.montos.total;
  if (f.moneda === "PEN") return total.comparar(Money.desde(UMBRAL_CLIENTE, "PEN")) >= 0;
  const tc = f.tipoCambio === null ? null : tipoCambioDe(f.tipoCambio);
  if (tc === null) return false;
  try {
    const enSoles = redondearSunat(total.por(tc));
    return enSoles.comparar(Money.desde(UMBRAL_CLIENTE, enSoles.moneda)) >= 0;
  } catch {
    // Fuera del rango de Money: con más razón supera el umbral.
    return true;
  }
}

/** Mayor que 0.00 (no basta «no negativo»). */
const positivo = (m: Money): boolean => !m.esCero() && !m.esNegativo();

/**
 * RVIE campos 11 a 13 (C-3): facturas y demás tipos no exceptuados, y boletas 03/12 desde 700.00. Con una exportación mayor que 0 son
 * opcionales (060, R-5).
 */
function cliente(f: FilaVentaCopia, agregar: Agregar): void {
  if (positivo(f.montos.exportacion)) return;
  const tipo = f.comprobante.tipo;
  const exige = exigeClienteSiempre(tipo) || (BOLETAS.has(tipo) && totalDesdeUmbral(f));
  if (!exige) return;
  if (f.contraparte.tipo === null || f.contraparte.tipo === "") {
    agregar("CAMPO_OBLIGATORIO", "tipoDocContraparte", obligatorio("tipoDocContraparte"));
  }
  if (f.contraparte.numero === "" || f.contraparte.numero === CONSUMIDOR_FINAL) {
    agregar("CAMPO_OBLIGATORIO", "docContraparte", obligatorio("docContraparte"));
  }
  // Solo espacios no es un nombre (H-043-7).
  if (f.datosOficiales.nombreContraparte.trim() === "") agregar("FALTA_NOMBRE_CLIENTE", "nombreContraparte", FALTA_NOMBRE_CLIENTE);
}

/**
 * Los campos 16 y 18 son negativos (H-043-8): un descuento positivo es un error en cualquier tipo (060, R-2) y, en una NC de periodo
 * anterior, que lleva allí la base y el IGV (R-5), también lo es una base o un IGV positivos. No se escribe un descuento positivo ni se
 * le cambia el signo: lo corrige el contador. Un solo error por campo.
 */
function descuentos(f: FilaVentaCopia, cabecera: CabeceraTxt, agregar: Agregar): void {
  const m = f.montos;
  const ncAnterior = esNcDePeriodoAnterior(f.comprobante.tipo, f.datosOficiales.modificado.fecha, cabecera.periodo);
  const mirar = (campo: "descuentoBase" | "descuentoIgv", suyo: Money): void => {
    if (positivo(m[campo])) agregar("PATRON", campo, descuentoSinSigno(campo));
    else if (ncAnterior && positivo(suyo)) agregar("PATRON", campo, descuentoPositivo(campo));
  };
  mirar("descuentoBase", m.baseGravada);
  mirar("descuentoIgv", m.igv);
}

/** Errores de las condicionales del formato oficial para una fila generable; [] con un formato sin `codigoLibro`. */
export function erroresOficiales(f: FilaTxt, formato: FormatoTxt, cabecera: CabeceraTxt): ErrorPrevalidacion[] {
  if (formato.codigoLibro === undefined) return [];
  const errores: ErrorPrevalidacion[] = [];
  const agregar: Agregar = (codigo, campo, explicacion) => {
    errores.push(crearError({ filaId: f.id, codigo, campo, explicacion }));
  };
  vencimiento(f, cabecera, agregar);
  documentoModificado(f, cabecera, agregar);
  anioDam(f, cabecera, agregar);
  if (esVentaCopia(f)) {
    cliente(f, agregar);
    descuentos(f, cabecera, agregar);
  }
  return errores;
}
