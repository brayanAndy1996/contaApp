import { describe, expect, it } from "vitest";
import { ErrorEnvioIncierto, ErrorEnvioRechazado } from "../errores.js";
import type { FormaEscrituraSire } from "./sire-escritura.http.js";
import { HttpSireEscritura } from "./sire-escritura.http.js";
import { CANARIOS, PERIODO, RUC, TOKEN, solicitudReemplazo } from "./pruebas/ayudas-escritura.js";

// Spec 032 · T21b (antes del piloto, plan D-32):
//  (2) `HttpSireEscritura` admite `observarForma(f)`: UNA llamada por operación de escritura (reemplazar, aceptar, preliminar) con SOLO
//      la operación, el código HTTP de cada paso que salió (`creacion`, `parche`, `aceptar`, `preliminar`; `null` = sin respuesta) y de
//      dónde salió el ticket (`cuerpo` | `cabecera` | `ninguno`). Nunca token, cuerpo, URL, RUC, ticket ni nombre de archivo.
//      Un observador que falla no cambia el resultado.
//  (3) `consultarTicket` devuelve el código final: 04/06 → `sin_errores{codigo}`; otro código legible (`^[0-9A-Za-z]{1,8}$`) →
//      `desconocido{codigo}`; ilegible → `desconocido` sin código.

const TICKET_CANARIO = "TICKETCANARIO987654";
const NOMBRE = solicitudReemplazo().nombreArchivo;
const PROHIBIDOS = [CANARIOS.token, RUC, TICKET_CANARIO, NOMBRE, PERIODO, "api-sire", "sunat.gob.pe", "upload", "propuesta", "Bearer"];

type Manejador = (url: URL, init: RequestInit, n: number) => Response | Promise<Response>;

function conFetch(manejar: Manejador) {
  const formas: FormaEscrituraSire[] = [];
  const f = (async (entrada: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof entrada === "string" ? entrada : entrada instanceof URL ? entrada.href : entrada.url);
    return manejar(url, init ?? {}, 0);
  }) as typeof fetch;
  return { formas, cliente: new HttpSireEscritura({ fetch: f, observarForma: (x) => formas.push(x) }) };
}

const json = (cuerpo: unknown, estado = 200, cabeceras: Record<string, string> = {}) =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers: { "content-type": "application/json", ...cabeceras } });

/** Servidor TUS falso: POST 201 con `Location` relativa y el PATCH que se pida. */
const tus = (parche: () => Response): Manejador => (_u, init) =>
  init.method === "POST" ? new Response(null, { status: 201, headers: { location: "/subida/abc123" } }) : parche();

function sinDatos(formas: unknown): void {
  const texto = JSON.stringify(formas);
  for (const p of PROHIBIDOS) expect(texto, `la forma no debe contener ${p}`).not.toContain(p);
}

async function error(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error("debía lanzar");
}

describe("T21b · forma de cada escritura (P-4, CA-9)", () => {
  it("reemplazar con el ticket en el cuerpo: creación y PATCH con su código, ticket «cuerpo»", async () => {
    const { cliente, formas } = conFetch(tus(() => json({ numTicket: TICKET_CANARIO }, 200)));
    expect(await cliente.reemplazarPropuesta(TOKEN, solicitudReemplazo())).toEqual({ numTicket: TICKET_CANARIO });
    expect(formas).toEqual([
      { operacion: "reemplazar", pasos: [{ paso: "creacion", http: 201 }, { paso: "parche", http: 200 }], ticket: "cuerpo" },
    ]);
    sinDatos(formas);
  });

  it("reemplazar con el ticket en la cabecera: ticket «cabecera»", async () => {
    const { cliente, formas } = conFetch(tus(() => new Response(null, { status: 204, headers: { numTicket: TICKET_CANARIO } })));
    expect(await cliente.reemplazarPropuesta(TOKEN, solicitudReemplazo())).toEqual({ numTicket: TICKET_CANARIO });
    expect(formas).toEqual([
      { operacion: "reemplazar", pasos: [{ paso: "creacion", http: 201 }, { paso: "parche", http: 204 }], ticket: "cabecera" },
    ]);
    sinDatos(formas);
  });

  it("reemplazar sin ticket legible: incierto y ticket «ninguno»", async () => {
    const { cliente, formas } = conFetch(tus(() => new Response(null, { status: 204 })));
    expect(await error(cliente.reemplazarPropuesta(TOKEN, solicitudReemplazo()))).toBeInstanceOf(ErrorEnvioIncierto);
    expect(formas).toEqual([
      { operacion: "reemplazar", pasos: [{ paso: "creacion", http: 201 }, { paso: "parche", http: 204 }], ticket: "ninguno" },
    ]);
  });

  it("la creación rechazada (422) deja solo su paso; un corte deja `http: null`", async () => {
    const rechazo = conFetch(() => json({ errors: [{ cod: "1024", msg: `ya enviado ${NOMBRE} ${RUC}` }] }, 422));
    expect(await error(rechazo.cliente.reemplazarPropuesta(TOKEN, solicitudReemplazo()))).toBeInstanceOf(ErrorEnvioRechazado);
    expect(rechazo.formas).toEqual([{ operacion: "reemplazar", pasos: [{ paso: "creacion", http: 422 }], ticket: "ninguno" }]);
    sinDatos(rechazo.formas);

    const corte = conFetch((_u, init) => {
      if (init.method === "POST") return new Response(null, { status: 201, headers: { location: "/subida/abc123" } });
      throw new TypeError(`fetch failed ${CANARIOS.token}`);
    });
    expect(await error(corte.cliente.reemplazarPropuesta(TOKEN, solicitudReemplazo()))).toBeInstanceOf(ErrorEnvioIncierto);
    expect(corte.formas).toEqual([
      { operacion: "reemplazar", pasos: [{ paso: "creacion", http: 201 }, { paso: "parche", http: null }], ticket: "ninguno" },
    ]);
    sinDatos(corte.formas);
  });

  it("aceptar: un paso «aceptar» con su código y el ticket del cuerpo", async () => {
    const { cliente, formas } = conFetch(() => json({ numTicket: TICKET_CANARIO }, 200));
    await cliente.aceptarPropuesta(TOKEN, { ruc: RUC, periodo: PERIODO, libro: "compras" });
    expect(formas).toEqual([{ operacion: "aceptar", pasos: [{ paso: "aceptar", http: 200 }], ticket: "cuerpo" }]);
    sinDatos(formas);
  });

  it("preliminar con «no domiciliados» (422): un paso «preliminar» 422 y ticket «ninguno»", async () => {
    const { cliente, formas } = conFetch(() => json({ cod: "1136", msg: "Debe completar no domiciliados" }, 422));
    expect(await cliente.registrarPreliminar(TOKEN, { ruc: RUC, periodo: PERIODO, libro: "ventas" })).toEqual({
      requiereNoDomiciliados: true,
    });
    expect(formas).toEqual([{ operacion: "preliminar", pasos: [{ paso: "preliminar", http: 422 }], ticket: "ninguno" }]);
  });

  it("un observador que lanza no cambia el resultado", async () => {
    const f = (async () => json({ numTicket: TICKET_CANARIO }, 200)) as typeof fetch;
    const cliente = new HttpSireEscritura({
      fetch: f,
      observarForma: () => {
        throw new Error("logger roto");
      },
    });
    expect(await cliente.aceptarPropuesta(TOKEN, { ruc: RUC, periodo: PERIODO, libro: "ventas" })).toEqual({ numTicket: TICKET_CANARIO });
  });

  it("sin observador funciona igual (no registra nada por su cuenta)", async () => {
    const f = (async () => json({ numTicket: TICKET_CANARIO }, 200)) as typeof fetch;
    expect(await new HttpSireEscritura({ fetch: f }).aceptarPropuesta(TOKEN, { ruc: RUC, periodo: PERIODO, libro: "compras" })).toEqual({
      numTicket: TICKET_CANARIO,
    });
  });
});

describe("T21b · código final del ticket", () => {
  const T = "202610000001";
  const consulta = (cod: unknown) =>
    conFetch(() => json({ registros: [{ numTicket: T, codEstadoProceso: cod, codProceso: "61" }], paginacion: { totalRegistros: 1 } }));

  it.each(["04", "06"])("%s → sin_errores con su código", async (cod) => {
    const { cliente, formas } = consulta(cod);
    expect(await cliente.consultarTicket(TOKEN, { periodo: PERIODO, numTicket: T })).toEqual({ estado: "sin_errores", codigo: cod });
    expect(formas).toEqual([]); // la consulta es lectura: no deja forma
  });

  it.each(["00", "07", "99", "XX"])("otro código legible %j → desconocido con el código", async (cod) => {
    const { cliente } = consulta(cod);
    expect(await cliente.consultarTicket(TOKEN, { periodo: PERIODO, numTicket: T })).toEqual({ estado: "desconocido", codigo: cod });
  });

  it.each(["", "a b", "123456789", "<x>"])("un código ilegible %j → desconocido sin código", async (cod) => {
    const { cliente } = consulta(cod);
    expect(await cliente.consultarTicket(TOKEN, { periodo: PERIODO, numTicket: T })).toEqual({ estado: "desconocido" });
  });
});
