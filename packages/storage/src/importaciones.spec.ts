// Spec 044 · T2 (rojo): área temporal `importaciones/{tenant}/{cliente}/{uuid}` del archivo que el contador sube en «Importar propuesta» de
// compras (A3, P-8; CA-8: se borra al terminar el trabajo, al fallar y al eliminar el cliente, 037).
//  - `rutaImportacion(tenant, cliente, id)` -> `importaciones/{tenant}/{cliente}/{id}` (sin extensión: el archivo es un TXT o un ZIP y su
//    formato sale del contenido). Las tres partes deben ser uuid en minúsculas; si no, `RutaStorageError` sin repetir el valor.
//  - `validarRuta` acepta esa gramática (y solo esa para el área nueva); `MockStorage` y `LocalStorage` guardan, leen y borran con ella.
//  - `prefijosCliente(t, c)` incluye `importaciones/{t}/{c}/`, así la purga de la 037 (`eliminarPrefijo`) borra el área del cliente.
//    El prefijo lo acepta `eliminarPrefijo` (la gramática de prefijos de purga gana `importaciones`).
//  (T4 actualiza las pruebas existentes que fijan EXACTAMENTE tres prefijos: `purga.spec.ts` y las de la purga del worker.)
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { LocalStorage, MockStorage, RutaStorageError, prefijosCliente, rutaImportacion, validarRuta } from "./index.js";

const T = randomUUID();
const C = randomUUID();
const OTRO = randomUUID();
const ID = randomUUID();
const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
function locales(): LocalStorage {
  const d = mkdtempSync(join(tmpdir(), "contapp-importaciones-044-"));
  dirs.push(d);
  return new LocalStorage(d);
}

describe("rutaImportacion y validarRuta", () => {
  it("arma importaciones/{tenant}/{cliente}/{id} y validarRuta la acepta tal cual", () => {
    const ruta = rutaImportacion(T, C, ID);
    expect(ruta).toBe(`importaciones/${T}/${C}/${ID}`);
    expect(validarRuta(ruta)).toBe(ruta);
  });

  it.each([
    ["tenant que no es uuid", ["tenant", C, ID]],
    ["cliente que no es uuid", [T, "cliente", ID]],
    ["id con «..»", [T, C, ".."]],
    ["id con nombre del usuario", [T, C, "ventas-octubre.txt"]],
    ["uuid en mayúsculas", [T, C, ID.toUpperCase()]],
    ["cadena vacía", [T, C, ""]],
  ])("rechaza %s con RutaStorageError", (_n, [t, c, id]) => {
    expect(() => rutaImportacion(t!, c!, id!)).toThrow(RutaStorageError);
  });

  it.each([
    ["con extensión", `importaciones/${T}/${C}/${ID}.txt`],
    ["un nivel de más", `importaciones/${T}/${C}/otro/${ID}`],
    ["un nivel de menos", `importaciones/${T}/${ID}`],
    ["«..» en la ruta", `importaciones/${T}/../${ID}`],
    ["absoluta", `/importaciones/${T}/${C}/${ID}`],
    ["área con otro nombre", `importacion/${T}/${C}/${ID}`],
    ["barra final", `importaciones/${T}/${C}/${ID}/`],
  ])("validarRuta rechaza %s", (_n, ruta) => {
    expect(() => validarRuta(ruta)).toThrow(RutaStorageError);
  });
});

describe.each([
  ["MockStorage", () => new MockStorage() as MockStorage | LocalStorage],
  ["LocalStorage", () => locales() as MockStorage | LocalStorage],
])("%s: el área importaciones", (_n, crear) => {
  it("guarda, lee y elimina el objeto (y eliminar de nuevo no falla)", async () => {
    const s = crear();
    const ruta = rutaImportacion(T, C, ID);
    await s.guardar(ruta, bytes("Ruc|Periodo\n"));
    expect(Buffer.from(await s.leer(ruta)).toString("utf8")).toBe("Ruc|Periodo\n");
    await s.eliminar(ruta);
    await expect(s.leer(ruta)).rejects.toThrow();
    await expect(s.eliminar(ruta)).resolves.toBeUndefined();
  });

  it("la purga de la 037 borra el área del cliente (y solo la suya)", async () => {
    const s = crear();
    const propia = [rutaImportacion(T, C, randomUUID()), rutaImportacion(T, C, randomUUID())];
    const ajena = rutaImportacion(T, OTRO, randomUUID());
    for (const r of [...propia, ajena]) await s.guardar(r, bytes("x"));
    const prefijo = prefijosCliente(T, C).find((p) => p.startsWith("importaciones/"));
    expect(prefijo).toBe(`importaciones/${T}/${C}/`);
    expect(await s.eliminarPrefijo(prefijo!)).toBe(2);
    for (const r of propia) await expect(s.leer(r)).rejects.toThrow();
    expect(Buffer.from(await s.leer(ajena)).toString("utf8")).toBe("x");
  });
});

describe("prefijosCliente incluye el área nueva", () => {
  it("devuelve archivos, buzon, envios, xml e importaciones del cliente", () => {
    expect([...prefijosCliente(T, C)].sort()).toEqual(
      [`archivos/${T}/${C}/`, `buzon/${T}/${C}/`, `envios/${T}/${C}/`, `importaciones/${T}/${C}/`, `xml/${T}/${C}/`].sort(), // `envios`: 032 D-10
    );
  });
});
