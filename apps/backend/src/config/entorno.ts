// Lectura y validación del entorno de 004. Todo fallo es síncrono e impide arrancar; los mensajes
// nombran la variable, nunca su valor (SMTP_URL y TOTP_CLAVE son secretos, CA-10, 029 CA-6).

import { ClaveTotpInvalidaError, parsearClaveTotp, type ClaveTotp } from "../modules/auth/totp/cifrado.js";

export type EnvCrudo = Record<string, string | undefined>;

export interface Entorno {
  appOrigin: string;
  trustProxy: string;
  produccion: boolean;
  argon2: { memoriaKib: number; iteraciones: number; paralelismo: number };
  correo: {
    provider: "consola" | "smtp";
    remitente?: string;
    smtpUrl?: string;
  };
  /** Spec 029 (D1): clave de cifrado del secreto TOTP; `anterior` solo descifra (rotación). */
  totp: { actual: ClaveTotp; anterior?: ClaveTotp };
  /** Spec 032 (D-30): interruptor global de la escritura ante SUNAT (`SIRE_ESCRITURA`); el backend solo lee la configuración. */
  escrituraSire: ModoEscrituraSire;
}

/** Valores de `SIRE_ESCRITURA`, los mismos que lee el worker. */
export type ModoEscrituraSire = "off" | "mock" | "http";

/** Piso de Argon2id (D1, OWASP): por debajo no se arranca. */
export const PISO_ARGON2 = {
  memoriaKib: 19456,
  iteraciones: 2,
  paralelismo: 1,
} as const;

export class EntornoInvalidoError extends Error {
  readonly variable: string;

  constructor(variable: string) {
    super(`Entorno inválido: ${variable}`);
    this.name = "EntornoInvalidoError";
    this.variable = variable;
  }
}

/** Mismo criterio que `esProduccion` de la spec 003: sin distinguir mayúsculas ni espacios. */
function esProduccion(nodeEnv: string | undefined): boolean {
  return (
    typeof nodeEnv === "string" && nodeEnv.trim().toLowerCase() === "production"
  );
}

function vacio(valor: string | undefined): valor is undefined {
  return valor === undefined || valor.trim() === "";
}

/** Entero decimal estricto (sin signo, decimales ni notación científica) y no menor que el piso. */
function entero(env: EnvCrudo, variable: string, piso: number): number {
  const crudo = env[variable];
  if (vacio(crudo)) return piso;
  const texto = crudo.trim();
  if (!/^\d{1,9}$/.test(texto)) throw new EntornoInvalidoError(variable);
  const valor = Number(texto);
  if (valor < piso) throw new EntornoInvalidoError(variable);
  return valor;
}

function origen(env: EnvCrudo, produccion: boolean): string {
  const crudo = env.APP_ORIGIN;
  if (vacio(crudo)) {
    if (produccion) throw new EntornoInvalidoError("APP_ORIGIN");
    return "http://localhost:3000";
  }
  const valor = crudo.trim();
  let url: URL;
  try {
    url = new URL(valor);
  } catch {
    throw new EntornoInvalidoError("APP_ORIGIN");
  }
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.origin !== valor
  ) {
    throw new EntornoInvalidoError("APP_ORIGIN");
  }
  return valor;
}

function correo(env: EnvCrudo, produccion: boolean): Entorno["correo"] {
  const provider = (env.CORREO_PROVIDER ?? "consola").trim().toLowerCase();
  const remitente = vacio(env.CORREO_REMITENTE)
    ? undefined
    : env.CORREO_REMITENTE.trim();
  if (provider === "consola") {
    if (produccion) throw new EntornoInvalidoError("CORREO_PROVIDER");
    return remitente === undefined ? { provider } : { provider, remitente };
  }
  if (provider === "smtp") {
    if (vacio(env.SMTP_URL)) throw new EntornoInvalidoError("SMTP_URL");
    if (remitente === undefined)
      throw new EntornoInvalidoError("CORREO_REMITENTE");
    return { provider, remitente, smtpUrl: env.SMTP_URL.trim() };
  }
  throw new EntornoInvalidoError("CORREO_PROVIDER");
}

/** Clave de `.env.example` (pública en el repo, solo desarrollo local): en producción no se acepta (029 T18b). */
const CLAVE_TOTP_DE_EJEMPLO = "1:ZsPxN5o4uaKslN8Glw1ddWkM0cYXVHPeYdPHJnl3DLc=";

function claveTotp(
  env: EnvCrudo,
  variable: "TOTP_CLAVE" | "TOTP_CLAVE_ANTERIOR",
  produccion: boolean,
): ClaveTotp {
  try {
    const clave = parsearClaveTotp((env[variable] ?? "").trim());
    // Se compara el material de la clave, no el texto: cambiar solo la versión no la hace propia.
    if (produccion && clave.clave.equals(parsearClaveTotp(CLAVE_TOTP_DE_EJEMPLO).clave)) {
      throw new EntornoInvalidoError(variable);
    }
    return clave;
  } catch (e) {
    if (e instanceof ClaveTotpInvalidaError) throw new EntornoInvalidoError(variable);
    throw e;
  }
}

/** `TOTP_CLAVE` es obligatoria en cualquier entorno; `TOTP_CLAVE_ANTERIOR` es opcional y de otra versión. */
function totp(env: EnvCrudo, produccion: boolean): Entorno["totp"] {
  const actual = claveTotp(env, "TOTP_CLAVE", produccion);
  if (vacio(env.TOTP_CLAVE_ANTERIOR)) return { actual };
  const anterior = claveTotp(env, "TOTP_CLAVE_ANTERIOR", produccion);
  if (anterior.version === actual.version) throw new EntornoInvalidoError("TOTP_CLAVE_ANTERIOR");
  return { actual, anterior };
}

/**
 * `SIRE_ESCRITURA`: ausente u `off` -> off. Valores exactos como en el worker; otro valor no arranca y se nombra la variable, no el valor.
 * T23 (H-T23-2, D-37): `mock` en producción no arranca, como el worker (`verificarEscrituraProduccion`), ni con
 * `PERMITIR_ADAPTADORES_MOCK=1` (el worker tampoco la respeta para esta variable).
 */
function escrituraSire(env: EnvCrudo, produccion: boolean): ModoEscrituraSire {
  const valor = env.SIRE_ESCRITURA ?? "off";
  if (valor === "mock" && produccion) throw new EntornoInvalidoError("SIRE_ESCRITURA");
  if (valor === "off" || valor === "mock" || valor === "http") return valor;
  throw new EntornoInvalidoError("SIRE_ESCRITURA");
}

export function leerEntorno(env: EnvCrudo): Entorno {
  const produccion = esProduccion(env.NODE_ENV);
  return {
    appOrigin: origen(env, produccion),
    trustProxy: vacio(env.TRUST_PROXY) ? "loopback" : env.TRUST_PROXY.trim(),
    produccion,
    argon2: {
      memoriaKib: entero(env, "ARGON2_MEMORIA_KIB", PISO_ARGON2.memoriaKib),
      iteraciones: entero(env, "ARGON2_ITERACIONES", PISO_ARGON2.iteraciones),
      paralelismo: entero(env, "ARGON2_PARALELISMO", PISO_ARGON2.paralelismo),
    },
    correo: correo(env, produccion),
    totp: totp(env, produccion),
    escrituraSire: escrituraSire(env, produccion),
  };
}
