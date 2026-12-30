// R-MIX (RF-082; spec D-3, D-7, CA-2–CA-4; plan 011, Decisiones: "Rango de R-MIX" y
// "Ratificación de contratos"). Rango y estimado siempre a 18 %; las demás tasas
// vigentes en la fecha del comprobante (053, R-5) solo validan el XML.
import type { ColumnaCompra } from "../comprobante/index";
import { TASA_IGV_18 } from "../dinero/index";
import type { Money, Tolerancia, VigenciaTasa } from "../dinero/index";
import { holguraRango } from "../dinero/tasas-igv";
import { PARES_DESTINO, conversionDe, crearHallazgo, difiereDeFila } from "./entrada";
import type { FilaInterna, XmlInterno } from "./entrada";
import {
  SUFIJO_MIX_RANGO_VACIO,
  mix,
  sufijoMixExacto,
  sufijoMixGravadoFuera,
  sufijoMixIgvDistinto,
  sufijoMixVariosDestinos,
} from "./explicaciones";
import { enRango, rangoGravado } from "./rango";
import { difiereDelXml } from "../ubl/en-soles";
import type { DestinoEvaluado } from "./r-isc";
import type { ConversionXml, Hallazgo, MontosParciales } from "./tipos";

/** El gravado del XML es exacto si cae en el rango de cualquiera de las tasas vigentes (D-7; 053, R-5). */
function gravadoExacto(
  d: DestinoEvaluado,
  xml: XmlInterno,
  tasas: readonly VigenciaTasa[],
  holgura: Tolerancia,
): boolean {
  return tasas.some((v) => {
    const r = rangoGravado(d.bi, d.igv, v.tasa, holgura);
    return r !== null && enRango(xml.gravado, r);
  });
}

/** Exacto (o null) y sufijo de la explicación según el XML; `conversion`, la cifra que nombra el sufijo si el XML se convirtió (072). */
function conXml(
  d: DestinoEvaluado,
  xml: XmlInterno | null,
  tasas: readonly VigenciaTasa[],
  holgura: Tolerancia,
): { exacto: Money | null; sufijo: string; conversion?: ConversionXml | undefined } {
  if (xml === null) return { exacto: null, sufijo: "" };
  const conversion = conversionDe(xml, "gravado");
  // Con varios destinos con BI ≠ 0 el gravado y el IGV del XML (totales) no se asignan a ninguno.
  if (!d.unicoConBi) return { exacto: null, sufijo: sufijoMixVariosDestinos(xml.gravado, conversion), conversion };
  if (difiereDeFila(xml, d.igv, xml.igv)) {
    const igv = conversionDe(xml, "igv");
    return { exacto: null, sufijo: sufijoMixIgvDistinto(xml.igv, igv), conversion: igv };
  }
  if (gravadoExacto(d, xml, tasas, holgura)) {
    return { exacto: xml.gravado, sufijo: sufijoMixExacto(xml.gravado, conversion), conversion };
  }
  return { exacto: null, sufijo: sufijoMixGravadoFuera(xml.gravado, conversion), conversion };
}

/**
 * BI e IGV del destino; con XML también las BI de los otros destinos, porque el exacto exige
 * "único destino con BI ≠ 0" (T15, R2a-3 = R2b-1: si cambian, la sugerencia es obsoleta).
 */
function lecturas(fila: FilaInterna, d: DestinoEvaluado): MontosParciales {
  const l: Partial<Record<ColumnaCompra, Money>> = { [d.par.bi]: d.bi, [d.par.igv]: d.igv };
  if (fila.xml !== null) {
    for (const p of PARES_DESTINO) if (p.destino !== d.par.destino) l[p.bi] = fila.montos.obtener(p.bi);
  }
  return l;
}

/**
 * Destino con IGV ≠ 0 que `igvAceptable` rechaza. Sin base o con signo contrario no hay rango (`rangoGravado` null): solo aviso,
 * sin sugerencia (H-053-1). Tampoco la hay si el gravado convertido del XML es toda la BI salvo un céntimo: es redondeo (072, R-11).
 */
export function evaluarMix(fila: FilaInterna, d: DestinoEvaluado): Hallazgo {
  const base = {
    filaId: fila.id,
    regla: "R-MIX" as const,
    destino: d.par.destino,
    lecturas: lecturas(fila, d),
  };
  const texto = mix(d.igv, d.bi, fila.tasas);
  // La misma tolerancia con la que `igvAceptable` decidió marcar la fila (H-072-2).
  const holgura = holguraRango(fila.tolerancia);
  const r18 = rangoGravado(d.bi, d.igv, TASA_IGV_18, holgura);
  const { exacto, sufijo, conversion } = conXml(d, fila.xml, fila.tasas, holgura);
  const soloRedondeo = exacto !== null && conversion !== undefined && !difiereDelXml(d.bi, exacto, 1);
  if (r18 === null || soloRedondeo) {
    return crearHallazgo({
      ...base,
      explicacion: texto + SUFIJO_MIX_RANGO_VACIO,
      sugerencia: null,
      requiereConfirmacion: true,
      dato: null,
    });
  }
  return crearHallazgo({
    ...base,
    explicacion: texto + sufijo,
    sugerencia: {
      tipo: "separar",
      columnaBi: d.par.bi,
      min: r18.min,
      max: r18.max,
      estimado: r18.estimado,
      exacto,
      ...(conversion === undefined ? {} : { conversion }),
    },
    requiereConfirmacion: exacto === null || conversion !== undefined,
    dato: exacto === null ? "gravado" : null,
  });
}
