// 046 T14-6 · Rechazos sin manejar en el proceso del worker. Un renderer caído deja en Playwright promesas rechazadas que
// nadie espera (`CRSession._onMessage`); con la política por omisión de Node (`--unhandled-rejections=throw`) tumbarían el
// proceso y todos los trabajos en curso. Se registran (mensaje fijo + clase del error, nunca `message` ni `stack`, que
// pueden traer datos), se cuentan y el proceso sigue. `uncaughtException` no se toca: conserva el comportamiento de Node
// (registra y sale), que es la política del repo.
import { loggerConsola, registrar, type LoggerTrabajos } from "./trabajos/registro.js";

/** Evento fijo del log. */
export const EVENTO_RECHAZO_SIN_MANEJAR = "rechazo_sin_manejar";

/** Nombre de la clase del motivo si es un identificador corto; si no, `-`. Nunca lanza (el motivo puede ser hostil). */
export function claseDelMotivo(motivo: unknown): string {
  try {
    if (motivo === null) return "null";
    if (typeof motivo !== "object" && typeof motivo !== "function") return typeof motivo;
    const n: unknown = (motivo as { constructor?: { name?: unknown } }).constructor?.name;
    return typeof n === "string" && /^[A-Za-z_$][\w$]{0,40}$/.test(n) ? n : "-";
  } catch {
    return "-";
  }
}

export interface ManejadorRechazos {
  /** Rechazos sin manejar vistos desde que se instaló. */
  total(): number;
  /** Quita el oyente del proceso. */
  desinstalar(): void;
}

/** Instala el manejador de `unhandledRejection` en `proceso` (por omisión, `process`). */
export function instalarManejadorRechazos(
  op: { logger?: LoggerTrabajos; proceso?: Pick<NodeJS.Process, "on" | "off"> } = {},
): ManejadorRechazos {
  const logger = op.logger ?? loggerConsola;
  const proceso = op.proceso ?? process;
  let total = 0;
  const alRechazo = (motivo: unknown): void => {
    total++;
    registrar(logger, "error", { evento: EVENTO_RECHAZO_SIN_MANEJAR, clase: claseDelMotivo(motivo), total });
  };
  proceso.on("unhandledRejection", alRechazo);
  return {
    total: () => total,
    desinstalar: () => {
      proceso.off("unhandledRejection", alRechazo);
    },
  };
}
