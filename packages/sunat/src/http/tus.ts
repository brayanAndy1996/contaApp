/**
 * Cliente TUS 1.0 mínimo (spec 032, P-3; plan «Decisiones TUS»): `POST` de creación → `Location` del MISMO origen → UN
 * `PATCH` con el ZIP entero; `HEAD` solo para «Verificar». Sobre `fetch`, sin redirecciones y SIN reintentos (R-3: como
 * máximo una vez). Errores con mensaje fijo: nunca la URL, las cabeceras, el cuerpo crudo, el token ni la causa.
 *
 * Errores de una escritura (también los usa `aceptarPropuesta`/`registrarPreliminar`), una vez que salió la petición:
 * corte, timeout, 3xx, 429, 5xx u otro estado inesperado → `ErrorEnvioIncierto`; 401 → `TokenRechazadoError` (salvo en el
 * `PATCH`: la subida ya existe y renovar el token y repetir sería una segunda subida → `ErrorEnvioIncierto`); 403 →
 * `ErrorCredencial`; 422 → `ErrorEnvioRechazado` con la lista saneada y sin el token.
 */
import {
  ErrorCredencial,
  ErrorDatos,
  ErrorEnvioIncierto,
  ErrorEnvioRechazado,
  ErrorPortalSire,
  TokenRechazadoError,
} from "../errores.js";
import { MAX_BYTES_JSON } from "./endpoints.js";
import { erroresDeCuerpo, formaCuerpo, formaCuerpoExito, parsearCuerpo, type FormaCuerpoExito, type FormaCuerpoRechazo } from "./rechazo.js";
import { pedir } from "./transporte.js";

export const VERSION_TUS = "1.0.0";

/** Clave de `Upload-Metadata`: va en claro, así que solo ASCII alfanumérico que empieza con letra. */
const CLAVE_METADATO = /^[A-Za-z][A-Za-z0-9]*$/;
/** El token va en la cabecera `Authorization`: solo ASCII visible. */
const GRAMATICA_TOKEN = /^[\x21-\x7E]+$/;
/** Entero no negativo de una cabecera TUS (≤ 15 dígitos: seguro como `number`). */
const ENTERO_TUS = /^\d{1,15}$/;

/** `Upload-Metadata`: `clave base64(utf8(valor))` separados por coma, en el orden recibido. Clave inválida o repetida → `ErrorDatos`. */
export function codificarMetadatosTus(pares: ReadonlyArray<readonly [string, string]>): string {
  const vistas = new Set<string>();
  return pares
    .map(([clave, valor]) => {
      if (typeof clave !== "string" || !CLAVE_METADATO.test(clave) || vistas.has(clave) || typeof valor !== "string") {
        throw new ErrorDatos();
      }
      vistas.add(clave);
      const b64 = Buffer.from(valor, "utf8").toString("base64");
      return b64 === "" ? clave : `${clave} ${b64}`;
    })
    .join(",");
}

export interface SolicitudSubidaTus {
  urlCreacion: string;
  token: string;
  metadatos: ReadonlyArray<readonly [string, string]>;
  cuerpo: Uint8Array;
  timeoutMs: number;
  fetch?: typeof fetch;
  /**
   * T21b (D-32): se llama tras cada petición que salió con su código HTTP (`null` = sin respuesta: corte o timeout). Solo el paso
   * y el número: nunca la URL, las cabeceras ni el cuerpo. Un observador que lanza no cambia la subida.
   */
  alResponder?: (paso: "creacion" | "parche", http: number | null) => void;
  /** T22b (D-33): forma del cuerpo de un 422 de la creación o del `PATCH` (sin valores). Un observador que lanza no cambia nada. */
  alRechazo?: (paso: "creacion" | "parche", forma: FormaCuerpoRechazo) => void;
  /** T23 (D-36): forma de la respuesta 2xx del `PATCH` (sin valores). Un observador que lanza no cambia nada. */
  alExito?: (forma: FormaCuerpoExito) => void;
}

export interface RespuestaSubidaTus {
  /** URL de la subida (de la `Location` validada). */
  urlSubida: string;
  /** Estado 2xx del `PATCH`. */
  estado: number;
  /** Cabeceras del `PATCH`, nombres en minúsculas. */
  cabeceras: Record<string, string>;
  /** Cuerpo del `PATCH` (≤ 1 MiB). */
  cuerpo: Uint8Array;
}

/**
 * Sube `cuerpo` con UN `POST` de creación y UN `PATCH`. Lo que se puede validar sin red (metadatos, URL, token) se valida
 * antes de la primera petición y lanza `ErrorDatos`/`ErrorCredencial` sin enviar nada.
 */
export async function subirTus(s: SolicitudSubidaTus): Promise<RespuestaSubidaTus> {
  const metadatos = codificarMetadatosTus(s.metadatos);
  const origen = origenHttp(s.urlCreacion);
  if (origen === null) throw new ErrorDatos();
  if (typeof s.token !== "string" || !GRAMATICA_TOKEN.test(s.token)) throw new ErrorCredencial();
  const f = s.fetch ?? globalThis.fetch;
  const autorizacion = `Bearer ${s.token}`;
  const avisar = (paso: "creacion" | "parche", http: number | null): void => {
    try {
      s.alResponder?.(paso, http);
    } catch {
      // el observador solo mira: su fallo no cambia la subida
    }
  };

  const creacion = await observada(avisar, "creacion", () => enviarEscritura(
    f,
    s.urlCreacion,
    {
      method: "POST",
      headers: {
        "tus-resumable": VERSION_TUS,
        "upload-length": String(s.cuerpo.byteLength),
        "upload-metadata": metadatos,
        authorization: autorizacion,
      },
    },
    s.timeoutMs,
  ));
  if (!esExito(creacion.status)) throw await errorDeEscritura(creacion, s.token, "creacion", (x) => s.alRechazo?.("creacion", x));
  const location = creacion.headers.get("location");
  await descartar(creacion);
  const urlSubida = validarLocation(location, s.urlCreacion, origen);

  const r = await observada(avisar, "parche", () => enviarEscritura(
    f,
    urlSubida,
    {
      method: "PATCH",
      headers: {
        "tus-resumable": VERSION_TUS,
        "content-type": "application/offset+octet-stream",
        "upload-offset": "0",
        authorization: autorizacion,
      },
      body: s.cuerpo as unknown as BodyInit,
    },
    s.timeoutMs,
  ));
  if (!esExito(r.status)) throw await errorDeEscritura(r, s.token, "parche", (x) => s.alRechazo?.("parche", x));
  const cabeceras = cabecerasDe(r);
  // D-29 (H-032-2-6): un 2xx cuyo `Upload-Offset` no es el largo del ZIP es una subida parcial (TUS 1.0): no se sigue su ticket.
  // Sin la cabecera se acepta (el servidor de SUNAT por confirmar en el piloto); ilegible o distinta → incierto.
  const offset = cabeceras["upload-offset"];
  const contentType = r.headers.get("content-type");
  if (offset !== undefined && enteroTus(offset.trim()) !== s.cuerpo.byteLength) {
    await descartar(r);
    avisarExito(s.alExito, formaCuerpoExito(contentType, null, undefined, Object.keys(cabeceras)));
    throw new ErrorEnvioIncierto();
  }
  const cuerpo = await leerConTope(r, MAX_BYTES_JSON);
  avisarExito(s.alExito, formaCuerpoExito(contentType, cuerpo, parsearCuerpo(cuerpo, contentType), Object.keys(cabeceras)));
  if (cuerpo === null) throw new ErrorEnvioIncierto();
  return { urlSubida, estado: r.status, cabeceras, cuerpo };
}

/** Corre una petición y avisa su código (o `null` si no hubo respuesta), sin cambiar lo que devuelve o lanza. */
async function observada(
  avisar: (paso: "creacion" | "parche", http: number | null) => void,
  paso: "creacion" | "parche",
  peticion: () => Promise<Response>,
): Promise<Response> {
  let r: Response;
  try {
    r = await peticion();
  } catch (e) {
    avisar(paso, null);
    throw e;
  }
  avisar(paso, r.status);
  return r;
}

/** `HEAD` de una subida (solo «Verificar»): es lectura, así que un 5xx es `ErrorTransitorioSire`. */
export async function consultarSubidaTus(c: {
  urlSubida: string;
  token: string;
  timeoutMs: number;
  fetch?: typeof fetch;
}): Promise<{ offset: number; longitud: number | null }> {
  if (origenHttp(c.urlSubida) === null) throw new ErrorDatos();
  if (typeof c.token !== "string" || !GRAMATICA_TOKEN.test(c.token)) throw new ErrorCredencial();
  const r = await pedir({
    url: c.urlSubida,
    metodo: "HEAD",
    cabeceras: { "tus-resumable": VERSION_TUS, authorization: `Bearer ${c.token}` },
    contexto: "api",
    timeoutMs: c.timeoutMs,
    maxBytes: MAX_BYTES_JSON,
    ...(c.fetch === undefined ? {} : { fetch: c.fetch }),
  });
  const offset = enteroTus(r.cabeceras["upload-offset"]);
  if (offset === null) throw new ErrorPortalSire("respuesta_inesperada");
  const crudo = r.cabeceras["upload-length"];
  if (crudo === undefined) return { offset, longitud: null };
  const longitud = enteroTus(crudo);
  if (longitud === null) throw new ErrorPortalSire("respuesta_inesperada");
  return { offset, longitud };
}

/** Entrega la forma de un 2xx a su observador; su fallo no cambia la escritura. */
export function avisarExito(alExito: ((forma: FormaCuerpoExito) => void) | undefined, forma: FormaCuerpoExito): void {
  try {
    alExito?.(forma);
  } catch {
    // el observador solo mira
  }
}

// ── Apoyo compartido con `sire-escritura.http.ts` ──────────────────────────────────────────────────────────────

/** Fase de una escritura: decide qué hacer con un 401. */
export type FaseEscritura = "creacion" | "parche" | "operacion";

/** UNA petición de escritura: sin redirecciones y con timeout. Si `fetch` falla, ya no se sabe si llegó. */
export async function enviarEscritura(f: typeof fetch, url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  try {
    return await f(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    throw new ErrorEnvioIncierto();
  }
}

export function esExito(estado: number): boolean {
  return estado >= 200 && estado < 300;
}

/** Error de una respuesta no 2xx de una escritura (ver cabecera del archivo). */
export async function errorDeEscritura(
  r: Response,
  token: string,
  fase: FaseEscritura,
  alRechazo?: (forma: FormaCuerpoRechazo) => void,
): Promise<Error> {
  if (r.status === 422) return rechazo(r, token, alRechazo);
  await descartar(r);
  if (r.status === 401 && fase !== "parche") return new TokenRechazadoError();
  if (r.status === 403) return new ErrorCredencial();
  return new ErrorEnvioIncierto();
}

/**
 * 422: lee el cuerpo hasta 1 MiB (cortado, ilegible o demasiado grande → lista `[]`: sigue siendo un rechazo), avisa su FORMA
 * (T22b, sin valores; un observador que lanza no cambia nada) y arma `ErrorEnvioRechazado` con la lista que entiende
 * `erroresDeCuerpo`. El saneado y el ocultar el token los hace `ErrorEnvioRechazado`.
 */
async function rechazo(r: Response, token: string, alRechazo?: (forma: FormaCuerpoRechazo) => void): Promise<Error> {
  const bytes = await leerConTope(r, MAX_BYTES_JSON);
  const contentType = r.headers.get("content-type");
  const cuerpo = parsearCuerpo(bytes, contentType);
  if (alRechazo !== undefined) {
    try {
      alRechazo(formaCuerpo(contentType, bytes, cuerpo));
    } catch {
      // el observador solo mira
    }
  }
  return new ErrorEnvioRechazado(erroresDeCuerpo(cuerpo), [token]);
}

/**
 * `Location` de la creación: absoluta o relativa, del MISMO origen (esquema + host + puerto) que la creación, http(s), sin
 * credenciales y distinta de la propia URL de creación. Cualquier otra (o ausente) → `ErrorEnvioIncierto` sin `PATCH`: ni el
 * token ni el ZIP salen a otro host.
 */
function validarLocation(location: string | null, urlCreacion: string, origen: string): string {
  if (location === null || location.trim() === "") throw new ErrorEnvioIncierto();
  let u: URL;
  try {
    u = new URL(location, urlCreacion);
  } catch {
    throw new ErrorEnvioIncierto();
  }
  if ((u.protocol !== "http:" && u.protocol !== "https:") || u.username !== "" || u.password !== "" || u.origin !== origen) {
    throw new ErrorEnvioIncierto();
  }
  u.hash = "";
  if (u.href === new URL(urlCreacion).href) throw new ErrorEnvioIncierto();
  return u.href;
}

/** Origen http(s) de una URL, o `null`. */
function origenHttp(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.origin : null;
  } catch {
    return null;
  }
}

function enteroTus(valor: string | undefined): number | null {
  return valor !== undefined && ENTERO_TUS.test(valor) ? Number(valor) : null;
}

export function cabecerasDe(r: Response): Record<string, string> {
  const c: Record<string, string> = {};
  r.headers.forEach((valor, nombre) => {
    c[nombre.toLowerCase()] = valor;
  });
  return c;
}

export async function descartar(r: Response): Promise<void> {
  try {
    await r.body?.cancel();
  } catch {
    // el cuerpo se descarta; si ya no se puede cancelar, no importa
  }
}

/** Lee el cuerpo contando bytes (no confía en `Content-Length`). `null` si se pasa del tope o la lectura falla. */
export async function leerConTope(r: Response, maxBytes: number): Promise<Uint8Array | null> {
  if (r.body === null) return new Uint8Array(0);
  const lector = r.body.getReader();
  const trozos: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const paso = await lector.read();
      if (paso.done) break;
      total += paso.value.byteLength;
      if (total > maxBytes) {
        await lector.cancel().catch(() => undefined);
        return null;
      }
      trozos.push(paso.value);
    }
  } catch {
    return null;
  }
  const cuerpo = new Uint8Array(total);
  let pos = 0;
  for (const t of trozos) {
    cuerpo.set(t, pos);
    pos += t.byteLength;
  }
  return cuerpo;
}
