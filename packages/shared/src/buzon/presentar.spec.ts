import { describe, expect, it } from "vitest";
import * as raiz from "../index.js";
import * as buzon from "./index.js";

// Spec 075 · T1 (rojo). `presentarContenidoBuzon` (spec 075 B-8, P-1, CA-7, CA-8; plan 075, D-6).
// Contrato (packages/shared/src/buzon/presentar.ts, exportado por buzon/index.ts y src/index.ts):
//  presentarContenidoBuzon(contenido: string):
//    {tipo:"texto", texto} | {tipo:"constancia", titulo, parrafos: string[]} | {tipo:"aviso", texto}
// Todos los valores son sintéticos.
type Vista =
  | { tipo: "texto"; texto: string }
  | { tipo: "constancia"; titulo: string; parrafos: string[] }
  | { tipo: "aviso"; texto: string };

const presentar = (contenido: string): Vista =>
  (buzon as unknown as { presentarContenidoBuzon: (c: string) => Vista }).presentarContenidoBuzon(contenido);

const AVISO = "Este mensaje llegó con un formato que ContApp aún no muestra. Ábrelo en SOL para verlo.";

const COACTIVA = {
  numero: "Resoluci?n de Ejecuci?n Coactiva N° 0000000000001",
  fecha_deposito: "15/01/2027 10:30:00",
  nombre: "PRUEBA CONTRIBUYENTE S.A.C.",
  numruc: "20000000001",
  id_interno: "INTERNO-999",
  sistema_origen: 7,
};

const acredita = (numero: string) =>
  `La presente constancia acredita el depósito de la ${numero} de conformidad con lo establecido en el Artículo 10 de la Resolución de Superintendencia N° 014-2008/SUNAT y modificatorias.`;

function constancia(contenido: string) {
  const v = presentar(contenido);
  expect(v.tipo).toBe("constancia");
  return v as Extract<Vista, { tipo: "constancia" }>;
}

describe("CA-7: constancia de resolución coactiva", () => {
  it("título y párrafos legibles, con los valores tal como los manda SUNAT", () => {
    const v = constancia(JSON.stringify(COACTIVA));
    expect(v.titulo).toBe("Constancia de Notificación");
    expect(v.parrafos).toContain(acredita(COACTIVA.numero));
    expect(v.parrafos).toContain("Fecha de depósito: 15/01/2027 10:30:00");
    expect(v.parrafos).toContain("Destinatario: PRUEBA CONTRIBUYENTE S.A.C. (RUC 20000000001)");
  });
  it("incluye la nota de los arts. 104° inciso b) y 106° del T.U.O. del Código Tributario", () => {
    const todo = constancia(JSON.stringify(COACTIVA)).parrafos.join("\n");
    expect(todo).toMatch(/104/);
    expect(todo).toMatch(/106/);
    expect(todo).toMatch(/Código Tributario/);
  });
  it("no muestra llaves, nombres de campo ni datos internos", () => {
    const v = constancia(JSON.stringify(COACTIVA));
    const todo = [v.titulo, ...v.parrafos].join("\n");
    expect(todo).not.toMatch(/[{}]/);
    expect(todo).not.toMatch(/fecha_deposito|numruc|id_interno|sistema_origen|INTERNO-999/);
  });
  it("acepta el JSON rodeado de espacios y saltos de línea", () => {
    const v = constancia(`\n  ${JSON.stringify(COACTIVA, null, 2)}  \n`);
    expect(v.parrafos).toContain(acredita(COACTIVA.numero));
  });
  it.each(["nombre", "numruc"])("sin %s omite la línea Destinatario", (campo) => {
    const datos: Record<string, unknown> = { ...COACTIVA };
    delete datos[campo];
    const v = constancia(JSON.stringify(datos));
    expect(v.parrafos).toContain("Fecha de depósito: 15/01/2027 10:30:00");
    expect(v.parrafos.join("\n")).not.toMatch(/Destinatario|undefined/);
  });
  it("se exporta desde el índice de shared", () => {
    const f = (buzon as unknown as { presentarContenidoBuzon: unknown }).presentarContenidoBuzon;
    expect(f).toBeTypeOf("function");
    expect((raiz as unknown as { presentarContenidoBuzon: unknown }).presentarContenidoBuzon).toBe(f);
  });
});

describe("CA-7: otro JSON muestra el aviso, nunca el crudo", () => {
  it.each([
    "{}",
    "[]",
    '{"mensaje":"hola"}',
    '{"numero":"1"}',
    '{"fecha_deposito":"15/01/2027"}',
    `[${JSON.stringify(COACTIVA)}]`,
    `{"datos":${JSON.stringify(COACTIVA)}}`,
  ])("%s", (contenido) => {
    expect(presentar(contenido)).toEqual({ tipo: "aviso", texto: AVISO });
  });
});

describe("CA-7: lo que no es JSON sale tal cual", () => {
  it.each([
    "Se le notifica la Resolución de Ejecución Coactiva N.° 0123-2026.",
    "",
    "  con espacios\ny saltos de línea  ",
    "[AVISO] Estimado contribuyente, revise su buzón.",
    "{texto entre llaves que no es JSON}",
    "El dato {numero} no llegó",
  ])("%j", (contenido) => {
    expect(presentar(contenido)).toEqual({ tipo: "texto", texto: contenido });
  });
});

describe("CA-8: JSON hostil", () => {
  it.each<[unknown]>([[123], [null], [true], [{}], [["a"]], [{ toString: "x" }]])("numero no texto (%j): aviso", (numero) => {
    expect(presentar(JSON.stringify({ ...COACTIVA, numero }))).toEqual({ tipo: "aviso", texto: AVISO });
  });
  it.each<[unknown]>([[123], [null], [false], [{}], [[]]])("fecha_deposito no texto (%j): aviso", (fecha_deposito) => {
    expect(presentar(JSON.stringify({ ...COACTIVA, fecha_deposito }))).toEqual({ tipo: "aviso", texto: AVISO });
  });
  it.each(["nombre", "numruc"])("%s no texto: se omite el Destinatario sin volcar el objeto", (campo) => {
    const v = constancia(JSON.stringify({ ...COACTIVA, [campo]: { a: 1 } }));
    expect(v.parrafos.join("\n")).not.toMatch(/Destinatario|\[object/);
  });
  it("campos solo bajo __proto__ no cuentan y no contaminan Object.prototype", () => {
    const v = presentar('{"__proto__":{"numero":"x","fecha_deposito":"y","contaminado":"si"}}');
    expect(v).toEqual({ tipo: "aviso", texto: AVISO });
    expect((Object.prototype as unknown as Record<string, unknown>).contaminado).toBeUndefined();
    expect((Object.prototype as unknown as Record<string, unknown>).numero).toBeUndefined();
  });
  it("nombre y numruc heredados de __proto__ no se muestran", () => {
    const v = constancia('{"numero":"N-1","fecha_deposito":"15/01/2027","__proto__":{"nombre":"INTRUSO","numruc":"999"}}');
    expect(v.parrafos.join("\n")).not.toMatch(/INTRUSO|Destinatario/);
  });
  it("HTML en los campos queda como texto plano, sin interpretar ni transformar", () => {
    const numero = "<img src=x onerror=alert(1)>";
    const fecha_deposito = "<script>alert(1)</script>";
    const v = constancia(JSON.stringify({ numero, fecha_deposito }));
    expect(v.parrafos).toContain(acredita(numero));
    expect(v.parrafos).toContain(`Fecha de depósito: ${fecha_deposito}`);
  });
  it("HTML que no es JSON sale como texto, idéntico", () => {
    const contenido = "<b>Estimado</b><script>alert(1)</script>";
    expect(presentar(contenido)).toEqual({ tipo: "texto", texto: contenido });
  });
  it("un campo de 500 caracteres se muestra", () => {
    const numero = "a".repeat(500);
    expect(constancia(JSON.stringify({ ...COACTIVA, numero })).parrafos).toContain(acredita(numero));
  });
  it.each(["numero", "fecha_deposito", "nombre", "numruc"])("%s de más de 500 caracteres: aviso", (campo) => {
    expect(presentar(JSON.stringify({ ...COACTIVA, [campo]: "a".repeat(501) }))).toEqual({
      tipo: "aviso",
      texto: AVISO,
    });
  });
  it("JSON de 1 MB: aviso, no el crudo", () => {
    const contenido = JSON.stringify({ ...COACTIVA, relleno: "a".repeat(1024 * 1024) });
    expect(presentar(contenido)).toEqual({ tipo: "aviso", texto: AVISO });
  });
  it("texto normal de 1 MB sale tal cual", () => {
    const contenido = "a".repeat(1024 * 1024);
    const v = presentar(contenido);
    expect(v.tipo).toBe("texto");
    expect((v as Extract<Vista, { tipo: "texto" }>).texto.length).toBe(contenido.length);
  });
  it("anidamiento muy profundo no lanza y no se muestra crudo", () => {
    const contenido = "[".repeat(30000) + "]".repeat(30000);
    expect(presentar(contenido)).toEqual({ tipo: "aviso", texto: AVISO });
  });
});
