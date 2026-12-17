import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import * as shared from "../index.js";

// Spec 032 · T3 (rojo). Cuerpos de petición y códigos de error del envío a SUNAT (spec 032 R-1, R-5, R-7, R-8; plan 032, Contratos: HTTP; CA-2, CA-9).
// Contrato fijado por estas pruebas (packages/shared/src/envios/esquemas.ts, exportado por envios/index.ts y src/index.ts):
//  - OPERACIONES_ENVIO = ["reemplazar", "aceptar", "preliminar"] (P-7).
//  - ESTADOS_ENVIO = los 11 de `envio_sire.estado` (plan: Tabla) y estadoEnvioSchema = z.enum de ellos.
//  - prepararEnvioSchema (`POST …/envios/preparar`) ESTRICTO = {versionId: uuid, operacion: OPERACIONES_ENVIO}. El cliente, el periodo y el libro
//    salen de la ruta; el estudio, del token: no hay dónde llevar un estudio, un RUC ni un permiso.
//  - confirmarEnvioSchema (`POST …/envios/confirmar`) ESTRICTO = {confirmacionId: uuid, sha256Zip: 64 hex minúscula, periodoEscrito: AAAAMM con
//    mes 01-12} (R-5: lo que el usuario escribe; que coincida con la ruta y con la confirmación lo decide el servidor, 409/422).
//  - CODIGOS_ERROR_ENVIO incluye los cuatro 409 del plan (escritura_apagada, version_no_vigente, formato_no_oficial, envio_en_curso) y los que
//    nombra CA-2/CA-5/CA-9: version_provisional, periodo_no_generado, sha256_distinto, periodo_escrito_distinto, confirmacion_vencida,
//    confirmacion_ajena, confirmacion_usada, estado_no_verificable, hay_cambios_pendientes, sin_ticket_sin_errores. Todos en minúscula con
//    guion bajo. errorEnvioSchema = {codigo} estricto. Se reutilizan solicitud_invalida y permiso_denegado (no se redefinen).
//  - ESTADOS_ENVIO_NO_FINALES (6: pendiente, subiendo, en_proceso, incierto, sin_respuesta, estado_desconocido) y ESTADOS_ENVIO_FINALES (5:
//    sin_errores, con_errores, rechazado, cancelado, requiere_no_domiciliados), P-11: disjuntos y su unión es ESTADOS_ENVIO.
//  - MAX_ERRORES_ENVIO = 200 y MAX_MENSAJE_ERROR_ENVIO = 500 (R-8).
// Los esquemas se piden por nombre: si el export no existe, la prueba falla con «no implementado», no al cargar el archivo.
interface Esquema {
  safeParse: (v: unknown) => { success: boolean; data?: unknown };
}
const mod = shared as Record<string, unknown>;
const dado = (nombre: string): unknown => {
  const v = mod[nombre];
  if (v === undefined) throw new Error(`no implementado: @contapp/shared no exporta ${nombre}`);
  return v;
};
const esquema = (nombre: string): Esquema => dado(nombre) as Esquema;
const ok = (nombre: string, v: unknown) => esquema(nombre).safeParse(v).success;

type Json = Record<string, unknown>;
const SHA = "ab".repeat(32);
const preparar = (o: Json = {}): Json => ({ versionId: randomUUID(), operacion: "reemplazar", ...o });
const confirmar = (o: Json = {}): Json => ({ confirmacionId: randomUUID(), sha256Zip: SHA, periodoEscrito: "202610", ...o });

describe("exportaciones de @contapp/shared para el envío a SUNAT (032)", () => {
  it.each([
    "prepararEnvioSchema",
    "confirmarEnvioSchema",
    "estadoEnvioSchema",
    "errorEnvioSchema",
    "OPERACIONES_ENVIO",
    "ESTADOS_ENVIO",
    "ESTADOS_ENVIO_NO_FINALES",
    "ESTADOS_ENVIO_FINALES",
    "CODIGOS_ERROR_ENVIO",
    "MAX_ERRORES_ENVIO",
    "MAX_MENSAJE_ERROR_ENVIO",
  ])("exporta %s", (nombre) => {
    expect(mod[nombre]).toBeDefined();
  });
  it("OPERACIONES_ENVIO es reemplazar, aceptar, preliminar", () => {
    expect(dado("OPERACIONES_ENVIO")).toEqual(["reemplazar", "aceptar", "preliminar"]);
  });
  it("los topes de R-8 son 200 errores y 500 caracteres", () => {
    expect(dado("MAX_ERRORES_ENVIO")).toBe(200);
    expect(dado("MAX_MENSAJE_ERROR_ENVIO")).toBe(500);
  });
});

describe("ESTADOS_ENVIO y estadoEnvioSchema (plan: tabla envio_sire)", () => {
  const ESTADOS = [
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
  ];
  it("son exactamente los 11 estados del plan, sin repetir", () => {
    expect([...(dado("ESTADOS_ENVIO") as string[])].sort()).toEqual([...ESTADOS].sort());
    expect(new Set(dado("ESTADOS_ENVIO") as string[]).size).toBe(11);
  });
  it.each(ESTADOS)("estadoEnvioSchema acepta %s", (e) => {
    expect(ok("estadoEnvioSchema", e)).toBe(true);
  });
  it.each(["Pendiente", "PENDIENTE", " pendiente", "enviado", "procesado", "final", "ok", "", null, 1, undefined, {}, []])(
    "estadoEnvioSchema rechaza %j",
    (e) => {
      expect(ok("estadoEnvioSchema", e)).toBe(false);
    },
  );
});

describe("ESTADOS_ENVIO_NO_FINALES y ESTADOS_ENVIO_FINALES (P-11)", () => {
  const no = () => dado("ESTADOS_ENVIO_NO_FINALES") as string[];
  const fin = () => dado("ESTADOS_ENVIO_FINALES") as string[];
  it("los no finales son los 6 de P-11", () => {
    expect([...no()].sort()).toEqual(["en_proceso", "estado_desconocido", "incierto", "pendiente", "sin_respuesta", "subiendo"]);
    expect(new Set(no()).size).toBe(6);
  });
  it("los finales son los 5 de P-11", () => {
    expect([...fin()].sort()).toEqual(["cancelado", "con_errores", "rechazado", "requiere_no_domiciliados", "sin_errores"]);
    expect(new Set(fin()).size).toBe(5);
  });
  it("son disjuntos", () => {
    expect(no().filter((e) => fin().includes(e))).toEqual([]);
  });
  it("su unión es exactamente ESTADOS_ENVIO", () => {
    expect([...no(), ...fin()].sort()).toEqual([...(dado("ESTADOS_ENVIO") as string[])].sort());
  });
});

describe("prepararEnvioSchema", () => {
  const S = "prepararEnvioSchema";
  it.each(["reemplazar", "aceptar", "preliminar"])("acepta la operación %s y devuelve el cuerpo tal cual", (operacion) => {
    const c = preparar({ operacion });
    const r = esquema(S).safeParse(c);
    expect(r.success).toBe(true);
    expect(r.data).toEqual(c);
  });
  it.each(["Reemplazar", "REEMPLAZAR", "enviar", "registrar", "aceptar_propuesta", "", null, 1, undefined, {}, []])("rechaza operacion %j", (v) => {
    expect(ok(S, preparar({ operacion: v }))).toBe(false);
  });
  it.each(["no-es-uuid", "", "123", null, 1, undefined, {}, ["x"]])("rechaza versionId %j", (v) => {
    expect(ok(S, preparar({ versionId: v }))).toBe(false);
  });
  it("exige versionId y operacion", () => {
    expect(ok(S, { operacion: "reemplazar" })).toBe(false);
    expect(ok(S, { versionId: randomUUID() })).toBe(false);
    expect(ok(S, {})).toBe(false);
  });
  it.each([
    ["clienteId", { clienteId: randomUUID() }],
    ["tenantId", { tenantId: randomUUID() }],
    ["ruc", { ruc: "20123456789" }],
    ["periodo", { periodo: "202610" }],
    ["libro", { libro: "compras" }],
    ["nombreArchivo", { nombreArchivo: "LE2012345678920261000080400021112.zip" }],
    ["sha256Zip", { sha256Zip: SHA }],
    ["token", { token: "canario-token" }],
    ["claveSol", { claveSol: "canario-clave" }],
    ["constructor", { constructor: 1 }],
  ])("rechaza la clave extra %s (estricto)", (_n, extra) => {
    expect(ok(S, preparar(extra))).toBe(false);
  });
  it("rechaza lo que no es objeto", () => {
    for (const v of [null, undefined, "x", 1, [], true]) expect(ok(S, v)).toBe(false);
  });
});

describe("confirmarEnvioSchema (R-5)", () => {
  const S = "confirmarEnvioSchema";
  it("acepta el cuerpo y lo devuelve tal cual", () => {
    const c = confirmar();
    const r = esquema(S).safeParse(c);
    expect(r.success).toBe(true);
    expect(r.data).toEqual(c);
  });
  it.each(["202601", "202610", "202612", "199912"])("acepta periodoEscrito %s", (p) => {
    expect(ok(S, confirmar({ periodoEscrito: p }))).toBe(true);
  });
  it.each(["202600", "202613", "20261", "2026101", "2026-10", "10/2026", "oct 2026", " 202610", "202610 ", "２０２６１０", "", null, 202610, undefined, {}])(
    "rechaza periodoEscrito %j",
    (p) => {
      expect(ok(S, confirmar({ periodoEscrito: p }))).toBe(false);
    },
  );
  it.each(["no-es-uuid", "", null, 1, undefined, {}])("rechaza confirmacionId %j", (v) => {
    expect(ok(S, confirmar({ confirmacionId: v }))).toBe(false);
  });
  it.each([
    ["mayúsculas", "AB".repeat(32)],
    ["63 caracteres", "a".repeat(63)],
    ["65 caracteres", "a".repeat(65)],
    ["no hexadecimal", "g".repeat(64)],
    ["con espacio", ` ${"a".repeat(63)}`],
    ["abreviado", "abababab"],
    ["vacío", ""],
    ["null", null],
    ["número", 12345],
  ])("rechaza sha256Zip %s", (_n, v) => {
    expect(ok(S, confirmar({ sha256Zip: v }))).toBe(false);
  });
  it("exige los tres campos", () => {
    for (const clave of ["confirmacionId", "sha256Zip", "periodoEscrito"]) {
      const c = confirmar();
      delete c[clave];
      expect(ok(S, c), clave).toBe(false);
    }
  });
  it.each([
    ["versionId", { versionId: randomUUID() }],
    ["operacion", { operacion: "reemplazar" }],
    ["clienteId", { clienteId: randomUUID() }],
    ["tenantId", { tenantId: randomUUID() }],
    ["token", { token: "canario-token" }],
    ["constructor", { constructor: 1 }],
  ])("rechaza la clave extra %s (estricto)", (_n, extra) => {
    expect(ok(S, confirmar(extra))).toBe(false);
  });
});

describe("CODIGOS_ERROR_ENVIO y errorEnvioSchema", () => {
  const PLAN = ["escritura_apagada", "version_no_vigente", "formato_no_oficial", "envio_en_curso"];
  const CA = [
    "version_provisional",
    "periodo_no_generado",
    "sha256_distinto",
    "periodo_escrito_distinto",
    "confirmacion_vencida",
    "confirmacion_ajena",
    "confirmacion_usada",
    "estado_no_verificable",
    "hay_cambios_pendientes",
    "sin_ticket_sin_errores",
  ];
  it.each([...PLAN, ...CA])("CODIGOS_ERROR_ENVIO incluye %s y errorEnvioSchema lo acepta", (c) => {
    expect(dado("CODIGOS_ERROR_ENVIO") as string[]).toContain(c);
    expect(ok("errorEnvioSchema", { codigo: c })).toBe(true);
  });
  it("no repite códigos y todos son minúscula con guion bajo", () => {
    const todos = dado("CODIGOS_ERROR_ENVIO") as string[];
    expect(new Set(todos).size).toBe(todos.length);
    for (const c of todos) expect(c).toMatch(/^[a-z][a-z0-9_]*$/);
  });
  it("no redefine los genéricos de 005/007", () => {
    const todos = dado("CODIGOS_ERROR_ENVIO") as string[];
    expect(todos).not.toContain("solicitud_invalida");
    expect(todos).not.toContain("permiso_denegado");
  });
  it.each(["", "ESCRITURA_APAGADA", "escritura apagada", "otro", null, 1, undefined])("errorEnvioSchema rechaza el código %j", (c) => {
    expect(ok("errorEnvioSchema", { codigo: c })).toBe(false);
  });
  it("errorEnvioSchema es estricto: nada de mensaje, token ni cuerpo de SUNAT", () => {
    expect(ok("errorEnvioSchema", { codigo: "escritura_apagada", mensaje: "x" })).toBe(false);
    expect(ok("errorEnvioSchema", { codigo: "escritura_apagada", cuerpo: "<html>" })).toBe(false);
    expect(ok("errorEnvioSchema", {})).toBe(false);
  });
});
