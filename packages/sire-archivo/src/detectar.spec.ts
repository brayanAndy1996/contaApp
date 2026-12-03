import { zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { detectarFormato } from "./detectar.js";
import { fixture } from "./pruebas/ayudas-http.js";
import { utf8, zipSyncDe } from "./pruebas/ayudas-txt.js";
import { zipManual, zipRegistroReal } from "./pruebas/zip-manual.js";

// Spec 044 · T2 (rojo). Contrato de `detectarFormato(bytes)` (plan «Contratos»; decisiones: mira solo los primeros bytes y el
// encabezado; nunca adivina la codificación, UTF-8 estricto):
//  - ZIP con `[Content_Types].xml` -> `xlsx`; ZIP con un `.txt` -> `zip-sire`.
//  - Texto cuyo encabezado normalizado trae `Ruc` y `Tipo CP/Doc.` (RVIE) -> `sire-ventas`; con `RUC` y la columna de DG (RCE) ->
//    `sire-compras`. Cualquier otra cosa (CSV provisional, vacío, basura, encabezado ilegible en UTF-8) -> `texto`.
//  - No lanza nunca: el rechazo del archivo es de quien lo lee después.
const VENTAS = fixture("ventas-propuesta-202610.txt"); // con BOM
const COMPRAS = fixture("compras-propuesta-202610.txt"); // sin BOM
const BOM = [0xef, 0xbb, 0xbf];
const sinBom = (b: Uint8Array): Uint8Array => (b[0] === BOM[0] && b[1] === BOM[1] && b[2] === BOM[2] ? b.slice(3) : b);
const conBom = (b: Uint8Array): Uint8Array => Uint8Array.from([...BOM, ...sinBom(b)]);
const latin1 = (b: Uint8Array): Uint8Array => new Uint8Array(Buffer.from(Buffer.from(sinBom(b)).toString("utf8"), "latin1"));

describe("T2 · detectarFormato: xlsx y zip del SIRE", () => {
  it("un ZIP con [Content_Types].xml es xlsx", () => {
    const xlsx = zipSync({ "[Content_Types].xml": utf8("<Types/>"), "xl/workbook.xml": utf8("<workbook/>") });
    expect(detectarFormato(xlsx)).toBe("xlsx");
  });

  it("[Content_Types].xml manda sobre un .txt dentro del mismo ZIP", () => {
    const zip = zipSync({ "[Content_Types].xml": utf8("<Types/>"), "datos.txt": VENTAS });
    expect(detectarFormato(zip)).toBe("xlsx");
  });

  it("un ZIP con un solo .txt es zip-sire (ventas y compras)", () => {
    expect(detectarFormato(zipSyncDe("ventas.txt", VENTAS))).toBe("zip-sire");
    expect(detectarFormato(zipSyncDe("compras.txt", COMPRAS))).toBe("zip-sire");
  });

  it("zip-sire también con la estructura real del portal (PK\\x07\\x08, base/base.txt, entrada vacía repetida y carpeta)", () => {
    expect(detectarFormato(zipRegistroReal("LE20700000002202610", VENTAS))).toBe("zip-sire");
  });

  it("zip-sire con un ZIP armado a mano (deflate y stored)", () => {
    expect(detectarFormato(zipManual([{ nombre: "ventas.txt", datos: VENTAS }]))).toBe("zip-sire");
    expect(detectarFormato(zipManual([{ nombre: "ventas.txt", datos: VENTAS, metodo: 0 }]))).toBe("zip-sire");
  });

  it("un ZIP sin .txt ni [Content_Types].xml no es zip-sire ni xlsx", () => {
    const zip = zipSync({ "foto.png": utf8("x") });
    expect(["zip-sire", "xlsx"]).not.toContain(detectarFormato(zip));
  });
});

describe("T2 · detectarFormato: TXT del SIRE", () => {
  it("TXT de ventas real (con BOM) es sire-ventas", () => {
    expect(detectarFormato(VENTAS)).toBe("sire-ventas");
  });

  it("TXT de ventas sin BOM es sire-ventas", () => {
    expect(detectarFormato(sinBom(VENTAS))).toBe("sire-ventas");
  });

  it("TXT de compras real (sin BOM) es sire-compras", () => {
    expect(detectarFormato(COMPRAS)).toBe("sire-compras");
  });

  it("TXT de compras con BOM es sire-compras", () => {
    expect(detectarFormato(conBom(COMPRAS))).toBe("sire-compras");
  });

  it("el encabezado se compara normalizado: mayúsculas y espacios de más no cambian el formato", () => {
    const texto = Buffer.from(sinBom(VENTAS)).toString("utf8").replace("Ruc|", "RUC |").replace("Tipo CP/Doc.", "  tipo cp/doc. ");
    expect(detectarFormato(utf8(texto))).toBe("sire-ventas");
  });

  it("solo mira el encabezado: un byte inválido en las filas de datos no cambia el formato (el lector dirá `codificacion`)", () => {
    const base = Buffer.from(VENTAS);
    const malo = Buffer.concat([base, Buffer.from([0xe9, 0xff, 0x0a])]);
    expect(detectarFormato(new Uint8Array(malo))).toBe("sire-ventas");
  });

  it("encabezado de ventas sin la columna Tipo CP/Doc. no es sire-ventas", () => {
    const texto = Buffer.from(sinBom(VENTAS)).toString("utf8").replace("Tipo CP/Doc.", "Otra cosa");
    expect(detectarFormato(utf8(texto))).toBe("texto");
  });
});

describe("T2 · detectarFormato: texto provisional y casos borde", () => {
  it.each([
    ["CSV con coma", "tipo,serie,numero,docContraparte,fechaEmision,moneda,total\n03,B001,290,-,2026-10-05,PEN,118.00\n"],
    ["CSV con punto y coma", "tipo;serie;numero;docContraparte;fechaEmision;moneda;total\n03;B001;290;-;2026-10-05;PEN;118.00\n"],
    ["TXT con barra pero sin las columnas del SIRE", "Ruc|Periodo|Total\n20700000002|202610|118.00\n"],
    ["una sola línea de texto", "hola"],
  ])("%s es texto (provisional)", (_n, contenido) => {
    expect(detectarFormato(utf8(contenido))).toBe("texto");
  });

  it("archivo vacío es texto y no lanza", () => {
    expect(detectarFormato(new Uint8Array(0))).toBe("texto");
  });

  it("solo el BOM es texto", () => {
    expect(detectarFormato(Uint8Array.from(BOM))).toBe("texto");
  });

  it("un TXT del SIRE en latin1 (no UTF-8) es texto: nunca se adivina la codificación", () => {
    expect(detectarFormato(latin1(VENTAS))).toBe("texto");
    expect(detectarFormato(latin1(COMPRAS))).toBe("texto");
  });

  it("2 MiB sin un salto de línea es texto (solo se mira el comienzo)", () => {
    expect(detectarFormato(new Uint8Array(2 * 1024 * 1024).fill(0x61))).toBe("texto");
  });

  it("bytes arbitrarios y un ZIP truncado no lanzan", () => {
    const basura = Uint8Array.from({ length: 300 }, (_, i) => (i * 37 + 11) % 256);
    expect(() => detectarFormato(basura)).not.toThrow();
    const truncado = zipSyncDe("ventas.txt", VENTAS).slice(0, 40);
    expect(() => detectarFormato(truncado)).not.toThrow();
    expect(["sire-ventas", "sire-compras", "zip-sire", "xlsx", "texto"]).toContain(detectarFormato(truncado));
  });

  it("no modifica los bytes recibidos", () => {
    const copia = new Uint8Array(VENTAS);
    detectarFormato(copia);
    expect(copia).toEqual(VENTAS);
  });
});
