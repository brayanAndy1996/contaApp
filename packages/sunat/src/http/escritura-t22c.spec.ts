import { describe, expect, it } from "vitest";
import { ErrorEnvioRechazado, ErrorPortalSire } from "../errores.js";
import type { FormaRechazoSire } from "./sire-escritura.http.js";
import { HttpSireEscritura } from "./sire-escritura.http.js";
import { jsonDeBytes } from "./texto-json.js";
import { CANARIOS, PERIODO, RUC, TOKEN, solicitudReemplazo } from "./pruebas/ayudas-escritura.js";

// Spec 032 · T22c (piloto: PATCH 422 `application/json` de 118 bytes con `json: false`, plan D-34): el cuerpo JSON de SUNAT puede
// venir en ISO-8859-1/windows-1252 (tildes, «ñ»), con BOM o con `charset` en la cabecera. Se decodifica así: sin BOM UTF-8; UTF-8
// estricto; si falla (o no es JSON), el `charset` de `Content-Type` si es conocido; si no, windows-1252. Vale para el 422 (errores
// y `envio_rechazo_forma.json`) y para los cuerpos JSON del adaptador de escritura (ticket del POST y consulta de ticket).

const MSG = "Operación no válida";
const TEXTO_JSON = `{"cod":"1234","msg":"${MSG}"}`;
const latin1 = (s: string) => Uint8Array.from(Buffer.from(s, "latin1"));
const utf8 = (s: string) => new TextEncoder().encode(s);
const BOM = Uint8Array.from([0xef, 0xbb, 0xbf]);
const unir = (...partes: Uint8Array[]) => Uint8Array.from(Buffer.concat(partes));

type Manejador = (url: URL, init: RequestInit) => Response | Promise<Response>;

function conFetch(manejar: Manejador) {
  const rechazos: FormaRechazoSire[] = [];
  const f = (async (entrada: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof entrada === "string" ? entrada : entrada instanceof URL ? entrada.href : entrada.url);
    return manejar(url, init ?? {});
  }) as typeof fetch;
  return { rechazos, cliente: new HttpSireEscritura({ fetch: f, observarRechazo: (x) => void rechazos.push(x) }) };
}

const bytes422 = (b: Uint8Array, tipo: string | null = "application/json") =>
  new Response(new Uint8Array(b), { status: 422, headers: tipo === null ? {} : { "content-type": tipo } });

/** Servidor TUS falso: POST 200 con `Location` relativa y el PATCH que se pida. */
const tus = (parche: () => Response): Manejador => (_u, init) =>
  init.method === "POST" ? new Response(null, { status: 200, headers: { location: "/subida/abc123" } }) : parche();

async function rechazoDelParche(cuerpo: Uint8Array, tipo: string | null = "application/json") {
  const { cliente, rechazos } = conFetch(tus(() => bytes422(cuerpo, tipo)));
  let e: unknown;
  try {
    await cliente.reemplazarPropuesta(TOKEN, solicitudReemplazo());
  } catch (x) {
    e = x;
  }
  expect(e).toBeInstanceOf(ErrorEnvioRechazado);
  return { e: e as ErrorEnvioRechazado, rechazos };
}

describe("T22c · cuerpo del 422 en otra codificación", () => {
  it.each([
    ["latin1 sin charset (el caso del piloto)", latin1(TEXTO_JSON), "application/json"],
    ["UTF-8 con BOM", unir(BOM, utf8(TEXTO_JSON)), "application/json"],
    ["latin1 con `charset=ISO-8859-1`", latin1(TEXTO_JSON), "application/json;charset=ISO-8859-1"],
    ["latin1 con `charset=\"windows-1252\"`", latin1(TEXTO_JSON), 'application/json; charset="windows-1252"'],
    ["latin1 sin content-type", latin1(TEXTO_JSON), null],
    ["UTF-8 con `charset=ISO-8859-1` mal declarado", utf8(TEXTO_JSON), "application/json; charset=ISO-8859-1"],
  ] as const)("%s → errores con tildes; la forma dice `json: true`", async (_n, cuerpo, tipo) => {
    const { e, rechazos } = await rechazoDelParche(cuerpo, tipo);
    expect(e.errores).toEqual([{ cod: "1234", mensaje: MSG }]);
    expect(rechazos).toHaveLength(1);
    expect(rechazos[0]).toMatchObject({ json: true, bytes: cuerpo.byteLength, claves: ["cod", "msg"], codigos: ["1234"] });
  });

  it("windows-1252: comillas tipográficas y «€» (0x80–0x9F) se leen como tales", async () => {
    const cuerpo = Uint8Array.from([...latin1('{"cod":"7","msg":"'), 0x93, 0x80, 0x94, ...latin1('"}')]);
    const { e } = await rechazoDelParche(cuerpo, "application/json");
    expect(e.errores).toEqual([{ cod: "7", mensaje: "“€”" }]);
  });

  it("UTF-16LE declarada en `charset` se lee", async () => {
    const cuerpo = Uint8Array.from(Buffer.from(TEXTO_JSON, "utf16le"));
    const { e } = await rechazoDelParche(cuerpo, "application/json; charset=UTF-16LE");
    expect(e.errores).toEqual([{ cod: "1234", mensaje: MSG }]);
  });

  it.each([
    ["bytes al azar", Uint8Array.from([0xff, 0xfe, 0x00, 0x81, 0x9d, 0xc3, 0x28, 0x7b])],
    ["texto latin1 que no es JSON", latin1("Operación no válida")],
    ["JSON cortado en latin1", latin1('{"cod":"1234","msg":"Operaci')],
    ["solo BOM", BOM],
  ] as const)("basura (%s) → `[]` y `json: false` (sigue siendo un rechazo)", async (_n, cuerpo) => {
    const { e, rechazos } = await rechazoDelParche(cuerpo);
    expect(e.errores).toEqual([]);
    expect(rechazos[0]).toMatchObject({ json: false, claves: [], clavesItem: [], codigos: [] });
  });

  it("saneado y canarios como hoy: el token no sale; controles C1 de windows-1252 → espacio; la forma no lleva valores", async () => {
    const texto = `{"errors":[{"cod":"1234","msg":"${MSG} ${CANARIOS.token} ${RUC}"}],"desError":"Señor ${RUC}"}`;
    const cuerpo = Uint8Array.from([...latin1(texto.slice(0, -2)), 0x81, ...latin1('"}')]);
    const { e, rechazos } = await rechazoDelParche(cuerpo, "application/json; charset=ISO-8859-1");
    expect(e.errores).toHaveLength(1);
    expect(e.errores[0]!.cod).toBe("1234");
    expect(e.errores[0]!.mensaje).toContain(MSG);
    expect(e.errores[0]!.mensaje).not.toContain(CANARIOS.token);
    const forma = JSON.stringify(rechazos);
    for (const p of [CANARIOS.token, RUC, MSG, "Señor", "charset", "ISO"]) expect(forma).not.toContain(p);
    expect(rechazos[0]).toMatchObject({ json: true, contentType: "application/json", claves: ["errors", "desError"] });
  });
});

describe("T22c · cuerpos JSON del adaptador de escritura", () => {
  const NUM = "202610000001";
  const consulta = (b: Uint8Array, tipo = "application/json") =>
    conFetch(() => new Response(new Uint8Array(b), { status: 200, headers: { "content-type": tipo } }));
  const cuerpoTicket = (des: string) =>
    `{"registros":[{"numTicket":"${NUM}","codEstadoProceso":"06","codProceso":"61","desEstadoProceso":"${des}"}],"paginacion":{"totalRegistros":1}}`;

  it.each([
    ["latin1", latin1(cuerpoTicket("Terminado con observación")), "application/json"],
    ["latin1 con charset", latin1(cuerpoTicket("Terminado con observación")), "application/json;charset=ISO-8859-1"],
    ["UTF-8 con BOM", unir(BOM, utf8(cuerpoTicket("Terminado con observación"))), "application/json"],
  ] as const)("consulta de ticket en %s → se lee", async (_n, b, tipo) => {
    const { cliente } = consulta(b, tipo);
    expect(await cliente.consultarTicket(TOKEN, { periodo: PERIODO, numTicket: NUM })).toEqual({ estado: "sin_errores", codigo: "06" });
  });

  it("consulta de ticket ilegible sigue siendo ErrorPortalSire", async () => {
    const { cliente } = consulta(Uint8Array.from([0xff, 0xfe, 0x00, 0x81]));
    await expect(cliente.consultarTicket(TOKEN, { periodo: PERIODO, numTicket: NUM })).rejects.toBeInstanceOf(ErrorPortalSire);
  });

  it("el ticket del POST de aceptar en latin1 con BOM y tildes se lee", async () => {
    const cuerpo = unir(BOM, latin1(`{"numTicket":"${NUM}","mensaje":"Operación recibida"}`));
    const { cliente } = conFetch(() => new Response(cuerpo, { status: 200, headers: { "content-type": "application/json" } }));
    expect(await cliente.aceptarPropuesta(TOKEN, { ruc: RUC, periodo: PERIODO, libro: "compras" })).toEqual({ numTicket: NUM });
  });
});

describe("T22c · jsonDeBytes (puro)", () => {
  it("UTF-8 válido gana aunque la cabecera diga otra cosa; vacío o nulo → undefined", () => {
    expect(jsonDeBytes(utf8('{"a":"ñ"}'), "application/json; charset=ISO-8859-1")).toEqual({ a: "ñ" });
    expect(jsonDeBytes(new Uint8Array(0), "application/json")).toBeUndefined();
    expect(jsonDeBytes(null, "application/json")).toBeUndefined();
  });

  it("un charset desconocido o raro cae a windows-1252, sin lanzar", () => {
    expect(jsonDeBytes(latin1('{"a":"ñ"}'), "application/json; charset=x-inventado")).toEqual({ a: "ñ" });
    expect(jsonDeBytes(latin1('{"a":"ñ"}'), "application/json; charset=")).toEqual({ a: "ñ" });
    expect(jsonDeBytes(latin1('{"a":"ñ"}'), `application/json; charset=${"x".repeat(5000)}`)).toEqual({ a: "ñ" });
  });
});
