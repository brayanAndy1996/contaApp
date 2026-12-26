// Cursor opaco del listado de compras (spec 014, D-13): la posición (fecha, serie, número, id) de la última fila entregada, en
// base64url. El servidor lo decodifica con una validación estricta: cualquier otra cosa es un 400 `solicitud_invalida`.
// Spec 058 (R-3): fuera de fecha ascendente lleva además `{ o, d, k }` (orden, sentido y clave). Aquí se comprueba su forma; que sean los de
// la petición y que `k` sea del tipo de la columna lo comprueba `listarCompras`, que es quien la conoce.
import type { CursorListadoCompras } from "@contapp/db";
import { CURSOR_MAX, ORDENES_COMPRAS, SENTIDOS_ORDEN } from "@contapp/shared";
import { AccesoError } from "../acceso/errores.js";
import { esUuid } from "../clientes/contexto.js";

const BASE64URL = /^[A-Za-z0-9_-]+$/;
const FECHA = /^[0-9]{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01])$/;
const PARTE = /^[0-9A-Za-z-]{1,20}$/;

export function codificarCursor(c: CursorListadoCompras): string {
  const orden = c.orden === undefined ? {} : { o: c.orden, d: c.sentido, k: c.clave };
  return Buffer.from(JSON.stringify({ f: c.fecha, s: c.serie, n: c.numero, i: c.id, ...orden }), "utf8").toString("base64url");
}

const parteValida = (v: unknown): v is string => typeof v === "string" && PARTE.test(v);
/** Una fecha que existe en el calendario (el patrón solo comprueba la forma: 2026-02-31 no es una fecha) y en PostgreSQL (sin año 0). */
const esFecha = (v: unknown): v is string =>
  typeof v === "string" && FECHA.test(v) && !v.startsWith("0000") && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

/** `{ o, d, k }`: los tres o ninguno. `null` si no tienen la forma. */
function ordenDe(resto: Record<string, unknown>): Pick<CursorListadoCompras, "orden" | "sentido" | "clave"> | null {
  if (Object.keys(resto).length === 0) return {};
  const { o, d, k, ...otras } = resto;
  const orden = ORDENES_COMPRAS.find((x) => x === o);
  const sentido = SENTIDOS_ORDEN.find((x) => x === d);
  if (Object.keys(otras).length > 0 || orden === undefined || sentido === undefined) return null;
  if ((orden === "fecha" || orden === "vencimiento") && k !== null && !esFecha(k)) return null;
  return k === null || typeof k === "string" ? { orden, sentido, clave: k } : null;
}

export function decodificarCursor(texto: string): CursorListadoCompras {
  const invalido = new AccesoError("solicitud_invalida");
  if (texto.length > CURSOR_MAX || !BASE64URL.test(texto)) throw invalido;
  let v: unknown;
  try {
    v = JSON.parse(Buffer.from(texto, "base64url").toString("utf8"));
  } catch {
    throw invalido;
  }
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw invalido;
  const { f, s, n, i, ...resto } = v as Record<string, unknown>;
  const orden = ordenDe(resto);
  if (orden === null) throw invalido;
  if (!esFecha(f) || !parteValida(s) || !parteValida(n) || typeof i !== "string" || !esUuid(i)) {
    throw invalido;
  }
  return { fecha: f, serie: s, numero: n, id: i, ...orden };
}
