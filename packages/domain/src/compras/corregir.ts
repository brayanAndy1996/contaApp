// Corregir la fecha y el tipo de cambio de una compra (spec 058b, R-5 a R-9). Una sola función para guardar y para la vista previa.
import type { ColumnaCompra } from "../comprobante/index";
import { MontosComprobante, convertirAPen } from "../comprobante/index";
// Interno del paquete, como `columnas` en edicion.ts.
import { conTotalSumado, convertirADolares } from "../comprobante/convertir";
import { DineroError, Money, TipoCambio } from "../dinero/index";
import type { FechasTasa } from "../dinero/index";
import { esNota, mesDe } from "../formatos/condiciones";
import { tcConTresDecimales } from "../formatos/valores";
import { esFechaValida } from "../prevalidacion/fecha";
import { mismoTc } from "../prevalidacion/resumen";
import { aplicarEdicion } from "./edicion";
import type { CuadreEdicion } from "./edicion";
import { fechasDeCompra } from "./evaluar";
import { montosGuardados } from "./moneda-montos";
import type { MontosGuardados } from "./moneda-montos";

/** `convertir`: recalcular los soles con el TC nuevo; `mantener`: los montos guardados ya son los soles correctos. */
export type EleccionSoles = "convertir" | "mantener";

/** La fila vigente. */
export interface CompraCorregible extends MontosGuardados {
  /** AAAAMM. */
  readonly periodo: string;
  readonly tipoDoc: string;
  /** Emisión AAAA-MM-DD. */
  readonly fecha: string;
  readonly datosOficiales?: { readonly modificado?: { readonly fecha?: string } };
  /** Las 10 columnas y el total como cadenas, en la moneda de `monedaDeMontos`. */
  readonly montos: Readonly<Record<ColumnaCompra | "total", string>>;
  readonly estadoMontos: "en_soles" | "por_confirmar" | "por_revisar";
  /** Total con que los soles salieron del TC vigente. Si el vigente es otro, se corrigieron a mano; `null` si no consta o si alguien los confirmó. */
  readonly totalReferencia: string | null;
  /**
   * Los soles de partida y su TC (los del SIRE; en una agregada, los de su alta o conversión), solo si desde entonces los montos cambiaron
   * únicamente al corregir. Al volver a ese TC salen tal cual: calculados, podrían diferir en céntimos si no salían de dólares exactos.
   */
  readonly partida?: { readonly tipoCambio: string; readonly montos: Readonly<Record<ColumnaCompra | "total", string>> } | null | undefined;
}

export interface CambiosCorreccion {
  readonly fecha?: string | undefined;
  readonly tipoCambio?: string | undefined;
  readonly soles?: EleccionSoles | undefined;
}

export type AvisoCorreccion = "igv_no_cuadra" | "revisa_tipo_cambio";

export type RechazoCorreccion =
  | { readonly ok: false; readonly rechazo: "solicitud_invalida" | "montos_sin_confirmar" }
  | { readonly ok: false; readonly rechazo: "requiere_eleccion_soles"; readonly motivo: "sin_tc" | "soles_editados" };

export interface CompraCorregida {
  readonly ok: true;
  readonly fecha: string;
  /** Con 3 decimales si se corrigió; si no, el vigente tal cual. */
  readonly tipoCambio: string | null;
  readonly montos: MontosComprobante;
  readonly monedaMontos: "PEN" | null;
  /** Los dólares de los que salen los soles; `null` si no se recalculó. */
  readonly dolares: MontosComprobante | null;
  readonly cuadre: CuadreEdicion;
  readonly avisos: readonly AvisoCorreccion[];
}

export type ResultadoCorreccion = CompraCorregida | RechazoCorreccion;

const FECHA_MINIMA = "2000-01-01";
/** De 1.000 a 9.999 (R-6): con menos de 1.000, el redondeo haría perder céntimos al volver a corregir. */
const TC_ADMITIDO = /^[1-9](\.[0-9]{1,3})?$/;
const INVALIDA: RechazoCorreccion = Object.freeze({ ok: false, rechazo: "solicitud_invalida" });
const SIN_CONFIRMAR: RechazoCorreccion = Object.freeze({ ok: false, rechazo: "montos_sin_confirmar" });

const fechaAdmitida = (fecha: string, periodo: string): boolean =>
  esFechaValida(fecha) && fecha >= FECHA_MINIMA && mesDe(fecha) <= periodo;

type Recalculo = { readonly ok: true; readonly montos: MontosComprobante; readonly dolares: MontosComprobante | null };

/** Por qué hay que elegir (R-7, P-11), o `null` si la fila se recalcula sola. Sin referencia, los soles se confirmaron a mano o no consta que salgan del TC. */
function motivoEleccion(c: CompraCorregible, actuales: MontosComprobante): "sin_tc" | "soles_editados" | null {
  if (actuales.moneda === "USD") return "sin_tc";
  const intactos = c.totalReferencia !== null && Money.desde(c.totalReferencia, "PEN").igual(actuales.total);
  return intactos ? null : "soles_editados";
}

/** Montos tras cambiar el TC. Una elección que la fila no admite se rechaza: ignorarla u obedecerla dejaría soles y TC en contradicción. */
function recalcular(
  c: CompraCorregible,
  actuales: MontosComprobante,
  nuevo: string,
  soles: EleccionSoles | undefined,
): Recalculo | RechazoCorreccion {
  // Soles confirmados de una fila que nunca tuvo TC: no hay con qué recalcular.
  if (actuales.moneda === "PEN" && c.tipoCambio === null) {
    return soles === undefined ? { ok: true, montos: actuales, dolares: null } : INVALIDA;
  }
  const motivo = motivoEleccion(c, actuales);
  if (motivo !== null && soles === undefined) return { ok: false, rechazo: "requiere_eleccion_soles", motivo };
  if (soles === "mantener") {
    return motivo === null ? INVALIDA : { ok: true, montos: MontosComprobante.desde("PEN", c.montos), dolares: null };
  }
  const dolares =
    actuales.moneda === "USD" ? conTotalSumado(actuales) : convertirADolares(actuales, TipoCambio.desde(c.tipoCambio as string));
  const { partida } = c;
  const montos =
    motivo === null && partida && mismoTc(nuevo, partida.tipoCambio)
      ? MontosComprobante.desde("PEN", partida.montos)
      : convertirAPen(dolares, TipoCambio.desde(nuevo));
  return { ok: true, montos, dolares };
}

function corregir(c: CompraCorregible, cambios: CambiosCorreccion): ResultadoCorreccion {
  const { fecha = c.fecha, tipoCambio, soles } = cambios;
  // Un valor igual al vigente no es un cambio, ni se valida.
  const cambiaFecha = fecha !== c.fecha;
  const cambiaTc = tipoCambio !== undefined && !mismoTc(tipoCambio, c.tipoCambio);
  if (!cambiaFecha && !cambiaTc) return INVALIDA;
  if (cambiaFecha && !fechaAdmitida(fecha, c.periodo)) return INVALIDA;
  if (tipoCambio !== undefined && c.moneda !== "USD") return INVALIDA;
  if (cambiaTc ? !TC_ADMITIDO.test(tipoCambio) : soles !== undefined) return INVALIDA;
  if (cambiaTc && c.estadoMontos !== "en_soles") return SIN_CONFIRMAR;

  const actuales = montosGuardados(c);
  const tcVigente = cambiaTc ? tcConTresDecimales(tipoCambio) : c.tipoCambio;
  const r: Recalculo | RechazoCorreccion = cambiaTc
    ? recalcular(c, actuales, tipoCambio, soles)
    : { ok: true, montos: actuales, dolares: null };
  if (!r.ok) return r;

  // Solo el cuadre: `aplicarEdicion` rehace el total y aquí los montos no se tocan.
  const cuadreDe = (montos: MontosComprobante, fechas: FechasTasa, tc: string | null): CuadreEdicion =>
    aplicarEdicion(montos, {}, fechas, { moneda: c.moneda, tipoCambio: tc }).cuadre;
  const antes = cuadreDe(actuales, fechasDeCompra(c), c.tipoCambio);
  const cuadre = cuadreDe(r.montos, fechasDeCompra({ ...c, fecha }), tcVigente);
  const avisos: AvisoCorreccion[] = [];
  // Un IGV que ya no cuadraba no es efecto de la corrección (R-9).
  if (cuadre.celdas.some((celda, i) => !celda.cuadra && antes.celdas[i]!.cuadra)) avisos.push("igv_no_cuadra");
  if (c.moneda === "USD" && !cambiaTc && !esNota(c.tipoDoc)) avisos.push("revisa_tipo_cambio");
  return Object.freeze({
    ok: true,
    fecha,
    tipoCambio: tcVigente,
    montos: r.montos,
    monedaMontos: cambiaTc ? "PEN" : c.monedaMontos,
    dolares: r.dolares,
    cuadre,
    avisos: Object.freeze(avisos),
  });
}

/**
 * Corrige la fecha, el TC o los dos. Con un TC nuevo, soles ÷ TC anterior = dólares a 2 decimales y × TC nuevo, por columna, con el
 * total = suma (P-8), salvo al volver al TC de `partida`, que devuelve sus montos; la marca queda en `PEN`. Con solo la fecha, montos y total salen idénticos aunque no cuadren. No escribe ni
 * lanza por los datos: si un monto recalculado no cabe en NUMERIC(14,2), `solicitud_invalida`, como en las demás acciones de compras.
 */
export function corregirCompra(c: CompraCorregible, cambios: CambiosCorreccion): ResultadoCorreccion {
  try {
    return corregir(c, cambios);
  } catch (e) {
    if (e instanceof DineroError) return INVALIDA;
    throw e;
  }
}
