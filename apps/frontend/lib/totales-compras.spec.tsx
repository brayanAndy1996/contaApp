import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BASE,
  CLIENTE_ID,
  FILAS_014,
  PERIODO,
  consultaDe,
  filaDe,
  filtrarFilas,
  instalarFetchCompras,
  montosDe,
  retener,
  totalesDe,
  uuidDe,
} from "../pruebas/compras";
import { FILTROS_INICIALES, type FiltrosCompras } from "./compras";
import { reiniciarSesion } from "./sesion";
import { useTotalesCompras } from "./totales-compras";

// Spec 058a (R-2): el pie lo suma el servidor; el navegador lo pide con los filtros del listado y descarta lo viejo.

beforeEach(() => reiniciarSesion());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const TOTALES = `GET ${BASE}/totales`;
const EXCLUIDA = filaDe({
  id: uuidDe(3, 1),
  numero: "9001",
  excluida: true,
  motivo: "Gasto personal",
  montos: montosDe({ biDg: "200.00", igvDg: "36.00" }),
});
const FILAS = [...FILAS_014, EXCLUIDA];
const esperados = (vista: string) =>
  totalesDe(filtrarFilas(FILAS, new URLSearchParams({ vista })));

function montar(activo = true) {
  return renderHook(
    ({ filtros }: { filtros: FiltrosCompras }) =>
      useTotalesCompras({ clienteId: CLIENTE_ID, periodo: PERIODO, activo, filtros }),
    { initialProps: { filtros: FILTROS_INICIALES } },
  );
}

describe("useTotalesCompras", () => {
  it("pide los totales con los filtros, sin límite, cursor ni orden", async () => {
    const f = instalarFetchCompras({ estado: { filas: FILAS } });
    const { result } = montar();

    await waitFor(() => expect(result.current.estado).toBe("listo"));
    expect(result.current.totales).toEqual(esperados("con_igv"));
    const consulta = consultaDe(f.de(TOTALES)[0]!.url);
    expect(consulta.get("vista")).toBe("con_igv");
    for (const sobra of ["limite", "cursor", "orden", "sentido"]) expect(consulta.has(sobra)).toBe(false);
  });

  it("al cambiar de filtro vuelve a pedir y descarta la respuesta vieja que llega tarde", async () => {
    instalarFetchCompras({ estado: { filas: FILAS } });
    const puerta = retener((url) => url.includes("/totales") && url.includes("vista=con_igv"));
    const { result, rerender } = montar();
    await waitFor(() => expect(puerta.retenidas()).toBe(1));

    rerender({ filtros: { ...FILTROS_INICIALES, vista: "excluidas" } });
    await waitFor(() => expect(result.current.totales?.casilleros.total).toBe("236.00"));
    await act(async () => puerta.soltar());
    expect(result.current.totales).toEqual(esperados("excluidas"));
    expect(result.current.estado).toBe("listo");
  });

  it("si falla no inventa cifras y `recargar` lo vuelve a intentar", async () => {
    instalarFetchCompras({
      extra: {
        [TOTALES]: (_llamada, vez) =>
          vez === 1
            ? { status: 500, cuerpo: {} }
            : { status: 200, cuerpo: esperados("con_igv") },
      },
    });
    const { result } = montar();

    await waitFor(() => expect(result.current.estado).toBe("error"));
    expect(result.current.totales).toBeNull();
    await act(() => result.current.recargar());
    await waitFor(() => expect(result.current.estado).toBe("listo"));
    expect(result.current.totales).toEqual(esperados("con_igv"));
  });

  it("inactivo (sin permiso o sin periodo válido) no pide nada", async () => {
    const f = instalarFetchCompras();
    montar(false);
    await act(async () => undefined);
    expect(f.de(TOTALES)).toHaveLength(0);
  });
});
