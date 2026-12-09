// 046 · Cursor opaco del listado (plan «Cursor con solapamiento»). Puro (sin IO). Vale entre sesiones: el worker lo guarda
// en BD y la captura siguiente puede ser otro trabajo. Lleva, por bandeja, la página del visor del último mensaje entregado,
// su `codMensaje` y su instante: al reanudar se vuelve a leer esa página (solapamiento) y se descarta lo ya entregado.
// T11 (H4): va firmado con HMAC-SHA256 y una clave aleatoria de 256 bits que nace con el proceso y nunca sale de su memoria
// (ni se configura, ni se guarda, ni se registra): un cursor que este proceso no emitió (fabricado, alterado o de otro
// proceso) se rechaza (`ErrorDatos`, no se reintenta) sin tocar SUNAT y sin repetirlo; así nadie puede fabricar uno que
// salte mensajes (hueco silencioso). Vale entre sesiones y trabajos del mismo proceso, que es como lo usa el worker (las
// páginas de una captura se encadenan en el mismo trabajo; en BD solo queda la marca de relleno, y la captura siguiente
// empieza sin cursor). Además se exige la forma que `codificarCursor` emite (sin último entregado no hay instante). Nunca
// lleva RUC, usuario ni clave.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { ErrorDatos } from "@contapp/sunat";
import { JSON_VISOR } from "../selectores.js";
import type { TipoMsj } from "./json.js";

/** Dónde va la lectura de una bandeja. */
export interface PosicionBandeja {
  /** Página del visor donde está `ultimo` (o 1 si aún no se entregó nada). */
  pagina: number;
  /** `codMensaje` del último entregado, o `null`. */
  ultimo: string | null;
  /** Instante (ms) del último entregado, o `null` si no se conoce. */
  ms: number | null;
  /** Ya se entregó toda la bandeja. */
  fin: boolean;
}

export type PosicionCursor = Record<TipoMsj, PosicionBandeja>;

const VERSION = "c2";
/** Clave del proceso (H4): aleatoria, solo en memoria. */
const CLAVE = randomBytes(32);
const MAX_LARGO = 256;
const MAX_PAGINA = JSON_VISOR.maxPaginas;
/** Instantes razonables (1990–2100). */
const MS_MIN = Date.UTC(1990, 0, 1);
const MS_MAX = Date.UTC(2100, 0, 1);

export const posicionInicial = (): PosicionCursor => ({
  1: { pagina: 1, ultimo: null, ms: null, fin: false },
  2: { pagina: 1, ultimo: null, ms: null, fin: false },
});

/** Firma de 128 bits del cuerpo (con la versión). */
const firmar = (cuerpo: string): string =>
  createHmac("sha256", CLAVE).update(`${VERSION}.${cuerpo}`).digest("base64url").slice(0, 22);

/** Comparación en tiempo constante. */
function firmaValida(cuerpo: string, firma: string): boolean {
  const esperada = Buffer.from(firmar(cuerpo), "utf8");
  const recibida = Buffer.from(firma, "utf8");
  return esperada.length === recibida.length && timingSafeEqual(esperada, recibida);
}

type Tupla = [number, string | null, number | null, 0 | 1];

export function codificarCursor(p: PosicionCursor): string {
  const t = (b: PosicionBandeja): Tupla => [b.pagina, b.ultimo, b.ms, b.fin ? 1 : 0];
  const cuerpo = Buffer.from(JSON.stringify([t(p[1]), t(p[2])]), "utf8").toString("base64url");
  return `${VERSION}.${cuerpo}.${firmar(cuerpo)}`;
}

const invalido = (): ErrorDatos => new ErrorDatos();

function bandeja(v: unknown): PosicionBandeja {
  if (!Array.isArray(v) || v.length !== 4) throw invalido();
  const [pagina, ultimo, ms, fin] = v as unknown[];
  if (typeof pagina !== "number" || !Number.isInteger(pagina) || pagina < 1 || pagina > MAX_PAGINA) throw invalido();
  if (ultimo !== null && (typeof ultimo !== "string" || !JSON_VISOR.patronCodigo.test(ultimo))) throw invalido();
  if (ms !== null && (typeof ms !== "number" || !Number.isInteger(ms) || ms < MS_MIN || ms > MS_MAX)) throw invalido();
  if (fin !== 0 && fin !== 1) throw invalido();
  // `codificarCursor` solo pone instante junto con el último entregado.
  if (ultimo === null && ms !== null) throw invalido();
  return { pagina, ultimo, ms, fin: fin === 1 };
}

/** Cursor → posición. Cualquier cursor que este adaptador no emitió → `ErrorDatos` (sin causa ni valor). */
export function decodificarCursor(c: unknown): PosicionCursor {
  if (typeof c !== "string" || c.length > MAX_LARGO) throw invalido();
  const partes = c.split(".");
  if (partes.length !== 3) throw invalido();
  const [version, cuerpo, firma] = partes as [string, string, string];
  if (version !== VERSION || !/^[A-Za-z0-9_-]{1,200}$/.test(cuerpo) || !firmaValida(cuerpo, firma)) throw invalido();
  let v: unknown;
  try {
    v = JSON.parse(Buffer.from(cuerpo, "base64url").toString("utf8"));
  } catch {
    throw invalido();
  }
  if (!Array.isArray(v) || v.length !== 2) throw invalido();
  return { 1: bandeja(v[0]), 2: bandeja(v[1]) };
}
