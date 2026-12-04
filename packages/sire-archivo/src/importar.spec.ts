// Spec 044 (R-1 y R-3 de la revisión final): `leerArchivoCompras` y `txtParaImportar`, la lectura única del archivo que se importa.
import { describe, expect, it } from "vitest";
import {
  ErrorArchivoDemasiadoGrande,
  ErrorPortalSire,
  TOPE_IMPORTACION_DESCOMPRIMIDO,
  TOPE_ZIP_DESCOMPRIMIDO,
  extraerTxtDeZip,
  leerArchivoCompras,
  txtParaImportar,
} from "./index.js";
import { fixture } from "./pruebas/ayudas-http.js";
import { MIB, conCelda, conEncabezado, datosCompresibles, utf8, zipSyncDe } from "./pruebas/ayudas-txt.js";

const COMPRAS = fixture("compras-propuesta-202610.txt");
const VENTAS = fixture("ventas-propuesta-202610.txt");
const ESPERADO = { ruc: "20700000002", periodo: "202610" };
const NOMBRE = "LE20700000002202610.txt";

function capturar(fn: () => unknown): unknown {
  try {
    fn();
  } catch (e) {
    return e;
  }
  return undefined;
}

/** `n` filas de datos de la fixture, repetidas, con el encabezado una sola vez. */
function conFilas(n: number): Uint8Array {
  const lineas = Buffer.from(COMPRAS).toString("utf8").split("\n").filter((l) => l.trim() !== "");
  const datos = lineas.slice(1);
  return utf8([lineas[0]!, ...Array.from({ length: n }, (_, i) => datos[i % datos.length]!)].join("\n") + "\n");
}

describe("leerArchivoCompras · caso feliz", () => {
  it("el TXT suelto da una fila por línea de datos, con su número de línea y la validación del persistidor", () => {
    const r = leerArchivoCompras(COMPRAS, ESPERADO);
    expect(r).toHaveLength(9);
    expect(r.map((f) => f.n)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(r.every((f) => f.valida)).toBe(true);
  });

  it("el mismo TXT dentro de un ZIP da lo mismo que suelto", () => {
    expect(leerArchivoCompras(zipSyncDe(NOMBRE, COMPRAS), ESPERADO)).toEqual(leerArchivoCompras(COMPRAS, ESPERADO));
  });

  it("una fila que el persistidor rechazaría sale con `valida = false` y no rechaza el archivo", () => {
    const r = leerArchivoCompras(conCelda(COMPRAS, 1, "Serie del CDP", "SERIE-DEMASIADO-LARGA"), ESPERADO);
    expect(r[0]!.valida).toBe(false);
    expect(r.slice(1).every((f) => f.valida)).toBe(true);
  });

  it("20.000 filas reales, dentro del tope de filas y de bytes, se leen enteras (suelto y en ZIP)", () => {
    const b = conFilas(20_000);
    expect(b.length).toBeLessThan(TOPE_IMPORTACION_DESCOMPRIMIDO);
    expect(leerArchivoCompras(b, ESPERADO)).toHaveLength(20_000);
    expect(leerArchivoCompras(zipSyncDe(NOMBRE, b), ESPERADO)).toHaveLength(20_000);
  });
});

describe("leerArchivoCompras · errores", () => {
  it("otro formato (xlsx, texto cualquiera, vacío) es `respuesta_inesperada`", () => {
    for (const b of [utf8("a,b\n1,2\n"), new Uint8Array(0), zipSyncDe("[Content_Types].xml", utf8("<x/>"))]) {
      expect(capturar(() => leerArchivoCompras(b, ESPERADO))).toMatchObject({ detalle: "respuesta_inesperada" });
    }
  });

  it("el TXT de ventas lo rechaza el mapeo de compras por sus columnas (`encabezado`)", () => {
    expect(capturar(() => leerArchivoCompras(VENTAS, ESPERADO))).toMatchObject({ detalle: "encabezado" });
  });

  it("más de 20.000 filas es `ErrorArchivoDemasiadoGrande`", () => {
    expect(capturar(() => leerArchivoCompras(conFilas(20_001), ESPERADO))).toBeInstanceOf(ErrorArchivoDemasiadoGrande);
  });

  it("R-3: el ZIP cuyo encabezado pasa de 64 KiB lo rechaza igual que el TXT suelto (la misma detección para la vista previa y el trabajo)", () => {
    const largo = conEncabezado(COMPRAS, (celdas) => [...celdas, "X".repeat(70 * 1024)]);
    const suelto = capturar(() => leerArchivoCompras(largo, ESPERADO));
    const enZip = capturar(() => leerArchivoCompras(zipSyncDe(NOMBRE, largo), ESPERADO));
    expect(suelto).toMatchObject({ detalle: "respuesta_inesperada" });
    expect(enZip).toMatchObject({ detalle: "respuesta_inesperada" });
  });
});

describe("txtParaImportar · tope descomprimido de la importación (R-1)", () => {
  const ENORME = zipSyncDe(NOMBRE, datosCompresibles(17 * MIB));

  it("un ZIP que se expande a más de 16 MiB es `zip_invalido`, como uno sobre los topes de siempre", () => {
    const e = capturar(() => txtParaImportar(ENORME));
    expect(e).toBeInstanceOf(ErrorPortalSire);
    expect(e).toMatchObject({ detalle: "zip_invalido" });
    const sobreTope = capturar(() => extraerTxtDeZip(zipSyncDe(NOMBRE, datosCompresibles(65 * MIB))));
    expect(sobreTope).toMatchObject({ detalle: "zip_invalido" });
  });

  it("la descarga de 041 no cambia: el mismo ZIP de 17 MiB sí lo extrae con su tope de 64 MiB", () => {
    expect(TOPE_ZIP_DESCOMPRIMIDO).toBe(64 * MIB);
    expect(extraerTxtDeZip(ENORME)).toHaveLength(17 * MIB);
  });

  it("un ZIP justo dentro de 16 MiB se acepta; un TXT con otra codificación, no", () => {
    const dentro = datosCompresibles(15 * MIB);
    expect(txtParaImportar(zipSyncDe(NOMBRE, dentro), Number.MAX_SAFE_INTEGER)).toHaveLength(15 * MIB);
    const latin1 = new Uint8Array(Buffer.from(Buffer.from(COMPRAS).toString("utf8").replace("Razón", "Razón"), "latin1"));
    expect(capturar(() => txtParaImportar(latin1))).toMatchObject({ detalle: "codificacion" });
  });
});
