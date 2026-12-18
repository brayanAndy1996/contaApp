import { describe, expect, it } from "vitest";
import { ErrorEnvioIncierto, ErrorEnvioRechazado } from "../errores.js";
import type { FormaRechazoSire } from "./sire-escritura.http.js";
import { HttpSireEscritura } from "./sire-escritura.http.js";
import { CANARIOS, PERIODO, RUC, TOKEN, baseNombreOficial, solicitudReemplazo } from "./pruebas/ayudas-escritura.js";

// Spec 032 · T22b (piloto: PATCH 422 con `errores: []`, plan D-33):
//  (1) `HttpSireEscritura` admite `observarRechazo(f)`: UNA llamada por cada 422 de una escritura con SOLO la forma del cuerpo
//      (operación, fase, content-type sin parámetros, bytes, si es JSON, claves de primer nivel, claves del primer elemento de los
//      arreglos de primer nivel y los códigos de campos `cod|code|codigo|codError|codigoError` hasta 3 niveles). Nunca mensajes,
//      textos, URL, token, RUC, nombres de archivo ni otros valores.
//  (2) El lector del 422 acepta arreglos bajo `errors|errores|data|lista|listaErrores` (también un nivel anidados), con código en
//      `cod|code|codigo|codError|codigoError` y mensaje en `msg|mensaje|message|desMensaje|descripcion|desError`, y el objeto plano.

const NOMBRE = solicitudReemplazo().nombreArchivo;
const BASE = baseNombreOficial();
const TEXTO = "Estimado Juan Perez Quispe";
const PROHIBIDOS = [CANARIOS.token, RUC, NOMBRE, BASE, TEXTO, "Juan", "sunat.gob.pe", "subida", "Bearer", "charset", "secreto"];

type Manejador = (url: URL, init: RequestInit) => Response | Promise<Response>;

function conFetch(manejar: Manejador, lanzar = false) {
  const rechazos: FormaRechazoSire[] = [];
  const f = (async (entrada: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof entrada === "string" ? entrada : entrada instanceof URL ? entrada.href : entrada.url);
    return manejar(url, init ?? {});
  }) as typeof fetch;
  const cliente = new HttpSireEscritura({
    fetch: f,
    observarRechazo: (x) => {
      rechazos.push(x);
      if (lanzar) throw new Error("logger roto");
    },
  });
  return { rechazos, cliente };
}

const json = (cuerpo: unknown, estado = 200, tipo = "application/json") =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers: { "content-type": tipo } });

/** Servidor TUS falso: POST 200 con `Location` relativa y el PATCH que se pida. */
const tus = (parche: () => Response): Manejador => (_u, init) =>
  init.method === "POST" ? new Response(null, { status: 200, headers: { location: "/subida/abc123" } }) : parche();

function sinDatos(x: unknown): void {
  const texto = JSON.stringify(x);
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

const reemplazar = (c: HttpSireEscritura) => error(c.reemplazarPropuesta(TOKEN, solicitudReemplazo()));

describe("T22b (1) · forma del cuerpo de un 422", () => {
  it("PATCH 422 JSON: tipo sin parámetros, bytes, claves, claves del ítem y códigos; sin mensajes ni datos", async () => {
    const cuerpo = {
      status: 422,
      message: `${TEXTO} ${RUC} ${NOMBRE} ${CANARIOS.token}`,
      [BASE]: "x",
      [RUC]: 1,
      errors: [{ code: 1070, message: `${TEXTO} ${NOMBRE}`, campo: RUC }, { code: "1013", message: "otro" }],
      ruta: `https://api-sire.sunat.gob.pe/subida/${NOMBRE}`,
    };
    const texto = JSON.stringify(cuerpo);
    const { cliente, rechazos } = conFetch(tus(() => json(cuerpo, 422, "Application/JSON; charset=UTF-8; secreto=1")));
    expect(await reemplazar(cliente)).toBeInstanceOf(ErrorEnvioRechazado);
    expect(rechazos).toEqual([
      {
        operacion: "reemplazar",
        fase: "parche",
        contentType: "application/json",
        bytes: new TextEncoder().encode(texto).byteLength,
        json: true,
        claves: ["status", "message", "?", "errors", "ruta"],
        clavesItem: ["code", "message", "campo"],
        codigos: ["1070", "1013"],
      },
    ]);
    sinDatos(rechazos);
  });

  it("códigos: solo números o alfanuméricos ≤ 10 de los campos de código, hasta 3 niveles; nunca RUC, token ni texto", async () => {
    const cuerpo = {
      cod: RUC, // 11 dígitos: no es un código
      codigo: Number(RUC),
      code: CANARIOS.token,
      codError: `${TEXTO}`,
      codigoError: "E-12", // no alfanumérico
      data: { cod: "A1", errors: [{ cod: 7 }, { codigoError: "x".repeat(11) }], hondo: { nivel3: { cod: "N4" } } },
      lista: [{ codError: "9999" }, { cod: 1.5 }, { cod: true }],
    };
    const { cliente, rechazos } = conFetch(() => json(cuerpo, 422));
    await cliente.aceptarPropuesta(TOKEN, { ruc: RUC, periodo: PERIODO, libro: "compras" }).catch(() => undefined);
    expect(rechazos).toHaveLength(1);
    expect(rechazos[0]!.fase).toBe("aceptar");
    expect(rechazos[0]!.codigos).toEqual(["A1", "7", "9999"]);
    expect(rechazos[0]!.clavesItem).toEqual(["codError"]);
    sinDatos(rechazos);
  });

  it("cuerpo no JSON: `json: false`, sin claves ni códigos; el lector da `[]`", async () => {
    const html = `<html>${TEXTO} ${RUC} ${NOMBRE}</html>`;
    const { cliente, rechazos } = conFetch(tus(() => new Response(html, { status: 422, headers: { "content-type": "text/html;charset=ISO-8859-1" } })));
    const e = await reemplazar(cliente);
    expect(e).toBeInstanceOf(ErrorEnvioRechazado);
    expect((e as ErrorEnvioRechazado).errores).toEqual([]);
    expect(rechazos).toEqual([
      { operacion: "reemplazar", fase: "parche", contentType: "text/html", bytes: html.length, json: false, claves: [], clavesItem: [], codigos: [] },
    ]);
    sinDatos(rechazos);
  });

  it("sin content-type y cuerpo vacío: tipo `null`, 0 bytes; un content-type raro se reduce a `?`", async () => {
    const vacio = conFetch(() => new Response(null, { status: 422 }));
    await vacio.cliente.registrarPreliminar(TOKEN, { ruc: RUC, periodo: PERIODO, libro: "ventas" }).catch(() => undefined);
    expect(vacio.rechazos).toEqual([
      { operacion: "preliminar", fase: "preliminar", contentType: null, bytes: 0, json: false, claves: [], clavesItem: [], codigos: [] },
    ]);

    const raro = conFetch(() => new Response("{}", { status: 422, headers: { "content-type": `${TEXTO}/${RUC}` } }));
    await raro.cliente.registrarPreliminar(TOKEN, { ruc: RUC, periodo: PERIODO, libro: "ventas" }).catch(() => undefined);
    expect(raro.rechazos[0]!.contentType).toBe("?");
    sinDatos(raro.rechazos);
  });

  it("arreglo en la raíz: sin claves; `clavesItem` del primer elemento", async () => {
    const { cliente, rechazos } = conFetch(tus(() => json([{ cod: "1044", desMensaje: TEXTO }], 422)));
    await reemplazar(cliente);
    expect(rechazos[0]).toMatchObject({ json: true, claves: [], clavesItem: ["cod", "desMensaje"], codigos: ["1044"] });
  });

  it("como mucho 20 claves, 20 claves de ítem y 20 códigos", async () => {
    const muchas = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`k${String.fromCharCode(97 + (i % 26))}${i}`, 1]));
    const errores = Array.from({ length: 30 }, (_, i) => ({ cod: String(i) }));
    const item = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`c${String.fromCharCode(97 + (i % 26))}${i}`, 1]));
    const { cliente, rechazos } = conFetch(() => json({ ...muchas, errors: errores, lista: [item] }, 422));
    await cliente.aceptarPropuesta(TOKEN, { ruc: RUC, periodo: PERIODO, libro: "ventas" }).catch(() => undefined);
    const r = rechazos[0]!;
    expect(r.claves).toHaveLength(20);
    expect(r.clavesItem).toHaveLength(20);
    expect(r.codigos).toHaveLength(20);
  });

  it("la creación rechazada deja la forma con fase «creacion»", async () => {
    const { cliente, rechazos } = conFetch(() => json({ errors: [{ cod: "1024", msg: `ya enviado ${NOMBRE}` }] }, 422));
    await reemplazar(cliente);
    expect(rechazos).toEqual([
      { operacion: "reemplazar", fase: "creacion", contentType: "application/json", bytes: expect.any(Number), json: true, claves: ["errors"], clavesItem: ["cod", "msg"], codigos: ["1024"] },
    ]);
    sinDatos(rechazos);
  });

  it("otros estados (500, 2xx) no dejan forma de rechazo", async () => {
    const r500 = conFetch(tus(() => json({ cod: "1" }, 500)));
    expect(await reemplazar(r500.cliente)).toBeInstanceOf(ErrorEnvioIncierto);
    const ok = conFetch(() => json({ numTicket: "202610000001" }, 200));
    await ok.cliente.aceptarPropuesta(TOKEN, { ruc: RUC, periodo: PERIODO, libro: "ventas" });
    expect([...r500.rechazos, ...ok.rechazos]).toEqual([]);
  });

  it("un observador que lanza no cambia el rechazo ni su lista", async () => {
    const { cliente } = conFetch(tus(() => json({ errors: [{ cod: "1070", msg: "m" }] }, 422)), true);
    const e = await reemplazar(cliente);
    expect(e).toBeInstanceOf(ErrorEnvioRechazado);
    expect((e as ErrorEnvioRechazado).errores).toEqual([{ cod: "1070", mensaje: "m" }]);
  });
});

describe("T22b (2) · lector ampliado del 422", () => {
  const leer = async (cuerpo: unknown) => {
    const { cliente } = conFetch(tus(() => json(cuerpo, 422)));
    const e = await reemplazar(cliente);
    expect(e).toBeInstanceOf(ErrorEnvioRechazado);
    return (e as ErrorEnvioRechazado).errores;
  };

  it.each(["errors", "errores", "data", "lista", "listaErrores"])("arreglo bajo `%s`", async (k) => {
    expect(await leer({ [k]: [{ cod: "1070", msg: "uno" }, { code: 1013, message: "dos" }] })).toEqual([
      { cod: "1070", mensaje: "uno" },
      { cod: "1013", mensaje: "dos" },
    ]);
  });

  it.each([
    ["cod", "msg"],
    ["code", "mensaje"],
    ["codigo", "message"],
    ["codError", "desMensaje"],
    ["codigoError", "descripcion"],
    ["cod", "desError"],
  ])("ítem con código en `%s` y mensaje en `%s`", async (c, m) => {
    expect(await leer({ errores: [{ [c]: "1070", [m]: "texto" }] })).toEqual([{ cod: "1070", mensaje: "texto" }]);
  });

  it("anidado un nivel: `{data: {errors: […]}}` y `{errores: {lista: […]}}`", async () => {
    expect(await leer({ data: { errors: [{ codigo: "1070", desError: "a" }] } })).toEqual([{ cod: "1070", mensaje: "a" }]);
    expect(await leer({ errores: { lista: [{ codError: "1013", mensaje: "b" }] } })).toEqual([{ cod: "1013", mensaje: "b" }]);
  });

  it.each([
    [{ cod: "1070", msg: "plano" }],
    [{ code: "1070", message: "plano" }],
    [{ codigoError: 1070, desMensaje: "plano" }],
  ])("objeto plano %j", async (cuerpo) => {
    expect(await leer(cuerpo)).toEqual([{ cod: "1070", mensaje: "plano" }]);
  });

  it("se conserva lo de antes: `errors` y además el plano; el token se oculta", async () => {
    expect(await leer({ errors: [{ cod: "1", msg: `con ${CANARIOS.token}` }], cod: "2", mensaje: "plano" })).toEqual([
      { cod: "1", mensaje: "con [oculto]" },
      { cod: "2", mensaje: "plano" },
    ]);
  });

  it("sin código legible se descarta; arreglos de otra cosa no rompen", async () => {
    expect(await leer({ data: [1, "x", null, { msg: "sin código" }], lista: { otra: [] } })).toEqual([]);
  });
});
