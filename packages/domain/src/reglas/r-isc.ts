// R-ISC (RF-081; spec D-1, D-2; plan 011, Decisiones: "R-ISC" y "Ratificación de contratos").
import type { ColumnaCompra } from "../comprobante/index";
import { MontoFueraDeRangoError } from "../dinero/index";
import type { Money } from "../dinero/index";
import { PARES_DESTINO, conversionDe, crearHallazgo, difiereDeFila, montoAMover } from "./entrada";
import type { FilaInterna, ParDestino, XmlInterno } from "./entrada";
import {
  MARCA_ISC_SIN_XML,
  iscSinXml,
  iscXmlExacto,
  iscXmlNoCabe,
  iscXmlSinIsc,
  marcaIscConXml,
  sufijoColumnaEntera,
} from "./explicaciones";
import type { Hallazgo, MontosParciales, Sugerencia } from "./tipos";

/** Destino evaluado: su par de columnas, BI e IGV leídos y si es el único con BI ≠ 0. */
export interface DestinoEvaluado {
  readonly par: ParDestino;
  readonly bi: Money;
  readonly igv: Money;
  readonly unicoConBi: boolean;
}

/**
 * Monto a mover según el XML: `xml.isc − isc` de la fila, desde la BI del único destino con
 * BI ≠ 0, del mismo signo que la BI y con |monto| ≤ |BI|; si no cabe, null. Si `xml.isc − isc`
 * excede NUMERIC(14,2) tampoco cabe (la BI sí está en rango): null, sin lanzar (012, H-012-20).
 * Con el XML convertido, una diferencia de hasta 0.01 no se mueve, y una BI a 0.01 de `xml.isc − isc` se mueve entera: `sufijo` lo
 * dice (072, R-11).
 */
function iscDelXml(fila: FilaInterna, d: DestinoEvaluado, xml: XmlInterno): { monto: Money; sufijo: string } | null {
  const isc = fila.montos.obtener("isc");
  let dif: Money;
  try {
    dif = xml.isc.restar(isc);
  } catch (e) {
    if (e instanceof MontoFueraDeRangoError) return null;
    throw e;
  }
  const monto = montoAMover(xml, d.bi, dif);
  const cabe =
    d.unicoConBi &&
    difiereDeFila(xml, isc, xml.isc) &&
    dif.esNegativo() === d.bi.esNegativo() &&
    monto.abs().comparar(d.bi.abs()) <= 0;
  return cabe ? { monto, sufijo: sufijoColumnaEntera(d.par.bi, monto, dif) } : null;
}

/**
 * BI e IGV del destino; si se usó el ISC del XML (`xml.isc − isc` y "único destino con BI ≠ 0")
 * también `isc` y las BI de los otros destinos (T13, R1b-1: si cambian, la sugerencia es obsoleta).
 */
function lecturas(fila: FilaInterna, d: DestinoEvaluado, leeIscXml: boolean): MontosParciales {
  const l: Partial<Record<ColumnaCompra, Money>> = { [d.par.bi]: d.bi, [d.par.igv]: d.igv };
  if (leeIscXml) {
    l.isc = fila.montos.obtener("isc");
    for (const p of PARES_DESTINO) if (p.destino !== d.par.destino) l[p.bi] = fila.montos.obtener(p.bi);
  }
  return l;
}

function hallazgo(
  fila: FilaInterna,
  d: DestinoEvaluado,
  explicacion: string,
  monto: Money | null,
  respaldaXml: boolean,
): Hallazgo {
  const conversion = fila.xml === null ? undefined : conversionDe(fila.xml, "isc");
  const sugerencia: Sugerencia | null =
    monto === null
      ? null
      : { tipo: "mover", origen: d.par.bi, destino: "isc", monto, ...(conversion === undefined ? {} : { conversion }) };
  const leeIscXml = fila.xml !== null && !fila.xml.isc.esCero();
  return crearHallazgo({
    filaId: fila.id,
    regla: "R-ISC",
    destino: d.par.destino,
    explicacion,
    sugerencia,
    requiereConfirmacion: !(respaldaXml && sugerencia !== null) || conversion !== undefined,
    dato: null,
    lecturas: lecturas(fila, d, leeIscXml),
  });
}

/** Destino con BI ≠ 0 e IGV = 0 (D-1). */
export function evaluarIscIgvCero(fila: FilaInterna, d: DestinoEvaluado): Hallazgo {
  const xml = fila.xml;
  if (xml === null) return hallazgo(fila, d, iscSinXml(d.bi), d.bi, false);
  if (xml.isc.esCero()) return hallazgo(fila, d, iscXmlSinIsc(d.bi), null, true);
  const conversion = conversionDe(xml, "isc");
  const mueve = iscDelXml(fila, d, xml);
  if (mueve === null) return hallazgo(fila, d, iscXmlNoCabe(d.bi, xml.isc, conversion), null, true);
  return hallazgo(fila, d, iscXmlExacto(xml.isc, conversion) + mueve.sufijo, mueve.monto, true);
}

/**
 * Proveedor marcado como emisor de ISC con IGV ≠ 0 que cuadra (D-2). Con XML válido la
 * explicación dice el ISC del XML (también 0.00, sin sugerencia: el XML no lo respalda).
 */
export function evaluarIscMarcado(fila: FilaInterna, d: DestinoEvaluado): Hallazgo {
  const xml = fila.xml;
  if (xml === null) return hallazgo(fila, d, MARCA_ISC_SIN_XML, null, false);
  if (xml.isc.esCero()) return hallazgo(fila, d, marcaIscConXml(xml.isc), null, true);
  const mueve = iscDelXml(fila, d, xml);
  const explicacion = marcaIscConXml(xml.isc, conversionDe(xml, "isc")) + (mueve?.sufijo ?? "");
  return hallazgo(fila, d, explicacion, mueve?.monto ?? null, true);
}
