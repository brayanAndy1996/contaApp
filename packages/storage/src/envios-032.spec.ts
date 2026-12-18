// Spec 032 · T9b (rojo). D-10: el reporte de errores de un envío (P-8) va a una clave determinista, sin columna nueva.
//  - `rutaReporteEnvio(tenantId, clienteId, envioId)` (ruta.ts, exportada por index.ts) -> `envios/{tenant}/{cliente}/{envioId}.zip`.
//    Las tres partes deben ser uuid (minúsculas): nada del usuario entra en la ruta; si no, `RutaStorageError` sin repetir el valor.
//  - `validarRuta` acepta esa gramática y solo esa para el área nueva (extensión `.zip`, sin niveles de más ni de menos).
//  - `envios` entra en las áreas del cliente: `prefijosCliente` incluye `envios/{t}/{c}/`, `validarPrefijoCliente` y `eliminarPrefijo`
//    lo aceptan, y la purga de la 037 borra el área del cliente (y solo la suya).
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import * as storage from "./index.js";
import { LocalStorage, MockStorage, RutaStorageError, prefijosCliente, rutaArchivo, rutaXml, validarRuta } from "./index.js";
import { validarPrefijoCliente } from "./ruta.js";

const T = "0b6f1c1e-5d0a-4b53-9d0e-3f1f6a1b2c3d";
const C = "7a9c2e44-1f3b-4c6d-8e5a-9b0c1d2e3f4a";
const E = "c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f";
const RUTA = `envios/${T}/${C}/${E}.zip`;
const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);

/** `rutaReporteEnvio` aún no existe: se pide por nombre para que el archivo compile y falle con «no está exportado». */
const rutaReporteEnvio = (t: string, c: string, e: string): string => {
  const f = (storage as unknown as Record<string, unknown>).rutaReporteEnvio;
  if (typeof f !== "function") throw new Error("rutaReporteEnvio no está exportado por @contapp/storage");
  return (f as (t: string, c: string, e: string) => string)(t, c, e);
};

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
function local(): LocalStorage {
  const d = mkdtempSync(join(tmpdir(), "contapp-envios-032-"));
  dirs.push(d);
  return new LocalStorage(d);
}

describe("rutaReporteEnvio (D-10)", () => {
  it("arma envios/{tenant}/{cliente}/{envioId}.zip y validarRuta la acepta tal cual", () => {
    expect(rutaReporteEnvio(T, C, E)).toBe(RUTA);
    expect(validarRuta(rutaReporteEnvio(T, C, E))).toBe(RUTA);
  });

  it("es determinista: la misma entrada da la misma clave y otra entrada, otra", () => {
    expect(rutaReporteEnvio(T, C, E)).toBe(rutaReporteEnvio(T, C, E));
    expect(rutaReporteEnvio(T, C, randomUUID())).not.toBe(RUTA);
  });

  it.each([
    ["tenant que no es uuid", ["../x", C, E]],
    ["cliente que no es uuid", [T, "a/b", E]],
    ["envioId que no es uuid", [T, C, "reporte-final"]],
    ["envioId con extensión", [T, C, `${E}.zip`]],
    ["tenant vacío", ["", C, E]],
    ["cliente con NUL", [T, `${C}\0`, E]],
    ["envioId con barra invertida", [T, C, "a\\b"]],
    ["tenant en mayúsculas", [T.toUpperCase(), C, E]],
    ["envioId «..»", [T, C, ".."]],
  ] as const)("rechaza %s con RutaStorageError", (_n, [t, c, e]) => {
    expect(() => rutaReporteEnvio(t, c, e)).toThrow(RutaStorageError);
  });

  it("rechaza lo que no es texto y el error no repite el valor", () => {
    expect(() => rutaReporteEnvio(undefined as never, C, E)).toThrow(RutaStorageError);
    expect(() => rutaReporteEnvio(T, 42 as never, E)).toThrow(RutaStorageError);
    try {
      rutaReporteEnvio(T, C, "secreto-no-uuid");
      throw new Error("se esperaba un error");
    } catch (e) {
      expect(e).toBeInstanceOf(RutaStorageError);
      expect((e as Error).message).not.toContain("secreto-no-uuid");
    }
  });
});

describe("validarRuta · gramática de envios/ (D-10)", () => {
  it.each([
    ["sin extensión", `envios/${T}/${C}/${E}`],
    ["con extensión xml", `envios/${T}/${C}/${E}.xml`],
    ["con extensión txt", `envios/${T}/${C}/${E}.txt`],
    ["con doble extensión", `envios/${T}/${C}/${E}.zip.zip`],
    ["extensión en mayúsculas", `envios/${T}/${C}/${E}.ZIP`],
    ["área en mayúsculas", `ENVIOS/${T}/${C}/${E}.zip`],
    ["área en singular", `envio/${T}/${C}/${E}.zip`],
    ["con nombre libre", `envios/${T}/${C}/reporte.zip`],
    ["un nivel de más", `envios/${T}/${C}/otro/${E}.zip`],
    ["un nivel de menos", `envios/${T}/${E}.zip`],
    ["«..» intermedio", `envios/${T}/../${C}/${E}.zip`],
    ["absoluta", `/${RUTA}`],
    ["barras invertidas", `envios\\${T}\\${C}\\${E}.zip`],
    ["NUL al final", `${RUTA}\0`],
    ["barra final", `${RUTA}/`],
    ["salto de línea", `${RUTA}\n`],
    ["uuid en mayúsculas", `envios/${T.toUpperCase()}/${C}/${E}.zip`],
  ])("rechaza una ruta %s con RutaStorageError", (_n, ruta) => {
    expect(() => validarRuta(ruta)).toThrow(RutaStorageError);
  });

  it("no cambia las gramáticas vecinas: archivos/…zip y xml/…xml siguen válidas y archivos/…zip no admite el id de un envío con otra área", () => {
    expect(validarRuta(rutaArchivo(T, C, E))).toBe(`archivos/${T}/${C}/${E}.zip`);
    expect(validarRuta(rutaXml(T, C, E))).toBe(`xml/${T}/${C}/${E}.xml`);
  });
});

describe("envios como área del cliente (prefijos y purga 037)", () => {
  it("prefijosCliente incluye envios/{t}/{c}/ y es prefijo del reporte del cliente (no del de otro)", () => {
    const prefijos = prefijosCliente(T, C);
    expect(prefijos).toContain(`envios/${T}/${C}/`);
    expect(prefijos.some((p) => rutaReporteEnvio(T, C, E).startsWith(p))).toBe(true);
    expect(prefijos.some((p) => rutaReporteEnvio(T, randomUUID(), E).startsWith(p))).toBe(false);
    expect(prefijos.some((p) => rutaReporteEnvio(randomUUID(), C, E).startsWith(p))).toBe(false);
  });

  it("validarPrefijoCliente acepta envios/{uuid}/{uuid}/ y rechaza variantes", () => {
    expect(validarPrefijoCliente(`envios/${T}/${C}/`)).toBe(`envios/${T}/${C}/`);
    for (const malo of [`envios/${T}/`, `envios/${T}/${C}`, `envios/${T}/${C}/${E}.zip`, `Envios/${T}/${C}/`, `envios/${T}/../${C}/`]) {
      expect(() => validarPrefijoCliente(malo)).toThrow(RutaStorageError);
    }
  });
});

describe.each([
  ["MockStorage", () => new MockStorage() as MockStorage | LocalStorage],
  ["LocalStorage", () => local() as MockStorage | LocalStorage],
])("%s: el área envios", (_n, crear) => {
  it("guarda, lee y elimina el reporte (y eliminar de nuevo no falla)", async () => {
    const s = crear();
    const ruta = rutaReporteEnvio(T, C, E);
    await s.guardar(ruta, bytes("PK-reporte"));
    expect(Buffer.from(await s.leer(ruta)).toString("utf8")).toBe("PK-reporte");
    await s.eliminar(ruta);
    await expect(s.leer(ruta)).rejects.toThrow();
    await expect(s.eliminar(ruta)).resolves.toBeUndefined();
  });

  it("la purga de la 037 borra los reportes del cliente (y solo los suyos)", async () => {
    const s = crear();
    const otro = randomUUID();
    const propias = [rutaReporteEnvio(T, C, randomUUID()), rutaReporteEnvio(T, C, randomUUID())];
    const ajena = rutaReporteEnvio(T, otro, randomUUID());
    for (const r of [...propias, ajena]) await s.guardar(r, bytes("x"));
    const prefijo = prefijosCliente(T, C).find((p) => p.startsWith("envios/"));
    expect(prefijo).toBe(`envios/${T}/${C}/`);
    expect(await s.eliminarPrefijo(prefijo!)).toBe(2);
    for (const r of propias) await expect(s.leer(r)).rejects.toThrow();
    expect(Buffer.from(await s.leer(ajena)).toString("utf8")).toBe("x");
  });
});
