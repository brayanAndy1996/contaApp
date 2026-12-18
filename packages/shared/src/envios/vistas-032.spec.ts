import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import * as shared from "../index.js";

// Spec 032 · T3 (rojo). DTO de respuesta del envío a SUNAT (spec 032 R-5, R-8; plan 032, Contratos: HTTP; CA-1, CA-6, CA-11, CA-12).
// Contrato fijado por estas pruebas (packages/shared/src/envios/vistas.ts, exportado por envios/index.ts y src/index.ts). Los montos nunca
// son `number` (reutilizan `resumenArchivoSchema` de 012b); ninguna vista lleva ruta del storage, token, clave SOL, cabeceras ni cuerpo de SUNAT.
//  - resumenEnvioSchema = {ruc (11 dígitos), razonSocial, periodo AAAAMM, libro compras|ventas, operacion, version (entero ≥ 1), nombreArchivo,
//    filas (entero ≥ 0), resumen: resumenArchivoSchema (cambios e impacto en IGV de 012b), sha256Abreviado (8–16 hex minúscula, nunca el SHA completo)}.
//    `nombreArchivo` es el oficial de la 043: LE{RUC}{AAAAMM}00{080400|140400}02{O}{I}{M}2.zip.
//  - prepararEnvioRespuestaSchema (200) = {confirmacionId: uuid, expiraEn: ISO-8601, resumen: resumenEnvioSchema}.
//  - confirmarEnvioRespuestaSchema (202, también de «verificar») = {envioId: uuid, jobId: uuid}.
//  - errorSunatEnvioSchema = {cod (1–20), mensaje (≤ 500, R-8), linea (entero ≥ 1 | null)}.
//  - envioVistaSchema (elemento de `GET …/envios`) = {id, libro, periodo, operacion, estado, numTicket|null, codEstadoSunat|null, nombreArchivo|null,
//    version|null, creadoPor: uuid, autor, creadoEn, actualizadoEn, proximaConsulta|null, sinCoincidenciaEn: ISO-8601|null (plan D-4: la
//    verificación de un `incierto` no halló coincidencia y se puede «Reenviar»)}.
//  - envioDetalleSchema (`GET …/envios/:envioId`) = envioVista + {errores: ≤ 200 errorSunatEnvio, erroresOmitidos: entero ≥ 0, hayReporte: boolean}.
// Los esquemas se piden por nombre: si el export no existe, la prueba falla con «no implementado», no al cargar el archivo.
interface Esquema {
  safeParse: (v: unknown) => { success: boolean; data?: unknown };
}
const mod = shared as Record<string, unknown>;
const esquema = (nombre: string): Esquema => {
  const s = mod[nombre] as Esquema | undefined;
  if (s === undefined) throw new Error(`no implementado: @contapp/shared no exporta ${nombre}`);
  return s;
};
const ok = (nombre: string, v: unknown) => esquema(nombre).safeParse(v).success;
/** Lo que devuelve el esquema: si rechazó (estricto) o descartó la clave (z.object), la clave no sale. */
const sale = (nombre: string, v: Json, clave: string): boolean => {
  const r = esquema(nombre).safeParse(v);
  return r.success && Object.prototype.hasOwnProperty.call(r.data as object, clave);
};

type Json = Record<string, unknown>;
const AHORA = "2026-12-08T14:30:00.000Z";
const USR = randomUUID();
// Nombres oficiales de la 043: LE{RUC}{AAAAMM}00{libro}02{O}{I}{M}2.zip (O=1, M=1; I=1 con filas, 0 sin operaciones).
const NOMBRE_RCE = "LE2012345678920261000080400021112.zip";
const NOMBRE_RVIE_VACIO = "LE2012345678920261000140400021012.zip";
const resumenArchivo = (): Json => ({
  modificadas: 2,
  excluidas: 0,
  agregadas: 1,
  impactoIgv: { DG: "-12.30", DGNG: null, DNG: null, total: "-12.30" },
  filasSinConvertir: [],
});
const resumen = (o: Json = {}): Json => ({
  ruc: "20123456789",
  razonSocial: "Estudio Sintetico SAC",
  periodo: "202610",
  libro: "compras",
  operacion: "reemplazar",
  version: 2,
  nombreArchivo: NOMBRE_RCE,
  filas: 14,
  resumen: resumenArchivo(),
  sha256Abreviado: "ab12cd34ef56",
  ...o,
});
const envio = (o: Json = {}): Json => ({
  id: randomUUID(),
  libro: "compras",
  periodo: "202610",
  operacion: "reemplazar",
  estado: "en_proceso",
  numTicket: "20260000012345",
  codEstadoSunat: "02",
  nombreArchivo: NOMBRE_RCE,
  version: 2,
  creadoPor: USR,
  autor: { id: USR, nombre: "Ana Pérez", activo: true },
  creadoEn: AHORA,
  actualizadoEn: AHORA,
  proximaConsulta: AHORA,
  sinCoincidenciaEn: null,
  ...o,
});
const errorSunat = (o: Json = {}): Json => ({ cod: "1024", mensaje: "El archivo fue previamente enviado", linea: null, ...o });
const detalle = (o: Json = {}): Json => ({ ...envio(), errores: [errorSunat()], erroresOmitidos: 0, hayReporte: true, ...o });

describe("exportaciones de @contapp/shared para las vistas del envío (032)", () => {
  it.each([
    "resumenEnvioSchema",
    "prepararEnvioRespuestaSchema",
    "confirmarEnvioRespuestaSchema",
    "errorSunatEnvioSchema",
    "envioVistaSchema",
    "envioDetalleSchema",
  ])("exporta %s", (nombre) => {
    expect(mod[nombre]).toBeDefined();
  });
});

describe("resumenEnvioSchema (R-5)", () => {
  const S = "resumenEnvioSchema";
  it("acepta el resumen y lo devuelve tal cual", () => {
    const r = esquema(S).safeParse(resumen());
    expect(r.success).toBe(true);
    expect(r.data).toEqual(resumen());
  });
  it("acepta ventas con DG, DGNG y DNG en null y un archivo vacío (0 filas)", () => {
    const sinIgv = { ...resumenArchivo(), impactoIgv: { DG: null, DGNG: null, DNG: null, total: "0.00" } };
    expect(ok(S, resumen({ libro: "ventas", filas: 0, resumen: sinIgv, nombreArchivo: NOMBRE_RVIE_VACIO }))).toBe(true);
  });
  it.each(["compras", "ventas"])("acepta el libro %s", (libro) => {
    expect(ok(S, resumen({ libro }))).toBe(true);
  });
  it.each(["reemplazar", "aceptar", "preliminar"])("acepta la operación %s", (operacion) => {
    expect(ok(S, resumen({ operacion }))).toBe(true);
  });
  it.each(["080400", "rce", "Compras", "", null, 1])("rechaza libro %j", (v) => {
    expect(ok(S, resumen({ libro: v }))).toBe(false);
  });
  it.each(["2012345678", "201234567890", "2012345678a", "", " 20123456789", null, 20123456789])("rechaza ruc %j", (v) => {
    expect(ok(S, resumen({ ruc: v }))).toBe(false);
  });
  it.each(["202600", "202613", "2026", "2026-10", "", null, 202610])("rechaza periodo %j", (v) => {
    expect(ok(S, resumen({ periodo: v }))).toBe(false);
  });
  it.each([0, -1, 1.5, "2", null])("rechaza version %j", (v) => {
    expect(ok(S, resumen({ version: v }))).toBe(false);
  });
  it.each([-1, 1.5, "14", null])("rechaza filas %j", (v) => {
    expect(ok(S, resumen({ filas: v }))).toBe(false);
  });
  it.each([
    ["el SHA-256 completo", "ab".repeat(32)],
    ["mayúsculas", "AB12CD34EF56"],
    ["muy corto", "ab12"],
    ["no hexadecimal", "zz12cd34ef56"],
    ["vacío", ""],
    ["null", null],
  ])("rechaza sha256Abreviado: %s", (_n, v) => {
    expect(ok(S, resumen({ sha256Abreviado: v }))).toBe(false);
  });
  it("los montos del impacto en IGV nunca son number", () => {
    const num = { ...resumenArchivo(), impactoIgv: { DG: -12.3, DGNG: null, DNG: null, total: -12.3 } };
    expect(ok(S, resumen({ resumen: num }))).toBe(false);
  });
  it.each(["ruc", "razonSocial", "periodo", "libro", "operacion", "version", "nombreArchivo", "filas", "resumen", "sha256Abreviado"])("exige %s", (clave) => {
    const r = resumen();
    delete r[clave];
    expect(ok(S, r), clave).toBe(false);
  });
  it.each(["sha256Zip", "token", "claveSol", "ruta", "objeto"])("no deja salir %s", (clave) => {
    expect(sale(S, resumen({ [clave]: "canario" }), clave)).toBe(false);
  });
});

describe("prepararEnvioRespuestaSchema (200)", () => {
  const S = "prepararEnvioRespuestaSchema";
  const cuerpo = (o: Json = {}): Json => ({ confirmacionId: randomUUID(), expiraEn: AHORA, resumen: resumen(), ...o });
  it("acepta la respuesta y la devuelve tal cual", () => {
    const c = cuerpo();
    const r = esquema(S).safeParse(c);
    expect(r.success).toBe(true);
    expect(r.data).toEqual(c);
  });
  it("acepta expiraEn con zona horaria", () => {
    expect(ok(S, cuerpo({ expiraEn: "2026-12-08T09:35:00-05:00" }))).toBe(true);
  });
  it.each(["en 5 minutos", "2026-12-08", "08/12/2026", "", null, 1_765_000_000, true])("rechaza expiraEn %j", (v) => {
    expect(ok(S, cuerpo({ expiraEn: v }))).toBe(false);
  });
  it.each(["no-es-uuid", "", null, 1])("rechaza confirmacionId %j", (v) => {
    expect(ok(S, cuerpo({ confirmacionId: v }))).toBe(false);
  });
  it.each(["confirmacionId", "expiraEn", "resumen"])("exige %s", (clave) => {
    const c = cuerpo();
    delete c[clave];
    expect(ok(S, c), clave).toBe(false);
  });
  it("un resumen inválido invalida la respuesta", () => {
    expect(ok(S, cuerpo({ resumen: resumen({ sha256Abreviado: "ab".repeat(32) }) }))).toBe(false);
  });
});

describe("confirmarEnvioRespuestaSchema (202)", () => {
  const S = "confirmarEnvioRespuestaSchema";
  it("acepta {envioId, jobId} y los devuelve tal cual", () => {
    const c = { envioId: randomUUID(), jobId: randomUUID() };
    const r = esquema(S).safeParse(c);
    expect(r.success).toBe(true);
    expect(r.data).toEqual(c);
  });
  it.each(["envioId", "jobId"])("exige %s uuid", (clave) => {
    const c: Json = { envioId: randomUUID(), jobId: randomUUID() };
    expect(ok(S, { ...c, [clave]: "no-es-uuid" })).toBe(false);
    delete c[clave];
    expect(ok(S, c), clave).toBe(false);
  });
  it.each(["numTicket", "token", "tenantId"])("no deja salir %s", (clave) => {
    expect(sale(S, { envioId: randomUUID(), jobId: randomUUID(), [clave]: "canario" }, clave)).toBe(false);
  });
});

describe("errorSunatEnvioSchema (R-8)", () => {
  const S = "errorSunatEnvioSchema";
  it("acepta {cod, mensaje, linea} y lo devuelve tal cual", () => {
    for (const e of [errorSunat(), errorSunat({ cod: "1044", mensaje: "Nombre de archivo inválido", linea: 3 })]) {
      const r = esquema(S).safeParse(e);
      expect(r.success).toBe(true);
      expect(r.data).toEqual(e);
    }
  });
  it("acepta un mensaje de exactamente 500 caracteres y rechaza uno de 501", () => {
    expect(ok(S, errorSunat({ mensaje: "x".repeat(500) }))).toBe(true);
    expect(ok(S, errorSunat({ mensaje: "x".repeat(501) }))).toBe(false);
  });
  it.each(["", 1024, null, undefined, "x".repeat(21)])("rechaza cod %j", (v) => {
    expect(ok(S, errorSunat({ cod: v }))).toBe(false);
  });
  it.each([0, -1, 1.5, "3", undefined])("rechaza linea %j", (v) => {
    expect(ok(S, errorSunat({ linea: v }))).toBe(false);
  });
  it.each([null, 5, undefined])("rechaza mensaje %j", (v) => {
    expect(ok(S, errorSunat({ mensaje: v }))).toBe(false);
  });
  it.each(["cabeceras", "cuerpo", "token", "stack"])("no deja salir %s", (clave) => {
    expect(sale(S, errorSunat({ [clave]: "canario" }), clave)).toBe(false);
  });
});

describe("envioVistaSchema (GET …/envios)", () => {
  const S = "envioVistaSchema";
  it("acepta un envío en proceso y lo devuelve tal cual", () => {
    const e = envio();
    const r = esquema(S).safeParse(e);
    expect(r.success).toBe(true);
    expect(r.data).toEqual(e);
  });
  it("acepta un envío recién creado: sin ticket, código, versión ni próxima consulta", () => {
    expect(ok(S, envio({ estado: "pendiente", numTicket: null, codEstadoSunat: null, nombreArchivo: null, version: null, proximaConsulta: null }))).toBe(true);
  });
  it.each([
    "pendiente",
    "subiendo",
    "en_proceso",
    "con_errores",
    "sin_errores",
    "rechazado",
    "incierto",
    "sin_respuesta",
    "cancelado",
    "requiere_no_domiciliados",
    "estado_desconocido",
  ])("acepta el estado %s", (estado) => {
    expect(ok(S, envio({ estado }))).toBe(true);
  });
  it.each(["enviado", "Procesado", "", null])("rechaza estado %j", (estado) => {
    expect(ok(S, envio({ estado }))).toBe(false);
  });
  it.each(["compras", "ventas"])("acepta libro %s", (libro) => {
    expect(ok(S, envio({ libro }))).toBe(true);
  });
  it.each(["reemplazar", "aceptar", "preliminar"])("acepta operacion %s", (operacion) => {
    expect(ok(S, envio({ operacion }))).toBe(true);
  });
  it.each(["otro", "", null])("rechaza operacion %j", (operacion) => {
    expect(ok(S, envio({ operacion }))).toBe(false);
  });
  it.each(["creadoEn", "actualizadoEn", "proximaConsulta", "sinCoincidenciaEn"])("rechaza %s que no es ISO-8601", (clave) => {
    for (const malo of ["ayer", "2026-12-08", "08/12/2026", 1_765_000_000, true]) expect(ok(S, envio({ [clave]: malo })), `${clave}=${String(malo)}`).toBe(false);
  });
  it.each(["id", "creadoPor"])("rechaza %s que no es uuid", (clave) => {
    expect(ok(S, envio({ [clave]: "no-es-uuid" }))).toBe(false);
  });
  it("sinCoincidenciaEn acepta null o ISO-8601 (con zona) y lo devuelve tal cual (D-4)", () => {
    for (const v of [null, AHORA, "2026-12-08T09:35:00-05:00"]) {
      const e = envio({ estado: "incierto", numTicket: null, sinCoincidenciaEn: v });
      const r = esquema(S).safeParse(e);
      expect(r.success, String(v)).toBe(true);
      expect(r.data).toEqual(e);
    }
  });
  it("acepta autor con nombre null (usuario desconocido) y rechaza autor sin id", () => {
    expect(ok(S, envio({ autor: { id: USR, nombre: null, activo: false } }))).toBe(true);
    expect(ok(S, envio({ autor: { nombre: "Ana", activo: true } }))).toBe(false);
  });
  it.each(["id", "libro", "periodo", "operacion", "estado", "numTicket", "codEstadoSunat", "nombreArchivo", "version", "creadoPor", "autor", "creadoEn", "actualizadoEn", "proximaConsulta", "sinCoincidenciaEn"])(
    "exige %s (null explícito donde aplica)",
    (clave) => {
      const e = envio();
      delete e[clave];
      expect(ok(S, e), clave).toBe(false);
    },
  );
  it.each([
    "archivoId",
    "rutaZip",
    "objeto",
    "sha256Zip",
    "tenantId",
    "clienteId",
    "token",
    "claveSol",
    "clientSecret",
    "cabeceras",
    "cuerpo",
    "resultado",
  ])("no deja salir %s (CA-11, CA-12)", (clave) => {
    expect(sale(S, envio({ [clave]: "canario-secreto" }), clave)).toBe(false);
  });
});

describe("envioDetalleSchema (GET …/envios/:envioId)", () => {
  const S = "envioDetalleSchema";
  it("acepta un envío con un error y lo devuelve tal cual", () => {
    const d = detalle();
    const r = esquema(S).safeParse(d);
    expect(r.success).toBe(true);
    expect(r.data).toEqual(d);
  });
  it("acepta un envío sin errores ni reporte", () => {
    expect(ok(S, detalle({ estado: "sin_errores", errores: [], erroresOmitidos: 0, hayReporte: false }))).toBe(true);
  });
  it("acepta exactamente 200 errores y rechaza 201 (R-8)", () => {
    const n = (k: number) => Array.from({ length: k }, (_v, i) => errorSunat({ cod: "1026", linea: i + 1 }));
    expect(ok(S, detalle({ estado: "con_errores", errores: n(200), erroresOmitidos: 35 }))).toBe(true);
    expect(ok(S, detalle({ estado: "con_errores", errores: n(201) }))).toBe(false);
  });
  it("un error con mensaje de 501 caracteres invalida el detalle", () => {
    expect(ok(S, detalle({ errores: [errorSunat({ mensaje: "x".repeat(501) })] }))).toBe(false);
  });
  it.each([-1, 1.5, "0", null])("rechaza erroresOmitidos %j", (v) => {
    expect(ok(S, detalle({ erroresOmitidos: v }))).toBe(false);
  });
  it.each(["si", 1, null])("rechaza hayReporte %j", (v) => {
    expect(ok(S, detalle({ hayReporte: v }))).toBe(false);
  });
  it.each(["errores", "erroresOmitidos", "hayReporte"])("exige %s", (clave) => {
    const d = detalle();
    delete d[clave];
    expect(ok(S, d), clave).toBe(false);
  });
  it("sigue exigiendo todo lo de la vista del envío", () => {
    expect(ok(S, detalle({ estado: "enviado" }))).toBe(false);
    expect(ok(S, detalle({ id: "no-es-uuid" }))).toBe(false);
  });
  it.each(["rutaReporte", "objetoReporte", "token", "claveSol", "cabeceras", "cuerpo"])("no deja salir %s (CA-11)", (clave) => {
    expect(sale(S, detalle({ [clave]: "canario-secreto" }), clave)).toBe(false);
  });
});

// D-11 (T9b): `GET /acceso/escritura-sire` -> `{ habilitada: boolean }`. Esquema ESTRICTO: nada más viaja (ni ids del estudio ni otras columnas).
describe("escrituraSireVistaSchema (D-11)", () => {
  const S = "escrituraSireVistaSchema";
  it("está exportado por @contapp/shared", () => {
    expect(esquema(S)).toBeDefined();
  });
  it.each([true, false])("acepta { habilitada: %s } y conserva el valor", (v) => {
    const r = esquema(S).safeParse({ habilitada: v });
    expect(r.success).toBe(true);
    expect(r.data).toEqual({ habilitada: v });
  });
  it.each([["true"], ["false"], [1], [0], [null], [undefined], [{}], [[]]])("rechaza habilitada = %j", (v) => {
    expect(ok(S, { habilitada: v })).toBe(false);
  });
  it("exige la clave", () => {
    expect(ok(S, {})).toBe(false);
  });
  it.each(["tenantId", "escrituraSire", "id", "token", "plan"])("estricto: rechaza la clave extra %s", (clave) => {
    expect(ok(S, { habilitada: true, [clave]: "x" })).toBe(false);
  });
  it.each([[null], [undefined], ["habilitada"], [true], [1], [[{ habilitada: true }]]])("rechaza un cuerpo que no es objeto (%j)", (v) => {
    expect(ok(S, v)).toBe(false);
  });
});
