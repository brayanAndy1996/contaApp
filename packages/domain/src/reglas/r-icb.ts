// R-ICB (spec 033, D-2; plan 033, Contratos): el ICBPER que el XML trae y la fila del SIRE tiene en otra columna. Pura: sin IO.
import type { ColumnaCompra, Destino } from "../comprobante/index";
import { MontoFueraDeRangoError } from "../dinero/index";
import type { Money } from "../dinero/index";
import { PARES_DESTINO, conversionDe, crearHallazgo, difiereDeFila, montoAMover } from "./entrada";
import type { ContextoInterno, FilaInterna, XmlInterno } from "./entrada";
import { ICBPER_XML_NO_CABE, MARCA_ICBPER_SIN_XML, icbperXmlConvertido, icbperXmlExacto, sufijoColumnaEntera } from "./explicaciones";
import type { Hallazgo, MontosParciales } from "./tipos";

/** Columnas desde las que puede salir el ICBPER, en orden de preferencia; la tercera es la BI del único destino con BI ≠ 0. */
const ORIGENES_OTRAS: readonly ColumnaCompra[] = Object.freeze(["otrosTributos", "noGravado"] as const);

/** `dif = xml.icbper − icbper` de la fila; null si excede NUMERIC(14,2) (no hay cifra que mostrar ni que mover). */
function diferencia(fila: FilaInterna, icbperXml: Money): Money | null {
  try {
    return icbperXml.restar(fila.montos.obtener("icbper"));
  } catch (e) {
    if (e instanceof MontoFueraDeRangoError) return null;
    throw e;
  }
}

/** La columna cabe como origen: no es 0, tiene el signo de `dif` y |monto| ≥ |lo que se movería| (`montoAMover`). */
function cabe(xml: XmlInterno, monto: Money, dif: Money): boolean {
  const mueve = montoAMover(xml, monto, dif);
  return !monto.esCero() && monto.esNegativo() === dif.esNegativo() && monto.abs().comparar(mueve.abs()) >= 0;
}

/** BI del único destino con BI ≠ 0 (como R-ISC); null si hay varios o ninguno. */
function biUnica(fila: FilaInterna): ColumnaCompra | null {
  const conBi = PARES_DESTINO.filter((p) => !fila.montos.obtener(p.bi).esCero());
  const unica = conBi.length === 1 ? conBi[0] : undefined;
  return unica === undefined ? null : unica.bi;
}

/**
 * Lo que la BI debe conservar tras ceder `dif`: el gravado del XML más el ISC que el XML declara y la fila aún no tiene en su
 * columna (R-ISC lo sacará de esa BI; si R-ICB lo comiera, entre las dos reglas se sacaría más de lo que la BI respalda y el
 * resultado dependería del orden de aceptación). Null si la suma excede NUMERIC(14,2).
 */
function minimoDeBi(fila: FilaInterna, xml: XmlInterno): Money | null {
  const { gravado: gravadoXml, isc: iscXml } = xml;
  const isc = fila.montos.obtener("isc");
  try {
    const pendiente = iscXml.restar(isc);
    const aun = !iscXml.esCero() && difiereDeFila(xml, isc, iscXml) && pendiente.esNegativo() === iscXml.esNegativo();
    return aun ? gravadoXml.sumar(pendiente) : gravadoXml;
  } catch (e) {
    if (e instanceof MontoFueraDeRangoError) return null;
    throw e;
  }
}

/**
 * La BI puede ceder `dif` si después sigue teniendo al menos `minimo` (gravado + ISC pendiente del XML, mismo signo): si no, el
 * ICBPER no estaba dentro de esa BI y moverlo la dejaría por debajo de lo que el XML declara. Con el XML convertido, quedar un
 * céntimo por debajo es redondeo (072, R-11).
 */
function biRetieneGravado(xml: XmlInterno, bi: Money, dif: Money, minimo: Money): boolean {
  const resto = bi.restar(montoAMover(xml, bi, dif));
  const alcanza = resto.abs().comparar(minimo.abs()) >= 0 || !difiereDeFila(xml, resto, minimo);
  return alcanza && (minimo.esCero() || resto.esNegativo() === minimo.esNegativo());
}

/** Primera columna que cabe: otros tributos, no gravado y la BI del único destino con BI ≠ 0 (si conserva gravado + ISC del XML). */
function origenDe(fila: FilaInterna, dif: Money, xml: XmlInterno): ColumnaCompra | null {
  const otra = ORIGENES_OTRAS.find((c) => cabe(xml, fila.montos.obtener(c), dif));
  if (otra !== undefined) return otra;
  const bi = biUnica(fila);
  if (bi === null) return null;
  const monto = fila.montos.obtener(bi);
  if (!cabe(xml, monto, dif)) return null;
  const minimo = minimoDeBi(fila, xml);
  return minimo !== null && biRetieneGravado(xml, monto, dif, minimo) ? bi : null;
}

/** Origen, `icbper` y, si el origen es una BI, las BI de los destinos e `isc` (si R-ISC ya movió esa BI, esta queda obsoleta). */
function lecturasMover(fila: FilaInterna, origen: ColumnaCompra): MontosParciales {
  const l: Partial<Record<ColumnaCompra, Money>> = { [origen]: fila.montos.obtener(origen), icbper: fila.montos.obtener("icbper") };
  if (PARES_DESTINO.some((p) => p.bi === origen)) {
    for (const p of PARES_DESTINO) l[p.bi] = fila.montos.obtener(p.bi);
    l.isc = fila.montos.obtener("isc");
  }
  return l;
}

/** Sin una columna que quepa: lee las candidatas y `icbper` (solo informa; no hay sugerencia que aplicar). */
function lecturasNoCabe(fila: FilaInterna): MontosParciales {
  const l: Partial<Record<ColumnaCompra, Money>> = { icbper: fila.montos.obtener("icbper") };
  for (const c of ORIGENES_OTRAS) l[c] = fila.montos.obtener(c);
  for (const p of PARES_DESTINO) l[p.bi] = fila.montos.obtener(p.bi);
  return l;
}

function destinoDe(origen: ColumnaCompra): Destino | null {
  return PARES_DESTINO.find((p) => p.bi === origen)?.destino ?? null;
}

/**
 * R-ICB de una fila. Con XML que respalda (misma identidad y moneda): `dif = xml.icbper − icbper ≠ 0` se mueve a ICBPER desde la
 * primera columna que quepa, sin confirmación (con ella si el XML se convirtió, y entonces una diferencia de hasta 0.01 no
 * se mueve, y una columna a 0.01 de `dif` se mueve entera: 072, R-11); si ninguna cabe, hallazgo sin sugerencia. Sin XML solo avisa
 * el proveedor marcado como emisor de ICBPER con ICBPER = 0.
 */
export function evaluarIcbper(fila: FilaInterna, ctx: ContextoInterno): Hallazgo | null {
  const xml = fila.xml;
  if (xml === null) {
    if (!ctx.icbper.has(fila.proveedor.clave) || !fila.montos.obtener("icbper").esCero()) return null;
    return crearHallazgo({
      filaId: fila.id,
      regla: "R-ICB",
      destino: null,
      explicacion: MARCA_ICBPER_SIN_XML,
      sugerencia: null,
      requiereConfirmacion: true,
      dato: null,
      lecturas: { icbper: fila.montos.obtener("icbper") },
    });
  }
  const dif = diferencia(fila, xml.icbper);
  if (!difiereDeFila(xml, fila.montos.obtener("icbper"), xml.icbper)) return null;
  const origen = dif === null ? null : origenDe(fila, dif, xml);
  if (dif === null || origen === null) {
    return crearHallazgo({
      filaId: fila.id,
      regla: "R-ICB",
      destino: null,
      explicacion: ICBPER_XML_NO_CABE,
      sugerencia: null,
      requiereConfirmacion: true,
      dato: null,
      lecturas: lecturasNoCabe(fila),
    });
  }
  const conversion = conversionDe(xml, "icbper");
  const monto = montoAMover(xml, fila.montos.obtener(origen), dif);
  return crearHallazgo({
    filaId: fila.id,
    regla: "R-ICB",
    destino: destinoDe(origen),
    explicacion:
      conversion === undefined
        ? icbperXmlExacto(dif)
        : icbperXmlConvertido(xml.icbper, dif, conversion) + sufijoColumnaEntera(origen, monto, dif),
    sugerencia: { tipo: "mover", origen, destino: "icbper", monto, ...(conversion === undefined ? {} : { conversion }) },
    requiereConfirmacion: conversion !== undefined,
    dato: null,
    lecturas: lecturasMover(fila, origen),
  });
}
