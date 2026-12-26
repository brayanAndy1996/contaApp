import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FILTROS_INICIALES, type OrdenListado } from "./compras";
import { UMBRAL_RECARGA_INDIVIDUAL, useFilasCompras } from "./filas-compras";
import { reiniciarSesion } from "./sesion";
import {
  BASE,
  CLIENTE_ID,
  FILAS_014,
  C_2056_MIXTA,
  C_3064_BOLSAS,
  C_4062_USD,
  C_5070_ZAPATILLAS,
  PERIODO,
  consultaDe,
  filaDe,
  generarFilas,
  instalarFetchCompras,
  montosDe,
  retener,
  uuidDe,
} from "../pruebas/compras";

// Spec 015 · T5 (D-4): carga por cursor, recarga de una fila (inserta si no está cargada; T9 la usa al agregar)
// y recarga de varias. Un caso feliz y uno de error por comportamiento, sin montar la pantalla.

beforeEach(() => reiniciarSesion());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function montarHook(alFallar = vi.fn()) {
  const r = renderHook(() =>
    useFilasCompras({
      clienteId: CLIENTE_ID,
      periodo: PERIODO,
      activo: true,
      filtros: FILTROS_INICIALES,
      alFallar,
    }),
  );
  return { ...r, alFallar };
}

const detalles = (f: ReturnType<typeof instalarFetchCompras>) =>
  f.llamadas.filter((l) => l.method === "GET" && /\/compras\/[^/?]+$/.test(l.ruta));

describe("useFilasCompras", () => {
  it("carga por cursor hasta que `siguiente` es null y termina en «completa»", async () => {
    const f = instalarFetchCompras({ estado: { filas: generarFilas(2500) } });
    const { result } = montarHook();
    await waitFor(() => expect(result.current.carga).toBe("completa"));
    // 2.500 generadas menos las 25 excluidas (no están en «con IGV»): 3 bloques encadenados por cursor.
    expect(result.current.filas).toHaveLength(2475);
    expect(f.listados()).toHaveLength(3);
    expect(f.listados()[1]!.url).toContain("cursor=1000");
  });

  it("recargarFila inserta la fila si el id no está cargado (compra agregada) y la reemplaza si ya está", async () => {
    const f = instalarFetchCompras();
    const { result } = montarHook();
    await waitFor(() => expect(result.current.carga).toBe("completa"));
    const antes = result.current.filas.length;

    const agregada = filaDe({
      id: uuidDe(7, 1),
      origen: "agregada",
      numero: "9001",
      montos: montosDe({ biDg: "50.00", igvDg: "9.00" }),
    });
    f.estado.filas = [...f.estado.filas, agregada];
    await act(() => result.current.recargarFila(agregada.id));
    expect(result.current.filas).toHaveLength(antes + 1);
    expect(result.current.filas.some((x) => x.id === agregada.id)).toBe(true);

    // Ya cargada: se reemplaza en su lugar con lo que dice el servidor (sin duplicarla).
    f.estado.filas = f.estado.filas.map((x) =>
      x.id === C_3064_BOLSAS.id ? { ...x, version: 2, clasificada: true } : x,
    );
    await act(() => result.current.recargarFila(C_3064_BOLSAS.id));
    expect(result.current.filas).toHaveLength(antes + 1);
    expect(result.current.filas.find((x) => x.id === C_3064_BOLSAS.id)?.version).toBe(2);
  });

  it("error: un 404 quita la fila (y de la selección); un 500 avisa y deja la fila como estaba", async () => {
    const f = instalarFetchCompras();
    const { result, alFallar } = montarHook();
    await waitFor(() => expect(result.current.carga).toBe("completa"));
    act(() => result.current.setSeleccion(new Set([C_3064_BOLSAS.id])));

    const otra = FILAS_014.find((x) => x.numero === "2056")!;
    f.estado.filas = f.estado.filas.filter((x) => x.id !== C_3064_BOLSAS.id);
    await act(() => result.current.recargarFila(C_3064_BOLSAS.id));
    expect(result.current.filas.some((x) => x.id === C_3064_BOLSAS.id)).toBe(false);
    expect(result.current.seleccion.has(C_3064_BOLSAS.id)).toBe(false);

    const antes = result.current.filas;
    instalarFetchCompras({
      estado: { filas: f.estado.filas },
      extra: { [`GET ${BASE}/${otra.id}`]: { status: 500, cuerpo: {} } },
    });
    await act(() => result.current.recargarFila(otra.id));
    expect(alFallar).toHaveBeenCalledTimes(1);
    expect(result.current.filas).toEqual(antes);
  });

  it("recargarFilas solo toca las ya cargadas y, con muchas, pide el listado una vez en vez de una fila por GET", async () => {
    const f = instalarFetchCompras({ estado: { filas: generarFilas(150) } });
    const { result } = montarHook();
    await waitFor(() => expect(result.current.carga).toBe("completa"));
    const ids = result.current.filas.map((x) => x.id);
    expect(ids.length).toBeGreaterThan(UMBRAL_RECARGA_INDIVIDUAL);

    // Un id que no está en este filtro no se agrega.
    await act(() => result.current.recargarFilas([uuidDe(8, 1), ids[0]!]));
    expect(detalles(f)).toHaveLength(1);
    expect(result.current.filas).toHaveLength(ids.length);

    const antes = f.listados().length;
    await act(() => result.current.recargarFilas(ids));
    expect(detalles(f)).toHaveLength(1);
    expect(f.listados()).toHaveLength(antes + 1);
    expect(result.current.filas).toHaveLength(ids.length);
  });

  // Spec 022 · T10 (RP-5, CA-12): la recarga tras un Ctrl+Z masivo pedía 5 GET secuenciales de 1.000 filas. El cursor
  // es opaco (no se puede pedir en paralelo), pero `limite` admite hasta 5.000 (LIMITE_MAX_LISTADO): una masiva de
  // 4.850 filas se recarga con una sola petición, sin cambiar el contrato.
  it("recargarFilas de una masiva grande pide el listado en una sola petición de hasta 5.000 filas y deja la lista igual de completa", async () => {
    const f = instalarFetchCompras({ estado: { filas: generarFilas(4900) } });
    const { result } = montarHook();
    await waitFor(() => expect(result.current.carga).toBe("completa"));
    const ids = result.current.filas.map((x) => x.id);
    expect(ids.length).toBeGreaterThan(4800);
    const antes = f.listados().length;

    const tocado = ids[10]!;
    f.estado.filas = f.estado.filas.map((x) =>
      x.id === tocado ? { ...x, version: 7 } : x,
    );
    act(() => result.current.setSeleccion(new Set([tocado, ids[20]!])));
    await act(() => result.current.recargarFilas(ids));

    const nuevas = f.listados().slice(antes);
    expect(nuevas).toHaveLength(1);
    expect(nuevas[0]!.url).toContain("limite=5000");
    expect(result.current.filas).toHaveLength(ids.length);
    expect(result.current.filas.find((x) => x.id === tocado)?.version).toBe(7);
    expect(result.current.seleccion).toEqual(new Set([tocado, ids[20]!]));
  });

  it("con más de 5.000 filas sigue el cursor: una petición por cada 5.000 y ninguna fila se pierde", async () => {
    const f = instalarFetchCompras({ estado: { filas: generarFilas(5200) } });
    const { result } = montarHook();
    await waitFor(() => expect(result.current.carga).toBe("completa"));
    const ids = result.current.filas.map((x) => x.id);
    const antes = f.listados().length;

    await act(() => result.current.recargarFilas(ids));
    expect(f.listados().length - antes).toBe(2);
    expect(result.current.filas.map((x) => x.id)).toEqual(ids);
  });

  it("error: si el listado de la recarga falla avisa una vez y deja la lista como estaba", async () => {
    const f = instalarFetchCompras({ estado: { filas: generarFilas(150) } });
    const { result, alFallar } = montarHook();
    await waitFor(() => expect(result.current.carga).toBe("completa"));
    const ids = result.current.filas.map((x) => x.id);
    const antes = result.current.filas;

    instalarFetchCompras({
      estado: { filas: f.estado.filas },
      extra: { [`GET ${BASE}`]: { status: 500, cuerpo: {} } },
    });
    await act(() => result.current.recargarFilas(ids));
    expect(alFallar).toHaveBeenCalledTimes(1);
    expect(result.current.filas).toEqual(antes);
  });
});

// Spec 058a (R-3): el orden lo pone el servidor; cambiarlo no vacía la grilla ni la selección.
describe("useFilasCompras · orden (058a)", () => {
  const POR_FECHA: OrdenListado = { orden: "fecha", sentido: "asc" };
  const POR_TOTAL: OrdenListado = { orden: "total", sentido: "desc" };
  /** «Con IGV» de las 5 de 014, tal como llegan y de mayor a menor total. */
  const IDS_FECHA = [C_2056_MIXTA, C_3064_BOLSAS, C_4062_USD, C_5070_ZAPATILLAS].map((x) => x.id);
  const IDS_TOTAL = [C_5070_ZAPATILLAS, C_3064_BOLSAS, C_2056_MIXTA, C_4062_USD].map((x) => x.id);

  function montarOrdenado() {
    return renderHook(
      ({ orden }: { orden: OrdenListado }) =>
        useFilasCompras({
          clienteId: CLIENTE_ID,
          periodo: PERIODO,
          activo: true,
          filtros: FILTROS_INICIALES,
          orden,
          alFallar: vi.fn(),
        }),
      { initialProps: { orden: POR_FECHA } },
    );
  }

  it("conserva filas y selección hasta el primer bloque y después muestra el orden del servidor", async () => {
    instalarFetchCompras();
    const { result, rerender } = montarOrdenado();
    await waitFor(() => expect(result.current.carga).toBe("completa"));
    act(() => result.current.setSeleccion(new Set([C_3064_BOLSAS.id])));
    const puerta = retener((url) => url.includes("orden=total"));

    rerender({ orden: POR_TOTAL });
    await waitFor(() => expect(puerta.retenidas()).toBe(1));
    expect(result.current.filas.map((x) => x.id)).toEqual(IDS_FECHA);
    expect([...result.current.seleccion]).toEqual([C_3064_BOLSAS.id]);

    await act(async () => puerta.soltar());
    await waitFor(() => expect(result.current.filas.map((x) => x.id)).toEqual(IDS_TOTAL));
    expect([...result.current.seleccion]).toEqual([C_3064_BOLSAS.id]);
  });

  it("la respuesta de un orden anterior que llega tarde no pisa al vigente", async () => {
    instalarFetchCompras();
    const { result, rerender } = montarOrdenado();
    await waitFor(() => expect(result.current.carga).toBe("completa"));
    const puerta = retener((url) => url.includes("orden=total"));

    rerender({ orden: POR_TOTAL });
    await waitFor(() => expect(puerta.retenidas()).toBe(1));
    rerender({ orden: { orden: "comprobante", sentido: "desc" } });
    await waitFor(() => expect(result.current.filas.map((x) => x.id)).toEqual([...IDS_FECHA].reverse()));
    await act(async () => puerta.soltar());
    expect(result.current.filas.map((x) => x.id)).toEqual([...IDS_FECHA].reverse());
  });

  it("la recarga del listado completo respeta el orden vigente", async () => {
    const f = instalarFetchCompras({ estado: { filas: generarFilas(200) } });
    const { result, rerender } = montarOrdenado();
    await waitFor(() => expect(result.current.carga).toBe("completa"));
    rerender({ orden: POR_TOTAL });
    await waitFor(() => expect(result.current.filas[0]!.montos.total).toBe("1456.78"));
    const antes = f.listados().length;

    const ids = result.current.filas.slice(0, UMBRAL_RECARGA_INDIVIDUAL + 1).map((x) => x.id);
    await act(() => result.current.recargarFilas(ids));

    const nuevas = f.listados().slice(antes).map((l) => consultaDe(l.url));
    expect(nuevas.map((c) => [c.get("orden"), c.get("sentido")])).toEqual([["total", "desc"]]);
    expect(result.current.filas[0]!.montos.total).toBe("1456.78");
  });
});
