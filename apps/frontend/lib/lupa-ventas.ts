import {
  detalleVentaSchema,
  type ColumnaComparacionVenta,
  type DetalleVentaDto,
} from "@contapp/shared";
import { falla, pedir, respuestaInvalida, type ErrorCompras, type ResultadoCompras } from "./compras";
import { obtenerSesion } from "./sesion";
import { MENSAJES_VENTAS } from "./ventas";

// Cliente HTTP y textos de la lupa de ventas (spec 034, D-1, D-2, D-6). Mismo contrato de errores que la lupa de
// compras (016): `pedir` valida cada respuesta con el esquema de `@contapp/shared` y `falla` entrega el código, y el
// de `xml_ajeno` con sus campos. Nada del XML se interpreta aquí; los montos son cadenas del servidor.

export type { DetalleVentaDto };

// ---------------------------------------------------------------------------------------------
// Textos
// ---------------------------------------------------------------------------------------------

export const MENSAJES_LUPA_VENTA = {
  tituloModal: (comprobante: string) => `Comprobante de venta ${comprobante}`,
  cerrar: "Cerrar comprobante",
  anterior: "Venta anterior",
  siguiente: "Venta siguiente",
  posicion: (indice: number, cantidad: number) => `Venta ${indice} de ${cantidad}`,
  ayudaTeclado: "← → cambian de venta · Esc cierra",
  abrir: (comprobante: string) => `Ver comprobante ${comprobante}`,
  cargando: "Cargando el comprobante…",
  reintentar: "Reintentar",
  /** Spec 059b: la columna «SIRE» de una venta corregida muestra los montos vigentes. */
  columnaCorregida: "Corregida",
  /** Spec 072: con el XML convertido, la columna corregida también dice que está en soles. */
  columnaCorregidaSoles: "Corregida (S/)",
  /** Spec 072: la venta está en soles y el XML en dólares no se pudo convertir. */
  noSeCompara: "No se compara: XML en dólares, venta en soles. El XML y sus ítems se muestran en dólares.",

  cabecera: {
    seccion: "Cabecera",
    ruc: "RUC del emisor",
    contraparte: "Cliente del comprobante",
    consumidorFinal: "Consumidor final",
    tipo: "Tipo de comprobante",
    comprobante: "Serie y número",
    fecha: "Fecha de emisión",
    moneda: "Moneda",
    tipoCambio: "Tipo de cambio",
    origen: "Origen",
    origenes: { sire: "SIRE", manual: "Manual" } as const,
    origenSerie: "Origen de la serie",
    origenesSerie: { E: "Electrónica", F: "Física" } as const,
    marcas: "Marcas",
    sinMarcas: "Sin marcas",
    noCuadra: "No cuadra",
    excluida: "Excluida",
    sinDato: "—",
  },

  xml: {
    seccion: "XML del comprobante",
    sinXml: "Sin XML",
    sinXmlAyuda: "Este comprobante todavía no tiene XML. Súbelo para ver los ítems y compararlo con el SIRE.",
    noAplica:
      "Este tipo de comprobante no tiene XML que subir: solo las facturas, boletas y notas de crédito y de débito (01, 03, 07 y 08) lo admiten.",
    simulado: "XML simulado",
    real: "XML real",
    subido: "XML subido",
    subidoEn: (cuando: string) => `XML subido el ${cuando}`,
    avisoMoneda: (monedaXml: string, monedaFila: string) =>
      `La moneda del XML (${monedaXml}) no coincide con la de la venta (${monedaFila}). Se muestran sin convertir.`,
    descargar: "Descargar XML",
    descargando: "Descargando…",
    errorDescarga: "No se pudo descargar el XML.",
  },

  /** Spec 060a: montos del SIRE que solo se muestran (no suman ni se comparan). */
  informativos: {
    seccion: "Otros datos del SIRE",
    valorFob: "Valor FOB embarcado",
    opGratuitas: "Operaciones gratuitas",
    sinDato: "Sin dato",
  },

  /** Columnas comparadas SIRE y XML en ventas (D-2): `noGravado` del XML es lo exonerado + inafecto del SIRE. */
  columnas: {
    bi: "Base gravada (DG)",
    igv: "IGV",
    exportacion: MENSAJES_VENTAS.campos.exportacion,
    noGravado: "Exonerada + inafecta (DGNG + DNG)",
    isc: "ISC",
    baseIvap: MENSAJES_VENTAS.campos.baseIvap,
    ivap: MENSAJES_VENTAS.campos.ivap,
    icbper: "ICBPER",
    otrosTributos: "Otros",
    total: "Total",
  } satisfies Record<ColumnaComparacionVenta, string>,
} as const;

// ---------------------------------------------------------------------------------------------
// Rutas
// ---------------------------------------------------------------------------------------------

/** `/clientes/:clienteId/periodos/:periodo/ventas/:ventaId` (D-1). */
export const rutaVenta = (clienteId: string, periodo: string, ventaId: string): string =>
  `/clientes/${encodeURIComponent(clienteId)}/periodos/${encodeURIComponent(periodo)}/ventas/${encodeURIComponent(ventaId)}`;

/** `GET …/:ventaId/detalle`: solo lectura. */
export const obtenerDetalleVenta = (
  clienteId: string,
  periodo: string,
  ventaId: string,
): Promise<ResultadoCompras<DetalleVentaDto>> =>
  pedir(`${rutaVenta(clienteId, periodo, ventaId)}/detalle`, detalleVentaSchema);

/** Basta con que el servidor responda 2xx: tras subir, la lupa vuelve a pedir el detalle (no se confía en el cuerpo). */
const aceptarSubida = { safeParse: () => ({ success: true, data: true as const }) };

/** `POST …/:ventaId/xml`: el XML como cuerpo crudo. 2xx; 409 `xml_existente`, 413 y 422 (`xml_invalido`, `xml_incompleto`, `xml_ajeno`). */
export const subirXmlVenta = (
  clienteId: string,
  periodo: string,
  ventaId: string,
  archivo: Blob,
): Promise<ResultadoCompras<true>> =>
  pedir(`${rutaVenta(clienteId, periodo, ventaId)}/xml`, aceptarSubida, {
    method: "POST",
    cuerpoCrudo: archivo,
  });

export type ResultadoDescargaXmlVenta =
  | { ok: true; status: number; archivo: Blob; nombre: string }
  | ErrorCompras;

/** `GET …/:ventaId/xml`: el XML como adjunto, entregado como `Blob` para que la pantalla lo guarde; nunca se interpreta. */
export async function descargarXmlVenta(
  clienteId: string,
  periodo: string,
  ventaId: string,
): Promise<ResultadoDescargaXmlVenta> {
  try {
    const sesion = await obtenerSesion();
    if (!sesion) return falla(401, null);
    const headers: Record<string, string> = {};
    if (sesion.estudioActivo) headers["X-Estudio"] = sesion.estudioActivo.id;
    const respuesta = await fetch(`/api${rutaVenta(clienteId, periodo, ventaId)}/xml`, {
      method: "GET",
      credentials: "same-origin",
      headers,
    });
    if (!respuesta.ok) {
      let cuerpo: unknown = null;
      try {
        cuerpo = JSON.parse(await respuesta.text()) as unknown;
      } catch {
        cuerpo = null;
      }
      return falla(respuesta.status, cuerpo);
    }
    const archivo = await respuesta.blob();
    const disposicion = respuesta.headers.get("content-disposition") ?? "";
    const nombre = /filename="([A-Za-z0-9._-]{1,100})"/.exec(disposicion)?.[1] ?? "comprobante.xml";
    return { ok: true, status: respuesta.status, archivo, nombre };
  } catch {
    return respuestaInvalida(0);
  }
}
