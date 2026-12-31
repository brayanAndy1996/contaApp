// Texto canónico de la huella (spec 012b, P-2, D4, D12; plan, Contratos: Dominio). Versión «h2» (043, H-043-2): la
// cabecera (con la razón social del declarante), el formato y cada fila de las dos listas, en orden de id, con su
// estado y todos los campos que van al TXT o al resumen, incluidos los datos oficiales ya normalizados (cada dato
// ausente como «»); montos con su escala fija (Money.toString). Cada parte va como arreglo JSON, así
// que dos entradas distintas no colisionan por concatenación. No entran los avisos (el `xml` de una compra),
// el estado del periodo ni el motivo de una exclusión. La huella es `sha256Hex(canon)`, fuera del dominio.
import { COLUMNAS_COMPRA } from "../comprobante/index";
import type { Moneda } from "../dinero/index";
import type { CabeceraTxt } from "../formatos/tipos";
import { compararTexto, esVentaCopia, invalida, leerCabecera, leerFilasDe, leerObjeto } from "../prevalidacion/entrada";
import type { DatosOficialesCopia, FilaCopia, FilaTxt, FilaVentaCopia } from "../prevalidacion/entrada";
import type { ColumnaVenta } from "../ventas/columnas";
import type { EntradaCanonHuella } from "./tipos";

const VERSION = "h2";
const CLAVES_ENTRADA = ["cabecera", "formato", "original", "vigente"];
const CLAVES_FORMATO = ["id", "version", "oficial"];

export interface FormatoHuella {
  readonly id: string;
  readonly version: string;
  readonly oficial: boolean;
}

/** Datos oficiales normalizados (043): todos, en orden fijo; los que no aplican al libro o al tipo van igual. */
function datos(d: DatosOficialesCopia): readonly unknown[] {
  const m = d.modificado;
  return [d.car, d.fechaVencimiento, d.damAnio, [m.fecha, m.tipo, m.serie, m.numero, m.dam], d.nombreContraparte];
}

/** 072: la del documento y la de los montos, solo si difieren, para no invalidar las huellas anteriores. */
const monedas = (documento: Moneda, montos: Moneda): Moneda | readonly Moneda[] => (documento === montos ? montos : [documento, montos]);

function filaCompra(f: FilaCopia): readonly unknown[] {
  const { comprobante: c, proveedor: p, montos: m, origenUsd: o } = f;
  return [
    f.id,
    f.estado,
    c.tipo,
    c.serie,
    c.numero,
    p.tipo,
    p.numero,
    p.razonSocial,
    f.fechaEmision,
    monedas(f.moneda, m.moneda),
    [...COLUMNAS_COMPRA.map((col) => m.obtener(col).toString()), m.total.toString()],
    f.tipoCambio,
    o === null ? null : [o.montos.moneda, ...COLUMNAS_COMPRA.map((col) => o.montos.obtener(col).toString()), o.montos.total.toString(), o.tipoCambio],
    datos(f.datosOficiales),
  ];
}

/** Lista propia y fija (no `COLUMNAS_VENTA`): cambiarla, o su orden, invalidaría todas las huellas anteriores. */
const MONTOS_VENTA: readonly ColumnaVenta[] = ["baseGravada", "igv", "exonerada", "inafecta", "isc", "icbper", "otros", "total"];
const MONTOS_VENTA_060: readonly ColumnaVenta[] = ["descuentoBase", "descuentoIgv", "exportacion", "baseIvap", "ivap"];

/** 060: los cinco van juntos y solo si alguno no es 0.00, así 8 y 13 montos no colisionan y las huellas anteriores no cambian. */
function montosVenta({ montos }: FilaVentaCopia): readonly string[] {
  const texto = (c: ColumnaVenta): string => montos[c].toString();
  const nuevos = MONTOS_VENTA_060.every((c) => montos[c].esCero()) ? [] : MONTOS_VENTA_060.map(texto);
  return [...MONTOS_VENTA.map(texto), ...nuevos];
}

function filaVenta(f: FilaVentaCopia): readonly unknown[] {
  const { comprobante: c, contraparte: p } = f;
  return [
    f.id,
    f.estado,
    c.tipo,
    c.serie,
    c.numero,
    p.tipo,
    p.numero,
    f.fechaEmision,
    monedas(f.moneda, f.montos.total.moneda),
    montosVenta(f),
    f.tipoCambio,
    datos(f.datosOficiales),
  ];
}

function filas(lista: readonly FilaTxt[]): readonly (readonly unknown[])[] {
  return [...lista]
    .sort((a, b) => compararTexto(a.id, b.id))
    .map((f) => (esVentaCopia(f) ? filaVenta(f) : filaCompra(f)));
}

/** Canon sobre copias ya leídas (prepararArchivo lee una sola vez). */
export function canonDeCopias(
  cabecera: CabeceraTxt,
  formato: FormatoHuella,
  original: readonly FilaTxt[],
  vigente: readonly FilaTxt[],
): string {
  const cuerpo = JSON.stringify([
    [cabecera.rucDeclarante, cabecera.periodo, cabecera.libro, cabecera.razonSocialDeclarante ?? null],
    [formato.id, formato.version, formato.oficial],
    filas(original),
    filas(vigente),
  ]);
  return `${VERSION}\n${cuerpo}`;
}

function leerFormato(o: unknown): FormatoHuella {
  const v = leerObjeto(o, CLAVES_FORMATO);
  const id = v.get("id");
  const version = v.get("version");
  const oficial = v.get("oficial");
  if (typeof id !== "string" || typeof version !== "string" || typeof oficial !== "boolean") invalida();
  return { id, version, oficial };
}

/**
 * Texto canónico «h2» de la huella. Determinista y sin depender del orden de entrada. Libro y filas
 * deben coincidir (las del otro libro → EntradaPrevalidacionInvalidaError). No muta la entrada.
 */
export function canonHuella(e: EntradaCanonHuella): string {
  const v = leerObjeto(e, CLAVES_ENTRADA);
  const cabecera = leerCabecera(v.get("cabecera"));
  const formato = leerFormato(v.get("formato"));
  const original = leerFilasDe(cabecera.libro, v.get("original"));
  const vigente = leerFilasDe(cabecera.libro, v.get("vigente"));
  return canonDeCopias(cabecera, formato, original, vigente);
}
