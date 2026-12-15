import { describe, expect, it } from "vitest";
import { ErrorEnvioIncierto } from "../errores.js";
import type { FormaEscrituraSire, FormaExitoSire } from "./sire-escritura.http.js";
import { HttpSireEscritura } from "./sire-escritura.http.js";
import { CANARIOS, PERIODO, RUC, TOKEN, solicitudReemplazo } from "./pruebas/ayudas-escritura.js";

// Spec 032 · T23 (H-T23-1, plan D-36). P-4: el intento 3 del piloto dio `PATCH` 200 sin ticket legible. Ahora:
//  (1) el ticket de la respuesta 2xx del `PATCH` de reemplazar y de los `POST` de aceptar/preliminar se lee también cuando viene
//      como número JSON (entero seguro, no negativo), anidado UN nivel (`{data:{numTicket}}`, `{respuesta:{numTicket}}`), con otro
//      nombre común (`numTicket|ticket|nroTicket|numeroTicket`) o en una cabecera con esos nombres, sin distinguir mayúsculas. El
//      número se normaliza a texto de solo dígitos. Ausente o ambiguo (dos valores distintos) → `ErrorEnvioIncierto` (R-3).
//  (2) `observarExito(f)`: UNA forma por respuesta 2xx que trae el ticket (`PATCH`, `aceptar`, `preliminar`): operación, fase,
//      `contentType` sin parámetros, `bytes`, `json`, `claves` de primer nivel (máx 20, las que parecen datos salen `?`) y
//      `cabeceras` (solo NOMBRES en minúsculas, máx 30). Nunca valores, ticket, token, RUC ni nombre de archivo.

const T = "20261000098765";
const T2 = "20261000011111";
const NOMBRE = solicitudReemplazo().nombreArchivo;
const PROHIBIDOS = [CANARIOS.token, RUC, T, T2, NOMBRE, PERIODO, "VALOR-CANARIO", "sunat.gob.pe", "Bearer", "abc123"];

type Manejador = (url: URL, init: RequestInit) => Response | Promise<Response>;

function conFetch(manejar: Manejador) {
  const formas: FormaEscrituraSire[] = [];
  const exitos: FormaExitoSire[] = [];
  const f = (async (entrada: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof entrada === "string" ? entrada : entrada instanceof URL ? entrada.href : entrada.url);
    return manejar(url, init ?? {});
  }) as typeof fetch;
  const cliente = new HttpSireEscritura({
    fetch: f,
    observarForma: (x) => void formas.push(x),
    observarExito: (x) => void exitos.push(x),
  });
  return { formas, exitos, cliente };
}

const crudo = (texto: string, estado = 200, cabeceras: Record<string, string> = {}) =>
  new Response(texto, { status: estado, headers: { "content-type": "application/json", ...cabeceras } });
const json = (cuerpo: unknown, estado = 200, cabeceras: Record<string, string> = {}) => crudo(JSON.stringify(cuerpo), estado, cabeceras);
const vacio = (cabeceras: Record<string, string>, estado = 204) => new Response(null, { status: estado, headers: cabeceras });

const tus = (parche: () => Response): Manejador => (_u, init) =>
  init.method === "POST" ? new Response(null, { status: 201, headers: { location: "/subida/abc123" } }) : parche();

const reemplazar = (parche: () => Response) => {
  const c = conFetch(tus(parche));
  return { ...c, p: c.cliente.reemplazarPropuesta(TOKEN, solicitudReemplazo()) };
};
const aceptar = (r: () => Response) => {
  const c = conFetch(() => r());
  return { ...c, p: c.cliente.aceptarPropuesta(TOKEN, { ruc: RUC, periodo: PERIODO, libro: "compras" }) };
};
const preliminar = (r: () => Response) => {
  const c = conFetch(() => r());
  return { ...c, p: c.cliente.registrarPreliminar(TOKEN, { ruc: RUC, periodo: PERIODO, libro: "ventas" }) };
};
const OPERACIONES = [
  ["reemplazar", reemplazar],
  ["aceptar", aceptar],
  ["preliminar", preliminar],
] as const;

function sinDatos(x: unknown): void {
  const texto = JSON.stringify(x);
  for (const p of PROHIBIDOS) expect(texto, `no debe contener ${p}`).not.toContain(p);
}

async function error(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error("debía lanzar");
}

describe("T23 (1) · formas del ticket en la respuesta 2xx de una escritura", () => {
  const CUERPOS: Array<[string, string]> = [
    ["número JSON", `{"numTicket":${T}}`],
    ["`{data:{numTicket}}`", JSON.stringify({ data: { numTicket: T } })],
    ["`{respuesta:{numTicket}}` numérico", `{"respuesta":{"numTicket":${T}},"cod":"0"}`],
    ["`ticket`", JSON.stringify({ ticket: T })],
    ["`nroTicket`", JSON.stringify({ nroTicket: T })],
    ["`numeroTicket` anidado", JSON.stringify({ data: { numeroTicket: T } })],
    ["mismo ticket en dos lugares (texto y número)", `{"numTicket":"${T}","data":{"ticket":${T}}}`],
  ];

  for (const [op, hacer] of OPERACIONES) {
    it.each(CUERPOS)(`${op} · cuerpo con %s → ticket de solo dígitos, origen «cuerpo»`, async (_n, texto) => {
      const { p, formas } = hacer(() => crudo(texto));
      expect(await p).toEqual({ numTicket: T });
      expect(formas[0]?.ticket).toBe("cuerpo");
    });

    it.each([["numTicket"], ["NUMTICKET"], ["Ticket"], ["NroTicket"], ["numeroticket"]])(
      `${op} · cabecera %s sin cuerpo → origen «cabecera»`,
      async (nombre) => {
        const { p, formas } = hacer(() => vacio({ [nombre]: T }, op === "reemplazar" ? 204 : 200));
        expect(await p).toEqual({ numTicket: T });
        expect(formas[0]?.ticket).toBe("cabecera");
      },
    );

    it(`${op} · mismo ticket en cuerpo y cabecera → origen «cuerpo»`, async () => {
      const { p, formas } = hacer(() => json({ numTicket: Number(T) }, 200, { ticket: T }));
      expect(await p).toEqual({ numTicket: T });
      expect(formas[0]?.ticket).toBe("cuerpo");
    });

    it.each<[string, () => Response]>([
      ["dos nombres con valores distintos", () => json({ numTicket: T, ticket: T2 })],
      ["dos objetos anidados distintos", () => json({ data: { numTicket: T }, respuesta: { numTicket: T2 } })],
      ["raíz y anidado distintos", () => json({ numTicket: T, data: { numTicket: T2 } })],
      ["cuerpo y cabecera distintos", () => json({ numTicket: T }, 200, { numticket: T2 })],
      ["dos cabeceras distintas", () => vacio({ numTicket: T, nroTicket: T2 }, 200)],
      ["número no entero", () => crudo(`{"numTicket":2026.5}`)],
      ["número negativo", () => crudo(`{"numTicket":-5}`)],
      ["número que pasa del entero seguro", () => crudo(`{"numTicket":20261000000000000052}`)],
      ["anidado dos niveles", () => json({ data: { respuesta: { numTicket: T } } })],
      ["en un arreglo", () => json({ data: [{ numTicket: T }] })],
      ["nombre no reconocido", () => json({ idTicket: T })],
      ["sin ticket", () => json({ cod: "0" })],
    ])(`${op} · %s → incierto (R-3)`, async (_n, r) => {
      const { p, formas } = hacer(r);
      expect(await error(p)).toBeInstanceOf(ErrorEnvioIncierto);
      expect(formas[0]?.ticket).toBe("ninguno");
    });
  }
});

describe("T23 (2) · `observarExito`: forma de la respuesta 2xx sin valores", () => {
  it("reemplazar: una forma de la fase `parche` con tipo, bytes, claves y NOMBRES de cabeceras", async () => {
    const texto = JSON.stringify({ data: { numTicket: T }, mensaje: `VALOR-CANARIO ${RUC} ${NOMBRE}`, [NOMBRE]: 1, [`k${RUC}`]: 2 });
    const { p, exitos } = reemplazar(() =>
      crudo(texto, 200, { "content-type": "application/json;charset=UTF-8", "X-Ticket-Id": "VALOR-CANARIO", [`x-ruc-${RUC}`]: "1" }),
    );
    await p;
    expect(exitos).toEqual([
      {
        operacion: "reemplazar",
        fase: "parche",
        contentType: "application/json",
        bytes: new TextEncoder().encode(texto).byteLength,
        json: true,
        claves: ["data", "mensaje", "?", "?"],
        cabeceras: ["content-type", "x-ticket-id", "?"],
      },
    ]);
    sinDatos(exitos);
  });

  it.each([
    ["aceptar", aceptar],
    ["preliminar", preliminar],
  ] as const)("%s: fase propia; también cuando queda incierto (sin ticket)", async (op, hacer) => {
    const { p, exitos } = hacer(() => new Response(`<p>VALOR-CANARIO ${T}</p>`, { status: 200, headers: { "content-type": "text/html" } }));
    expect(await error(p)).toBeInstanceOf(ErrorEnvioIncierto);
    expect(exitos).toEqual([
      { operacion: op, fase: op, contentType: "text/html", bytes: `<p>VALOR-CANARIO ${T}</p>`.length, json: false, claves: [], cabeceras: ["content-type"] },
    ]);
    sinDatos(exitos);
  });

  it("la cabecera del ticket sale solo por su nombre", async () => {
    const { p, exitos } = aceptar(() => vacio({ NumTicket: T }, 200));
    await p;
    expect(exitos[0]).toMatchObject({ contentType: null, bytes: 0, json: false, claves: [], cabeceras: ["numticket"] });
    sinDatos(exitos);
  });

  it("topes: 20 claves y 30 cabeceras", async () => {
    const cuerpo: Record<string, number> = { numTicket: Number(T) };
    for (let i = 0; i < 40; i++) cuerpo[`clave_${String.fromCharCode(97 + (i % 26))}${i}`] = i;
    const cabeceras: Record<string, string> = {};
    for (let i = 0; i < 50; i++) cabeceras[`x-cab-${String.fromCharCode(97 + (i % 26))}${i}`] = "VALOR-CANARIO";
    const { p, exitos } = aceptar(() => json(cuerpo, 200, cabeceras));
    await p;
    expect(exitos[0]?.claves).toHaveLength(20);
    expect(exitos[0]?.claves[0]).toBe("numTicket");
    expect(exitos[0]?.cabeceras).toHaveLength(30);
    sinDatos(exitos);
  });

  it("PATCH 2xx con `Upload-Offset` distinto: forma sin bytes (no se lee el cuerpo) y queda incierto", async () => {
    const { p, exitos } = reemplazar(() => json({ numTicket: T }, 204, { "upload-offset": "1" }));
    expect(await error(p)).toBeInstanceOf(ErrorEnvioIncierto);
    expect(exitos).toEqual([
      { operacion: "reemplazar", fase: "parche", contentType: "application/json", bytes: null, json: false, claves: [], cabeceras: ["content-type", "upload-offset"] },
    ]);
  });

  it.each<[string, () => Response]>([
    ["creación 422", () => json({ cod: "1" }, 422)],
    ["creación 500", () => json({}, 500)],
  ])("la creación TUS no deja forma de éxito (%s)", async (_n, r) => {
    const { cliente, exitos } = conFetch(() => r());
    await error(cliente.reemplazarPropuesta(TOKEN, solicitudReemplazo()));
    expect(exitos).toEqual([]);
  });

  it("PATCH 422: ninguna forma de éxito", async () => {
    const { p, exitos } = reemplazar(() => json({ cod: "1" }, 422));
    await error(p);
    expect(exitos).toEqual([]);
  });

  it("aceptar 500: ninguna forma de éxito", async () => {
    const { p, exitos } = aceptar(() => json({ numTicket: T }, 500));
    await error(p);
    expect(exitos).toEqual([]);
  });

  it("un observador que lanza no cambia el resultado", async () => {
    const f = (async () => json({ data: { numTicket: Number(T) } })) as typeof fetch;
    const cliente = new HttpSireEscritura({
      fetch: f,
      observarExito: () => {
        throw new Error("x");
      },
    });
    expect(await cliente.aceptarPropuesta(TOKEN, { ruc: RUC, periodo: PERIODO, libro: "compras" })).toEqual({ numTicket: T });
  });
});
