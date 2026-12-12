// 046 T14-6 · Manejador de rechazos sin manejar del worker: registra un mensaje fijo y la clase del error (nunca su
// `message` ni su `stack`), cuenta y no tumba el proceso.
import { EventEmitter } from "node:events";
import { setTimeout as dormir } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import type { EventoLog, LoggerTrabajos } from "./trabajos/registro.js";
import { EVENTO_RECHAZO_SIN_MANEJAR, claseDelMotivo, instalarManejadorRechazos } from "./rechazos.js";

const SECRETO = "clave-SOL-Ñ$9 20999999991 token=abc";

function loggerEspia(): { logger: LoggerTrabajos; eventos: EventoLog[] } {
  const eventos: EventoLog[] = [];
  const guardar = (e: EventoLog): void => {
    eventos.push(e);
  };
  return { logger: { info: guardar, warn: guardar, error: guardar }, eventos };
}

class ErrorConDatos extends Error {
  constructor() {
    super(SECRETO);
    this.stack = `ErrorConDatos: ${SECRETO}\n    at ${SECRETO}`;
  }
}

describe("instalarManejadorRechazos", () => {
  it("registra el evento fijo con la clase y el total, sin message ni stack", () => {
    const proceso = new EventEmitter();
    const { logger, eventos } = loggerEspia();
    const m = instalarManejadorRechazos({ logger, proceso: proceso as unknown as NodeJS.Process });
    proceso.emit("unhandledRejection", new ErrorConDatos(), Promise.resolve());
    proceso.emit("unhandledRejection", SECRETO, Promise.resolve());
    expect(m.total()).toBe(2);
    expect(eventos).toEqual([
      { evento: EVENTO_RECHAZO_SIN_MANEJAR, clase: "ErrorConDatos", total: 1 },
      { evento: EVENTO_RECHAZO_SIN_MANEJAR, clase: "string", total: 2 },
    ]);
    expect(JSON.stringify(eventos)).not.toContain("clave-SOL");
    m.desinstalar();
    expect(proceso.listenerCount("unhandledRejection")).toBe(0);
  });

  it("un logger que lanza o un motivo hostil no rompen el manejador", () => {
    const proceso = new EventEmitter();
    const logger: LoggerTrabajos = {
      info: () => undefined,
      warn: () => undefined,
      error: () => {
        throw new Error("logger roto");
      },
    };
    const m = instalarManejadorRechazos({ logger, proceso: proceso as unknown as NodeJS.Process });
    const hostil = new Proxy(
      {},
      {
        get() {
          throw new Error(SECRETO);
        },
      },
    );
    expect(() => proceso.emit("unhandledRejection", hostil, Promise.resolve())).not.toThrow();
    expect(m.total()).toBe(1);
    m.desinstalar();
  });

  it("claseDelMotivo: identificadores cortos; lo demás, `-`", () => {
    expect(claseDelMotivo(new TypeError("x"))).toBe("TypeError");
    expect(claseDelMotivo(null)).toBe("null");
    expect(claseDelMotivo(undefined)).toBe("undefined");
    expect(claseDelMotivo(42)).toBe("number");
    expect(claseDelMotivo(Object.create(null))).toBe("-");
    const raro = { constructor: { name: SECRETO } };
    expect(claseDelMotivo(raro)).toBe("-");
  });

  it("con el proceso real, un rechazo sin manejar no tumba el proceso y solo deja el evento fijo", async () => {
    // Sin los oyentes de vitest, la política de Node (`throw`) tumbaría este proceso si el manejador no estuviera.
    const previos = process.listeners("unhandledRejection");
    process.removeAllListeners("unhandledRejection");
    const { logger, eventos } = loggerEspia();
    const m = instalarManejadorRechazos({ logger });
    try {
      void Promise.reject(new ErrorConDatos());
      await dormir(50);
      expect(m.total()).toBe(1);
      expect(eventos).toEqual([{ evento: EVENTO_RECHAZO_SIN_MANEJAR, clase: "ErrorConDatos", total: 1 }]);
      expect(JSON.stringify(eventos)).not.toContain("clave-SOL");
    } finally {
      m.desinstalar();
      for (const l of previos) process.on("unhandledRejection", l);
    }
  });
});
