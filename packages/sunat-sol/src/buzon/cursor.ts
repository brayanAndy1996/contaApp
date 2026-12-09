// 046 · Cursor opaco del listado (plan «Cursor con solapamiento»). Puro (sin IO). Vale entre sesiones: el worker lo guarda
// en BD y la captura siguiente puede ser otro trabajo. Lleva, por bandeja, la página del visor del último mensaje entregado,
// su `codMensaje` y su instante: al reanudar se vuelve a leer esa página (solapamiento) y se descarta lo ya entregado. Lleva
// una suma de comprobación de su forma: un cursor que el adaptador no emitió se rechaza (`ErrorDatos`, no se reintenta) sin
// tocar SUNAT y sin repetirlo. Nunca lleva RUC, usuario ni clave.
import { createHash } from "node:crypto";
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

const VERSION = "c1";
const SAL = "contapp/sunat-sol/046/cursor/v1";
const MAX_LARGO = 256;
const MAX_PAGINA = JSON_VISOR.maxPaginas;
/** Instantes razonables (1990–2100). */
const MS_MIN = Date.UTC(1990, 0, 1);
const MS_MAX = Date.UTC(2100, 0, 1);

export const posicionInicial = (): PosicionCursor => ({
  1: { pagina: 1, ultimo: null, ms: null, fin: false },
  2: { pagina: 1, ultimo: null, ms: null, fin: false },
});

const suma = (cuerpo: string): string => createHash("sha256").update(`${SAL}|${cuerpo}`).digest("base64url").slice(0, 16);

type Tupla = [number, string | null, number | null, 0 | 1];

export function codificarCursor(p: PosicionCursor): string {
  const t = (b: PosicionBandeja): Tupla => [b.pagina, b.ultimo, b.ms, b.fin ? 1 : 0];
  const cuerpo = Buffer.from(JSON.stringify([t(p[1]), t(p[2])]), "utf8").toString("base64url");
  return `${VERSION}.${cuerpo}.${suma(cuerpo)}`;
}

const invalido = (): ErrorDatos => new ErrorDatos();

function bandeja(v: unknown): PosicionBandeja {
  if (!Array.isArray(v) || v.length !== 4) throw invalido();
  const [pagina, ultimo, ms, fin] = v as unknown[];
  if (typeof pagina !== "number" || !Number.isInteger(pagina) || pagina < 1 || pagina > MAX_PAGINA) throw invalido();
  if (ultimo !== null && (typeof ultimo !== "string" || !JSON_VISOR.patronCodigo.test(ultimo))) throw invalido();
  if (ms !== null && (typeof ms !== "number" || !Number.isInteger(ms) || ms < MS_MIN || ms > MS_MAX)) throw invalido();
  if (fin !== 0 && fin !== 1) throw invalido();
  return { pagina, ultimo, ms, fin: fin === 1 };
}

/** Cursor → posición. Cualquier cursor que este adaptador no emitió → `ErrorDatos` (sin causa ni valor). */
export function decodificarCursor(c: unknown): PosicionCursor {
  if (typeof c !== "string" || c.length > MAX_LARGO) throw invalido();
  const partes = c.split(".");
  if (partes.length !== 3) throw invalido();
  const [version, cuerpo, firma] = partes as [string, string, string];
  if (version !== VERSION || !/^[A-Za-z0-9_-]{1,200}$/.test(cuerpo) || firma !== suma(cuerpo)) throw invalido();
  let v: unknown;
  try {
    v = JSON.parse(Buffer.from(cuerpo, "base64url").toString("utf8"));
  } catch {
    throw invalido();
  }
  if (!Array.isArray(v) || v.length !== 2) throw invalido();
  return { 1: bandeja(v[0]), 2: bandeja(v[1]) };
}
