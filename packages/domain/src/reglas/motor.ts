// evaluarReglas (plan 011, Contratos y Decisiones): entrada estricta, avisos de XML, R-ISC y R-MIX
// por destino, R-ICB (033), R-RED, R-NEW y R-GP por fila, y orden de salida.
import { TASA_IGV_10, TASA_IGV_18, igvCuadra } from "../dinero/index";
import { PARES_DESTINO, validarContexto, validarFilas } from "./entrada";
import type { ContextoInterno, FilaInterna } from "./entrada";
import { evaluarIcbper } from "./r-icb";
import { evaluarIscIgvCero, evaluarIscMarcado } from "./r-isc";
import type { DestinoEvaluado } from "./r-isc";
import { evaluarGastoPersonal } from "./r-gp";
import { evaluarMix } from "./r-mix";
import { evaluarNuevo } from "./r-new";
import { evaluarRed } from "./r-red";
import { evaluarEstandar } from "./r-std";
import { ORDEN_REGLAS } from "./tipos";
import type { Aviso, ContextoReglas, FilaEvaluable, Hallazgo, ResultadoEvaluacion } from "./tipos";

/** Destinos de la fila con BI ≠ 0 o IGV ≠ 0 (un destino en 0.00/0.00 se ignora). */
function destinosActivos(fila: FilaInterna): DestinoEvaluado[] {
  const leidos = PARES_DESTINO.map((par) => ({
    par,
    bi: fila.montos.obtener(par.bi),
    igv: fila.montos.obtener(par.igv),
  }));
  const conBi = leidos.filter((d) => !d.bi.esCero()).length;
  return leidos
    .filter((d) => !d.bi.esCero() || !d.igv.esCero())
    .map((d) => ({ ...d, unicoConBi: conBi === 1 && !d.bi.esCero() }));
}

/** R-ISC y R-MIX por destino (CA-5): IGV = 0 → R-ISC; IGV que no cuadra → R-MIX. */
function porDestino(fila: FilaInterna, ctx: ContextoInterno): Hallazgo[] {
  const marcado = ctx.isc.has(fila.proveedor.clave);
  const hallazgos: Hallazgo[] = [];
  for (const d of destinosActivos(fila)) {
    if (d.igv.esCero()) {
      hallazgos.push(evaluarIscIgvCero(fila, d));
    } else if (!igvCuadra(d.bi, d.igv, TASA_IGV_18) && !igvCuadra(d.bi, d.igv, TASA_IGV_10)) {
      hallazgos.push(evaluarMix(fila, d));
    } else if (marcado) {
      hallazgos.push(evaluarIscMarcado(fila, d));
    }
  }
  return hallazgos;
}

const ORDEN_DESTINO = ["DG", "DGNG", "DNG"];

/** Comparación por unidades de código, sin locale. */
function compararTexto(a: string, b: string): -1 | 0 | 1 {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

function compararHallazgos(a: Hallazgo, b: Hallazgo) {
  return (
    compararTexto(a.filaId, b.filaId) ||
    ORDEN_REGLAS.indexOf(a.regla) - ORDEN_REGLAS.indexOf(b.regla) ||
    ORDEN_DESTINO.indexOf(a.destino ?? "") - ORDEN_DESTINO.indexOf(b.destino ?? "")
  );
}

/**
 * Hallazgos de una fila ya validada, sin ordenar (también los usa aplicar para re-evaluar: T15). Las reglas apagadas por el
 * estudio (021, RF-089) no se evalúan: aplicar re-evalúa con el mismo contexto, así que su sugerencia queda obsoleta.
 */
export function evaluarFila(fila: FilaInterna, contexto: ContextoInterno): Hallazgo[] {
  const { apagadas } = contexto;
  const hallazgos = porDestino(fila, contexto);
  if (!apagadas.has("R-ICB")) hallazgos.push(...conHallazgo(evaluarIcbper(fila, contexto)));
  if (!apagadas.has("R-RED")) hallazgos.push(...conHallazgo(evaluarRed(fila)));
  if (!apagadas.has("R-NEW")) hallazgos.push(...conHallazgo(evaluarNuevo(fila, contexto)));
  if (!apagadas.has("R-GP")) hallazgos.push(...conHallazgo(evaluarGastoPersonal(fila, contexto)));
  if (!apagadas.has("R-STD")) hallazgos.push(...conHallazgo(evaluarEstandar(fila, contexto)));
  return apagadas.size === 0 ? hallazgos : hallazgos.filter((h) => !apagadas.has(h.regla));
}

function conHallazgo(h: Hallazgo | null): Hallazgo[] {
  return h === null ? [] : [h];
}

/**
 * Evalúa las filas sin mutarlas. Valida todo antes de evaluar (sin resultados parciales):
 * entrada inválida → EntradaReglasInvalidaError. Orden: id → ORDEN_REGLAS → DG, DGNG, DNG.
 */
export function evaluarReglas(filas: readonly FilaEvaluable[], ctx: ContextoReglas): ResultadoEvaluacion {
  return evaluarValidado(filas, validarContexto(ctx));
}

/**
 * `evaluarReglas` con el contexto validado UNA vez, al crear (021, T25c): un contexto inválido lanza aquí
 * (EntradaReglasInvalidaError) y cada llamada solo valida sus filas. Queda la copia validada: cambiar `ctx` después no cambia
 * lo evaluado. Para evaluar muchas filas una a una con el mismo contexto (la descarga), sin pagar el contexto en cada fila.
 */
export function crearEvaluadorReglas(ctx: ContextoReglas): (filas: readonly FilaEvaluable[]) => ResultadoEvaluacion {
  const contexto = validarContexto(ctx);
  return (filas) => evaluarValidado(filas, contexto);
}

function evaluarValidado(filas: readonly FilaEvaluable[], contexto: ContextoInterno): ResultadoEvaluacion {
  const internas = validarFilas(filas);
  const hallazgos: Hallazgo[] = [];
  const avisos: Aviso[] = [];
  for (const fila of internas) {
    if (fila.aviso !== null) avisos.push(fila.aviso);
    hallazgos.push(...evaluarFila(fila, contexto));
  }
  hallazgos.sort(compararHallazgos);
  avisos.sort((a, b) => compararTexto(a.filaId, b.filaId));
  return Object.freeze({ hallazgos: Object.freeze(hallazgos), avisos: Object.freeze(avisos) });
}
