// Spec 032 · T22b (plan D-33), en apps/worker/src/adaptadores/adaptadores.module.ts: con `SIRE_ESCRITURA=http`, cada 422 de una
// escritura deja en `info`, DESPUÉS de su `envio_forma_http`, UNA línea `envio_rechazo_forma` con solo la forma del cuerpo:
// `operacion`, `fase`, `content_type` (sin parámetros), `bytes`, `json`, `claves`, `claves_item` y `codigos`. Nunca mensajes, textos,
// URL, token, RUC ni nombres de archivo.
import { describe, expect, it } from "vitest";
import type { TokenSire } from "@contapp/sunat";
import { sireEscrituraDesdeEntorno } from "./adaptadores.module.js";
import type { EventoLog, LoggerTrabajos } from "../trabajos/registro.js";

const TOKEN_CANARIO = "CANARIO-TOKEN-t22b.xyz";
const RUC = "20700000002";
const PERIODO = "202610";
const BASE = `LE${RUC}${PERIODO}00080400021112`;
const NOMBRE = `${BASE}.zip`;
const TEXTO = "Estimado Juan Perez Quispe";
const TOKEN: TokenSire = { token: TOKEN_CANARIO, expiraEn: new Date(Date.now() + 3_600_000) };
const PROHIBIDOS = [TOKEN_CANARIO, RUC, NOMBRE, BASE, TEXTO, "Juan", "sunat.gob.pe", "Bearer", "abc123", "charset"];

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

describe("T22b · línea `envio_rechazo_forma` por cada 422", () => {
  it("PATCH 422: tras `envio_forma_http`, la forma del cuerpo en `info` y sin datos", async () => {
    const l = espia();
    const cuerpo = JSON.stringify({ message: `${TEXTO} ${RUC} ${TOKEN_CANARIO}`, [BASE]: 1, errors: [{ code: 1070, message: `${TEXTO} ${NOMBRE}` }] });
    const s = escritura(
      (init) =>
        init.method === "POST"
          ? new Response(null, { status: 200, headers: { location: "/subida/abc123" } })
          : new Response(cuerpo, { status: 422, headers: { "content-type": "application/json;charset=UTF-8" } }),
      l,
    );
    const zip = new Uint8Array([80, 75, 3, 4, 1, 2, 3]);
    await s.reemplazarPropuesta(TOKEN, { ruc: RUC, periodo: PERIODO, libro: "compras", nombreArchivo: NOMBRE, zip }).catch(() => undefined);
    expect(l.eventos).toEqual([
      { evento: "envio_forma_http", operacion: "reemplazar", http_creacion: 200, http_parche: 422, ticket_origen: "ninguno" },
      {
        evento: "envio_rechazo_forma",
        operacion: "reemplazar",
        fase: "parche",
        content_type: "application/json",
        bytes: new TextEncoder().encode(cuerpo).byteLength,
        json: true,
        claves: ["message", "?", "errors"],
        claves_item: ["code", "message"],
        codigos: ["1070"],
      },
    ]);
    expect(l.niveles).toEqual(["info", "info"]);
    const texto = JSON.stringify(l.eventos);
    for (const p of PROHIBIDOS) expect(texto, `el log no debe contener ${p}`).not.toContain(p);
  });

  it("cuerpo no JSON en el preliminar: `json: false` y listas vacías", async () => {
    const l = espia();
    const s = escritura(() => new Response(`<p>${TEXTO}</p>`, { status: 422, headers: { "content-type": "text/html" } }), l);
    await s.registrarPreliminar(TOKEN, { ruc: RUC, periodo: PERIODO, libro: "ventas" }).catch(() => undefined);
    expect(l.eventos[1]).toEqual({
      evento: "envio_rechazo_forma",
      operacion: "preliminar",
      fase: "preliminar",
      content_type: "text/html",
      bytes: `<p>${TEXTO}</p>`.length,
      json: false,
      claves: [],
      claves_item: [],
      codigos: [],
    });
  });

  it("sin 422 no hay línea de rechazo", async () => {
    const l = espia();
    const s = escritura(() => new Response("{}", { status: 500 }), l);
    await s.aceptarPropuesta(TOKEN, { ruc: RUC, periodo: PERIODO, libro: "compras" }).catch(() => undefined);
    expect(l.eventos.map((e) => e.evento)).toEqual(["envio_forma_http"]);
  });
});
