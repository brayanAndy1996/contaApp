import { Inject, Injectable } from "@nestjs/common";
import { leerFilasVentas, TIPO_DOC_AUSENTE, type Alcance, type ContappDb, type VentaFila } from "@contapp/db";
import { Money, monedaDeMontosVenta, type Moneda } from "@contapp/domain";
import { motivoLegible } from "@contapp/shared";
import type { SesionResuelta } from "../auth/auth.service.js";
import { DB } from "../auth/inyeccion.js";
import { contextoDe } from "../clientes/contexto.js";
import { generarLibro, type CeldaXlsx, type ColumnaXlsx } from "../compras/escritor-xlsx.js";
import { exigirCliente, periodoDe, porConfirmar } from "./apoyo.js";

/** Los 13 montos y los dos informativos (060a), en el orden de las columnas. */
const MONTOS = [
  ["baseGravada", "Base gravada"],
  ["descuentoBase", "Dscto. base"],
  ["igv", "IGV"],
  ["descuentoIgv", "Dscto. IGV"],
  ["exportacion", "Exportación"],
  ["exonerada", "Exonerada"],
  ["inafecta", "Inafecta"],
  ["isc", "ISC"],
  ["baseIvap", "Base IVAP"],
  ["ivap", "IVAP"],
  ["icbper", "ICBPER"],
  ["otros", "Otros"],
  ["total", "Total"],
  ["valorFob", "Valor FOB embarcado"],
  ["opGratuitas", "Operaciones gratuitas"],
] as const;

// Sin «(S/)»: una agregada por confirmar o una sin tipo de cambio sigue en dólares; lo dice «Moneda de los montos» (072).
const COLUMNAS: readonly ColumnaXlsx[] = [
  { titulo: "Fecha", ancho: 12 },
  { titulo: "Tipo", ancho: 8 },
  { titulo: "Serie", ancho: 8 },
  { titulo: "Número", ancho: 14 },
  { titulo: "Tipo doc. cliente", ancho: 12 },
  { titulo: "N.º doc. cliente", ancho: 16 },
  { titulo: "Nombre del cliente", ancho: 44 },
  { titulo: "Moneda del comprobante", ancho: 24 },
  { titulo: "Tipo de cambio", ancho: 14 },
  ...MONTOS.map(([, titulo]) => ({ titulo, ancho: 16 })),
  { titulo: "Moneda de los montos", ancho: 28 },
  { titulo: "Origen", ancho: 10 },
  { titulo: "Versión", ancho: 9 },
  { titulo: "Motivo de exclusión", ancho: 32 },
];

/** Un monto sin dato (FOB y gratuitas) es una celda vacía, nunca 0.00. */
const monto = (valor: string | null | undefined, moneda: Moneda): CeldaXlsx =>
  valor == null ? null : { tipo: "monto", valor: Money.desde(valor, moneda).toString() };
const texto = (valor: string | null): CeldaXlsx => (valor === null ? null : { tipo: "texto", valor });

/**
 * 072 (R-6, R-8). La moneda la decide solo `monedaDeMontosVenta`; aquí no se supone nada del SIRE (P-1). Una agregada a mano que no está por
 * confirmar está en 0.00: con tipo de cambio, no hay nada en dólares.
 */
function monedaDeLosMontos(f: VentaFila, moneda: Moneda): string {
  if (moneda === "PEN") return "Soles";
  if (porConfirmar(f)) return "Por confirmar";
  if (f.tipoCambio === null) return "Dólares (sin tipo de cambio)";
  return f.origen === "manual" ? "Soles" : "Dólares";
}

/**
 * Una venta como fila del Excel, con sus montos vigentes (059b) y sin convertir. Cada monto pasa por `Money` (rango y escala de NUMERIC(14,2))
 * y se escribe desde su cadena exacta; el nombre y el motivo se neutralizan al escribirlos.
 */
function filaExcel(f: VentaFila): CeldaXlsx[] {
  const moneda = monedaDeMontosVenta(f);
  const consumidorFinal = f.docContraparte === "-" && (f.tipoDocContraparte ?? TIPO_DOC_AUSENTE) === TIPO_DOC_AUSENTE;
  return [
    texto(f.fecha),
    texto(f.tipo),
    texto(f.serie),
    texto(f.numero),
    texto(consumidorFinal ? null : f.tipoDocContraparte),
    texto(consumidorFinal ? null : f.docContraparte),
    texto(f.datosOficiales?.nombreContraparte ?? null),
    texto(f.moneda),
    texto(f.tipoCambio),
    ...MONTOS.map(([k]) => monto(f[k], moneda)),
    texto(monedaDeLosMontos(f, moneda)),
    texto(f.origen === "manual" ? "Manual" : "SIRE"),
    { tipo: "entero", valor: f.version },
    texto(f.exclusion === null ? null : motivoLegible(f.exclusion.motivo)),
  ];
}

/**
 * Excel de las ventas del periodo entero, sin filtros (spec 059a, R-6): hojas «Ventas» y «Excluidas», repartidas de una sola
 * lectura. Se arma en memoria, como el resumen. No consulta SUNAT ni toca credenciales; el nombre solo lleva el periodo.
 */
@Injectable()
export class ExportarVentasService {
  constructor(@Inject(DB) private readonly db: Pick<ContappDb, "withTenant">) {}

  async exportar(
    sesion: SesionResuelta,
    alcance: Alcance,
    clienteId: string,
    periodoCrudo: string,
  ): Promise<{ nombre: string; datos: Uint8Array }> {
    const periodo = periodoDe(periodoCrudo);
    const filas = await this.db.withTenant(contextoDe(sesion), async (tx) => {
      await exigirCliente(tx, clienteId, alcance, false);
      return leerFilasVentas(tx, clienteId, periodo);
    });
    const datos = generarLibro([
      { nombre: "Ventas", columnas: COLUMNAS, filas: filas.filter((f) => f.exclusion === null).map(filaExcel) },
      { nombre: "Excluidas", columnas: COLUMNAS, filas: filas.filter((f) => f.exclusion !== null).map(filaExcel) },
    ]);
    return { nombre: `ventas-${periodo}.xlsx`, datos };
  }
}
