// Spec 052 · Veredicto de la prueba `puerta` (contrato SOL real, CA-14 b de 046). Función pura: solo conjuntos de
// códigos en memoria y conteos; nada de aquí se imprime salvo números y palabras fijas.
//
// Lo que se arriesga al listar es lo que el VISOR intenta abrir solo (el primero de cada listado: la guarda lo aborta).
// Por eso la prueba exige que al menos uno de esos «intentados» esté no leído en la captura 1 y que siga no leído en la 2.
// La evidencia principal es el estado `indEstado` que SUNAT devuelve en el listado (P-1); los contadores del visor cuentan
// solo en las bandejas en que se vieron en ambas capturas. Un mensaje que llega durante la prueba no la invalida (P-2).

import { canonizarCodigo } from "../src/buzon/json.js";

/** Bandejas del visor: 2 = «Buzón Notificaciones», 1 = «Buzón Mensajes». */
export type BandejaVisor = 1 | 2;
export const BANDEJAS: readonly BandejaVisor[] = [2, 1];
/** Contadores de no leídos del visor por bandeja: el número de «(n)», o `null` si no se vio con esa forma. */
export type ContadoresVisor = Record<BandejaVisor, number | null>;

export interface CapturaPuerta {
  /** Códigos (`idSunat`) que el listado da por NO leídos (en TODAS sus filas: una fila leída gana). */
  noLeidos: ReadonlySet<string>;
  /** Todos los códigos del listado. Por omisión, `noLeidos`. */
  listados?: ReadonlySet<string>;
  contadores: ContadoresVisor | null;
  /** Filas cuyo indicador de leído no es 0 ni 1 (número): con alguna, el estado no es confiable. Por omisión 0. */
  estadosRaros?: number;
}

/** Arma la captura desde las filas del listado: un código es no leído solo si NINGUNA de sus filas dice leído (adv #4). */
export function capturaPuerta(
  mensajes: readonly { idSunat: string; leidoEnSunat: boolean }[],
  contadores: ContadoresVisor | null,
  estadosRaros = 0,
): CapturaPuerta {
  const leidos = new Set(mensajes.filter((m) => m.leidoEnSunat).map((m) => m.idSunat));
  const listados = new Set(mensajes.map((m) => m.idSunat));
  return { noLeidos: new Set([...listados].filter((id) => !leidos.has(id))), listados, contadores, estadosRaros };
}

/** Forma canónica del código pedido por el visor (sin ceros a la izquierda, como `idSunat`); `null` si no es un código. */
export const codigoCanonico = (v: string): string | null => canonizarCodigo(v);

const canonicos = (ids: ReadonlySet<string>): Set<string> =>
  new Set([...ids].map((id) => codigoCanonico(id) ?? id));

/** Intentados (códigos que el visor pidió abrir en la captura 1) que estaban no leídos. Vacío → la prueba no prueba nada. */
export const intentadosNoLeidos = (intentados: ReadonlySet<string>, c1: CapturaPuerta): Set<string> =>
  new Set([...canonicos(intentados)].filter((id) => c1.noLeidos.has(id)));

export type ResultadoPuerta = "FAVORABLE" | "NO FAVORABLE" | "INCONCLUSA";

export interface VeredictoPuerta {
  resultado: ResultadoPuerta;
  intentadosNoLeidos: number;
  siguenNoLeidos: number;
  perdidos: number;
  nuevos: number;
  /** Bandejas cuyo contador se vio en las dos capturas. */
  contadoresComparados: number;
  /** Sin nuevos: los contadores vistos iguales. Con nuevos: los dos vistos y suben exactamente los nuevos. */
  contadoresCoherentes: boolean;
  /** Intentados que no aparecen en el listado de la captura 1 (estado desconocido). */
  intentadosFueraDelListado: number;
  estadosRaros: number;
}

export function veredictoPuerta(intentados: ReadonlySet<string>, c1: CapturaPuerta, c2: CapturaPuerta): VeredictoPuerta {
  const objetivo = intentadosNoLeidos(intentados, c1);
  const listados1 = c1.listados ?? c1.noLeidos;
  const fuera = [...canonicos(intentados)].filter((id) => !listados1.has(id)).length;
  const raros = (c1.estadosRaros ?? 0) + (c2.estadosRaros ?? 0);
  const siguen = [...objetivo].filter((id) => c2.noLeidos.has(id)).length;
  const perdidos = [...c1.noLeidos].filter((id) => !c2.noLeidos.has(id)).length;
  const nuevos = [...c2.noLeidos].filter((id) => !c1.noLeidos.has(id)).length;

  const k1 = c1.contadores;
  const k2 = c2.contadores;
  const vistas = BANDEJAS.filter((t) => k1 !== null && k2 !== null && k1[t] !== null && k2[t] !== null);
  const difs = vistas.map((t) => (k2 as ContadoresVisor)[t]! - (k1 as ContadoresVisor)[t]!);
  const finitos = difs.every((d) => Number.isFinite(d));
  // Sin llegadas: iguales. Con llegadas (P-2): solo se puede verificar con los DOS contadores vistos, y deben subir
  // exactamente los nuevos; si no, una llegada podría tapar un no leído (que SOL no lista) marcado leído (adv #1).
  const suma = difs.reduce((s, d) => s + d, 0);
  const coherentes = finitos && difs.every((d) => d >= 0) && (nuevos === 0 ? suma === 0 : vistas.length === BANDEJAS.length && suma === nuevos);

  const datosBien = objetivo.size > 0 && siguen === objetivo.size && perdidos === 0;
  // Contradicción segura en los contadores vistos: alguno bajó, no es finito, sube más que los nuevos, o (con los dos
  // vistos) no subieron exactamente los nuevos.
  const contradiccion =
    vistas.length > 0 &&
    (!finitos || difs.some((d) => d < 0) || suma > nuevos || (vistas.length === BANDEJAS.length && suma !== nuevos));
  let resultado: ResultadoPuerta;
  if (!datosBien || contradiccion) resultado = "NO FAVORABLE";
  else if (vistas.length === 0 || !coherentes || fuera > 0 || raros > 0) {
    // Sin contador comparable, llegadas sin los dos contadores, intentados de estado desconocido o indicador raro.
    resultado = "INCONCLUSA";
  } else resultado = "FAVORABLE";
  return {
    resultado,
    intentadosNoLeidos: objetivo.size,
    siguenNoLeidos: siguen,
    perdidos,
    nuevos,
    contadoresComparados: vistas.length,
    contadoresCoherentes: coherentes,
    intentadosFueraDelListado: fuera,
    estadosRaros: raros,
  };
}

/**
 * Forma enmascarada de un texto del visor para diagnóstico (052, contador): dígitos → 9, letras → a, espacios → _, el
 * resto tal cual si es un signo corto; tope 16. Nunca devuelve el texto original.
 */
export function formaTexto(t: string | null): string {
  if (t === null) return "ninguno";
  const s = t.trim();
  if (s === "") return "vacio";
  const m = [...s]
    .slice(0, 16)
    .map((ch) => (/\d/.test(ch) ? "9" : /\p{L}/u.test(ch) ? "a" : /\s/.test(ch) ? "_" : /[()[\]{}:.,\-/#]/.test(ch) ? ch : "?"))
    .join("");
  return s.length > 16 ? `${m}…(len=${s.length})` : m;
}

/** Días enteros desde `ahora` hasta una `fecVigencia` «AAAA-MM-DD hh:mm:ss.s» (hora de Lima); `null` si no tiene esa forma. */
export function diasVigencia(fecVigencia: unknown, ahora: Date): number | null {
  if (typeof fecVigencia !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})(?:\.\d+)?$/.exec(fecVigencia);
  if (m === null) return null;
  const t = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}-05:00`);
  return Number.isNaN(t) ? null : Math.floor((t - ahora.getTime()) / 86_400_000);
}
