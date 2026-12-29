import {
  COLUMNAS_COMPARACION_VENTA,
  detalleVentaSchema,
  type ColumnaComparacionVenta,
  type DetalleVentaDto,
  type VentaDto,
} from "@contapp/shared";
import { BASE, type VentaVista } from "./ventas";

// Soporte de las pruebas de la lupa de ventas (spec 034, T5): el `DetalleVentaDto` de una venta de la grilla y las rutas
// de D-1. Cada detalle se valida con `detalleVentaSchema`: si el contrato de `shared` cambia, las pruebas fallan aquí.
// Solo datos de prueba; los montos son cadenas.

export const rutaDetalleVenta = (id: string) => `GET ${BASE}/${id}/detalle`;
export const rutaSubirXmlVenta = (id: string) => `POST ${BASE}/${id}/xml`;
export const rutaDescargarXmlVenta = (id: string) => `GET ${BASE}/${id}/xml`;

/** Glosa hostil dentro de un XML: debe verse como texto (CA-7). */
export const GLOSA_HOSTIL_VENTA = "<script>alert(1)</script> Bolsa";

/** 060a (R-8): el lector de XML no totaliza estas; el servidor las manda `sinComparar`. */
const SIN_COMPARAR: ReadonlySet<ColumnaComparacionVenta> = new Set(["exportacion", "baseIvap", "ivap"]);

/** Detalle de una venta SIN XML (CA-1): cabecera de la fila, sin ítems y comparación sin lado XML. */
export function detalleVentaSinXml(
  v: VentaVista,
  parcial: Partial<DetalleVentaDto> = {},
): DetalleVentaDto {
  const sire: Record<ColumnaComparacionVenta, string> = {
    bi: v.baseGravada,
    igv: v.igv,
    exportacion: v.exportacion,
    baseIvap: v.baseIvap,
    ivap: v.ivap,
    noGravado: "0.00",
    isc: v.isc,
    icbper: v.icbper,
    otrosTributos: v.otros,
    total: v.total,
  };
  return detalleVentaSchema.parse({
    cabecera: {
      ruc: "20123456789",
      contraparte: {
        docTipo: v.tipoDocContraparte ?? "-",
        docNumero: v.docContraparte,
        razonSocial: null,
        consumidorFinal: v.docContraparte === "-",
      },
      tipo: v.tipo,
      serie: v.serie,
      numero: v.numero,
      fecha: v.fechaEmision,
      moneda: v.moneda,
      tipoCambio: v.tipoCambio,
      origen: v.origen,
      origenSerie: "E",
      noCuadra: !v.cuadra,
      excluida: false,
      corregida: v.corregida,
    },
    items: [],
    comparacion: COLUMNAS_COMPARACION_VENTA.map((columna) => ({
      columna,
      sire: sire[columna],
      xml: null,
      difiere: false,
      ...(SIN_COMPARAR.has(columna) ? { sinComparar: true } : {}),
    })),
    informativos: { valorFob: null, opGratuitas: null },
    xml: { estado: "sin_xml" },
    ...parcial,
  });
}

/** Detalle de la misma venta con XML subido: ítems y las 10 columnas, con el IGV distinto para ver la diferencia. */
export function detalleVentaConXml(v: VentaVista, glosa = "Bolsa"): DetalleVentaDto {
  const base = detalleVentaSinXml(v);
  return detalleVentaSchema.parse({
    ...base,
    items: [
      {
        descripcion: glosa,
        cantidad: "1",
        unidad: "NIU",
        precioUnitario: "100.00",
        valor: "100.00",
        afectacion: "10",
        igv: "18.00",
        isc: "0.00",
        icbper: "0.00",
      },
    ],
    comparacion: base.comparacion.map((f) =>
      f.sinComparar
        ? f
        : f.columna === "igv"
        ? { ...f, xml: "17.00", difiere: true }
        : { ...f, xml: f.sire, difiere: false },
    ),
    xml: { estado: "disponible", origen: "subido", subidoPor: "00000005-0000-4000-8000-000000000001", subidoEn: "2026-10-20T15:00:00.000Z" },
  });
}

/** La venta de prueba tal como la grilla la recibe (`VentaDto`, con `exclusion` en `null`). */
export const comoVentaDto = (v: VentaVista): VentaDto => ({ ...v, exclusion: null });
