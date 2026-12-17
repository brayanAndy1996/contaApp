// Spec 032 · T21b (antes del piloto, plan D-32), en apps/worker/src/adaptadores/adaptadores.module.ts:
// (1) Arranque seguro: `SIRE_ESCRITURA=http` exige `SIRE_CLIENT=http` (el token del envío lo pide el mismo `SireAuth` de la lectura;
//     con `mock` el worker mandaría a SUNAT un token falso). Si no, `crearAdaptadores` falla con `ConfiguracionAdaptadoresError` que
//     nombra las dos variables y no imprime el valor de ninguna. `off` y `mock` no cambian.
// (2) Log de forma: con `http`, cada escritura deja UNA línea `envio_forma_http` en el logger del worker con solo la operación, el
//     código HTTP de cada paso (`http_creacion`, `http_parche`, `http_aceptar`, `http_preliminar`; `null` = sin respuesta) y
//     `ticket_origen` (`cuerpo` | `cabecera` | `ninguno`). Nunca token, cuerpo, URL, RUC, ticket ni nombre de archivo.
import { describe, expect, it, vi } from "vitest";
import { HttpSireEscritura, MockSireEscritura, type TokenSire } from "@contapp/sunat";
import { ConfiguracionAdaptadoresError, crearAdaptadores, sireEscrituraDesdeEntorno } from "./adaptadores.module.js";
import type { EventoLog, LoggerTrabajos } from "../trabajos/registro.js";

type Env = Record<string, string | undefined>;
const logger = () => ({ warn: vi.fn() });
const redis = () => ({ redis: { get: vi.fn(), set: vi.fn(), del: vi.fn() } as never, prefijo: "t21b:" });

const falla = (f: () => unknown): ConfiguracionAdaptadoresError => {
  try {
    f();
  } catch (e) {
    expect(e).toBeInstanceOf(ConfiguracionAdaptadoresError);
    return e as ConfiguracionAdaptadoresError;
  }
  throw new Error("no falló");
};

describe("T21b (1) · SIRE_ESCRITURA=http exige SIRE_CLIENT=http", () => {
  it.each<Env>([{ SIRE_ESCRITURA: "http" }, { SIRE_ESCRITURA: "http", SIRE_CLIENT: "mock" }])(
    "%j no arranca: nombra las dos variables, sin valores",
    (env) => {
      for (const e of [falla(() => crearAdaptadores(env, logger())), falla(() => crearAdaptadores({ ...env, NODE_ENV: "production", PERMITIR_ADAPTADORES_MOCK: "1" }, logger()))]) {
        expect(e.variable).toBe("SIRE_ESCRITURA");
        expect(e.message).toContain("SIRE_ESCRITURA");
        expect(e.message).toContain("SIRE_CLIENT");
        expect(e.message).not.toContain("mock");
        expect(e.message).not.toMatch(/=\s*http/);
      }
    },
  );

  it("con SIRE_CLIENT=http arranca con el adaptador real", () => {
    expect(crearAdaptadores({ SIRE_ESCRITURA: "http", SIRE_CLIENT: "http" }, logger(), redis()).sireEscritura).toBeInstanceOf(HttpSireEscritura);
  });

  it.each<Env>([{}, { SIRE_ESCRITURA: "off" }, { SIRE_ESCRITURA: "mock" }, { SIRE_ESCRITURA: "mock", SIRE_CLIENT: "mock" }, { SIRE_ESCRITURA: "off", SIRE_CLIENT: "http" }])(
    "%j sigue igual (off/mock no dependen de SIRE_CLIENT)",
    (env) => {
      const a = crearAdaptadores(env, logger(), env.SIRE_CLIENT === "http" ? redis() : undefined);
      if (env.SIRE_ESCRITURA === "mock") expect(a.sireEscritura).toBeInstanceOf(MockSireEscritura);
      else expect(a.sireEscritura).toBeUndefined();
    },
  );
});

// ── (2) ─────────────────────────────────────────────────────────────────────────────────────────────────────
const TOKEN_CANARIO = "CANARIO-TOKEN-t21b.abc";
const TICKET_CANARIO = "TICKETCANARIO55501";
const RUC = "20700000002";
const PERIODO = "202610";
const NOMBRE = `LE${RUC}${PERIODO}00080400021112.zip`;
const TOKEN: TokenSire = { token: TOKEN_CANARIO, expiraEn: new Date(Date.now() + 3_600_000) };
const PROHIBIDOS = [TOKEN_CANARIO, TICKET_CANARIO, RUC, NOMBRE, PERIODO, "sunat.gob.pe", "upload", "Bearer", "abc123"];

function espia(): LoggerTrabajos & { eventos: EventoLog[] } {
  const eventos: EventoLog[] = [];
  const g = (e: EventoLog) => void eventos.push(e);
  return { eventos, info: g, warn: g, error: g, debug: g };
}

function escritura(manejar: (init: RequestInit) => Response, l: LoggerTrabajos) {
  const f = (async (_u: unknown, init?: RequestInit) => manejar(init ?? {})) as typeof fetch;
  const s = sireEscrituraDesdeEntorno({ SIRE_ESCRITURA: "http" }, { logger: l, fetch: f });
  expect(s).toBeInstanceOf(HttpSireEscritura);
  return s!;
}

const json = (cuerpo: unknown, estado = 200, cabeceras: Record<string, string> = {}) =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers: { "content-type": "application/json", ...cabeceras } });

function sinDatos(eventos: EventoLog[]): void {
  const texto = JSON.stringify(eventos);
  for (const p of PROHIBIDOS) expect(texto, `el log no debe contener ${p}`).not.toContain(p);
}

describe("T21b (2) · línea `envio_forma_http` por escritura", () => {
  it("reemplazar con el ticket en la cabecera: una línea con los dos códigos y `ticket_origen: cabecera`", async () => {
    const l = espia();
    const s = escritura(
      (init) =>
        init.method === "POST"
          ? new Response(null, { status: 201, headers: { location: "/subida/abc123" } })
          : new Response(null, { status: 204, headers: { numTicket: TICKET_CANARIO } }),
      l,
    );
    const zip = new Uint8Array([80, 75, 3, 4, 1, 2, 3]);
    expect(await s.reemplazarPropuesta(TOKEN, { ruc: RUC, periodo: PERIODO, libro: "compras", nombreArchivo: NOMBRE, zip })).toEqual({
      numTicket: TICKET_CANARIO,
    });
    // T23 (D-36): el 2xx deja además su `envio_exito_forma` (ver adaptadores-t23.spec.ts).
    expect(l.eventos.filter((e) => e.evento === "envio_forma_http")).toEqual([
      { evento: "envio_forma_http", operacion: "reemplazar", http_creacion: 201, http_parche: 204, ticket_origen: "cabecera" },
    ]);
    sinDatos(l.eventos);
  });

  it("aceptar y preliminar: una línea cada una con su código", async () => {
    const l = espia();
    const s = escritura(() => json({ numTicket: TICKET_CANARIO }, 200), l);
    await s.aceptarPropuesta(TOKEN, { ruc: RUC, periodo: PERIODO, libro: "compras" });
    const s2 = escritura(() => json({ cod: "1136", msg: `no domiciliados ${RUC}` }, 422), l);
    await s2.registrarPreliminar(TOKEN, { ruc: RUC, periodo: PERIODO, libro: "ventas" });
    // T22b (D-33): el 422 deja además su `envio_rechazo_forma` (ver adaptadores-t22b.spec.ts).
    expect(l.eventos.filter((e) => e.evento === "envio_forma_http")).toEqual([
      { evento: "envio_forma_http", operacion: "aceptar", http_aceptar: 200, ticket_origen: "cuerpo" },
      { evento: "envio_forma_http", operacion: "preliminar", http_preliminar: 422, ticket_origen: "ninguno" },
    ]);
    sinDatos(l.eventos);
  });

  it("sin respuesta (corte): el código queda `null`", async () => {
    const l = espia();
    const s = escritura(() => {
      throw new TypeError(`fetch failed ${TOKEN_CANARIO}`);
    }, l);
    await s.aceptarPropuesta(TOKEN, { ruc: RUC, periodo: PERIODO, libro: "ventas" }).catch(() => undefined);
    expect(l.eventos).toEqual([{ evento: "envio_forma_http", operacion: "aceptar", http_aceptar: null, ticket_origen: "ninguno" }]);
    sinDatos(l.eventos);
  });

  it("`mock` y `off` no registran forma (no hay HTTP)", () => {
    expect(sireEscrituraDesdeEntorno({ SIRE_ESCRITURA: "mock" }, { logger: espia() })).toBeInstanceOf(MockSireEscritura);
    expect(sireEscrituraDesdeEntorno({ SIRE_ESCRITURA: "off" }, { logger: espia() })).toBeUndefined();
  });
});
