import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ErrorCredencial,
  ErrorDatos,
  ErrorDatosSire,
  ErrorPortalSire,
  ErrorTransitorio,
  ErrorTransitorioSire,
  TokenRechazadoError,
} from "../errores.js";
import type { LibroSire } from "../puertos.js";
import {
  CANARIOS,
  RUTAS,
  archivo,
  capturar,
  cuerpoTicket,
  registroTicket,
  sinSecretos,
} from "./pruebas/ayudas-http.js";
import {
  PERIODO,
  RUC,
  RUC_OTRO,
  TEXTO_DE_CONTROL,
  TOKEN,
  bytesDeterministas,
  claseEscritura,
  leerMetadatosTus,
  metadatosEsperados,
  nombreZipOficial,
  sha256,
  solicitudReemplazo,
  zipOficial,
} from "./pruebas/ayudas-escritura.js";
import { iniciarServidorSireFalso, type ServidorSireFalso } from "./pruebas/servidor-sire-falso.js";
import { RUTA_UPLOAD_TUS, iniciarServidorTusFalso, type ServidorTusFalso } from "./pruebas/servidor-tus-falso.js";
import { HttpSireEscritura } from "./sire-escritura.http.js";

// Contrato (plan 032 «Contratos» y «Decisiones»; spec 032 R-1, R-3, R-6, R-8, CA-4 a CA-7, CA-9, CA-11):
//  - `new HttpSireEscritura({ urlsDePrueba?, fetch?, ahora?, dormir?, timeoutSubidaMs? })` implementa `SireEscritura`
//    (`OpcionesHttpSire` de 041 + `timeoutSubidaMs`). `urlsDePrueba.sire` reemplaza solo el ORIGEN; el adaptador añade las
//    rutas. Nunca habla con el host de seguridad (el token llega ya hecho). No reintenta nada por su cuenta (R-3).
//  - `reemplazarPropuesta`: UN POST de creación TUS a `…/rvierce/receptorpropuesta/web/propuesta/upload` + UN PATCH (ver `tus.spec.ts`).
//    Metadatos (P-2, orden del manual): filename, filetype=application/zip, numRuc, perTributario, codOrigenEnvio=2,
//    codProceso (61 compras, 3 ventas), codTipoCorrelativo=01, nomArchivoImportacion, codLibro (080000 compras, 140000 ventas).
//    `filename` y `nomArchivoImportacion` = `nombreArchivo` (el `…2.zip` oficial de la 043). El ticket sale del cuerpo JSON
//    `{numTicket}` de la respuesta del PATCH o, si no, de la cabecera `numTicket` (P-4: se confirma en el piloto). Sin ticket legible
//    (`^[A-Za-z0-9_-]{1,64}$`) → `ErrorEnvioIncierto` (el ZIP ya salió).
//  - Antes de enviar nada se valida la solicitud: RUC de 11 dígitos, periodo AAAAMM, libro, `zip` no vacío y un `nombreArchivo`
//    oficial `LE{ruc}{periodo}00{080400|140400}02{O}{I}{M}2.zip` que coincida con el RUC, el periodo y el libro → si no,
//    `ErrorDatos` SIN ninguna petición.
//  - Errores de la subida (R-3, R-8, CA-5, CA-7): corte/timeout/3xx/5xx tras salir la primera petición → `ErrorEnvioIncierto`;
//    401 → `TokenRechazadoError`; 403 → `ErrorCredencial`; 422 → `ErrorEnvioRechazado` con `errores: {cod, mensaje}[]` (≤ 200,
//    mensaje ≤ 500, sin caracteres de control, sin el token ni el cuerpo crudo).
//  - `consultarTicket`: GET `consultaestadotickets` (perIni=perFin=periodo, page=1, perPage=20, numTicket) con Bearer.
//    01/02/05 → en_proceso{codigo}; 03 → con_errores{reportes: {nombre, codTipo}[]}; 04/06 → sin_errores; otro → desconocido.
//  - `buscarTicketPorArchivo`: misma ruta sin `numTicket`; el registro cuyo `nomArchivoImportacion` es IGUAL (exacto) → `{numTicket}`; si no, `null`.
//    D-8: `excluirTickets?` descarta tickets ya conocidos; revisa TODAS las páginas; 0 coincidencias → `null`, 1 → `{numTicket}`, ≥ 2 → `ErrorPortalSire("respuesta_inesperada")`.
//  - `descargarReporte`: GET `archivoreporte` (mismas reglas y topes de 041: nombre plano, ≤ 32 MiB) → los bytes del ZIP tal cual.
//  - `aceptarPropuesta` / `registrarPreliminar`: POST con Bearer a la ruta del libro (`/rce/` compras, `/rvie/` ventas) → `{numTicket}` del
//    cuerpo. `registrarPreliminar` con la respuesta «debe completar no domiciliados» → `{ requiereNoDomiciliados: true }` (CA-9).
const COMPRAS = { ruc: RUC, periodo: PERIODO, libro: "compras" } as const;
const VENTAS = { ruc: RUC, periodo: PERIODO, libro: "ventas" } as const;
const T = "202610000001";
/** SUPUESTO (a confirmar con el manual en el piloto): cómo responde SUNAT cuando falta completar «no domiciliados». */
const COD_NO_DOMICILIADOS = "1136";
const MSG_NO_DOMICILIADOS = "Debe completar la informacion de no domiciliados antes de registrar el preliminar";

function cliente(sire: string, seguridad: string, extra: { timeoutSubidaMs?: number } = {}) {
  return new HttpSireEscritura({ urlsDePrueba: { seguridad, sire }, ...extra });
}

// ── Subida TUS ─────────────────────────────────────────────────────────────────────────────────────────────
describe("HttpSireEscritura.reemplazarPropuesta (TUS)", () => {
  let tus: ServidorTusFalso;
  let seguridad: ServidorSireFalso;
  let ajeno: ServidorSireFalso;
  beforeEach(async () => {
    [tus, seguridad, ajeno] = await Promise.all([iniciarServidorTusFalso(), iniciarServidorSireFalso(), iniciarServidorSireFalso()]);
    for (const m of ["GET", "POST", "PATCH"]) ajeno.guionar(m, /.*/, { texto: "no debía llegar" });
  });
  afterEach(async () => {
    await Promise.all([tus.cerrar(), seguridad.cerrar(), ajeno.cerrar()]);
  });
  const enviar = (s = solicitudReemplazo(), opciones: { timeoutSubidaMs?: number } = {}) =>
    cliente(tus.origen, seguridad.origen, opciones).reemplazarPropuesta(TOKEN, s);

  it("CA-4 compras: POST con Tus-Resumable 1.0.0, Upload-Length y los 9 metadatos en base64, en orden y con los valores de P-2", async () => {
    const s = solicitudReemplazo();
    await enviar(s);
    const c = tus.creaciones[0]!;
    expect(c.metodo).toBe("POST");
    expect(c.ruta).toBe(RUTA_UPLOAD_TUS);
    expect(c.cabeceras["tus-resumable"]).toBe("1.0.0");
    expect(c.cabeceras["upload-length"]).toBe(String(s.zip.length));
    expect(c.cabeceras["authorization"]).toBe(`Bearer ${TOKEN.token}`);
    const pares = leerMetadatosTus(c.cabeceras["upload-metadata"]!);
    expect(pares).toHaveLength(9);
    expect(pares).toEqual(metadatosEsperados(s));
    expect(pares.map(([k]) => k)).toEqual([
      "filename",
      "filetype",
      "numRuc",
      "perTributario",
      "codOrigenEnvio",
      "codProceso",
      "codTipoCorrelativo",
      "nomArchivoImportacion",
      "codLibro",
    ]);
  });

  it("CA-4 compras: filename y nomArchivoImportacion llevan el nombre OFICIAL (LE…080400…2.zip) y codLibro 080000", async () => {
    await enviar(solicitudReemplazo(COMPRAS));
    const m = new Map(tus.creaciones[0]!.metadatos.map((x) => [x.clave, x.valor]));
    expect(nombreZipOficial(COMPRAS)).toBe("LE2070000000220261000080400021112.zip");
    expect(m.get("filename")).toBe("LE2070000000220261000080400021112.zip");
    expect(m.get("nomArchivoImportacion")).toBe("LE2070000000220261000080400021112.zip");
    expect(m.get("codLibro")).toBe("080000");
    expect(m.get("codProceso")).toBe("61");
    expect(m.get("codOrigenEnvio")).toBe("2");
  });

  it("CA-4 ventas: nombre con 140400, codProceso 3 y codLibro 140000", async () => {
    await enviar(solicitudReemplazo(VENTAS));
    const m = new Map(tus.creaciones[0]!.metadatos.map((x) => [x.clave, x.valor]));
    expect(m.get("filename")).toBe("LE2070000000220261000140400021112.zip");
    expect(m.get("nomArchivoImportacion")).toBe("LE2070000000220261000140400021112.zip");
    expect(m.get("codProceso")).toBe("3");
    expect(m.get("codLibro")).toBe("140000");
    expect(m.get("codTipoCorrelativo")).toBe("01");
    expect(m.get("filetype")).toBe("application/zip");
    expect(m.get("numRuc")).toBe(RUC);
    expect(m.get("perTributario")).toBe(PERIODO);
  });

  it("CA-4: el PATCH lleva Upload-Offset 0, offset+octet-stream y el cuerpo es byte a byte el ZIP guardado (SHA-256 igual)", async () => {
    const s = solicitudReemplazo({ zip: zipOficial({}, bytesDeterministas(150_000, 7)) });
    await enviar(s);
    expect(tus.peticiones.map((p) => p.metodo)).toEqual(["POST", "PATCH"]);
    const p = tus.parches[0]!;
    expect(p.cabeceras["upload-offset"]).toBe("0");
    expect(p.cabeceras["content-type"]).toBe("application/offset+octet-stream");
    expect(p.cabeceras["tus-resumable"]).toBe("1.0.0");
    expect(Buffer.compare(p.cuerpo, Buffer.from(s.zip))).toBe(0);
    expect(sha256(p.cuerpo)).toBe(sha256(s.zip));
  });

  it("CA-4: el ticket se toma del cuerpo JSON de la respuesta", async () => {
    tus.programar({ ticket: "202610000321" });
    expect(await enviar()).toEqual({ numTicket: "202610000321" });
  });

  it("P-4: el ticket también se acepta si viene en la cabecera `numTicket` y el cuerpo está vacío", async () => {
    tus.programar({ parche: [{ estado: 204, cabeceras: { numTicket: "202610000555" } }] });
    expect(await enviar()).toEqual({ numTicket: "202610000555" });
  });

  it("periodo sin operaciones (043 R-3): nombre con I=0 y un ZIP que NO pesa 0 bytes se sube con Upload-Length > 0", async () => {
    const s = solicitudReemplazo({ conOperaciones: false, zip: zipOficial({ conOperaciones: false }, new Uint8Array(0)) });
    expect(s.nombreArchivo).toBe("LE2070000000220261000080400021012.zip");
    await enviar(s);
    expect(s.zip.length).toBeGreaterThan(0);
    expect(tus.creaciones[0]!.cabeceras["upload-length"]).toBe(String(s.zip.length));
    expect(tus.creaciones[0]!.metadatos.find((m) => m.clave === "nomArchivoImportacion")!.valor).toBe(s.nombreArchivo);
    expect(Buffer.compare(tus.parches[0]!.cuerpo, Buffer.from(s.zip))).toBe(0);
  });

  it("nunca habla con el host de seguridad ni con otro host", async () => {
    await enviar();
    expect(seguridad.peticiones).toHaveLength(0);
    expect(ajeno.peticiones).toHaveLength(0);
  });

  it("el token solo viaja en `Authorization`: ni en la ruta, ni en metadatos, ni en el cuerpo", async () => {
    await enviar();
    for (const p of tus.peticiones) {
      expect(p.ruta).not.toContain(TOKEN.token);
      expect(p.cuerpo.toString("latin1")).not.toContain(TOKEN.token);
      expect(p.cabeceras["upload-metadata"] ?? "").not.toContain(TOKEN.token);
    }
  });

  // ── Validación previa: no sale ninguna petición (no es «incierto»: nada llegó a SUNAT) ──
  const invalidas: Array<[string, Partial<ReturnType<typeof solicitudReemplazo>>]> = [
    ["RUC de 10 dígitos", { ruc: "2070000000" }],
    ["RUC con letras", { ruc: "2070000000X" }],
    ["periodo con mes 13", { periodo: "202613" }],
    ["periodo de 5 dígitos", { periodo: "20261" }],
    ["libro desconocido", { libro: "otro" as LibroSire }],
    ["nombre que no es el oficial", { nombreArchivo: "propuesta.zip" }],
    ["nombre oficial de OTRO RUC", { nombreArchivo: nombreZipOficial({ ruc: RUC_OTRO }) }],
    ["nombre oficial de OTRO periodo", { nombreArchivo: nombreZipOficial({ periodo: "202609" }) }],
    ["nombre oficial del OTRO libro", { nombreArchivo: nombreZipOficial({ libro: "ventas" }) }],
    ["nombre con extensión .TXT", { nombreArchivo: "LE2070000000220261000080400021112.TXT" }],
    ["nombre con ruta", { nombreArchivo: `../${nombreZipOficial()}` }],
    ["nombre con salto de línea", { nombreArchivo: `${nombreZipOficial()}\nX-Inyeccion: 1` }],
    ["ZIP vacío", { zip: new Uint8Array(0) }],
  ];
  it.each(invalidas)("solicitud con %s → ErrorDatos y NO sale ninguna petición", async (_caso, cambio) => {
    const e = await capturar(enviar({ ...solicitudReemplazo(), ...cambio }));
    expect(e).toBeInstanceOf(ErrorDatos);
    expect(e).not.toBeInstanceOf(claseEscritura("ErrorEnvioIncierto"));
    expect(tus.peticiones).toHaveLength(0);
  });

  // ── Fallos: CA-5, CA-7, R-3, R-8 ──
  it("CA-5: corte de red tras crear la subida → ErrorEnvioIncierto, sin reintento (1 POST y 1 PATCH)", async () => {
    tus.programar({ parche: [{ cortar: true }] });
    const e = await capturar(enviar());
    expect(e).toBeInstanceOf(claseEscritura("ErrorEnvioIncierto"));
    expect(e).toBeInstanceOf(ErrorTransitorio);
    sinSecretos(e);
    expect(tus.creaciones).toHaveLength(1);
    expect(tus.parches).toHaveLength(1);
  });

  it("CA-5: corte en la creación → ErrorEnvioIncierto, 1 sola petición", async () => {
    tus.programar({ creacion: [{ cortar: true }] });
    expect(await capturar(enviar())).toBeInstanceOf(claseEscritura("ErrorEnvioIncierto"));
    expect(tus.peticiones).toHaveLength(1);
  });

  it("CA-5: timeout en el PATCH → ErrorEnvioIncierto (timeout propio del adaptador, sin dormir de verdad)", async () => {
    tus.programar({ parche: [{ colgar: true }] });
    const e = await capturar(enviar(solicitudReemplazo(), { timeoutSubidaMs: 150 }));
    expect(e).toBeInstanceOf(claseEscritura("ErrorEnvioIncierto"));
    expect(tus.parches).toHaveLength(1);
  });

  it.each([500, 503])("R-3: %i en el PATCH → ErrorEnvioIncierto (no se reintenta)", async (estado) => {
    tus.programar({ parche: [{ estado }] });
    expect(await capturar(enviar())).toBeInstanceOf(claseEscritura("ErrorEnvioIncierto"));
    expect(tus.peticiones).toHaveLength(2);
  });

  it.each([500, 503])("R-3: %i en la creación → ErrorEnvioIncierto (no se reintenta)", async (estado) => {
    tus.programar({ creacion: [{ estado }] });
    expect(await capturar(enviar())).toBeInstanceOf(claseEscritura("ErrorEnvioIncierto"));
    expect(tus.peticiones).toHaveLength(1);
  });

  it.each([
    ["sin cuerpo ni cabecera", { estado: 200 }],
    ["con un JSON sin numTicket", { estado: 200, json: { ok: true } }],
    ["con cuerpo que no es JSON", { estado: 200, texto: "<html>hola</html>" }],
    ["con un numTicket con caracteres peligrosos", { estado: 200, json: { numTicket: "../../x?y=1" } }],
    ["con un numTicket vacío", { estado: 200, json: { numTicket: "" } }],
    ["con un numTicket de 65 caracteres", { estado: 200, json: { numTicket: "A".repeat(65) } }],
    // T23 (D-36): un `numTicket` entero seguro ahora se acepta (escritura-t23.spec.ts); uno no entero sigue sin ticket.
    ["con un numTicket que no es texto ni entero", { estado: 200, json: { numTicket: 12.5 } }],
  ])("el ZIP salió pero la respuesta %s → ErrorEnvioIncierto (no hay ticket que seguir)", async (_caso, respuesta) => {
    tus.programar({ parche: [respuesta] });
    const e = await capturar(enviar());
    expect(e).toBeInstanceOf(claseEscritura("ErrorEnvioIncierto"));
    sinSecretos(e);
    expect(tus.peticiones).toHaveLength(2);
  });

  it("Location de otro host → ErrorEnvioIncierto, sin PATCH y el otro host no recibe ni el token ni el ZIP", async () => {
    tus.programar({ creacion: [{ estado: 201, cabeceras: { location: `${ajeno.origen}${RUTA_UPLOAD_TUS}/x` } }] });
    const e = await capturar(enviar());
    expect(e).toBeInstanceOf(claseEscritura("ErrorEnvioIncierto"));
    sinSecretos(e);
    expect(tus.parches).toHaveLength(0);
    expect(ajeno.peticiones).toHaveLength(0);
  });

  it("CA-7: 401 en la creación → TokenRechazadoError (008 renueva una vez); no hay PATCH", async () => {
    tus.programar({ creacion: [{ estado: 401 }] });
    const e = await capturar(enviar());
    expect(e).toBeInstanceOf(TokenRechazadoError);
    sinSecretos(e);
    expect(tus.parches).toHaveLength(0);
  });

  it("CA-7: 403 → ErrorCredencial", async () => {
    tus.programar({ creacion: [{ estado: 403 }] });
    const e = await capturar(enviar());
    expect(e).toBeInstanceOf(ErrorCredencial);
    sinSecretos(e);
  });

  it("CA-7 / R-8: 422 1024 «previamente enviado» → ErrorEnvioRechazado con cod y mensaje (no es incierto, no es transitorio)", async () => {
    tus.programar({ parche: [{ estado: 422, json: { errors: [{ cod: "1024", msg: "El archivo fue previamente enviado" }] } }] });
    const e = await capturar(enviar());
    expect(e).toBeInstanceOf(claseEscritura("ErrorEnvioRechazado"));
    expect(e).not.toBeInstanceOf(claseEscritura("ErrorEnvioIncierto"));
    expect(e).not.toBeInstanceOf(ErrorTransitorio);
    expect((e as { errores: unknown }).errores).toEqual([{ cod: "1024", mensaje: "El archivo fue previamente enviado" }]);
    sinSecretos(e);
  });

  it("CA-7: 422 1044 «nombre» con el error en el cuerpo plano `{cod, msg}` → una lista de un elemento", async () => {
    tus.programar({ creacion: [{ estado: 422, json: { cod: "1044", msg: "Nombre de archivo no valido" } }] });
    const e = await capturar(enviar());
    expect((e as { errores: unknown }).errores).toEqual([{ cod: "1044", mensaje: "Nombre de archivo no valido" }]);
  });

  it("R-8: 422 hostil → máx. 200 errores, ≤ 500 caracteres, sin caracteres de control; ni cabeceras, ni token ni cuerpo crudo", async () => {
    const errors = Array.from({ length: 300 }, (_v, i) => ({ cod: String(2000 + i), msg: `error ${i}` }));
    errors[0] = { cod: "1024", msg: `a\r\nb\u0000c\u001b[31m${"y".repeat(2000)}` };
    errors[1] = { cod: "1025", msg: `Bearer ${TOKEN.token}` };
    tus.programar({ creacion: [{ estado: 422, json: { errors, traza: "TRAZA-INTERNA-SUNAT" }, cabeceras: { "x-secreto": "CABECERA-SECRETA" } }] });
    const e = (await capturar(enviar())) as { errores: Array<{ cod: string; mensaje: string }> };
    expect(e.errores.length).toBe(200);
    expect(e.errores[0]!.cod).toBe("1024");
    for (const x of e.errores) {
      expect(x.mensaje.length).toBeLessThanOrEqual(500);
      expect(x.mensaje).not.toMatch(TEXTO_DE_CONTROL);
    }
    const volcado = JSON.stringify(e);
    for (const prohibido of ["TRAZA-INTERNA-SUNAT", "CABECERA-SECRETA", TOKEN.token, CANARIOS.clientSecret, CANARIOS.claveSol]) {
      expect(volcado).not.toContain(prohibido);
    }
    sinSecretos(e);
  });

  it("un 502 en el PATCH no provoca un segundo intento aunque el siguiente habría respondido bien: una sola creación", async () => {
    tus.programar({ parche: [{ estado: 502 }, { estado: 200, json: { numTicket: T } }] });
    await capturar(enviar());
    expect(tus.creaciones).toHaveLength(1);
    expect(tus.parches).toHaveLength(1);
  });
});

// ── Resto del puerto: contra el servidor SIRE falso (GET/POST con JSON) ───────────────────────────────────────
describe("HttpSireEscritura · seguimiento, verificación, reporte, aceptar y preliminar", () => {
  let sire: ServidorSireFalso;
  let seguridad: ServidorSireFalso;
  let ajeno: ServidorSireFalso;
  beforeEach(async () => {
    [sire, seguridad, ajeno] = await Promise.all([iniciarServidorSireFalso(), iniciarServidorSireFalso(), iniciarServidorSireFalso()]);
    for (const m of ["GET", "POST", "PATCH"]) ajeno.guionar(m, /.*/, { texto: "no debía llegar" });
  });
  afterEach(async () => {
    await Promise.all([sire.cerrar(), seguridad.cerrar(), ajeno.cerrar()]);
  });
  const c = () => cliente(sire.origen, seguridad.origen);
  const guionarTicket = (...registros: Record<string, unknown>[]) => sire.guionar("GET", RUTAS.ticket, { json: cuerpoTicket(registros) });

  describe("consultarTicket (R-6, CA-6)", () => {
    it("GET con Bearer y perIni=perFin=periodo, page=1, perPage=20, numTicket; no toca otros hosts", async () => {
      guionarTicket(registroTicket(T, "01"));
      await c().consultarTicket(TOKEN, { periodo: PERIODO, numTicket: T });
      const p = sire.peticionesDe("GET", RUTAS.ticket);
      expect(p).toHaveLength(1);
      expect(p[0]!.cabeceras["authorization"]).toBe(`Bearer ${TOKEN.token}`);
      expect(p[0]!.query).toMatchObject({ perIni: PERIODO, perFin: PERIODO, page: "1", perPage: "20", numTicket: T });
      expect(seguridad.peticiones).toHaveLength(0);
      expect(ajeno.peticiones).toHaveLength(0);
      expect(sire.sinGuion).toHaveLength(0);
    });

    it.each(["01", "02", "05"])("código %s → en_proceso con ese código", async (codigo) => {
      guionarTicket(registroTicket(T, codigo));
      expect(await c().consultarTicket(TOKEN, { periodo: PERIODO, numTicket: T })).toEqual({ estado: "en_proceso", codigo });
    });

    it("CA-6 · el mismo ticket avanza 01 → 02 → 04 en el servidor falso: en_proceso, en_proceso, sin_errores", async () => {
      sire.guionar(
        "GET",
        RUTAS.ticket,
        { json: cuerpoTicket([registroTicket(T, "01")]) },
        { json: cuerpoTicket([registroTicket(T, "02")]) },
        { json: cuerpoTicket([registroTicket(T, "04")]) },
      );
      const estados = [];
      for (let i = 0; i < 3; i += 1) estados.push(await c().consultarTicket(TOKEN, { periodo: PERIODO, numTicket: T }));
      expect(estados).toEqual([
        { estado: "en_proceso", codigo: "01" },
        { estado: "en_proceso", codigo: "02" },
        { estado: "sin_errores", codigo: "04" }, // T21b (D-32): con el código final
      ]);
      expect(new Set(sire.peticionesDe("GET", RUTAS.ticket).map((p) => p.query["numTicket"]))).toEqual(new Set([T]));
    });

    it.each(["04", "06"])("código %s → sin_errores", async (codigo) => {
      guionarTicket(registroTicket(T, codigo));
      expect(await c().consultarTicket(TOKEN, { periodo: PERIODO, numTicket: T })).toEqual({ estado: "sin_errores", codigo }); // T21b (D-32)
    });

    it("03 → con_errores con los reportes del ticket (nombre y tipo; acepta las dos grafías del tipo)", async () => {
      guionarTicket(
        registroTicket(T, "03", [
          archivo("errores-1.zip", "01"),
          { nomArchivoReporte: "errores-2.zip", codTipoArchivoReporte: "02" },
          { nomArchivoReporte: "errores-3.zip", codTipoAchivoReporte: null },
        ]),
      );
      expect(await c().consultarTicket(TOKEN, { periodo: PERIODO, numTicket: T })).toEqual({
        estado: "con_errores",
        reportes: [
          { nombre: "errores-1.zip", codTipo: "01" },
          { nombre: "errores-2.zip", codTipo: "02" },
          { nombre: "errores-3.zip", codTipo: null },
        ],
      });
    });

    it("03 sin archivos de reporte → con_errores con lista vacía (el estado final se conserva)", async () => {
      guionarTicket(registroTicket(T, "03", []));
      expect(await c().consultarTicket(TOKEN, { periodo: PERIODO, numTicket: T })).toEqual({ estado: "con_errores", reportes: [] });
    });

    it.each(["00", "07", "99", "XX", ""])("código desconocido %j → estado desconocido (no lanza)", async (codigo) => {
      guionarTicket(registroTicket(T, codigo));
      // T21b (D-32): con el código si es legible.
      expect(await c().consultarTicket(TOKEN, { periodo: PERIODO, numTicket: T })).toEqual(
        codigo === "" ? { estado: "desconocido" } : { estado: "desconocido", codigo },
      );
    });

    it("elige el registro por numTicket EXACTO, no el primero", async () => {
      guionarTicket(registroTicket("999", "04"), registroTicket(T, "02"), registroTicket("1000", "03"));
      expect(await c().consultarTicket(TOKEN, { periodo: PERIODO, numTicket: T })).toEqual({ estado: "en_proceso", codigo: "02" });
    });

    it("el ticket no aparece en la respuesta → ErrorDatosSire respuesta_ajena", async () => {
      guionarTicket(registroTicket("999", "04"));
      const e = await capturar(c().consultarTicket(TOKEN, { periodo: PERIODO, numTicket: T }));
      expect(e).toBeInstanceOf(ErrorDatosSire);
      expect((e as ErrorDatosSire).detalle).toBe("respuesta_ajena");
    });

    it("respuesta que no es la esperada → ErrorPortalSire respuesta_inesperada", async () => {
      sire.guionar("GET", RUTAS.ticket, { json: { otra: "cosa" } });
      const e = await capturar(c().consultarTicket(TOKEN, { periodo: PERIODO, numTicket: T }));
      expect(e).toBeInstanceOf(ErrorPortalSire);
      expect((e as ErrorPortalSire).detalle).toBe("respuesta_inesperada");
    });

    it("401 → TokenRechazadoError; 403 → ErrorCredencial; 5xx → ErrorTransitorioSire; sin secretos", async () => {
      sire.guionar("GET", RUTAS.ticket, { estado: 401 }, { estado: 403 }, { estado: 503 });
      const e1 = await capturar(c().consultarTicket(TOKEN, { periodo: PERIODO, numTicket: T }));
      const e2 = await capturar(c().consultarTicket(TOKEN, { periodo: PERIODO, numTicket: T }));
      const e3 = await capturar(c().consultarTicket(TOKEN, { periodo: PERIODO, numTicket: T }));
      expect(e1).toBeInstanceOf(TokenRechazadoError);
      expect(e2).toBeInstanceOf(ErrorCredencial);
      expect(e3).toBeInstanceOf(ErrorTransitorioSire);
      for (const e of [e1, e2, e3]) sinSecretos(e);
    });

    it.each([
      ["periodo con mes 13", { periodo: "202613", numTicket: T }],
      ["periodo vacío", { periodo: "", numTicket: T }],
      ["numTicket con caracteres peligrosos", { periodo: PERIODO, numTicket: "1&numTicket=2" }],
      ["numTicket vacío", { periodo: PERIODO, numTicket: "" }],
      ["numTicket de 65 caracteres", { periodo: PERIODO, numTicket: "A".repeat(65) }],
    ])("entrada inválida (%s) → ErrorDatos y sin petición", async (_caso, s) => {
      const e = await capturar(c().consultarTicket(TOKEN, s));
      expect(e).toBeInstanceOf(ErrorDatos);
      expect(sire.peticiones).toHaveLength(0);
    });

    it("no reintenta por su cuenta (una consulta = una petición)", async () => {
      sire.guionar("GET", RUTAS.ticket, { estado: 503 });
      await capturar(c().consultarTicket(TOKEN, { periodo: PERIODO, numTicket: T }));
      expect(sire.peticionesDe("GET", RUTAS.ticket)).toHaveLength(1);
    });
  });

  describe("buscarTicketPorArchivo (verificar un envío incierto, CA-5)", () => {
    const NOMBRE = nombreZipOficial();

    it("empareja por nomArchivoImportacion exacto y devuelve su ticket; consulta el periodo sin numTicket", async () => {
      guionarTicket(
        registroTicket("111", "04", [], { nomArchivoImportacion: nombreZipOficial({ libro: "ventas" }) }),
        registroTicket("222", "02", [], { nomArchivoImportacion: NOMBRE }),
        registroTicket("333", "04", [], { nomArchivoImportacion: "otro.zip" }),
      );
      expect(await c().buscarTicketPorArchivo(TOKEN, { periodo: PERIODO, nomArchivoImportacion: NOMBRE })).toEqual({ numTicket: "222" });
      const p = sire.peticionesDe("GET", RUTAS.ticket)[0]!;
      expect(p.query).toMatchObject({ perIni: PERIODO, perFin: PERIODO });
      expect(p.query["numTicket"]).toBeUndefined();
      expect(p.cabeceras["authorization"]).toBe(`Bearer ${TOKEN.token}`);
    });

    it("sin coincidencia → null (sigue incierto y se puede reenviar con nueva confirmación)", async () => {
      guionarTicket(registroTicket("111", "04", [], { nomArchivoImportacion: "otro.zip" }), registroTicket("112", "04"));
      expect(await c().buscarTicketPorArchivo(TOKEN, { periodo: PERIODO, nomArchivoImportacion: NOMBRE })).toBeNull();
    });

    it("lista vacía → null", async () => {
      guionarTicket();
      expect(await c().buscarTicketPorArchivo(TOKEN, { periodo: PERIODO, nomArchivoImportacion: NOMBRE })).toBeNull();
    });

    it.each([
      ["en otra capitalización", NOMBRE.toLowerCase()],
      ["con un prefijo", `X${NOMBRE}`],
      ["sin la extensión", NOMBRE.replace(".zip", "")],
      ["con un espacio al final", `${NOMBRE} `],
    ])("un nombre parecido (%s) NO cuenta como coincidencia", async (_caso, parecido) => {
      guionarTicket(registroTicket("111", "04", [], { nomArchivoImportacion: parecido }));
      expect(await c().buscarTicketPorArchivo(TOKEN, { periodo: PERIODO, nomArchivoImportacion: NOMBRE })).toBeNull();
    });

    it("401 → TokenRechazadoError; 5xx → ErrorTransitorioSire", async () => {
      sire.guionar("GET", RUTAS.ticket, { estado: 401 }, { estado: 500 });
      expect(await capturar(c().buscarTicketPorArchivo(TOKEN, { periodo: PERIODO, nomArchivoImportacion: NOMBRE }))).toBeInstanceOf(TokenRechazadoError);
      expect(await capturar(c().buscarTicketPorArchivo(TOKEN, { periodo: PERIODO, nomArchivoImportacion: NOMBRE }))).toBeInstanceOf(ErrorTransitorioSire);
    });

    it("periodo inválido → ErrorDatos y sin petición", async () => {
      const e = await capturar(c().buscarTicketPorArchivo(TOKEN, { periodo: "2026", nomArchivoImportacion: NOMBRE }));
      expect(e).toBeInstanceOf(ErrorDatos);
      expect(sire.peticiones).toHaveLength(0);
    });

    // ── D-8: el nombre oficial se repite entre envíos del mismo periodo y libro ──────────────────────────────
    describe("excluirTickets y coincidencias repetidas (D-8)", () => {
      type Buscar = (a: unknown, s: { periodo: string; nomArchivoImportacion: string; excluirTickets?: readonly string[] }) => Promise<unknown>;
      const buscar = (excluirTickets?: readonly string[]) =>
        (c().buscarTicketPorArchivo as unknown as Buscar).call(c(), TOKEN, {
          periodo: PERIODO,
          nomArchivoImportacion: NOMBRE,
          ...(excluirTickets === undefined ? {} : { excluirTickets }),
        });
      const mismo = (t: string) => registroTicket(t, "04", [], { nomArchivoImportacion: NOMBRE });

      it("descarta los tickets excluidos: queda uno solo → ese ticket", async () => {
        guionarTicket(mismo("111"), mismo("222"));
        expect(await buscar(["111"])).toEqual({ numTicket: "222" });
      });

      it("todos los coincidentes excluidos → null (el envío no llegó: sin coincidencia)", async () => {
        guionarTicket(mismo("111"), mismo("222"));
        expect(await buscar(["111", "222"])).toBeNull();
      });

      it("un excluido que no aparece en la lista no cambia nada", async () => {
        guionarTicket(mismo("222"));
        expect(await buscar(["999"])).toEqual({ numTicket: "222" });
        expect(await buscar([])).toEqual({ numTicket: "222" });
      });

      it("dos o más coincidencias sin excluir → ErrorPortalSire respuesta_inesperada (ambiguo: no afirma nada)", async () => {
        guionarTicket(mismo("111"), mismo("222"));
        const e = await capturar(buscar());
        expect(e).toBeInstanceOf(ErrorPortalSire);
        expect((e as ErrorPortalSire).detalle).toBe("respuesta_inesperada");
      });

      it("dos desconocidos tras excluir un tercero conocido → ErrorPortalSire respuesta_inesperada", async () => {
        guionarTicket(mismo("111"), mismo("222"), mismo("333"));
        const e = await capturar(buscar(["111"]));
        expect(e).toBeInstanceOf(ErrorPortalSire);
        expect((e as ErrorPortalSire).detalle).toBe("respuesta_inesperada");
      });

      it("revisa TODAS las páginas aunque ya encontró una coincidencia: la segunda en otra página → ambiguo", async () => {
        const relleno = (desde: number) => Array.from({ length: 20 }, (_, i) => registroTicket(String(desde + i), "04", [], { nomArchivoImportacion: "otro.zip" }));
        const pagina1 = [mismo("111"), ...relleno(1000).slice(0, 19)];
        const pagina2 = [mismo("222"), ...relleno(2000).slice(0, 4)];
        sire.guionar("GET", RUTAS.ticket, (p) => ({
          json: {
            paginacion: { page: Number(p.query["page"]), perPage: 20, totalRegistros: 25 },
            registros: p.query["page"] === "1" ? pagina1 : pagina2,
          },
        }));
        const e = await capturar(buscar());
        expect(e).toBeInstanceOf(ErrorPortalSire);
        expect((e as ErrorPortalSire).detalle).toBe("respuesta_inesperada");
        expect(sire.peticionesDe("GET", RUTAS.ticket).map((p) => p.query["page"])).toEqual(["1", "2"]);
      });

      it("una única coincidencia en la página 1 de 2 igual revisa la página 2 y la devuelve", async () => {
        const relleno = (desde: number, n: number) => Array.from({ length: n }, (_, i) => registroTicket(String(desde + i), "04", [], { nomArchivoImportacion: "otro.zip" }));
        sire.guionar("GET", RUTAS.ticket, (p) => ({
          json: {
            paginacion: { page: Number(p.query["page"]), perPage: 20, totalRegistros: 25 },
            registros: p.query["page"] === "1" ? [mismo("111"), ...relleno(1000, 19)] : relleno(2000, 5),
          },
        }));
        expect(await buscar()).toEqual({ numTicket: "111" });
        expect(sire.peticionesDe("GET", RUTAS.ticket).map((p) => p.query["page"])).toEqual(["1", "2"]);
      });

      it("la segunda coincidencia en la página 2 está excluida → devuelve la de la página 1", async () => {
        const relleno = (desde: number, n: number) => Array.from({ length: n }, (_, i) => registroTicket(String(desde + i), "04", [], { nomArchivoImportacion: "otro.zip" }));
        sire.guionar("GET", RUTAS.ticket, (p) => ({
          json: {
            paginacion: { page: Number(p.query["page"]), perPage: 20, totalRegistros: 25 },
            registros: p.query["page"] === "1" ? [mismo("111"), ...relleno(1000, 19)] : [mismo("222"), ...relleno(2000, 4)],
          },
        }));
        expect(await buscar(["222"])).toEqual({ numTicket: "111" });
      });

      it("excluirTickets no se manda a SUNAT (no aparece en la consulta)", async () => {
        guionarTicket(mismo("222"));
        await buscar(["111"]);
        const p = sire.peticionesDe("GET", RUTAS.ticket)[0]!;
        expect(JSON.stringify(p.query)).not.toContain("excluir");
        expect(p.query["numTicket"]).toBeUndefined();
      });
    });
  });

  describe("descargarReporte (P-8)", () => {
    const REPORTE = { nombre: "errores-1.zip", codTipo: "01" };
    const ZIP = zipOficial({}, bytesDeterministas(500, 3));

    it("descarga el ZIP del reporte y devuelve sus bytes tal cual", async () => {
      guionarTicket(registroTicket(T, "03", [archivo(REPORTE.nombre, REPORTE.codTipo)]));
      sire.guionar("GET", RUTAS.archivo, { bytes: ZIP, cabeceras: { "content-type": "application/zip" } });
      const r = await c().descargarReporte(TOKEN, { periodo: PERIODO, numTicket: T, reporte: REPORTE });
      expect(Buffer.compare(Buffer.from(r), Buffer.from(ZIP))).toBe(0);
      const p = sire.peticionesDe("GET", RUTAS.archivo);
      expect(p).toHaveLength(1);
      expect(p[0]!.query).toMatchObject({ nomArchivoReporte: REPORTE.nombre, numTicket: T });
      expect(p[0]!.cabeceras["authorization"]).toBe(`Bearer ${TOKEN.token}`);
      expect(ajeno.peticiones).toHaveLength(0);
    });

    it.each(["../x.zip", "a/b.zip", "a\\b.zip", "a\u0000b.zip", "a\nb.zip", "", ".."])("nombre de reporte hostil %j → ErrorPortalSire nombre_archivo y NO descarga", async (nombre) => {
      guionarTicket(registroTicket(T, "03", [archivo(nombre)]));
      sire.guionar("GET", RUTAS.archivo, { bytes: ZIP });
      const e = await capturar(c().descargarReporte(TOKEN, { periodo: PERIODO, numTicket: T, reporte: { nombre, codTipo: "01" } }));
      expect(e).toBeInstanceOf(ErrorPortalSire);
      expect((e as ErrorPortalSire).detalle).toBe("nombre_archivo");
      expect(sire.peticionesDe("GET", RUTAS.archivo)).toHaveLength(0);
    });

    it("más de 32 MiB → ErrorPortalSire respuesta_inesperada (mismo tope que 041)", async () => {
      guionarTicket(registroTicket(T, "03", [archivo(REPORTE.nombre)]));
      sire.guionar("GET", RUTAS.archivo, { repetirBytes: { byte: 1, total: 33 * 1_048_576 }, sinContentLength: true });
      const e = await capturar(c().descargarReporte(TOKEN, { periodo: PERIODO, numTicket: T, reporte: REPORTE }));
      expect(e).toBeInstanceOf(ErrorPortalSire);
      expect((e as ErrorPortalSire).detalle).toBe("respuesta_inesperada");
    });

    it("5xx → ErrorTransitorioSire; 401 → TokenRechazadoError; sin secretos", async () => {
      guionarTicket(registroTicket(T, "03", [archivo(REPORTE.nombre)]));
      sire.guionar("GET", RUTAS.archivo, { estado: 502 }, { estado: 401 });
      const e1 = await capturar(c().descargarReporte(TOKEN, { periodo: PERIODO, numTicket: T, reporte: REPORTE }));
      const e2 = await capturar(c().descargarReporte(TOKEN, { periodo: PERIODO, numTicket: T, reporte: REPORTE }));
      expect(e1).toBeInstanceOf(ErrorTransitorioSire);
      expect(e2).toBeInstanceOf(TokenRechazadoError);
      sinSecretos(e1);
      sinSecretos(e2);
    });
  });

  describe("aceptarPropuesta y registrarPreliminar (P-7, CA-9)", () => {
    const RUTA_ACEPTAR = (libro: LibroSire) => (libro === "compras" ? /\/rce\/.*acepta/i : /\/rvie\/.*acepta/i);
    const RUTA_PRELIMINAR = (libro: LibroSire) => (libro === "compras" ? /\/rce\/.*preliminar/i : /\/rvie\/.*preliminar/i);

    it.each(["compras", "ventas"] as const)("aceptarPropuesta %s: un POST con Bearer a la ruta del libro; devuelve el ticket del cuerpo", async (libro) => {
      sire.guionar("POST", RUTA_ACEPTAR(libro), { json: { numTicket: "777" } });
      expect(await c().aceptarPropuesta(TOKEN, { ruc: RUC, periodo: PERIODO, libro })).toEqual({ numTicket: "777" });
      const p = sire.peticionesDe("POST", RUTA_ACEPTAR(libro));
      expect(p).toHaveLength(1);
      expect(p[0]!.cabeceras["authorization"]).toBe(`Bearer ${TOKEN.token}`);
      expect(JSON.stringify([p[0]!.ruta, p[0]!.queryCruda, p[0]!.cuerpo])).toContain(PERIODO);
      expect(sire.sinGuion).toHaveLength(0);
      expect(ajeno.peticiones).toHaveLength(0);
    });

    it.each(["compras", "ventas"] as const)("registrarPreliminar %s: un POST con Bearer a la ruta del libro; devuelve el ticket", async (libro) => {
      sire.guionar("POST", RUTA_PRELIMINAR(libro), { json: { numTicket: "888" } });
      expect(await c().registrarPreliminar(TOKEN, { ruc: RUC, periodo: PERIODO, libro })).toEqual({ numTicket: "888" });
      const p = sire.peticionesDe("POST", RUTA_PRELIMINAR(libro));
      expect(p).toHaveLength(1);
      expect(p[0]!.cabeceras["authorization"]).toBe(`Bearer ${TOKEN.token}`);
      expect(sire.sinGuion).toHaveLength(0);
    });

    it("CA-9: registrar preliminar con «debe completar no domiciliados» → { requiereNoDomiciliados: true } (no es un error)", async () => {
      sire.guionar("POST", RUTA_PRELIMINAR("compras"), { estado: 422, json: { errors: [{ cod: COD_NO_DOMICILIADOS, msg: MSG_NO_DOMICILIADOS }] } });
      expect(await c().registrarPreliminar(TOKEN, { ruc: RUC, periodo: PERIODO, libro: "compras" })).toEqual({ requiereNoDomiciliados: true });
    });

    it("otro 422 al registrar el preliminar → ErrorEnvioRechazado con su lista", async () => {
      sire.guionar("POST", RUTA_PRELIMINAR("compras"), { estado: 422, json: { errors: [{ cod: "1062", msg: "Periodo no habilitado" }] } });
      const e = await capturar(c().registrarPreliminar(TOKEN, { ruc: RUC, periodo: PERIODO, libro: "compras" }));
      expect(e).toBeInstanceOf(claseEscritura("ErrorEnvioRechazado"));
      expect((e as { errores: unknown }).errores).toEqual([{ cod: "1062", mensaje: "Periodo no habilitado" }]);
    });

    it("422 al aceptar la propuesta → ErrorEnvioRechazado", async () => {
      sire.guionar("POST", RUTA_ACEPTAR("ventas"), { estado: 422, json: { errors: [{ cod: "1100", msg: "No hay propuesta que aceptar" }] } });
      const e = await capturar(c().aceptarPropuesta(TOKEN, { ruc: RUC, periodo: PERIODO, libro: "ventas" }));
      expect(e).toBeInstanceOf(claseEscritura("ErrorEnvioRechazado"));
    });

    it.each([
      ["aceptar", "401", 401, TokenRechazadoError],
      ["aceptar", "403", 403, ErrorCredencial],
      ["aceptar", "503", 503, ErrorTransitorio],
      ["preliminar", "401", 401, TokenRechazadoError],
      ["preliminar", "403", 403, ErrorCredencial],
      ["preliminar", "503", 503, ErrorTransitorio],
    ] as const)("%s con %s → clase correcta, sin secretos y sin reintento", async (operacion, _estado, estado, clase) => {
      sire.guionar("POST", /.*/, { estado });
      const solicitud = { ruc: RUC, periodo: PERIODO, libro: "compras" } as const;
      const e = await capturar(operacion === "aceptar" ? c().aceptarPropuesta(TOKEN, solicitud) : c().registrarPreliminar(TOKEN, solicitud));
      expect(e).toBeInstanceOf(clase);
      sinSecretos(e);
      expect(sire.peticiones).toHaveLength(1);
    });

    it.each([
      ["RUC corto", { ruc: "123", periodo: PERIODO, libro: "compras" }],
      ["periodo con mes 00", { ruc: RUC, periodo: "202600", libro: "compras" }],
      ["libro desconocido", { ruc: RUC, periodo: PERIODO, libro: "otro" }],
    ])("entrada inválida (%s) → ErrorDatos y sin petición", async (_caso, s) => {
      const solicitud = s as { ruc: string; periodo: string; libro: LibroSire };
      expect(await capturar(c().aceptarPropuesta(TOKEN, solicitud))).toBeInstanceOf(ErrorDatos);
      expect(await capturar(c().registrarPreliminar(TOKEN, solicitud))).toBeInstanceOf(ErrorDatos);
      expect(sire.peticiones).toHaveLength(0);
    });
  });

  it("CA-11: el token no aparece en ningún cuerpo ni ruta de lo que el adaptador envía", async () => {
    guionarTicket(registroTicket(T, "01"));
    sire.guionar("POST", /.*/, { json: { numTicket: "1" } });
    await c().consultarTicket(TOKEN, { periodo: PERIODO, numTicket: T });
    await c().aceptarPropuesta(TOKEN, COMPRAS);
    await c().registrarPreliminar(TOKEN, VENTAS);
    for (const p of sire.peticiones) {
      expect(p.ruta + p.queryCruda + p.cuerpo).not.toContain(TOKEN.token);
    }
  });
});
