/**
 * Cuerpo de un 422 de una escritura al SIRE (spec 032, T22b, plan D-33): la lista de errores para `ErrorEnvioRechazado` y la
 * FORMA del cuerpo para el log del piloto. Puro: recibe los bytes ya leídos (≤ 1 MiB) y el `content-type`.
 *
 * La forma nunca lleva valores: solo el tipo sin parámetros, el tamaño, si es JSON, NOMBRES de claves (las que parecen datos
 * — no identificador o con 4+ dígitos seguidos, p. ej. un RUC o un nombre de archivo — salen como `?`) y los códigos que
 * cumplen `^[A-Za-z0-9]{1,10}$` (o enteros de hasta 10 dígitos) de los campos de código. Ni mensajes, ni textos, ni URL.
 */
import { MAX_ERRORES_RECHAZO } from "../errores.js";
import { jsonDeBytes } from "./texto-json.js";

/** Forma del cuerpo de un 422 (sin la operación ni la fase, que pone el adaptador). */
export interface FormaCuerpoRechazo {
  /** `tipo/subtipo` en minúsculas, sin parámetros; `?` si no cumple la gramática; `null` sin cabecera. */
  contentType: string | null;
  /** Bytes leídos; `null` si el cuerpo pasó del tope o no se pudo leer. */
  bytes: number | null;
  json: boolean;
  claves: string[];
  clavesItem: string[];
  codigos: string[];
}

const NOMBRES_LISTA = ["errors", "errores", "data", "lista", "listaErrores"] as const;
const NOMBRES_COD = ["cod", "code", "codigo", "codError", "codigoError"] as const;
const NOMBRES_MSG = ["msg", "mensaje", "message", "desMensaje", "descripcion", "desError"] as const;
const SET_COD: ReadonlySet<string> = new Set(NOMBRES_COD);

const MAX_ITEMS_FORMA = 20;
/** Niveles de objeto que se recorren buscando códigos (la raíz es el 1; los arreglos no cuentan). */
const MAX_NIVEL_CODIGOS = 3;
const CLAVE_SEGURA = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/;
const DIGITOS_SEGUIDOS = /\d{4,}/;
const CODIGO_SEGURO = /^[A-Za-z0-9]{1,10}$/;
const TOKEN_MIME = "[a-z0-9][a-z0-9!#$&^_.+-]{0,63}";
const TIPO_SEGURO = new RegExp(`^${TOKEN_MIME}/${TOKEN_MIME}$`);

/**
 * JSON del cuerpo, o `undefined` si no es JSON. T22c (D-34): sin BOM, UTF-8 estricto y, si no, el `charset` declarado o
 * windows-1252 (`texto-json.ts`).
 */
export function parsearCuerpo(bytes: Uint8Array | null, contentType: string | null): unknown {
  return jsonDeBytes(bytes, contentType);
}

/**
 * Errores del cuerpo de un 422, en este orden: la raíz si es arreglo; los arreglos bajo `errors|errores|data|lista|listaErrores`
 * (o un nivel más abajo, p. ej. `{data: {errors: […]}}`); y el objeto plano si trae algún campo de código. Cada ítem objeto da
 * `{cod, mensaje}` con el primer nombre presente; el saneado (y el descarte sin código) lo hace `ErrorEnvioRechazado`.
 */
export function erroresDeCuerpo(cuerpo: unknown): Array<{ cod: unknown; mensaje: unknown }> {
  const r: Array<{ cod: unknown; mensaje: unknown }> = [];
  const agregar = (lista: unknown[]): void => {
    for (const e of lista) {
      if (r.length >= MAX_ERRORES_RECHAZO) return;
      if (esObjeto(e)) r.push(aError(e));
    }
  };
  if (Array.isArray(cuerpo)) {
    agregar(cuerpo);
    return r;
  }
  if (!esObjeto(cuerpo)) return r;
  for (const k of NOMBRES_LISTA) {
    const v = cuerpo[k];
    if (Array.isArray(v)) agregar(v);
    else if (esObjeto(v)) {
      for (const k2 of NOMBRES_LISTA) {
        const v2 = v[k2];
        if (Array.isArray(v2)) agregar(v2);
      }
    }
  }
  if (NOMBRES_COD.some((k) => cuerpo[k] !== undefined) && r.length < MAX_ERRORES_RECHAZO) r.push(aError(cuerpo));
  return r;
}

/** Forma del cuerpo de un 422 (ver cabecera del archivo). */
export function formaCuerpo(contentType: string | null, bytes: Uint8Array | null, cuerpo: unknown): FormaCuerpoRechazo {
  const json = cuerpo !== undefined;
  const claves = new Set<string>();
  const clavesItem = new Set<string>();
  const primeros: unknown[] = [];
  if (Array.isArray(cuerpo)) primeros.push(cuerpo[0]);
  else if (esObjeto(cuerpo)) {
    for (const [k, v] of Object.entries(cuerpo)) {
      if (claves.size < MAX_ITEMS_FORMA) claves.add(claveSegura(k));
      if (Array.isArray(v)) primeros.push(v[0]);
    }
  }
  for (const p of primeros) {
    if (!esObjeto(p)) continue;
    for (const k of Object.keys(p)) if (clavesItem.size < MAX_ITEMS_FORMA) clavesItem.add(claveSegura(k));
  }
  const codigos = new Set<string>();
  if (json) juntarCodigos(cuerpo, 0, codigos);
  return {
    contentType: tipoSeguro(contentType),
    bytes: bytes === null ? null : bytes.byteLength,
    json,
    claves: [...claves],
    clavesItem: [...clavesItem],
    codigos: [...codigos],
  };
}

/**
 * T23 (H-T23-1, D-36): forma de la respuesta 2xx de una escritura (el `PATCH` de la subida o el `POST` de aceptar/preliminar),
 * para ver en el piloto dónde viene el ticket. Solo el tipo sin parámetros, los bytes, si es JSON, los NOMBRES de las claves de
 * primer nivel (las que parecen datos salen `?`) y los NOMBRES de las cabeceras (en minúsculas; las que parecen datos, `?`). Nunca
 * valores: ni el ticket, ni textos, ni URL, ni token.
 */
export interface FormaCuerpoExito {
  contentType: string | null;
  bytes: number | null;
  json: boolean;
  claves: string[];
  cabeceras: string[];
}

const MAX_CABECERAS_FORMA = 30;
const CABECERA_SEGURA = /^[a-z][a-z0-9_-]{0,39}$/;

/** Forma de un 2xx (ver `FormaCuerpoExito`). `cuerpo` es el JSON ya parseado (`undefined` si no lo es). */
export function formaCuerpoExito(
  contentType: string | null,
  bytes: Uint8Array | null,
  cuerpo: unknown,
  nombresCabecera: readonly string[],
): FormaCuerpoExito {
  const claves = esObjeto(cuerpo) ? Object.keys(cuerpo).slice(0, MAX_ITEMS_FORMA).map(claveSegura) : [];
  const cabeceras = nombresCabecera.slice(0, MAX_CABECERAS_FORMA).map((n) => {
    const x = n.toLowerCase();
    return CABECERA_SEGURA.test(x) && !DIGITOS_SEGUIDOS.test(x) ? x : "?";
  });
  return {
    contentType: tipoSeguro(contentType),
    bytes: bytes === null ? null : bytes.byteLength,
    json: cuerpo !== undefined,
    claves,
    cabeceras,
  };
}

function juntarCodigos(v: unknown, nivel: number, codigos: Set<string>): void {
  if (codigos.size >= MAX_ITEMS_FORMA) return;
  if (Array.isArray(v)) {
    for (const e of v.slice(0, MAX_ERRORES_RECHAZO)) juntarCodigos(e, nivel, codigos);
    return;
  }
  if (!esObjeto(v) || nivel >= MAX_NIVEL_CODIGOS) return;
  for (const [k, x] of Object.entries(v)) {
    if (codigos.size >= MAX_ITEMS_FORMA) return;
    if (SET_COD.has(k)) {
      const c = codigoSeguro(x);
      if (c !== null) codigos.add(c);
    } else juntarCodigos(x, nivel + 1, codigos);
  }
}

function codigoSeguro(x: unknown): string | null {
  if (typeof x === "number") return Number.isSafeInteger(x) && Math.abs(x) < 1e10 && x >= 0 ? String(x) : null;
  return typeof x === "string" && CODIGO_SEGURO.test(x) ? x : null;
}

function claveSegura(k: string): string {
  return CLAVE_SEGURA.test(k) && !DIGITOS_SEGUIDOS.test(k) ? k : "?";
}

function tipoSeguro(ct: string | null): string | null {
  if (ct === null) return null;
  const tipo = (ct.split(";")[0] ?? "").trim().toLowerCase();
  return TIPO_SEGURO.test(tipo) ? tipo : "?";
}

function aError(o: Record<string, unknown>): { cod: unknown; mensaje: unknown } {
  return { cod: primero(o, NOMBRES_COD), mensaje: primero(o, NOMBRES_MSG) };
}

function primero(o: Record<string, unknown>, nombres: readonly string[]): unknown {
  for (const n of nombres) if (o[n] !== undefined && o[n] !== null) return o[n];
  return undefined;
}

function esObjeto(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
