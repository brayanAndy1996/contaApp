// R-MIX (RF-082; spec D-3, D-7, CA-2–CA-4; plan 011, Decisiones: "Rango de R-MIX" y
// "Ratificación de contratos"). Rango y estimado siempre a 18 %; las demás tasas
// vigentes en la fecha del comprobante (053, R-5) solo validan el XML.
import type { ColumnaCompra } from "../comprobante/index";
import { TASA_IGV_18 } from "../dinero/index";
import type { Money, Tolerancia, VigenciaTasa } from "../dinero/index";
import { holguraRango } from "../dinero/tasas-igv";
import { PARES_DESTINO, crearHallazgo } from "./entrada";
import type { FilaInterna, XmlInterno } from "./entrada";
import {
  SUFIJO_MIX_RANGO_VACIO,
  SUFIJO_MIX_VARIOS_DESTINOS,
  mix,
  sufijoMixExacto,
  sufijoMixGravadoFuera,
  sufijoMixIgvDistinto,
} from "./explicaciones";
import { enRango, rangoGravado } from "./rango";
import type { DestinoEvaluado } from "./r-isc";
import type { Hallazgo, MontosParciales } from "./tipos";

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

/** Exacto (o null) y sufijo de la explicación según el XML. */
function conXml(
  d: DestinoEvaluado,
  xml: XmlInterno | null,
  tasas: readonly VigenciaTasa[],
  holgura: Tolerancia,
): { exacto: Money | null; sufijo: string } {
  if (xml === null) return { exacto: null, sufijo: "" };
  // Con varios destinos con BI ≠ 0 el gravado y el IGV del XML (totales) no se asignan a ninguno.
  if (!d.unicoConBi) return { exacto: null, sufijo: SUFIJO_MIX_VARIOS_DESTINOS };
  if (!xml.igv.igual(d.igv)) return { exacto: null, sufijo: sufijoMixIgvDistinto(xml.igv) };
  if (gravadoExacto(d, xml, tasas, holgura)) return { exacto: xml.gravado, sufijo: sufijoMixExacto(xml.gravado) };
  return { exacto: null, sufijo: sufijoMixGravadoFuera(xml.gravado) };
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
 * sin sugerencia (H-053-1).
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
  if (r18 === null) {
    return crearHallazgo({
      ...base,
      explicacion: texto + SUFIJO_MIX_RANGO_VACIO,
      sugerencia: null,
      requiereConfirmacion: true,
      dato: null,
    });
  }
  const { exacto, sufijo } = conXml(d, fila.xml, fila.tasas, holgura);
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
    },
    requiereConfirmacion: exacto === null,
    dato: exacto === null ? "gravado" : null,
  });
}
