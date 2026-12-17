// Spec 032 · T23 (H-T23-1, plan D-36), en apps/worker/src/adaptadores/adaptadores.module.ts: con `SIRE_ESCRITURA=http`, cada
// respuesta 2xx del `PATCH` de reemplazar o del `POST` de aceptar/preliminar deja en `info`, DESPUÉS de su `envio_forma_http`, UNA
// línea `envio_exito_forma` con solo la forma: `operacion`, `fase`, `content_type` (sin parámetros), `bytes`, `json`, `claves` (primer
// nivel, máx 20) y `cabeceras` (solo NOMBRES, máx 30). Nunca valores, ticket, token, RUC ni nombre de archivo.
import { describe, expect, it } from "vitest";
import type { TokenSire } from "@contapp/sunat";
import { sireEscrituraDesdeEntorno } from "./adaptadores.module.js";
import type { EventoLog, LoggerTrabajos } from "../trabajos/registro.js";

const TOKEN_CANARIO = "CANARIO-TOKEN-t23.xyz";
const RUC = "20700000002";
const PERIODO = "202610";
const NOMBRE = `LE${RUC}${PERIODO}00080400021112.zip`;
const TICKET = "20261000098765";
const VALOR = "VALOR-CANARIO-t23";
const TOKEN: TokenSire = { token: TOKEN_CANARIO, expiraEn: new Date(Date.now() + 3_600_000) };
const PROHIBIDOS = [TOKEN_CANARIO, RUC, NOMBRE, TICKET, VALOR, "sunat.gob.pe", "Bearer", "abc123", "charset"];

function espia(): LoggerTrabajos & { niveles: string[]; eventos: EventoLog[] } {
  const eventos: EventoLog[] = [];
  const niveles: string[] = [];
  const g = (n: string) => (e: EventoLog) => {
    niveles.push(n);
    eventos.push(e);
  };
  return { eventos, niveles, info: g("info"), warn: g("warn"), error: g("error"), debug: g("debug") };
}

function escritura(manejar: (init: RequestInit) => Response, l: LoggerTrabajos) {
  const f = (async (_u: unknown, init?: RequestInit) => manejar(init ?? {})) as typeof fetch;
  return sireEscrituraDesdeEntorno({ SIRE_ESCRITURA: "http" }, { logger: l, fetch: f })!;
}

describe("T23 · línea `envio_exito_forma` por cada 2xx de escritura", () => {
  it("PATCH 200 con ticket numérico anidado: `envio_forma_http` y luego la forma del éxito en `info`, sin datos", async () => {
    const l = espia();
    const cuerpo = `{"data":{"numTicket":${TICKET}},"mensaje":"${VALOR} ${RUC}"}`;
    const s = escritura(
      (init) =>
        init.method === "POST"
          ? new Response(null, { status: 201, headers: { location: "/subida/abc123" } })
          : new Response(cuerpo, { status: 200, headers: { "content-type": "application/json;charset=UTF-8", "x-traza": VALOR } }),
      l,
    );
    const zip = new Uint8Array([80, 75, 3, 4, 1, 2, 3]);
    const r = await s.reemplazarPropuesta(TOKEN, { ruc: RUC, periodo: PERIODO, libro: "compras", nombreArchivo: NOMBRE, zip });
    expect(r).toEqual({ numTicket: TICKET });
    expect(l.eventos).toEqual([
      { evento: "envio_forma_http", operacion: "reemplazar", http_creacion: 201, http_parche: 200, ticket_origen: "cuerpo" },
      {
        evento: "envio_exito_forma",
        operacion: "reemplazar",
        fase: "parche",
        content_type: "application/json",
        bytes: new TextEncoder().encode(cuerpo).byteLength,
        json: true,
        claves: ["data", "mensaje"],
        cabeceras: ["content-type", "x-traza"],
      },
    ]);
    expect(l.niveles).toEqual(["info", "info"]);
    const texto = JSON.stringify(l.eventos);
    for (const p of PROHIBIDOS) expect(texto, `el log no debe contener ${p}`).not.toContain(p);
  });

  it("aceptar 200 sin ticket legible: queda incierto y la línea dice la forma", async () => {
    const l = espia();
    const s = escritura(() => new Response(`<p>${VALOR}</p>`, { status: 200, headers: { "content-type": "text/html" } }), l);
    await expect(s.aceptarPropuesta(TOKEN, { ruc: RUC, periodo: PERIODO, libro: "ventas" })).rejects.toThrow();
    expect(l.eventos[1]).toEqual({
      evento: "envio_exito_forma",
      operacion: "aceptar",
      fase: "aceptar",
      content_type: "text/html",
      bytes: `<p>${VALOR}</p>`.length,
      json: false,
      claves: [],
      cabeceras: ["content-type"],
    });
  });

  it("sin 2xx no hay línea de éxito", async () => {
    const l = espia();
    const s = escritura(() => new Response("{}", { status: 500 }), l);
    await s.registrarPreliminar(TOKEN, { ruc: RUC, periodo: PERIODO, libro: "compras" }).catch(() => undefined);
    expect(l.eventos.map((e) => e.evento)).toEqual(["envio_forma_http"]);
  });
});
