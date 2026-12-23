// Puente entre la fila que entrega `packages/db` (`CompraConXml`, el `detalle` del XML como jsonb opaco) y la que evalúa el
// dominio (`CompraEvaluable`, con el `DetalleXml` tipado). El jsonb lo escribió nuestro parser (`leerUbl`), no el usuario.
import type { CompraConXml, DatosOficialesDb } from "@contapp/db";
import type { CompraEvaluable, DetalleXml, FechasTasa } from "@contapp/domain";

export function aEvaluable(c: CompraConXml): CompraEvaluable {
  const { xml, ...resto } = c;
  return xml === null ? resto : { ...resto, xml: { origen: xml.origen, detalle: xml.detalle as DetalleXml } };
}

/** Fechas reales de la compra que eligen las tasas de IGV (053, R-2 y R-3), tal como están guardadas (AAAA-MM-DD). */
export const fechasDe = (c: { tipoDoc: string; fecha: string; datosOficiales?: DatosOficialesDb | undefined }): FechasTasa => ({
  tipo: c.tipoDoc,
  emision: c.fecha,
  modificado: c.datosOficiales?.modificado?.fecha,
});
