// Spec 043 (T4; CA-7, CA-12): los persistidores de compras y de ventas (descarga 041 e importación 044 comparten estos dos objetos)
// llevan los datos nuevos de la fila hasta lo que guarda `packages/db`. Unitarias, sin BD: lo guardado de verdad lo cubre
// `tests/aislamiento/formato-oficial-repos.spec.ts` y lo de punta a punta, `formato-oficial.int.spec.ts` (backend).
//
// CONTRATO que fija T4 (`DatosOficiales` del plan; mismo nombre en la fila de la propuesta, en `CompraNueva`/`VentaNueva` y en lo leído):
//  - La fila cruda puede traer `datosOficiales`; `preparar` lo deja en `datos.datosOficiales` (lo que `insertarCompras` e
//    `insertarVentas` reciben) y SOLO ahí: `campos` (la comparación de D-16/D-18 con lo guardado) no cambia, así que descargar de
//    nuevo la misma propuesta con CAR no genera «distintas» (CA-12).
//  - Sin `datosOficiales` (o vacío), `datos` no trae la propiedad: la fila es la de hoy.
//  - Un dato nuevo ilegible = `ErrorPropuesta("fila_invalida")` (compras: ver `fila-compras-oficial.spec.ts` de sire-archivo; ventas:
//    `fechaVencimiento` y `modificado.fecha` reales, `tipo` de 2, serie y número de 20). DECISIÓN de T4: en ventas, un
//    `nombreContraparte` de más de 200 caracteres se RECORTA a 200 (como la razón social de compras, DU-24), no tumba la descarga.
//  - `persistidorVentas.insertar` pasa `datos` (con `datosOficiales`) a `insertarVentas`.
import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  insertar: vi.fn(async (...args: unknown[]) => {
    void args;
  }),
  estado: vi.fn(async () => ({ estado: "abierto" })),
  leer: vi.fn(async () => []),
}));
vi.mock("@contapp/db", async (importarOriginal) => ({
  ...(await importarOriginal<typeof import("@contapp/db")>()),
  insertarVentas: h.insertar,
  leerEstadoPeriodoVentas: h.estado,
  leerExistentes: h.leer,
}));

import { persistidorCompras } from "./compras.js";
import { ErrorPropuesta } from "./errores.js";
import { persistidorVentas } from "./ventas.js";

const compra = (extra: Record<string, unknown> = {}) => ({
  tipo: "01",
  serie: "F001",
  numero: "1040",
  rucContraparte: "20700000011",
  razonSocialContraparte: "PROVEEDOR SINTETICO S.A.C.",
  fechaEmision: "2026-10-05",
  moneda: "PEN",
  biDg: "100.00",
  igvDg: "18.00",
  biDgng: "0.00",
  igvDgng: "0.00",
  biDng: "0.00",
  igvDng: "0.00",
  noGravado: "0.00",
  isc: "0.00",
  icbper: "0.00",
  otros: "0.00",
  total: "118.00",
  ...extra,
});
const venta = (extra: Record<string, unknown> = {}) => ({
  tipo: "01",
  serie: "F001",
  numero: "10",
  tipoDocContraparte: "6",
  docContraparte: "20700000096",
  fechaEmision: "2026-10-05",
  moneda: "PEN",
  baseGravada: "100.00",
  igv: "18.00",
  exonerada: "0.00",
  inafecta: "0.00",
  isc: "0.00",
  icbper: "0.00",
  otros: "0.00",
  total: "118.00",
  ...extra,
});

const DATOS_COMPRA = {
  car: "2070000001101F0010000001040",
  fechaVencimiento: "2026-11-05",
  damAnio: "2026",
  modificado: { fecha: "2026-10-01", tipo: "50", serie: "118", numero: "123456", dam: "118" },
};
const DATOS_VENTA = {
  fechaVencimiento: "2026-11-05",
  modificado: { fecha: "2026-10-01", tipo: "01", serie: "F001", numero: "9" },
  nombreContraparte: "PRUEBA CLIENTE SINTETICO S.A.C.",
};

const falla = (fn: () => unknown): unknown => {
  try {
    fn();
  } catch (e) {
    return e;
  }
  return undefined;
};

describe("persistidorCompras.preparar · datos nuevos (CA-7, CA-12)", () => {
  it("deja los datos nuevos en `datos.datosOficiales` (lo que recibe insertarCompras)", () => {
    const [f] = persistidorCompras.preparar([compra({ datosOficiales: DATOS_COMPRA })]);
    expect(f!.datos).toMatchObject({ datosOficiales: DATOS_COMPRA });
  });

  it("`campos` (comparación con lo guardado) y `clave` no cambian por traer los datos nuevos", () => {
    const [sin] = persistidorCompras.preparar([compra()]);
    const [con] = persistidorCompras.preparar([compra({ datosOficiales: DATOS_COMPRA })]);
    expect(con!.campos).toEqual(sin!.campos);
    expect(con!.clave).toBe(sin!.clave);
    expect(Object.keys(con!.campos)).not.toContain("datosOficiales");
    expect(JSON.stringify(con!.campos)).not.toContain(DATOS_COMPRA.car);
  });

  it("sin `datosOficiales` (o vacío) `datos` es el de hoy y no trae la propiedad", () => {
    for (const extra of [{}, { datosOficiales: {} }]) {
      const [f] = persistidorCompras.preparar([compra(extra)]);
      expect(f!.datos).not.toHaveProperty("datosOficiales");
    }
  });

  it("el CAR en minúsculas queda en mayúsculas; el año de la DAM sigue siendo texto", () => {
    const [f] = persistidorCompras.preparar([compra({ datosOficiales: { car: "abc123", damAnio: "2026" } })]);
    expect((f!.datos as { datosOficiales?: Record<string, unknown> }).datosOficiales).toEqual({ car: "ABC123", damAnio: "2026" });
  });

  it.each([
    ["CAR con guion", { car: "AB-12" }],
    ["año de DAM 1981", { damAnio: "1981" }],
    ["vencimiento imposible", { fechaVencimiento: "2026-02-30" }],
    ["modificado con tipo de 3 caracteres", { modificado: { ...DATOS_COMPRA.modificado, tipo: "501" } }],
  ])("%s: ErrorPropuesta fila_invalida sin eco del valor", (_n, datos) => {
    const e = falla(() => persistidorCompras.preparar([compra({ datosOficiales: datos })]));
    expect(e).toBeInstanceOf(ErrorPropuesta);
    expect(e).toMatchObject({ detalle: "fila_invalida" });
    expect(`${(e as Error).message}${JSON.stringify(e)}`).not.toMatch(/AB-12|1981|2026-02-30|501/);
  });
});

describe("persistidorVentas.preparar · datos nuevos (CA-7, CA-12)", () => {
  it("deja los datos nuevos en `datos.datosOficiales` (lo que recibe insertarVentas)", () => {
    const [f] = persistidorVentas.preparar([venta({ datosOficiales: DATOS_VENTA })]);
    expect(f!.datos).toMatchObject({ datosOficiales: DATOS_VENTA });
  });

  it("`campos` y `clave` no cambian por traer los datos nuevos (el nombre del cliente no se compara: D16)", () => {
    const [sin] = persistidorVentas.preparar([venta()]);
    const [con] = persistidorVentas.preparar([venta({ datosOficiales: DATOS_VENTA })]);
    expect(con!.campos).toEqual(sin!.campos);
    expect(con!.clave).toBe(sin!.clave);
    expect(JSON.stringify(con!.campos)).not.toContain("SINTETICO");
  });

  it("sin `datosOficiales` (o vacío) `datos` es el de hoy y no trae la propiedad", () => {
    for (const extra of [{}, { datosOficiales: {} }]) {
      const [f] = persistidorVentas.preparar([venta(extra)]);
      expect(f!.datos).not.toHaveProperty("datosOficiales");
    }
  });

  it("un nombre de cliente de más de 200 caracteres se recorta a 200", () => {
    const [f] = persistidorVentas.preparar([venta({ datosOficiales: { nombreContraparte: "N".repeat(250) } })]);
    expect((f!.datos as { datosOficiales?: { nombreContraparte?: string } }).datosOficiales?.nombreContraparte).toBe("N".repeat(200));
  });

  it.each([
    ["vencimiento imposible", { fechaVencimiento: "2026-02-30" }],
    ["modificado con fecha imposible", { modificado: { ...DATOS_VENTA.modificado, fecha: "2026-13-01" } }],
    ["modificado con tipo de 3 caracteres", { modificado: { ...DATOS_VENTA.modificado, tipo: "010" } }],
    ["modificado con número de 21 caracteres", { modificado: { ...DATOS_VENTA.modificado, numero: "9".repeat(21) } }],
    ["nombre del cliente no es texto", { nombreContraparte: 5 }],
  ])("%s: ErrorPropuesta fila_invalida", (_n, datos) => {
    const e = falla(() => persistidorVentas.preparar([venta({ datosOficiales: datos })]));
    expect(e).toBeInstanceOf(ErrorPropuesta);
    expect(e).toMatchObject({ detalle: "fila_invalida" });
  });
});

describe("persistidorVentas.insertar · datos nuevos (CA-7)", () => {
  it("pasa `datos` con `datosOficiales` a insertarVentas", async () => {
    h.insertar.mockClear();
    const nuevas = persistidorVentas.preparar([venta({ datosOficiales: DATOS_VENTA }), venta({ numero: "11" })]);
    await persistidorVentas.insertar({} as never, { clienteId: "c-1", periodo: "202610" }, "p-1", nuevas);
    expect(h.insertar).toHaveBeenCalledTimes(1);
    const datos = h.insertar.mock.calls[0]![2] as { numero: string; datosOficiales?: unknown }[];
    expect(datos.map((d) => d.numero)).toEqual(["10", "11"]);
    expect(datos[0]!.datosOficiales).toEqual(DATOS_VENTA);
    expect(datos[1]).not.toHaveProperty("datosOficiales");
  });
});
