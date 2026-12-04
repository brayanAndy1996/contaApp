// Spec 044 · T7 (H-044-1-2, H-044-1-5): líneas vacías antes del encabezado y TXT del SIRE en otra codificación.
import { describe, expect, it } from "vitest";
import { detectarFormato, esSireEnOtraCodificacion } from "./detectar.js";
import { fixture } from "./pruebas/ayudas-http.js";
import { zipManual } from "./pruebas/zip-manual.js";

const VENTAS = fixture("ventas-propuesta-202610.txt");
const COMPRAS = fixture("compras-propuesta-202610.txt");
const texto = (b: Uint8Array): string => Buffer.from(b).toString("utf8").replace("﻿", "");
const latin1 = (b: Uint8Array): Uint8Array => new Uint8Array(Buffer.from(texto(b), "latin1"));

describe("detectarFormato con líneas vacías antes del encabezado (como leerTxt)", () => {
  it("BOM, `\\n` y `\\r\\n` antes del encabezado: lo reconoce", () => {
    expect(detectarFormato(new Uint8Array(Buffer.from("﻿\r\n\n" + texto(VENTAS))))).toBe("sire-ventas");
    expect(detectarFormato(new Uint8Array(Buffer.from("\n\r\n" + texto(COMPRAS))))).toBe("sire-compras");
  });

  it("solo líneas vacías, o una línea con solo `\\r\\r`: texto", () => {
    expect(detectarFormato(new Uint8Array(Buffer.from("\n\r\n\n")))).toBe("texto");
    expect(detectarFormato(new Uint8Array(Buffer.from("\r\r\n" + texto(COMPRAS))))).toBe("texto");
  });
});

describe("esSireEnOtraCodificacion", () => {
  it("el TXT de ventas o de compras en latin1: true", () => {
    expect(esSireEnOtraCodificacion(latin1(VENTAS))).toBe(true);
    expect(esSireEnOtraCodificacion(latin1(COMPRAS))).toBe(true);
  });

  it("UTF-8 válido, basura no UTF-8, un CSV latin1 o un ZIP: false (nunca lanza)", () => {
    expect(esSireEnOtraCodificacion(VENTAS)).toBe(false);
    expect(esSireEnOtraCodificacion(Uint8Array.from([0xff, 0x00, 0x9f]))).toBe(false);
    expect(esSireEnOtraCodificacion(new Uint8Array(Buffer.from("serie,número\nB001,1\n", "latin1")))).toBe(false);
    expect(esSireEnOtraCodificacion(Uint8Array.from([0x50, 0x4b, 0xff, 0xfe]))).toBe(false);
    expect(esSireEnOtraCodificacion(new Uint8Array(0))).toBe(false);
  });
});

describe("detectarFormato con un directorio central roto (no lanza)", () => {
  const zip = (): { bytes: Uint8Array; vista: DataView; central: number } => {
    const bytes = zipManual([{ nombre: "LE.txt", datos: COMPRAS }]);
    const vista = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let fin = bytes.length - 22;
    while (vista.getUint32(fin, true) !== 0x06054b50) fin--;
    return { bytes, vista, central: vista.getUint32(fin + 16, true) };
  };

  it("control: el ZIP sano es zip-sire", () => {
    expect(detectarFormato(zip().bytes)).toBe("zip-sire");
  });

  it("una entrada central sin su firma o con un nombre más largo que el archivo: texto", () => {
    const sinFirma = zip();
    sinFirma.vista.setUint32(sinFirma.central, 0, true);
    expect(detectarFormato(sinFirma.bytes)).toBe("texto");
    const nombreLargo = zip();
    nombreLargo.vista.setUint16(nombreLargo.central + 28, 0xffff, true);
    expect(detectarFormato(nombreLargo.bytes)).toBe("texto");
  });
});

describe("esSireEnOtraCodificacion · UTF-16 (H-044-2-2)", () => {
  const enc = "RUC|Tipo CP/Doc.|Serie del CDP\n20700000002|01|F001\n";
  const le = Buffer.from(enc, "utf16le");
  it("UTF-16BE sin BOM y con líneas vacías antes del encabezado: true", () => {
    expect(esSireEnOtraCodificacion(new Uint8Array(Buffer.from(le).swap16()))).toBe(true);
    expect(esSireEnOtraCodificacion(new Uint8Array(Buffer.from("\r\n\n" + enc, "utf16le")))).toBe(true);
  });
  it("UTF-16 sin encabezado del SIRE, con solo líneas vacías o con el encabezado fuera de la ventana: false", () => {
    expect(esSireEnOtraCodificacion(new Uint8Array(Buffer.from("a|b\n1|2\n", "utf16le")))).toBe(false);
    expect(esSireEnOtraCodificacion(new Uint8Array(Buffer.from("\n\r\n", "utf16le")))).toBe(false);
    expect(esSireEnOtraCodificacion(new Uint8Array(Buffer.from("x".repeat(70 * 1024) + enc, "utf16le")))).toBe(false);
  });
  it("el TXT del SIRE en UTF-8 no es «otra codificación»", () => {
    expect(esSireEnOtraCodificacion(new Uint8Array(Buffer.from(enc, "utf8")))).toBe(false);
  });
});
