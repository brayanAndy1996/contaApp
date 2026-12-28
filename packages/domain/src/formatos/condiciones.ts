// Condiciones por tipo de comprobante de los formatos oficiales (043, plan Apéndice A y R-4, R-5). Las usan
// valores.ts (qué se escribe) y la prevalidación (qué falta): así lo que se exige es lo que se escribe.
// Solo texto: los periodos AAAAMM y las fechas AAAA-MM-DD se comparan como cadenas del mismo largo.
import { esFechaValida } from "../prevalidacion/fecha";
import type { Libro } from "./tipos";

/** NC y ND con documento modificado (C-4: 97 y 98 no se admiten en el reemplazo). */
const NOTAS: ReadonlySet<string> = new Set(["07", "08", "87", "88"]);
/** Notas de crédito: las únicas que pueden ir a los campos 16 y 18 del RVIE (R-5). */
const NOTAS_CREDITO: ReadonlySet<string> = new Set(["07", "87"]);
/** DAM y DSI (RCE): año en el campo 9 y fecha de pago en el 6. */
const DAM: ReadonlySet<string> = new Set(["50", "51", "52", "53", "54"]);
/** Tipos con fecha de vencimiento o de pago en el campo 6 (C-2). */
const VENCIMIENTO_RCE: ReadonlySet<string> = new Set(["14", "46", ...DAM]);
const VENCIMIENTO_RVIE: ReadonlySet<string> = new Set(["14"]);
/** Documento modificado que es una DAM con código de aduana (RCE campo 31). */
const MODIFICADO_DAM: ReadonlySet<string> = new Set(["50", "52"]);

/** RVIE campos 11 a 13 (C-3): tipos en los que el cliente es opcional, salvo 03/12 de 700.00 o más. */
const CLIENTE_OPCIONAL: ReadonlySet<string> = new Set([
  "00", "03", "05", "06", "07", "08", "11", "12", "13", "14", "15", "16", "18", "19", "23", "28", "30", "34", "35",
  "36", "37", "55", "56", "64", "87", "88",
]);
/** Boletas y tickets: piden cliente desde este total (C-3). */
export const BOLETAS: ReadonlySet<string> = new Set(["03", "12"]);

export const esNota = (tipo: string): boolean => NOTAS.has(tipo);
export const esNotaCredito = (tipo: string): boolean => NOTAS_CREDITO.has(tipo);
export const esDam = (tipo: string): boolean => DAM.has(tipo);
export const modificadoEsDam = (tipoModificado: string): boolean => MODIFICADO_DAM.has(tipoModificado);

/** ¿El tipo lleva fecha de vencimiento o de pago en el campo 6? */
export function llevaVencimiento(libro: Libro, tipo: string): boolean {
  return (libro === "compras" ? VENCIMIENTO_RCE : VENCIMIENTO_RVIE).has(tipo);
}

/** ¿El RVIE exige el cliente (campos 11 a 13) sin mirar el total? Las boletas dependen del total. */
export function exigeClienteSiempre(tipo: string): boolean {
  return !CLIENTE_OPCIONAL.has(tipo);
}

/** AAAAMM de una fecha AAAA-MM-DD. */
export const mesDe = (fecha: string): string => fecha.slice(0, 4) + fecha.slice(5, 7);

/** Periodo AAAAMM siguiente (diciembre pasa al enero del año siguiente). Solo texto. */
export function periodoSiguiente(periodo: string): string {
  const anio = periodo.slice(0, 4);
  const mes = periodo.slice(4, 6);
  if (mes === "12") return `${(BigInt(anio) + 1n).toString().padStart(4, "0")}01`;
  return anio + (BigInt(mes) + 1n).toString().padStart(2, "0");
}

/**
 * R-5 (Apéndice A.2): NC (07, 87) cuyo documento modificado es de un periodo anterior al de la cabecera. Sin una
 * fecha válida no lo es (la prevalidación ya da el error del documento modificado).
 */
export function esNcDePeriodoAnterior(tipo: string, fechaModificado: string, periodo: string): boolean {
  return esNotaCredito(tipo) && esFechaValida(fechaModificado) && mesDe(fechaModificado) < periodo;
}
