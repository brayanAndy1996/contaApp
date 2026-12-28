// Preparación de las filas de ventas para el complemento (spec 013, D3, D16). La comparten la descarga del worker y la
// importación del backend: así lo recibido se normaliza igual que `leerExistentes` devuelve lo guardado y no hay dos
// copias que se desvíen. Sin dominio: quien llama valida la fila (`validarFilaVenta`) y calcula la clave.
//
// Comparación (D16): fecha, moneda, tipo de cambio, tipo y número de documento y los montos; nunca la razón social, FOB ni
// gratuitas. Un monto de la 060a en 0.00 no viaja (`montosComparables`).
// Los campos se llaman como los de `FilaVentaSire`. Montos con 2 decimales (ya los deja `validarFilaVenta`), tipo de
// cambio con los 3 de NUMERIC(7,3) y cadena vacía si falta, y tipo de documento «0» si falta (es lo que se guarda).
import type { DatosOficialesDb } from "../datos-oficiales";
import type { FilaComplementable, ExistenteComplementable } from "../propuestas/complemento";
import { montosComparables } from "./montos";
import type { ExistenteVenta, MonedaVenta, MontosVentaDb, VentaNueva } from "./tipos";

/** Tipo de documento de la contraparte cuando no se informa. */
export const TIPO_DOC_AUSENTE = "0";
const DECIMALES_TIPO_CAMBIO = 3;

/** Serie en mayúsculas ASCII (D17), como la de `claveNormalizada`: la descarga, la importación y el agregar guardan la misma. */
export function serieEnMayusculas(serie: string): string {
  return serie.replace(/[a-z]/g, (c) => c.toUpperCase());
}

/** «3.3» → «3.300». La gramática del dominio ya limita a 3 decimales, así que solo se completan ceros. */
export function tipoCambioConEscala(tc: string): string {
  const [entera = "", fraccion = ""] = tc.split(".");
  return `${entera}.${fraccion.padEnd(DECIMALES_TIPO_CAMBIO, "0")}`;
}

/** Forma de una fila que `validarFilaVenta` dio por buena (`FilaVentaValida`), sin importar el dominio. */
export interface FilaVentaLegible {
  readonly tipo: string;
  readonly serie: string;
  readonly numero: string;
  readonly tipoDocContraparte?: string;
  readonly docContraparte: string;
  readonly fechaEmision: string;
  readonly moneda: MonedaVenta;
  readonly tipoCambio?: string;
  readonly baseGravada: string;
  readonly igv: string;
  readonly exonerada: string;
  readonly inafecta: string;
  readonly isc: string;
  readonly icbper: string;
  readonly otros: string;
  /** Spec 060a: «0.00» si la fila no los usa. */
  readonly descuentoBase: string;
  readonly descuentoIgv: string;
  readonly exportacion: string;
  readonly baseIvap: string;
  readonly ivap: string;
  readonly total: string;
  /** Spec 060a: informativos. Ausentes = sin dato. */
  readonly valorFob?: string | null;
  readonly opGratuitas?: string | null;
  /**
   * Spec 043: datos para SUNAT ya validados por quien lee el archivo (`validarDatosOficiales` de `sire-archivo`). Solo van a `datos`:
   * la comparación con lo guardado (`campos`, D16) no los mira.
   */
  readonly datosOficiales?: DatosOficialesDb;
}

/** Una fila legible de ventas, con su `clave` (`claveNormalizada`), lista para comparar y guardar. */
export function prepararFilaVenta(f: FilaVentaLegible, clave: string): FilaComplementable<VentaNueva> {
  const tipoCambio = f.tipoCambio === undefined ? null : tipoCambioConEscala(f.tipoCambio);
  const tipoDocContraparte = f.tipoDocContraparte ?? TIPO_DOC_AUSENTE;
  const montos: MontosVentaDb = {
    baseGravada: f.baseGravada,
    igv: f.igv,
    exonerada: f.exonerada,
    inafecta: f.inafecta,
    isc: f.isc,
    icbper: f.icbper,
    otros: f.otros,
    descuentoBase: f.descuentoBase,
    descuentoIgv: f.descuentoIgv,
    exportacion: f.exportacion,
    baseIvap: f.baseIvap,
    ivap: f.ivap,
    total: f.total,
  };
  // Como la que guarda `columnasDeVenta`: vacía es sin dato.
  const modFecha = f.datosOficiales?.modificado?.fecha;
  return {
    clave,
    campos: {
      fechaEmision: f.fechaEmision,
      moneda: f.moneda,
      tipoCambio: tipoCambio ?? "",
      tipoDocContraparte,
      docContraparte: f.docContraparte,
      ...montosComparables(montos),
    },
    ...(modFecha ? { modFecha } : {}),
    datos: {
      clave,
      tipo: f.tipo,
      serie: serieEnMayusculas(f.serie),
      numero: f.numero,
      fecha: f.fechaEmision,
      tipoDocContraparte,
      docContraparte: f.docContraparte,
      moneda: f.moneda,
      tipoCambio,
      ...montos,
      valorFob: f.valorFob ?? null,
      opGratuitas: f.opGratuitas ?? null,
      ...(f.datosOficiales === undefined || Object.keys(f.datosOficiales).length === 0 ? {} : { datosOficiales: f.datosOficiales }),
    },
  };
}

/** `leerExistentes` nombra la fecha `fecha` (columna); la comparación usa el nombre de `FilaVentaSire`. */
export function existenteComplementable(e: ExistenteVenta): ExistenteComplementable {
  const { fecha, ...resto } = e.campos;
  return {
    clave: e.clave,
    origen: e.origen,
    campos: { fechaEmision: fecha as string, ...resto },
    ...(e.modFecha === undefined ? {} : { modFecha: e.modFecha }),
  };
}
