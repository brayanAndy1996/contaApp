// Spec 044 · T6 (ronda adversarial 1, caja negra sobre la interfaz pública de `@contapp/sire-archivo`): lo que la importación por
// archivo hereda del lector de 041 cuando el archivo lo sube el contador (CA-3, CA-5). Solo pruebas.
import { describe, expect, it } from "vitest";
import { detectarFormato, ErrorPortalSire, extraerTxtDeZip, leerTxt, mapearCompras } from "./index.js";
import { fixture } from "./pruebas/ayudas-http.js";
import { zipManual } from "./pruebas/zip-manual.js";

const COMPRAS = fixture("compras-propuesta-202610.txt");
const VENTAS = fixture("ventas-propuesta-202610.txt");
const ESPERADO = { ruc: "20700000002", periodo: "202610" };

const zipInvalido = (bytes: Uint8Array): void => {
  let e: unknown;
  try {
    extraerTxtDeZip(bytes);
  } catch (x) {
    e = x;
  }
  expect(e).toBeInstanceOf(ErrorPortalSire);
  expect((e as ErrorPortalSire).detalle).toBe("zip_invalido");
};

describe("T6 · codificaciones que no son UTF-8", () => {
  it.each([
    ["UTF-16LE con BOM", (t: string) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(t, "utf16le")])],
    ["UTF-16BE con BOM", (t: string) => Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(t, "utf16le").swap16()])],
    ["latin1", (t: string) => Buffer.from(t, "latin1")],
  ] as const)("%s: detectarFormato no lo da por SIRE y leerTxt falla con `codificacion`", (_n, codificar) => {
    for (const base of [COMPRAS, VENTAS]) {
      const texto = Buffer.from(base).toString("utf8").replace("\ufeff", "");
      const bytes = new Uint8Array(codificar(texto));
      expect(detectarFormato(bytes)).toBe("texto");
      let e: unknown;
      try {
        leerTxt(bytes);
      } catch (x) {
        e = x;
      }
      expect(e).toBeInstanceOf(ErrorPortalSire);
      expect((e as ErrorPortalSire).detalle).toBe("codificacion");
    }
  });
});

describe("T6 · ZIP con rutas peligrosas o demasiadas entradas", () => {
  it.each([
    "../LE20700000002202610.txt",
    "../../etc/LE.txt",
    "/LE20700000002202610.txt",
    "..\\LE20700000002202610.txt",
    "C:/LE20700000002202610.txt",
    "a/b/LE20700000002202610.txt",
    "LE20700000002202610.txt\u0000.zip",
  ])("entrada %j: zip_invalido (detectarFormato nunca lanza)", (nombre) => {
    const zip = zipManual([{ nombre, datos: COMPRAS }]);
    expect(() => detectarFormato(zip)).not.toThrow();
    zipInvalido(zip);
  });

  it("9 entradas (1 con datos + 8 vacías) y 100 entradas: zip_invalido", () => {
    const vacias = (n: number) => Array.from({ length: n }, (_, i) => ({ nombre: `v${i}.txt`, datos: new Uint8Array(0), metodo: 0 as const }));
    zipInvalido(zipManual([{ nombre: "LE.txt", datos: COMPRAS }, ...vacias(8)]));
    const muchas = zipManual([...vacias(99), { nombre: "LE.txt", datos: COMPRAS }]);
    expect(() => detectarFormato(muchas)).not.toThrow();
    zipInvalido(muchas);
  });

  it("control: el mismo TXT en un ZIP normal se extrae y se mapea", () => {
    const txt = extraerTxtDeZip(zipManual([{ nombre: "LE20700000002202610.txt", datos: COMPRAS }]));
    expect(mapearCompras(leerTxt(txt), ESPERADO).length).toBeGreaterThan(0);
  });
});

describe("T6 · coherencia entre detectarFormato y el lector (lo que la vista previa acepta, el trabajo también)", () => {
  it.each([
    ["una línea vacía antes del encabezado", (b: Buffer) => Buffer.concat([Buffer.from("\n"), b])],
    ["un CRLF antes del encabezado", (b: Buffer) => Buffer.concat([Buffer.from("\r\n"), b])],
  ] as const)("%s: si leerTxt + mapearCompras lo aceptan, detectarFormato lo reconoce como sire-compras", (_n, variar) => {
    const bytes = new Uint8Array(variar(Buffer.from(COMPRAS)));
    // El lector salta las líneas vacías: el archivo es legible y del cliente.
    expect(mapearCompras(leerTxt(bytes), ESPERADO).length).toBeGreaterThan(0);
    // El worker (y el backend con un TXT suelto) deciden con detectarFormato: debe decir lo mismo que el lector.
    expect(detectarFormato(bytes)).toBe("sire-compras");
  });
});
