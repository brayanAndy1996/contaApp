import { describe, expect, it } from "vitest";
import {
  ErrorCredencial,
  ErrorDatos,
  ErrorDatosSire,
  ErrorEnvioIncierto,
  ErrorEnvioRechazado,
  ErrorPortalSire,
} from "../errores.js";
import { MAX_BYTES_JSON } from "./endpoints.js";
import { HttpSireEscritura } from "./sire-escritura.http.js";
import { codificarMetadatosTus, consultarSubidaTus, subirTus } from "./tus.js";
import { PERIODO, RUC, TOKEN, solicitudReemplazo } from "./pruebas/ayudas-escritura.js";

// Spec 032 (T20c): ramas de `sire-escritura.http.ts` y de `tus.ts` que las suites con servidor falso no recorren: entradas que se
// rechazan sin salir a la red, respuestas del portal que no se entienden (R-6: no se afirma nada) y topes de lectura. Un `fetch`
// inyectado reemplaza al servidor: ninguna prueba sale a internet y todas anotan cuántas peticiones salieron.

type Manejador = (url: URL, init: RequestInit, n: number) => Response | Promise<Response>;

function conFetch(manejar: Manejador) {
  const llamadas: Array<{ url: URL; init: RequestInit }> = [];
  const f = (async (entrada: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof entrada === "string" ? entrada : entrada instanceof URL ? entrada.href : entrada.url);
    llamadas.push({ url, init: init ?? {} });
    return manejar(url, init ?? {}, llamadas.length);
  }) as typeof fetch;
  return { f, llamadas, cliente: new HttpSireEscritura({ fetch: f }) };
}

const json = (cuerpo: unknown, estado = 200, cabeceras: Record<string, string> = {}) =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers: { "content-type": "application/json", ...cabeceras } });

const grande = () => new Response(new Uint8Array(MAX_BYTES_JSON + 10), { status: 200 });

const NUM = "202610000001";
const NOMBRE = "LE20700000002202610000804002112.zip";
const registro = (extra: Record<string, unknown> = {}) => ({ numTicket: NUM, codEstadoProceso: "03", codProceso: "61", ...extra });
const cuerpoDe = (registros: unknown[], total = registros.length) => ({ registros, paginacion: { totalRegistros: total } });

async function error(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error("debía lanzar");
}

// ── buscarTicketPorArchivo ──────────────────────────────────────────────────────────────────────────────────
describe("HttpSireEscritura.buscarTicketPorArchivo · ramas (D-8, D-28)", () => {
  const buscar = (c: HttpSireEscritura, extra: Record<string, unknown> = {}) =>
    c.buscarTicketPorArchivo(TOKEN, { periodo: PERIODO, nomArchivoImportacion: NOMBRE, ...extra });

  it.each(["../LE.zip", "LE..zip", "con espacio.zip", "", 7])("un nombre de archivo no plano (%j) es ErrorDatos sin ninguna petición", async (nombre) => {
    const { cliente, llamadas } = conFetch(() => json(cuerpoDe([])));
    expect(await error(buscar(cliente, { nomArchivoImportacion: nombre }))).toBeInstanceOf(ErrorDatos);
    expect(llamadas).toHaveLength(0);
  });

  it.each([
    ["sin la lista de registros", {}],
    ["con los registros que no son lista", { registros: "x" }],
    ["que no es un objeto", "texto"],
  ])("una respuesta %s es ErrorPortalSire (no se afirma que no llegó)", async (_n, cuerpo) => {
    const { cliente } = conFetch(() => json(cuerpo));
    expect(await error(buscar(cliente))).toBeInstanceOf(ErrorPortalSire);
  });

  it("una coincidencia de nombre cuyo ticket no cumple la gramática es ErrorPortalSire (no se ofrece un ticket hostil)", async () => {
    const { cliente } = conFetch(() => json(cuerpoDe([{ numTicket: "a b/../c", nomArchivoImportacion: NOMBRE }])));
    expect(await error(buscar(cliente))).toBeInstanceOf(ErrorPortalSire);
  });

  it("una página con los registros que le tocan pero un total que no se alcanza en 10 páginas es ErrorPortalSire, no `null`", async () => {
    const pagina = (n: number) =>
      json(cuerpoDe(Array.from({ length: 20 }, (_v, i) => ({ numTicket: `T${n}-${i}`, nomArchivoImportacion: "otro.zip" })), 1000));
    const { cliente, llamadas } = conFetch((_u, _i, n) => pagina(n));
    expect(await error(buscar(cliente))).toBeInstanceOf(ErrorPortalSire);
    expect(llamadas).toHaveLength(10);
    expect(llamadas.map((l) => l.url.searchParams.get("page"))).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]);
  });

  it.each([
    ["no es lista", "T1"],
    ["trae algo que no es texto", [7]],
  ])("`excluirTickets` que %s es ErrorDatos sin petición", async (_n, excluir) => {
    const { cliente, llamadas } = conFetch(() => json(cuerpoDe([])));
    expect(await error(buscar(cliente, { excluirTickets: excluir }))).toBeInstanceOf(ErrorDatos);
    expect(llamadas).toHaveLength(0);
  });

  it("revisa una sola página cuando el total cabe y descarta la coincidencia excluida (ticket ya conocido)", async () => {
    const { cliente, llamadas } = conFetch(() =>
      json(cuerpoDe([{ numTicket: "CONOCIDO", nomArchivoImportacion: NOMBRE }, { numTicket: "NUEVO", nomArchivoImportacion: NOMBRE }])),
    );
    expect(await buscar(cliente, { excluirTickets: ["CONOCIDO"] })).toEqual({ numTicket: "NUEVO" });
    expect(llamadas).toHaveLength(1);
  });
});

// ── consultarTicket y registro del ticket ───────────────────────────────────────────────────────────────────
describe("HttpSireEscritura.consultarTicket · ramas (R-6, D-27)", () => {
  const consultar = (c: HttpSireEscritura) => c.consultarTicket(TOKEN, { periodo: PERIODO, numTicket: NUM });

  it("un registro sin `numTicket` legible junto a otros ajenos es ErrorPortalSire: podría ser el nuestro", async () => {
    const { cliente } = conFetch(() => json(cuerpoDe([{ sinTicket: true }, { numTicket: "AJENO", codEstadoProceso: "04" }])));
    expect(await error(consultar(cliente))).toBeInstanceOf(ErrorPortalSire);
  });

  it("nuestro registro sin `codEstadoProceso` es ErrorPortalSire (no se lee como un estado)", async () => {
    const { cliente } = conFetch(() => json(cuerpoDe([{ numTicket: NUM }])));
    expect(await error(consultar(cliente))).toBeInstanceOf(ErrorPortalSire);
  });

  it("un ticket que ya no aparece es ErrorDatosSire `respuesta_ajena` (nunca registros[0])", async () => {
    const { cliente } = conFetch(() => json(cuerpoDe([{ numTicket: "AJENO", codEstadoProceso: "04" }])));
    expect(await error(consultar(cliente))).toBeInstanceOf(ErrorDatosSire);
  });

  it("03 sin `archivoReporte` (ausente o nulo) da una lista de reportes vacía", async () => {
    for (const extra of [{}, { archivoReporte: null }]) {
      const { cliente } = conFetch(() => json(cuerpoDe([registro(extra)])));
      expect(await consultar(cliente)).toEqual({ estado: "con_errores", reportes: [] });
    }
  });

  it("los reportes del ticket: se descartan entradas ilegibles, nombres hostiles y repetidos; el tipo sale de cualquiera de las dos claves", async () => {
    const reportes = [
      "no es objeto",
      { nomArchivoReporte: 5 },
      { nomArchivoReporte: "../escape.zip" },
      { nomArchivoReporte: "a..b.zip" },
      { nomArchivoReporte: "bueno.zip", codTipoAchivoReporte: "01" },
      { nomArchivoReporte: "bueno.zip", codTipoAchivoReporte: "02" },
      { nomArchivoReporte: "otro.zip", codTipoArchivoReporte: "02" },
      { nomArchivoReporte: "sinTipo.zip" },
      { nomArchivoReporte: "tipoMalo.zip", codTipoAchivoReporte: "tipo con espacios" },
    ];
    const { cliente } = conFetch(() => json(cuerpoDe([registro({ archivoReporte: reportes })])));
    expect(await consultar(cliente)).toEqual({
      estado: "con_errores",
      reportes: [
        { nombre: "bueno.zip", codTipo: "01" },
        { nombre: "otro.zip", codTipo: "02" },
        { nombre: "sinTipo.zip", codTipo: null },
        { nombre: "tipoMalo.zip", codTipo: null },
      ],
    });
  });

  it("acepta como mucho 20 reportes por ticket", async () => {
    const reportes = Array.from({ length: 35 }, (_v, i) => ({ nomArchivoReporte: `r${i}.zip`, codTipoAchivoReporte: "01" }));
    const { cliente } = conFetch(() => json(cuerpoDe([registro({ archivoReporte: reportes })])));
    const e = await consultar(cliente);
    expect(e.estado === "con_errores" && e.reportes).toHaveLength(20);
  });
});

// ── descargarReporte ────────────────────────────────────────────────────────────────────────────────────────
describe("HttpSireEscritura.descargarReporte · ramas (P-8)", () => {
  const BYTES = Uint8Array.from([80, 75, 3, 4, 1, 2, 3]);
  const descargar = (c: HttpSireEscritura, extra: Record<string, unknown> = {}) =>
    c.descargarReporte(TOKEN, { periodo: PERIODO, numTicket: NUM, reporte: { nombre: "bueno.zip", codTipo: "01" }, ...extra } as never);

  it.each([
    ["ticket con caracteres no permitidos", { numTicket: "a b" }],
    ["ticket que no es texto", { numTicket: 7 }],
    ["tipo con caracteres no permitidos", { reporte: { nombre: "bueno.zip", codTipo: "01/../" } }],
    ["tipo que no es texto", { reporte: { nombre: "bueno.zip", codTipo: 1 } }],
  ])("%s es ErrorDatos sin petición", async (_n, extra) => {
    const { cliente, llamadas } = conFetch(() => json(cuerpoDe([])));
    expect(await error(descargar(cliente, extra))).toBeInstanceOf(ErrorDatos);
    expect(llamadas).toHaveLength(0);
  });

  it("un nombre de reporte que el ticket no trae es ErrorDatosSire `respuesta_ajena` y no se descarga nada", async () => {
    const { cliente, llamadas } = conFetch(() => json(cuerpoDe([registro({ archivoReporte: [{ nomArchivoReporte: "otro.zip" }] })])));
    expect(await error(descargar(cliente))).toBeInstanceOf(ErrorDatosSire);
    expect(llamadas).toHaveLength(1);
    expect(llamadas[0]!.url.pathname).toMatch(/consultaestadotickets$/);
  });

  it("sin tipo en el ticket pide `codTipoArchivoReporte=null` (el portal espera ese texto) y pasa el `codProceso` del registro", async () => {
    const { cliente, llamadas } = conFetch((u) =>
      u.pathname.endsWith("consultaestadotickets")
        ? json(cuerpoDe([registro({ archivoReporte: [{ nomArchivoReporte: "bueno.zip" }] })]))
        : new Response(BYTES, { status: 200 }),
    );
    const r = await descargar(cliente, { reporte: { nombre: "bueno.zip", codTipo: null } });
    expect(Array.from(r)).toEqual(Array.from(BYTES));
    const p = llamadas[1]!.url.searchParams;
    expect(p.get("codTipoArchivoReporte")).toBe("null");
    expect(p.get("codProceso")).toBe("61");
    expect(p.get("numTicket")).toBe(NUM);
    expect(p.get("nomArchivoReporte")).toBe("bueno.zip");
  });

  it("un `codProceso` que no es numérico no viaja en la petición", async () => {
    const { cliente, llamadas } = conFetch((u) =>
      u.pathname.endsWith("consultaestadotickets")
        ? json(cuerpoDe([registro({ codProceso: "6 1; drop", archivoReporte: [{ nomArchivoReporte: "bueno.zip", codTipoAchivoReporte: "01" }] })]))
        : new Response(BYTES, { status: 200 }),
    );
    await descargar(cliente);
    expect(llamadas[1]!.url.searchParams.has("codProceso")).toBe(false);
  });
});

// ── operaciones de escritura: aceptar, preliminar, reemplazo ────────────────────────────────────────────────
describe("HttpSireEscritura · aceptar y registrar el preliminar · ramas (R-3)", () => {
  const SOLICITUD = { ruc: RUC, periodo: PERIODO, libro: "compras" } as const;

  it.each([
    ["una cadena vacía", ""],
    ["un token con espacios", "con espacio"],
    ["un token con un salto de línea", "abc\ndef"],
    ["un token que no es texto", 7],
    ["ningún token", undefined],
  ])("%s: ErrorCredencial sin ninguna petición", async (_n, token) => {
    const { cliente, llamadas } = conFetch(() => json({ numTicket: NUM }));
    const t = token === undefined ? (undefined as never) : ({ token, expiraEn: new Date(0) } as never);
    expect(await error(cliente.aceptarPropuesta(t, SOLICITUD))).toBeInstanceOf(ErrorCredencial);
    expect(llamadas).toHaveLength(0);
  });

  it.each([
    ["con un cuerpo que no es un objeto JSON", () => json("texto")],
    ["con un cuerpo `null`", () => json(null)],
    ["con un cuerpo que no es JSON", () => new Response("<html>", { status: 200 })],
    ["con un cuerpo vacío", () => new Response(null, { status: 200 })],
    ["con un ticket ilegible", () => json({ numTicket: "no vale!" })],
    ["con un cuerpo de más de 1 MiB", grande],
  ])("un 2xx %s es ErrorEnvioIncierto (la petición ya salió) y no se repite", async (_n, respuesta) => {
    const { cliente, llamadas } = conFetch(respuesta);
    expect(await error(cliente.aceptarPropuesta(TOKEN, SOLICITUD))).toBeInstanceOf(ErrorEnvioIncierto);
    expect(await error(cliente.registrarPreliminar(TOKEN, SOLICITUD))).toBeInstanceOf(ErrorEnvioIncierto);
    expect(llamadas).toHaveLength(2); // una por llamada, sin reintento
  });

  it("registrar el preliminar propaga un rechazo 422 que no es «no domiciliados»", async () => {
    const { cliente } = conFetch(() => json({ errors: [{ cod: "9999", msg: "otro motivo" }] }, 422));
    const e = await error(cliente.registrarPreliminar(TOKEN, SOLICITUD));
    expect(e).toBeInstanceOf(ErrorEnvioRechazado);
    expect((e as ErrorEnvioRechazado).errores).toEqual([{ cod: "9999", mensaje: "otro motivo" }]);
  });

  it("el ticket del reemplazo sale de la cabecera `numTicket` si el cuerpo no lo trae; sin ninguno de los dos es incierto", async () => {
    const s = solicitudReemplazo();
    const url = "/upload/abc"; // relativa: del mismo origen que la creación
    const creacion = () => new Response(null, { status: 201, headers: { location: url } });
    const con = conFetch((_u, init) => (init.method === "POST" ? creacion() : new Response("{}", { status: 200, headers: { numTicket: NUM } })));
    expect(await con.cliente.reemplazarPropuesta(TOKEN, s)).toEqual({ numTicket: NUM });

    const sin = conFetch((_u, init) => (init.method === "POST" ? creacion() : new Response("[]", { status: 200 })));
    expect(await error(sin.cliente.reemplazarPropuesta(TOKEN, s))).toBeInstanceOf(ErrorEnvioIncierto);
  });
});

// ── tus.ts ──────────────────────────────────────────────────────────────────────────────────────────────────
describe("tus · metadatos y validaciones previas", () => {
  it("un metadato de valor vacío va solo con su clave (sin base64)", () => {
    expect(codificarMetadatosTus([["vacio", ""], ["a", "x"]])).toBe(`vacio,a ${Buffer.from("x").toString("base64")}`);
  });

  const base = { token: TOKEN.token, metadatos: [["a", "b"]] as const, cuerpo: Uint8Array.from([1, 2, 3]), timeoutMs: 1_000 };

  it.each(["no es una url", "ftp://sire.test/upload", "file:///etc/passwd"])("una URL de creación %j es ErrorDatos sin ninguna petición", async (url) => {
    const { f, llamadas } = conFetch(() => new Response(null, { status: 201 }));
    expect(await error(subirTus({ ...base, urlCreacion: url, fetch: f }))).toBeInstanceOf(ErrorDatos);
    expect(llamadas).toHaveLength(0);
  });

  it.each(["", "con espacio", "tab\t", "ñandú"])("un token %j es ErrorCredencial sin ninguna petición", async (token) => {
    const { f, llamadas } = conFetch(() => new Response(null, { status: 201 }));
    expect(await error(subirTus({ ...base, token, urlCreacion: "https://sire.test/upload", fetch: f }))).toBeInstanceOf(ErrorCredencial);
    expect(llamadas).toHaveLength(0);
  });

  it("una Location igual a la propia URL de creación es ErrorEnvioIncierto y no hay PATCH", async () => {
    const { f, llamadas } = conFetch(() => new Response(null, { status: 201, headers: { location: "https://sire.test/upload#otro" } }));
    expect(await error(subirTus({ ...base, urlCreacion: "https://sire.test/upload", fetch: f }))).toBeInstanceOf(ErrorEnvioIncierto);
    expect(llamadas).toHaveLength(1);
  });

  it("un 422 con un cuerpo de más de 1 MiB sigue siendo un rechazo, con la lista vacía", async () => {
    const { f } = conFetch(() => new Response(new Uint8Array(MAX_BYTES_JSON + 10), { status: 422 }));
    const e = await error(subirTus({ ...base, urlCreacion: "https://sire.test/upload", fetch: f }));
    expect(e).toBeInstanceOf(ErrorEnvioRechazado);
    expect((e as ErrorEnvioRechazado).errores).toEqual([]);
  });

  it("si al pasarse del tope el flujo no se deja cancelar, igual se rechaza con la lista vacía (la cancelación fallida se ignora)", async () => {
    const cuerpo = new ReadableStream<Uint8Array>({
      pull(c) {
        c.enqueue(new Uint8Array(MAX_BYTES_JSON + 1));
      },
      cancel() {
        return Promise.reject(new Error("no se puede cancelar"));
      },
    });
    const { f } = conFetch(() => new Response(cuerpo, { status: 422 }));
    const e = await error(subirTus({ ...base, urlCreacion: "https://sire.test/upload", fetch: f }));
    expect((e as ErrorEnvioRechazado).errores).toEqual([]);
  });

  it.each([["null", "null"], ["un número", "42"], ["un texto", '"hola"']])("un 422 con un cuerpo JSON que es %s sigue siendo un rechazo, con la lista vacía", async (_n, cuerpo) => {
    const { f } = conFetch(() => new Response(cuerpo, { status: 422 }));
    const e = await error(subirTus({ ...base, urlCreacion: "https://sire.test/upload", fetch: f }));
    expect((e as ErrorEnvioRechazado).errores).toEqual([]);
  });

  it("un 422 lee `mensaje` si SUNAT no manda `msg`, y prefiere `msg` si manda los dos", async () => {
    const { f } = conFetch(() =>
      json({ errors: [{ cod: "1", mensaje: "solo mensaje" }, { cod: "2", msg: "con msg", mensaje: "ignorado" }] }, 422),
    );
    const e = await error(subirTus({ ...base, urlCreacion: "https://sire.test/upload", fetch: f }));
    expect((e as ErrorEnvioRechazado).errores).toEqual([
      { cod: "1", mensaje: "solo mensaje" },
      { cod: "2", mensaje: "con msg" },
    ]);
  });
});

describe("consultarSubidaTus · ramas (HEAD)", () => {
  const base = { urlSubida: "https://sire.test/upload/abc", token: TOKEN.token, timeoutMs: 1_000 };
  const cabeceras = (c: Record<string, string>) => new Response(null, { status: 200, headers: c });

  it("sin `Upload-Length` devuelve la longitud `null`", async () => {
    const { f } = conFetch(() => cabeceras({ "upload-offset": "10" }));
    expect(await consultarSubidaTus({ ...base, fetch: f })).toEqual({ offset: 10, longitud: null });
  });

  it("con `Upload-Length` devuelve ambos números", async () => {
    const { f } = conFetch(() => cabeceras({ "upload-offset": "10", "upload-length": "99" }));
    expect(await consultarSubidaTus({ ...base, fetch: f })).toEqual({ offset: 10, longitud: 99 });
  });

  it("un `Upload-Length` ilegible es ErrorPortalSire, igual que un `Upload-Offset` ilegible o ausente", async () => {
    for (const c of <Record<string, string>[]>[{ "upload-offset": "10", "upload-length": "diez" }, { "upload-offset": "-1" }, {}]) {
      const { f } = conFetch(() => cabeceras(c));
      expect(await error(consultarSubidaTus({ ...base, fetch: f }))).toBeInstanceOf(ErrorPortalSire);
    }
  });

  it("una URL que no es http(s) es ErrorDatos y un token con espacios es ErrorCredencial, ambos sin petición", async () => {
    const { f, llamadas } = conFetch(() => cabeceras({ "upload-offset": "0" }));
    expect(await error(consultarSubidaTus({ ...base, urlSubida: "ftp://sire.test/x", fetch: f }))).toBeInstanceOf(ErrorDatos);
    expect(await error(consultarSubidaTus({ ...base, token: "con espacio", fetch: f }))).toBeInstanceOf(ErrorCredencial);
    expect(llamadas).toHaveLength(0);
  });
});
