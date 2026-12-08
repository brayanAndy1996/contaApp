import { ErrorDatos, ErrorSunat, type ClaseError, type MotivoSunat } from "@contapp/sire-archivo";

// Spec 044 (T1): la base de los errores y los del lector del archivo del SIRE viven en `@contapp/sire-archivo`;
// se reexportan con los mismos nombres y códigos para que el resto de `sunat` y el worker no cambien.
export {
  ErrorSunat,
  ErrorDatos,
  ErrorPortal,
  ErrorDatosSire,
  ErrorPortalSire,
  type ClaseError,
  type MotivoSunat,
  type DetalleDatosSire,
  type DetallePortalSire,
} from "@contapp/sire-archivo";

/** Timeout, 5xx o red caída: se reintenta. */
export class ErrorTransitorio extends ErrorSunat {
  readonly codigo = "sunat_no_responde";
  readonly clase = "transitorio";
  constructor(causa?: unknown) {
    super("SUNAT no respondió a tiempo", causa);
  }
}

/** 401/403 del OAuth: la credencial ya no sirve; no se reintenta. */
export class ErrorCredencial extends ErrorSunat {
  readonly codigo = "credencial_invalida";
  readonly clase = "credencial";
  constructor(causa?: unknown) {
    super("SUNAT rechazó la credencial", causa);
  }
}

export interface Clasificacion {
  clase: ClaseError;
  motivo: MotivoSunat;
}

/**
 * `CA409 envio_sire: envio_en_curso` de la BD (R-7, trigger D-2 de 032 al insertar una versión mientras hay un envío no final): es un
 * conflicto de datos permanente, no un corte de SUNAT (032, D-29 / H-032-2-9).
 */
export function esEnvioEnCurso(e: unknown): boolean {
  if (typeof e !== "object" || e === null) return false;
  const x = e as { code?: unknown; message?: unknown };
  return x.code === "CA409" && typeof x.message === "string" && x.message.startsWith("envio_sire: envio_en_curso");
}

/** Clasifica cualquier valor lanzado. Nunca lanza; lo no clasificado cuenta como transitorio. */
export function clasificarError(e: unknown): Clasificacion {
  if (e instanceof ErrorSunat) return { clase: e.clase, motivo: e.codigo };
  if (esEnvioEnCurso(e)) return { clase: "datos", motivo: "datos_invalidos" };
  return { clase: "transitorio", motivo: "sunat_no_responde" };
}

// ── Spec 041 · adaptador HTTP del SIRE ──────────────────────────────────────────────────────────────────────

/**
 * 401 de la API del SIRE con el token entregado: la caché de 008 (`conToken`) lo renueva una sola vez. Vive aquí porque
 * lo lanza el adaptador y el worker lo reexporta (plan 041). Mensaje fijo: nunca lleva el token.
 */
export class TokenRechazadoError extends Error {
  readonly codigo = "token_rechazado";
  constructor() {
    super("El servicio SIRE rechazó el token");
    this.name = "TokenRechazadoError";
  }
}

export type DetalleTransitorioSire = "ticket_pendiente" | "red" | "timeout" | "servidor";

/** `ErrorTransitorio` del SIRE con un `detalle` literal (nunca la causa original). */
export class ErrorTransitorioSire extends ErrorTransitorio {
  constructor(readonly detalle: DetalleTransitorioSire) {
    super();
  }
}

// ── Spec 032 · escritura al SIRE ────────────────────────────────────────────────────────────────────────────

/**
 * La petición de escritura ya salió y no se sabe si SUNAT la recibió (corte, timeout, 3xx, 5xx, `Location` inválida o
 * respuesta sin ticket). Es transitorio para `clasificarError`, pero el ejecutor NO lo reintenta (R-3: como máximo una
 * vez): el envío queda `incierto` hasta «Verificar». Mensaje fijo; la causa se descarta.
 */
export class ErrorEnvioIncierto extends ErrorTransitorio {
  constructor(causa?: unknown) {
    super(causa);
    this.message = "No se sabe si SUNAT recibió el envío";
  }
}

/** Error de SUNAT al rechazar un envío (R-8), ya saneado. */
export interface ErrorSunatEnvioCrudo {
  cod: string;
  mensaje: string;
}

/** Tope de errores que conserva un rechazo (R-8). */
export const MAX_ERRORES_RECHAZO = 200;
/** Tope de caracteres de cada mensaje (R-8). */
export const MAX_MENSAJE_RECHAZO = 500;
/** Tope de caracteres del `cod` (como `errorSunatEnvioSchema` de `shared`). */
export const MAX_COD_RECHAZO = 20;

/** Controles C0/C1, separadores de línea y marcas de dirección/ancho cero: se cambian por un espacio. */
const CONTROLES = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g;
const OCULTO = "[oculto]";

/**
 * Quita del texto de SUNAT los controles C0/C1, separadores de línea y marcas de dirección/ancho cero (cada uno → un espacio). Es el
 * saneado de un rechazo 422; el worker lo reutiliza para el reporte de errores de un ticket (032, D-29).
 */
export function quitarControlesSunat(texto: string): string {
  return texto.replace(CONTROLES, " ");
}

/** Recorta a `max` unidades UTF-16 sin dejar medio par sustituto. */
export function recortarTextoSunat(texto: string, max: number): string {
  return recortar(texto, max);
}

function recortar(texto: string, max: number): string {
  if (texto.length <= max) return texto;
  let r = texto.slice(0, max);
  const ultimo = r.charCodeAt(r.length - 1);
  if (ultimo >= 0xd800 && ultimo <= 0xdbff) r = r.slice(0, -1); // no dejar medio par sustituto
  return r;
}

function sanear(valor: unknown, max: number, ocultar: readonly string[]): string | null {
  let texto: string;
  if (typeof valor === "string") texto = valor;
  else if (typeof valor === "number" && Number.isFinite(valor)) texto = String(valor);
  else return null;
  texto = quitarControlesSunat(texto);
  for (const s of ocultar) if (s !== "") texto = texto.split(s).join(OCULTO);
  return recortar(texto.trim(), max);
}

/**
 * SUNAT rechazó el envío (422): permanente, no se reintenta. `errores` es una copia congelada y saneada: como mucho
 * `MAX_ERRORES_RECHAZO`, `cod` de 1 a 20 caracteres, `mensaje` ≤ 500, sin caracteres de control y sin los textos de
 * `ocultar` (el adaptador pasa el token). Las entradas sin `cod` legible se descartan.
 */
export class ErrorEnvioRechazado extends ErrorDatos {
  readonly errores: readonly Readonly<ErrorSunatEnvioCrudo>[];

  constructor(errores: readonly unknown[] = [], ocultar: readonly string[] = []) {
    super();
    this.message = "SUNAT rechazó el envío";
    const r: Readonly<ErrorSunatEnvioCrudo>[] = [];
    for (const e of Array.isArray(errores) ? errores : []) {
      if (r.length >= MAX_ERRORES_RECHAZO) break;
      if (typeof e !== "object" || e === null) continue;
      const cod = sanear((e as { cod?: unknown }).cod, MAX_COD_RECHAZO, ocultar);
      if (cod === null || cod === "") continue;
      const mensaje = sanear((e as { mensaje?: unknown }).mensaje, MAX_MENSAJE_RECHAZO, ocultar) ?? "";
      r.push(Object.freeze({ cod, mensaje }));
    }
    this.errores = Object.freeze(r);
  }
}
