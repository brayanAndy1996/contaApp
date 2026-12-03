import { ErrorSunat, type ClaseError, type MotivoSunat } from "@contapp/sire-archivo";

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

/** Clasifica cualquier valor lanzado. Nunca lanza; lo no clasificado cuenta como transitorio. */
export function clasificarError(e: unknown): Clasificacion {
  if (e instanceof ErrorSunat) return { clase: e.clase, motivo: e.codigo };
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
