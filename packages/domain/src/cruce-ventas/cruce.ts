// Cruce de los emitidos en SOL con las ventas de la propuesta (spec 035, D-5). Función pura, sin IO ni `Date`.
// La identidad es `claveNormalizada` (tipo|SERIE|numero sin ceros a la izquierda); toda venta del periodo
// (sire, manual, excluida) cuenta como presente; el vigente cuya venta está excluida se lista en `excluidas`
// (059a R-4), una vez por venta aunque SOL la traiga dos veces. El anulado ausente va aparte y no es faltante. Los
// montos pasan como cadenas, sin tocarse: aquí no se calcula dinero. No muta la entrada.
import { claveNormalizada } from "../clave-comprobante/index";
import type { Entero } from "../texto/entero";

/** Un comprobante emitido tal como lo entrega el puerto `SolEmitidos` (montos en cadenas, `null` si no aplica). */
export interface EmitidoCruce {
  readonly tipo: string;
  readonly serie: string;
  readonly numero: string;
  readonly fechaEmision: string;
  readonly tipoDocReceptor: string;
  readonly docReceptor: string;
  readonly nombreReceptor: string;
  readonly moneda: string;
  readonly tipoCambio: string | null;
  readonly baseGravada: string | null;
  readonly igv: string | null;
  readonly exonerada: string | null;
  readonly inafecta: string | null;
  readonly isc: string | null;
  readonly icbper: string | null;
  readonly otros: string | null;
  readonly total: string;
  readonly estado: string;
  readonly fuente: string;
}

/** De una venta de la propuesta solo importan su identidad y si está excluida. */
export interface VentaPresente {
  readonly tipo: string;
  readonly serie: string;
  readonly numero: string;
  readonly excluida?: boolean;
}

export interface ResultadoCruce<E extends EmitidoCruce = EmitidoCruce> {
  readonly faltantes: E[];
  readonly anulados: E[];
  /** Vigentes en SOL que están en la propuesta como venta excluida: uno por venta (`claveNormalizada`). */
  readonly excluidas: E[];
}

const SOLO_DIGITOS = /^[0-9]+$/;
const CEROS_IZQUIERDA = /^0+(?=[\s\S])/;

function comparar(a: string, b: string): Entero {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Número como número sin convertirlo: sin ceros a la izquierda, más corto primero y luego por dígitos. */
function compararNumeros(a: string, b: string): Entero {
  if (SOLO_DIGITOS.test(a) && SOLO_DIGITOS.test(b)) {
    const x = a.replace(CEROS_IZQUIERDA, "");
    const y = b.replace(CEROS_IZQUIERDA, "");
    if (x.length !== y.length) return x.length < y.length ? -1 : 1;
    return comparar(x, y);
  }
  return comparar(a, b);
}

function compararEmitidos(a: EmitidoCruce, b: EmitidoCruce): Entero {
  return (
    comparar(a.tipo, b.tipo) ||
    comparar(a.serie.toUpperCase(), b.serie.toUpperCase()) ||
    compararNumeros(a.numero, b.numero) ||
    comparar(a.serie, b.serie) ||
    comparar(a.numero, b.numero)
  );
}

/** Todo lo que se ve de un emitido, para elegir siempre el mismo cuando dos empatan en `compararEmitidos`. */
function contenido(e: EmitidoCruce): string {
  return JSON.stringify([
    e.fuente,
    e.fechaEmision,
    e.tipoDocReceptor,
    e.docReceptor,
    e.nombreReceptor,
    e.moneda,
    e.tipoCambio,
    e.baseGravada,
    e.igv,
    e.exonerada,
    e.inafecta,
    e.isc,
    e.icbper,
    e.otros,
    e.total,
  ]);
}

/**
 * De cada clave queda un emitido: el primero por tipo, serie y número como se escribieron y, si empatan, por su contenido
 * (`portal` antes que `sistema_propio`). No depende del orden en que llegan.
 */
function unoPorClave<E extends EmitidoCruce>(emitidos: readonly E[]): E[] {
  const vistas = new Set<string>();
  return [...emitidos]
    .sort((a, b) => compararEmitidos(a, b) || comparar(contenido(a), contenido(b)))
    .filter((e) => {
      const clave = claveNormalizada(e.tipo, e.serie, e.numero);
      if (vistas.has(clave)) return false;
      vistas.add(clave);
      return true;
    });
}

/**
 * Los emitidos en SOL que no están en la propuesta (`faltantes`, vigentes, y `anulados`) y los vigentes que están
 * como venta excluida (`excluidas`, uno por venta), todos ordenados por tipo, serie y número numérico. Devuelve
 * arreglos nuevos con los mismos objetos de entrada.
 */
export function cruzarEmitidos<E extends EmitidoCruce>(emitidos: readonly E[], ventas: readonly VentaPresente[]): ResultadoCruce<E> {
  const presentes = new Set<string>();
  const fuera = new Set<string>();
  for (const v of ventas) {
    const clave = claveNormalizada(v.tipo, v.serie, v.numero);
    presentes.add(clave);
    if (v.excluida === true) fuera.add(clave);
  }

  const faltantes: E[] = [];
  const anulados: E[] = [];
  const excluidas: E[] = [];
  for (const e of emitidos) {
    const clave = claveNormalizada(e.tipo, e.serie, e.numero);
    if (!presentes.has(clave)) (e.estado === "anulado" ? anulados : faltantes).push(e);
    else if (e.estado !== "anulado" && fuera.has(clave)) excluidas.push(e);
  }
  faltantes.sort(compararEmitidos);
  anulados.sort(compararEmitidos);
  return { faltantes, anulados, excluidas: unoPorClave(excluidas) };
}
