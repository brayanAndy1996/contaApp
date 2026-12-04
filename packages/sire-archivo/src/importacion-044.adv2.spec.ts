// Spec 044 · T6 (ronda adversarial 2): ataques a las correcciones de T7 (6f466ae9) sobre la interfaz pública de `@contapp/sire-archivo`:
// `superaFilasTxt` (H-044-1-1), `detectarFormato` con BOM y líneas vacías (H-044-1-2) y `esSireEnOtraCodificacion` (H-044-1-5).
// Cada prueba que falla es un hallazgo H-044-2-n (`docs/specs/044-importar-archivo-sire/resultados.md`). Solo pruebas.
import { describe, expect, it } from "vitest";
import { detectarFormato, esSireEnOtraCodificacion, leerTxt, mapearCompras, superaFilasTxt } from "./index.js";
import { fixture } from "./pruebas/ayudas-http.js";

const COMPRAS = fixture("compras-propuesta-202610.txt");
const VENTAS = fixture("ventas-propuesta-202610.txt");
const ESPERADO = { ruc: "20700000002", periodo: "202610" };
const texto = (b: Uint8Array): string => Buffer.from(b).toString("utf8").replace("﻿", "");
const LINEAS = texto(COMPRAS)
  .split("\n")
  .map((l) => l.replace(/\r$/, ""))
  .filter((l) => l !== "");
const ENC = LINEAS[0]!;
const DATOS = LINEAS.slice(1);
const bytes = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, "utf8"));

/** TXT de `n` filas con el separador de fila `sep` (entre filas) y `fin` tras la última. */
function txt(n: number, o: { bom?: boolean; sep?: string; fin?: string; antes?: string } = {}): string {
  const filas = Array.from({ length: n }, (_, i) => DATOS[i % DATOS.length]!);
  return (o.bom ? "﻿" : "") + (o.antes ?? "") + ENC + "\n" + filas.join(o.sep ?? "\n") + (o.fin ?? "\n");
}

describe("T6 r2 · superaFilasTxt cuenta las filas igual que leerTxt (H-044-1-1)", () => {
  const casos: Array<[string, string]> = [
    ["LF", txt(7)],
    ["CRLF", txt(7, { sep: "\r\n", fin: "\r\n" })],
    ["última línea sin salto", txt(7, { fin: "" })],
    ["BOM y líneas vacías antes del encabezado", txt(7, { bom: true, antes: "\r\n\n\r\n" })],
    ["líneas vacías y `\\r` sueltos entre filas", txt(7, { sep: "\n\r\n\n" })],
    ["CRLF + `\\r` solo en una línea", txt(7, { sep: "\r\n\r\n" })],
  ];
  it.each(casos)("%s: superaFilasTxt(b, k) === leerTxt(b).filas.length > k para k alrededor del conteo", (_n, s) => {
    const b = bytes(s);
    const n = leerTxt(b).filas.length;
    expect(n).toBe(7);
    for (const k of [0, n - 1, n, n + 1]) expect(superaFilasTxt(b, k), `k=${k}`).toBe(n > k);
  });

  it("filas separadas solo por `\\r` (fin de línea de Mac clásico): ¿el tope acota el trabajo del lector?", () => {
    // 30.000 filas con `\r`: para superaFilasTxt hay 2 líneas (encabezado + una), así que el tope de 20.000 no salta y `leerTxt` parte
    // TODO el resto del archivo en celdas antes de ver que la «fila» tiene 30.000 × columnas celdas. La prueba de memoria está en
    // `apps/backend/src/modules/compras/importar-propuesta.adv2.int.spec.ts`; aquí se deja constancia del criterio.
    const b = bytes(txt(30_000, { sep: "\r", fin: "\r" }));
    const celdasDeLaLinea = 30_000 * ENC.split("|").length;
    expect(
      superaFilasTxt(b, 20_000) || celdasDeLaLinea <= 20_001 * ENC.split("|").length,
      "superaFilasTxt deja pasar una sola línea con más celdas que 20.000 filas enteras",
    ).toBe(true);
  });
});

describe("T6 r2 · detectarFormato y leerTxt ven el mismo encabezado (H-044-1-2)", () => {
  const prefijos: Array<[string, string]> = [
    ["BOM", "﻿"],
    ["BOM + CRLF", "﻿\r\n"],
    ["CRLF + BOM a mitad (tras una línea vacía)", "\r\n﻿"],
    ["más de 64 KiB de líneas vacías", "\n".repeat(70_000)],
    ["más de 64 KiB de CRLF vacíos tras un BOM", "﻿" + "\r\n".repeat(40_000)],
  ];
  it.each(prefijos)("%s antes del encabezado de compras: sire-compras y se mapea entero", (_n, prefijo) => {
    const b = bytes(prefijo + texto(COMPRAS));
    expect(detectarFormato(b)).toBe("sire-compras");
    expect(mapearCompras(leerTxt(b), ESPERADO).length).toBe(DATOS.length);
  });
});

describe("T6 r2 · esSireEnOtraCodificacion (H-044-1-5)", () => {
  const sinBom = texto(VENTAS);
  it.each([
    ["UTF-16LE con BOM", new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(sinBom, "utf16le")]))],
    ["UTF-16BE con BOM", new Uint8Array(Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(sinBom, "utf16le").swap16()]))],
    ["UTF-16LE sin BOM", new Uint8Array(Buffer.from(sinBom, "utf16le"))],
  ] as const)("el TXT real de ventas en %s es un TXT del SIRE en otra codificación (debe ir al lector: archivo_invalido)", (_n, b) => {
    expect(esSireEnOtraCodificacion(b)).toBe(true);
  });

  it("encabezado en UTF-8/ASCII y cuerpo en latin1 (razón social con Ñ): true", () => {
    const [enc, ...resto] = sinBom.split("\n");
    const b = new Uint8Array(Buffer.concat([Buffer.from(enc + "\n", "utf8"), Buffer.from(resto.join("\n").replace(/S\.A\.C\./, "PEÑA S.A.C."), "latin1")]));
    expect(esSireEnOtraCodificacion(b)).toBe(true);
  });

  it("falsos positivos: latin1 con `;`, una línea vacía solamente o binario con «RUC|Tipo CP/Doc.» tras 64 KiB: false", () => {
    expect(esSireEnOtraCodificacion(new Uint8Array(Buffer.from("RUC;Tipo CP/Doc.;Razón\n1;2;3\n", "latin1")))).toBe(false);
    expect(esSireEnOtraCodificacion(Uint8Array.from([0x0a, 0xff]))).toBe(false);
    const ruido = Buffer.alloc(70 * 1024, 0xff);
    expect(esSireEnOtraCodificacion(new Uint8Array(Buffer.concat([ruido, Buffer.from("\nRUC|Tipo CP/Doc.|x\n")])))).toBe(false);
  });
});
