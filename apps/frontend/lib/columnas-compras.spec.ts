// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLAVE_COLUMNAS } from "../pruebas/compras";

// Spec 058a (P-6): preferencia de columnas ocultas, por navegador. Ids desconocidos o fijos se ignoran; JSON roto u
// otra versión dan los valores iniciales (TC, Glosa y Origen ocultas); sin almacenamiento vale en memoria.

const INICIALES = ["glosa", "origen", "tipoCambio"];
const cargar = () => import("./columnas-compras");
const ordenadas = (ids: readonly string[]) => [...ids].sort();

beforeEach(() => {
  vi.resetModules();
  window.localStorage.clear();
});
afterEach(() => vi.restoreAllMocks());

describe("preferencia de columnas", () => {
  it("sin preferencia guardada: TC, Glosa y Origen ocultas", async () => {
    const { leerColumnasOcultas } = await cargar();
    expect(ordenadas(leerColumnasOcultas())).toEqual(INICIALES);
  });

  it("guarda la versión 1 y la vuelve a leer, también sin ninguna oculta", async () => {
    const { guardarColumnasOcultas, leerColumnasOcultas } = await cargar();
    guardarColumnasOcultas(["fecha", "isc"]);
    expect(JSON.parse(window.localStorage.getItem(CLAVE_COLUMNAS) ?? "null")).toEqual({ v: 1, ocultas: ["fecha", "isc"] });
    expect(leerColumnasOcultas()).toEqual(["fecha", "isc"]);
    guardarColumnasOcultas([]);
    expect(leerColumnasOcultas()).toEqual([]);
  });

  it.each([
    ["JSON roto", "{no es json"],
    ["null", "null"],
    ["sin lista", '{"v":1,"ocultas":"fecha"}'],
    ["versión 2", '{"v":2,"ocultas":["fecha"]}'],
  ])("preferencia con %s: valores iniciales", async (_caso, guardado) => {
    window.localStorage.setItem(CLAVE_COLUMNAS, guardado);
    const { leerColumnasOcultas } = await cargar();
    expect(ordenadas(leerColumnasOcultas())).toEqual(INICIALES);
  });

  it("ignora los ids desconocidos y los de las columnas fijas", async () => {
    window.localStorage.setItem(
      CLAVE_COLUMNAS,
      JSON.stringify({
        v: 1,
        ocultas: ["seleccionar", "tipo", "comprobante", "proveedor", "total", "lupa", "acciones", "inventada", 7, "estado"],
      }),
    );
    const { leerColumnasOcultas } = await cargar();
    expect(leerColumnasOcultas()).toEqual(["estado"]);
  });

  it("sin almacenamiento no falla: empieza con las iniciales y recuerda en memoria", async () => {
    vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
      throw new DOMException("denegado", "SecurityError");
    });
    const { guardarColumnasOcultas, leerColumnasOcultas } = await cargar();
    expect(ordenadas(leerColumnasOcultas())).toEqual(INICIALES);
    expect(() => guardarColumnasOcultas(["moneda"])).not.toThrow();
    expect(leerColumnasOcultas()).toEqual(["moneda"]);
  });
});
