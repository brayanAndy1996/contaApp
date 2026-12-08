import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ErrorCredencial, ErrorDatos, ErrorPortalSire, ErrorTransitorioSire, TokenRechazadoError } from "../errores.js";
import { CANARIOS, capturar, sinSecretos } from "./pruebas/ayudas-http.js";
import {
  TEXTO_DE_CONTROL,
  bytesDeterministas,
  claseEscritura,
  leerMetadatosTus,
  nombreZipOficial,
  sha256,
  zipOficial,
} from "./pruebas/ayudas-escritura.js";
import { iniciarServidorSireFalso, type ServidorSireFalso } from "./pruebas/servidor-sire-falso.js";
import { RUTA_UPLOAD_TUS, iniciarServidorTusFalso, type ServidorTusFalso } from "./pruebas/servidor-tus-falso.js";
import { codificarMetadatosTus, consultarSubidaTus, subirTus } from "./tus.js";

// Contrato (plan 032 «Decisiones TUS», P-3: cliente TUS 1.0 mínimo propio sobre `fetch`; modelo `transporte.ts` de 041):
//  - `codificarMetadatosTus(pares)` → valor de `Upload-Metadata`: `clave base64(utf8(valor))` separados por coma, EN EL ORDEN
//    recibido. Clave vacía, con espacio, coma o fuera de [A-Za-z][A-Za-z0-9]* → `ErrorDatos` (la clave sí va en claro).
//  - `subirTus({ urlCreacion, token, metadatos, cuerpo, timeoutMs, fetch? })`: `POST urlCreacion` (`Tus-Resumable: 1.0.0`,
//    `Upload-Length`, `Upload-Metadata`, `Authorization: Bearer`, sin cuerpo) → `Location` → UN `PATCH` a esa URL
//    (`Content-Type: application/offset+octet-stream`, `Upload-Offset: 0`, cuerpo = los bytes tal cual). Sin redirecciones.
//    Devuelve `{ urlSubida, estado, cabeceras (minúsculas), cuerpo }` de la respuesta del PATCH. NUNCA reintenta.
//  - `Location` válida: del MISMO origen (esquema+host+puerto) que `urlCreacion`; relativa se resuelve contra él. Cualquier otra
//    (u ausente) → `ErrorEnvioIncierto` SIN enviar el PATCH (ni el token ni el ZIP salen a otro host).
//  - Errores (R-3, R-8, CA-5, CA-7), tras salir la PRIMERA petición: corte, timeout, 3xx o 5xx → `ErrorEnvioIncierto` (nunca se
//    reintenta); 401 → `TokenRechazadoError`; 403 → `ErrorCredencial`; 422 → `ErrorEnvioRechazado` (con `errores`).
//  - `consultarSubidaTus({ urlSubida, token, timeoutMs, fetch? })`: `HEAD` con `Tus-Resumable` y Bearer → `{ offset, longitud }`
//    de `Upload-Offset` / `Upload-Length` (`longitud: null` si falta); offset inválido → `ErrorPortalSire("respuesta_inesperada")`;
//    5xx → `ErrorTransitorioSire`. Es de lectura: sí puede fallar como transitorio.
const TOKEN = CANARIOS.token;
const META: Array<[string, string]> = [
  ["filename", nombreZipOficial()],
  ["numRuc", "20700000002"],
];

let tus: ServidorTusFalso;
let ajeno: ServidorSireFalso;
beforeEach(async () => {
  tus = await iniciarServidorTusFalso();
  ajeno = await iniciarServidorSireFalso();
  ajeno.guionar("POST", /.*/, { texto: "no debía llegar" });
  ajeno.guionar("PATCH", /.*/, { texto: "no debía llegar" });
  ajeno.guionar("GET", /.*/, { texto: "no debía llegar" });
});
afterEach(async () => {
  await Promise.all([tus.cerrar(), ajeno.cerrar()]);
});

const urlCreacion = (): string => `${tus.origen}${RUTA_UPLOAD_TUS}`;
function subir(cuerpo: Uint8Array = zipOficial(), extra: { timeoutMs?: number; metadatos?: Array<[string, string]> } = {}) {
  return subirTus({ urlCreacion: urlCreacion(), token: TOKEN, metadatos: extra.metadatos ?? META, cuerpo, timeoutMs: extra.timeoutMs ?? 5_000 });
}
async function esperarIncierto(p: Promise<unknown>): Promise<unknown> {
  const e = await capturar(p);
  expect(e).toBeInstanceOf(claseEscritura("ErrorEnvioIncierto"));
  sinSecretos(e);
  return e;
}

describe("codificarMetadatosTus", () => {
  it("clave + base64 del valor en UTF-8, en el orden recibido, separados por coma", () => {
    const h = codificarMetadatosTus([
      ["filename", "a.zip"],
      ["numRuc", "20700000002"],
      ["nota", "Ñandú ✓"],
    ]);
    expect(leerMetadatosTus(h)).toEqual([
      ["filename", "a.zip"],
      ["numRuc", "20700000002"],
      ["nota", "Ñandú ✓"],
    ]);
    expect(h.split(",")).toHaveLength(3);
    expect(h).toContain(`filename ${Buffer.from("a.zip").toString("base64")}`);
  });

  it("respeta el orden aunque no sea alfabético", () => {
    const h = codificarMetadatosTus([
      ["z", "1"],
      ["a", "2"],
    ]);
    expect(leerMetadatosTus(h).map(([k]) => k)).toEqual(["z", "a"]);
  });

  it.each([
    ["vacía", ""],
    ["con espacio", "a b"],
    ["con coma", "a,b"],
    ["con salto de línea", "a\nb"],
    ["con dos puntos", "a:b"],
    ["que empieza con dígito", "1a"],
  ])("clave %s → ErrorDatos", (_caso, clave) => {
    expect(() => codificarMetadatosTus([[clave, "x"]])).toThrow(ErrorDatos);
  });

  it("un valor con comas, espacios o saltos de línea no rompe el formato (va en base64)", () => {
    const h = codificarMetadatosTus([
      ["a", "x,y z\r\nSet-Cookie: 1"],
      ["b", "2"],
    ]);
    expect(h.split(",")).toHaveLength(2);
    expect(h).not.toMatch(TEXTO_DE_CONTROL);
    expect(leerMetadatosTus(h)[0]![1]).toBe("x,y z\r\nSet-Cookie: 1");
  });
});

describe("subirTus · protocolo (CA-4)", () => {
  it("un POST de creación y UN PATCH, en ese orden", async () => {
    await subir();
    expect(tus.peticiones.map((p) => p.metodo)).toEqual(["POST", "PATCH"]);
    expect(tus.sinGuion).toHaveLength(0);
  });

  it("POST: ruta, Tus-Resumable 1.0.0, Upload-Length = bytes del ZIP, Upload-Metadata con los pares en orden, Bearer, sin cuerpo", async () => {
    const zip = zipOficial();
    await subir(zip);
    const c = tus.creaciones[0]!;
    expect(c.ruta).toBe(RUTA_UPLOAD_TUS);
    expect(c.cabeceras["tus-resumable"]).toBe("1.0.0");
    expect(c.cabeceras["upload-length"]).toBe(String(zip.length));
    expect(c.cabeceras["authorization"]).toBe(`Bearer ${TOKEN}`);
    expect(leerMetadatosTus(c.cabeceras["upload-metadata"]!)).toEqual(META);
    expect(c.cuerpo.length).toBe(0);
  });

  it("PATCH: a la URL de la Location, offset+octet-stream, Upload-Offset 0, Tus-Resumable, Bearer y Content-Length = bytes", async () => {
    const zip = zipOficial();
    const r = await subir(zip);
    const p = tus.parches[0]!;
    expect(p.ruta).toBe(new URL(r.urlSubida).pathname);
    expect(p.ruta.startsWith(`${RUTA_UPLOAD_TUS}/`)).toBe(true);
    expect(p.cabeceras["tus-resumable"]).toBe("1.0.0");
    expect(p.cabeceras["content-type"]).toBe("application/offset+octet-stream");
    expect(p.cabeceras["upload-offset"]).toBe("0");
    expect(p.cabeceras["content-length"]).toBe(String(zip.length));
    expect(p.cabeceras["authorization"]).toBe(`Bearer ${TOKEN}`);
  });

  it("el cuerpo del PATCH es byte a byte el ZIP (también con bytes 0x00, 0xFF y de 200 KB)", async () => {
    for (const zip of [Uint8Array.from([0, 255, 128, 13, 10, 0]), zipOficial({}, bytesDeterministas(200_000))]) {
      tus.reiniciar();
      await subir(zip);
      expect(Buffer.compare(tus.parches[0]!.cuerpo, Buffer.from(zip))).toBe(0);
      expect(sha256(tus.parches[0]!.cuerpo)).toBe(sha256(zip));
    }
  });

  it("devuelve la respuesta del PATCH: estado, cabeceras en minúsculas, cuerpo en bytes y la URL de la subida", async () => {
    tus.programar({ ticket: "202610000123" });
    const r = await subir();
    expect(r.estado).toBe(200);
    expect(r.cabeceras["upload-offset"]).toBe(String(tus.parches[0]!.cuerpo.length));
    expect(JSON.parse(Buffer.from(r.cuerpo).toString("utf8"))).toEqual({ numTicket: "202610000123" });
    expect(r.urlSubida.startsWith(tus.origen)).toBe(true);
  });

  it("acepta una Location relativa del mismo host y manda el PATCH a ella", async () => {
    tus.programar({ creacion: [{ estado: 201, cabeceras: { location: `${RUTA_UPLOAD_TUS}/rel-1` } }], parche: [{ estado: 204 }] });
    const r = await subir();
    expect(tus.parches[0]!.ruta).toBe(`${RUTA_UPLOAD_TUS}/rel-1`);
    expect(r.estado).toBe(204);
  });

  it("no hay segunda subida ni reintento aunque el PATCH tarde: exactamente 2 peticiones", async () => {
    await subir();
    expect(tus.peticiones).toHaveLength(2);
  });
});

describe("subirTus · Location hostil (la subida no sale del host de SUNAT)", () => {
  const hostiles: Array<[string, () => string | undefined]> = [
    ["de otro host/puerto", () => `${ajeno.origen}${RUTA_UPLOAD_TUS}/x`],
    ["con otro esquema", () => `${tus.origen.replace("http:", "https:")}${RUTA_UPLOAD_TUS}/x`],
    ["protocol-relative a otro host", () => `//${new URL(ajeno.origen).host}${RUTA_UPLOAD_TUS}/x`],
    ["con userinfo que disfraza el host", () => `http://${new URL(tus.origen).host}@${new URL(ajeno.origen).host}/x`],
    ["con esquema ftp", () => "ftp://127.0.0.1/x"],
    ["con esquema javascript", () => "javascript:alert(1)"],
    ["que no es una URL", () => "http://"],
    ["vacía", () => ""],
    ["ausente", () => undefined],
  ];

  it.each(hostiles)("Location %s → ErrorEnvioIncierto, sin PATCH y sin tocar otro host", async (_caso, ubicacion) => {
    const loc = ubicacion();
    tus.programar({ creacion: [{ estado: 201, cabeceras: loc === undefined ? {} : { location: loc } }] });
    await esperarIncierto(subir());
    expect(tus.parches).toHaveLength(0);
    expect(ajeno.peticiones).toHaveLength(0);
    expect(tus.creaciones).toHaveLength(1);
  });

  it("una redirección 307 en la creación no se sigue: ErrorEnvioIncierto y el otro host no recibe nada", async () => {
    tus.programar({ creacion: [{ estado: 307, cabeceras: { location: `${ajeno.origen}${RUTA_UPLOAD_TUS}` } }] });
    await esperarIncierto(subir());
    expect(ajeno.peticiones).toHaveLength(0);
    expect(tus.creaciones).toHaveLength(1);
    expect(tus.parches).toHaveLength(0);
  });

  it("una redirección 302 en el PATCH no se sigue ni reenvía el ZIP", async () => {
    tus.programar({ parche: [{ estado: 302, cabeceras: { location: `${ajeno.origen}/robo` } }] });
    await esperarIncierto(subir());
    expect(ajeno.peticiones).toHaveLength(0);
    expect(tus.parches).toHaveLength(1);
  });
});

describe("subirTus · cortes y 5xx después de salir la primera petición → ErrorEnvioIncierto, sin reintento (R-3, CA-5)", () => {
  it("corte de red en la creación", async () => {
    tus.programar({ creacion: [{ cortar: true }] });
    await esperarIncierto(subir());
    expect(tus.creaciones).toHaveLength(1);
    expect(tus.parches).toHaveLength(0);
  });

  it("corte de red tras crear la subida, antes de responder al PATCH (el ZIP pudo llegar)", async () => {
    tus.programar({ parche: [{ cortar: true }] });
    await esperarIncierto(subir());
    expect(tus.creaciones).toHaveLength(1);
    expect(tus.parches).toHaveLength(1);
    expect(tus.peticiones).toHaveLength(2);
  });

  it("corte A MITAD del PATCH", async () => {
    tus.programar({ parche: [{ cortarTrasBytes: 1000 }] });
    await esperarIncierto(subir(zipOficial({}, bytesDeterministas(3_000_000)), { timeoutMs: 10_000 }));
    expect(tus.parches).toHaveLength(1);
    expect(tus.peticiones).toHaveLength(2);
  });

  it("timeout en la creación", async () => {
    tus.programar({ creacion: [{ colgar: true }] });
    await esperarIncierto(subir(zipOficial(), { timeoutMs: 150 }));
    expect(tus.creaciones).toHaveLength(1);
    expect(tus.parches).toHaveLength(0);
  });

  it("timeout en el PATCH", async () => {
    tus.programar({ parche: [{ colgar: true }] });
    await esperarIncierto(subir(zipOficial(), { timeoutMs: 150 }));
    expect(tus.parches).toHaveLength(1);
    expect(tus.peticiones).toHaveLength(2);
  });

  it.each([500, 502, 503, 504, 429])("%i en la creación", async (estado) => {
    tus.programar({ creacion: [{ estado }] });
    await esperarIncierto(subir());
    expect(tus.creaciones).toHaveLength(1);
    expect(tus.parches).toHaveLength(0);
  });

  it.each([500, 502, 503, 504, 429])("%i en el PATCH", async (estado) => {
    tus.programar({ parche: [{ estado }] });
    await esperarIncierto(subir());
    expect(tus.creaciones).toHaveLength(1);
    expect(tus.parches).toHaveLength(1);
  });

  it("el error no arrastra el token ni la causa original", async () => {
    tus.programar({ parche: [{ cortar: true }] });
    const e = await esperarIncierto(subir());
    expect((e as { cause?: unknown }).cause).toBeUndefined();
  });
});

describe("subirTus · rechazos definitivos de SUNAT (CA-7, R-8)", () => {
  it("401 en la creación → TokenRechazadoError (008 renueva el token una vez); no hay PATCH", async () => {
    tus.programar({ creacion: [{ estado: 401, json: { error: "invalid_token" } }] });
    const e = await capturar(subir());
    expect(e).toBeInstanceOf(TokenRechazadoError);
    sinSecretos(e);
    expect(tus.creaciones).toHaveLength(1);
    expect(tus.parches).toHaveLength(0);
  });

  it.each([
    ["creación", "creacion"],
    ["PATCH", "parche"],
  ] as const)("403 en la %s → ErrorCredencial", async (_f, fase) => {
    tus.programar({ [fase]: [{ estado: 403 }] });
    const e = await capturar(subir());
    expect(e).toBeInstanceOf(ErrorCredencial);
    sinSecretos(e);
    expect(tus.peticiones.length).toBeLessThanOrEqual(2);
  });

  it.each([
    ["creación", "creacion"],
    ["PATCH", "parche"],
  ] as const)("422 en la %s → ErrorEnvioRechazado con la lista cod + mensaje (no es incierto)", async (_f, fase) => {
    tus.programar({
      [fase]: [{ estado: 422, json: { errors: [{ cod: "1024", msg: "Archivo previamente enviado" }, { cod: "1044", msg: "Nombre invalido" }] } }],
    });
    const e = await capturar(subir());
    expect(e).toBeInstanceOf(claseEscritura("ErrorEnvioRechazado"));
    expect(e).not.toBeInstanceOf(claseEscritura("ErrorEnvioIncierto"));
    expect((e as { errores: unknown }).errores).toEqual([
      { cod: "1024", mensaje: "Archivo previamente enviado" },
      { cod: "1044", mensaje: "Nombre invalido" },
    ]);
    sinSecretos(e);
  });

  it("422 con el texto hostil: sin caracteres de control, ≤ 500 caracteres por mensaje, máx. 200 errores, sin el token", async () => {
    const errors = Array.from({ length: 250 }, (_v, i) => ({ cod: String(1000 + i), msg: `m${i}` }));
    errors[0] = { cod: "1024", msg: `linea1\nlinea2\u0000\t${"x".repeat(900)}` };
    errors[1] = { cod: "1025", msg: `eco del token ${TOKEN} fin` };
    tus.programar({ creacion: [{ estado: 422, json: { errors, debug: "CUERPO-CRUDO-NO-GUARDAR" } }] });
    const e = (await capturar(subir())) as { errores: Array<{ cod: string; mensaje: string }> };
    expect(e.errores).toHaveLength(200);
    for (const x of e.errores) {
      expect(x.mensaje.length).toBeLessThanOrEqual(500);
      expect(x.mensaje).not.toMatch(TEXTO_DE_CONTROL);
    }
    expect(JSON.stringify(e)).not.toContain("CUERPO-CRUDO-NO-GUARDAR");
    expect(JSON.stringify(e)).not.toContain(TOKEN);
    sinSecretos(e);
  });

  it("422 con cuerpo ilegible → ErrorEnvioRechazado con lista vacía (sigue siendo un rechazo)", async () => {
    tus.programar({ creacion: [{ estado: 422, texto: "<html>no es json</html>" }] });
    const e = await capturar(subir());
    expect(e).toBeInstanceOf(claseEscritura("ErrorEnvioRechazado"));
    expect((e as { errores: unknown }).errores).toEqual([]);
  });
});

describe("subirTus · secretos (CA-11)", () => {
  it("el token solo viaja en `Authorization` al host de SUNAT; nunca en la URL, los metadatos ni el cuerpo", async () => {
    await subir();
    for (const p of tus.peticiones) {
      expect(p.ruta).not.toContain(TOKEN);
      expect(p.cuerpo.toString("latin1")).not.toContain(TOKEN);
      for (const [k, v] of Object.entries(p.cabeceras)) if (k !== "authorization") expect(v).not.toContain(TOKEN);
    }
    expect(ajeno.peticiones).toHaveLength(0);
  });
});

describe("consultarSubidaTus (HEAD, solo para «Verificar»)", () => {
  it("HEAD a la URL de la subida con Tus-Resumable y Bearer; devuelve offset y longitud", async () => {
    const r = await subir();
    const h = await consultarSubidaTus({ urlSubida: r.urlSubida, token: TOKEN, timeoutMs: 5_000 });
    expect(h).toEqual({ offset: tus.parches[0]!.cuerpo.length, longitud: tus.parches[0]!.cuerpo.length });
    expect(tus.heads).toHaveLength(1);
    expect(tus.heads[0]!.cabeceras["tus-resumable"]).toBe("1.0.0");
    expect(tus.heads[0]!.cabeceras["authorization"]).toBe(`Bearer ${TOKEN}`);
    expect(tus.heads[0]!.ruta).toBe(new URL(r.urlSubida).pathname);
  });

  it.each(["abc", "-1", "", "1.5", "99999999999999999999999"])("Upload-Offset %j → ErrorPortalSire respuesta_inesperada", async (valor) => {
    tus.programar({ head: [{ estado: 200, cabeceras: { "upload-offset": valor } }] });
    const e = await capturar(consultarSubidaTus({ urlSubida: tus.urlSubida("x"), token: TOKEN, timeoutMs: 5_000 }));
    expect(e).toBeInstanceOf(ErrorPortalSire);
    expect((e as ErrorPortalSire).detalle).toBe("respuesta_inesperada");
  });

  it("5xx → ErrorTransitorioSire (es lectura: se puede reintentar)", async () => {
    tus.programar({ head: [{ estado: 503 }] });
    const e = await capturar(consultarSubidaTus({ urlSubida: tus.urlSubida("x"), token: TOKEN, timeoutMs: 5_000 }));
    expect(e).toBeInstanceOf(ErrorTransitorioSire);
    sinSecretos(e);
  });
});
