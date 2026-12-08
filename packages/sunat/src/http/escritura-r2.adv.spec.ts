import { describe, expect, it } from "vitest";
import { ErrorEnvioIncierto, ErrorPortalSire } from "../errores.js";
import { PERIODO, TOKEN, nombreZipOficial, solicitudReemplazo } from "./pruebas/ayudas-escritura.js";
import { HttpSireEscritura } from "./sire-escritura.http.js";

// Spec 032 · T16 (ronda adversarial 2, caja blanca): cliente TUS (`tus.ts`) y adaptador (`sire-escritura.http.ts`) con un `fetch`
// falso, sin red. Ataca: `Location` hostil o ausente, cortes en cada punto de la subida, `PATCH` 2xx con un `Upload-Offset` que no
// es el largo, y la búsqueda por nombre de «Verificar» (D-8) cuando la paginación de SUNAT no es la esperada (un `null` habilita
// «Reenviar»: es la única defensa contra una segunda subida, R-3/P-9).

const SIRE = "https://sire.prueba.test";
const SEG = "https://seguridad.prueba.test";
const NOMBRE = nombreZipOficial();

interface Pedido {
  url: string;
  metodo: string;
  cabeceras: Record<string, string>;
}

/** `fetch` falso programado por respuesta; anota cada pedido (sin el cuerpo). */
function fetchFalso(responder: (p: Pedido, n: number) => Response | Promise<Response>): { fetch: typeof fetch; pedidos: Pedido[] } {
  const pedidos: Pedido[] = [];
  const f = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
    const cab: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => {
      cab[k] = v;
    });
    const p = { url: String(entrada), metodo: init?.method ?? "GET", cabeceras: cab };
    pedidos.push(p);
    return responder(p, pedidos.length);
  }) as typeof fetch;
  return { fetch: f, pedidos };
}

const adaptador = (f: typeof fetch): HttpSireEscritura => new HttpSireEscritura({ urlsDePrueba: { seguridad: SEG, sire: SIRE }, fetch: f });

async function capturar(p: Promise<unknown>): Promise<unknown> {
  try {
    return { ok: await p };
  } catch (e) {
    return e;
  }
}

const json = (cuerpo: unknown, estado = 200, cabeceras: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers: { "content-type": "application/json", ...cabeceras } });

/** Registro de `consultaestadotickets` de un envío (otro nombre salvo que se pida). */
const registro = (numTicket: string, nom = "LE20600000005202610000804000211122.zip") => ({
  numTicket,
  codEstadoProceso: "06",
  nomArchivoImportacion: nom,
});

describe("T16 · TUS: Location hostil, respuestas raras y cortes (R-3, plan «Decisiones TUS»)", () => {
  it("ADV2-S1 · Location de otro host, protocolo relativo, credenciales, http en vez de https, host con sufijo o ausente/vacía/duplicada: nunca sale un PATCH a otro origen", async () => {
    const hostiles: Array<string | null | string[]> = [
      "https://otro.test/files/1",
      "//otro.test/files/1",
      "https://sire.prueba.test@otro.test/files/1",
      "https://usuario:clave@sire.prueba.test/files/1",
      "http://sire.prueba.test/files/1",
      "https://sire.prueba.test.otro.test/files/1",
      "https://sire.prueba.test:8443/files/1",
      "javascript:alert(1)",
      null,
      "   ",
      ["/files/1", "https://otro.test/files/2"],
    ];
    for (const loc of hostiles) {
      const { fetch: f, pedidos } = fetchFalso((p) => {
        if (p.metodo === "POST") {
          const h = new Headers();
          if (Array.isArray(loc)) for (const x of loc) h.append("location", x);
          else if (loc !== null) h.set("location", loc);
          return new Response(null, { status: 201, headers: h });
        }
        return new Response(null, { status: 204, headers: { "upload-offset": "0" } });
      });
      const r = await capturar(adaptador(f).reemplazarPropuesta(TOKEN, solicitudReemplazo()));
      const patch = pedidos.filter((p) => p.metodo === "PATCH");
      // Ningún PATCH (y por tanto ni el token ni el ZIP) sale de `SIRE`.
      for (const p of patch) expect(new URL(p.url).origin, `Location ${JSON.stringify(loc)}`).toBe(SIRE);
      if (patch.length === 0) expect(r, `Location ${JSON.stringify(loc)}`).toBeInstanceOf(ErrorEnvioIncierto);
    }
  });

  it("ADV2-S2 · un PATCH 204 cuyo Upload-Offset no es el largo del ZIP no es una subida completa: incierto, no un ticket", async () => {
    const s = solicitudReemplazo();
    const { fetch: f } = fetchFalso((p) =>
      p.metodo === "POST"
        ? new Response(null, { status: 201, headers: { location: "/files/abc" } })
        : // SUNAT solo recibió una parte (o nada): el servidor TUS informa el offset real.
          new Response(null, { status: 204, headers: { "upload-offset": "0", numTicket: "TK-PARCIAL-1" } }),
    );
    const r = await capturar(adaptador(f).reemplazarPropuesta(TOKEN, s));
    expect(r).toBeInstanceOf(ErrorEnvioIncierto);
  });

  it("ADV2-S3 · cortes en cada punto (POST, PATCH, lectura de la respuesta del PATCH): siempre incierto y como máximo un POST y un PATCH", async () => {
    const puntos = ["post", "patch", "lectura"] as const;
    for (const punto of puntos) {
      const { fetch: f, pedidos } = fetchFalso((p) => {
        if (p.metodo === "POST") {
          if (punto === "post") throw new TypeError("socket hang up");
          return new Response(null, { status: 201, headers: { location: "/files/abc" } });
        }
        if (punto === "patch") throw new TypeError("ECONNRESET");
        const cuerpo = new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(new TextEncoder().encode('{"numTicket":"TK'));
            c.error(new Error("corte"));
          },
        });
        return new Response(cuerpo, { status: 200, headers: { "upload-offset": String(solicitudReemplazo().zip.byteLength) } });
      });
      const r = await capturar(adaptador(f).reemplazarPropuesta(TOKEN, solicitudReemplazo()));
      expect(r, punto).toBeInstanceOf(ErrorEnvioIncierto);
      expect(pedidos.filter((p) => p.metodo === "POST").length, punto).toBe(1);
      expect(pedidos.filter((p) => p.metodo === "PATCH").length, punto).toBeLessThanOrEqual(1);
    }
  });
});

describe("T16 · «Verificar» por nombre (D-8): un `null` solo si se revisó TODO", () => {
  it("ADV2-S4 · sin `paginacion` y con la primera página llena no se afirma «sin coincidencia» (la coincidencia está en la página 2)", async () => {
    const { fetch: f, pedidos } = fetchFalso((p) => {
      const pagina = new URL(p.url).searchParams.get("page");
      if (pagina === "1") return json({ registros: Array.from({ length: 20 }, (_v, i) => registro(`TK-OTRO-${i}`)) });
      if (pagina === "2") return json({ registros: [registro("TK-NUESTRO", NOMBRE)] });
      return json({ registros: [] });
    });
    const r = await capturar(adaptador(f).buscarTicketPorArchivo(TOKEN, { periodo: PERIODO, nomArchivoImportacion: NOMBRE }));
    // Correcto: la encuentra ({numTicket}) o no afirma nada (ErrorPortalSire). Un `{ok: null}` permite «Reenviar» un envío que SÍ llegó.
    expect(r, `páginas pedidas: ${pedidos.length}`).not.toEqual({ ok: null });
  });

  it("ADV2-S5 · SUNAT devuelve 10 por página aunque se pidan 20 (total 30): la coincidencia de la página 3 no se pierde", async () => {
    const todos = [...Array.from({ length: 29 }, (_v, i) => registro(`TK-OTRO-${i}`)), registro("TK-NUESTRO", NOMBRE)];
    const { fetch: f, pedidos } = fetchFalso((p) => {
      const pagina = Number(new URL(p.url).searchParams.get("page"));
      return json({ registros: todos.slice((pagina - 1) * 10, pagina * 10), paginacion: { totalRegistros: 30 } });
    });
    const r = await capturar(adaptador(f).buscarTicketPorArchivo(TOKEN, { periodo: PERIODO, nomArchivoImportacion: NOMBRE }));
    expect(r, `páginas pedidas: ${pedidos.length}`).not.toEqual({ ok: null });
  });

  it("ADV2-S6 · una página vacía antes del total anunciado no es «revisé todo» (total 40, página 2 vacía por un corte del portal)", async () => {
    const { fetch: f } = fetchFalso((p) => {
      const pagina = new URL(p.url).searchParams.get("page");
      if (pagina === "1") return json({ registros: Array.from({ length: 20 }, (_v, i) => registro(`TK-OTRO-${i}`)), paginacion: { totalRegistros: 40 } });
      return json({ registros: [], paginacion: { totalRegistros: 40 } });
    });
    const r = await capturar(adaptador(f).buscarTicketPorArchivo(TOKEN, { periodo: PERIODO, nomArchivoImportacion: NOMBRE }));
    expect(r).toBeInstanceOf(ErrorPortalSire);
  });
});
