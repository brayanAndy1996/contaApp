import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reiniciarSesion } from "../../../../../lib/sesion";
import { MENSAJES_VENTAS as M } from "../../../../../lib/ventas";
import { BASE, PERIODO, PERMISOS, instalarFetchVentas, paginaDe, resumenDe } from "../../../../../pruebas/ventas";
import Pagina from "./page";

// Spec 059a (R-6): un periodo sin ventas se exporta igual que en compras (el servidor manda las dos hojas solo con la
// cabecera), y sin un periodo válido el botón no se puede pulsar.

const busqueda = vi.hoisted(() => ({ actual: new URLSearchParams() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/clientes/c-1/ventas",
  useSearchParams: () => busqueda.actual,
  useParams: () => ({ clienteId: "c-1" }),
}));

const EXCEL = `${BASE}/exportar.xlsx`;

function montar(periodo: string) {
  busqueda.actual = new URLSearchParams(periodo === "" ? "" : `periodo=${periodo}`);
  instalarFetchVentas({
    permisos: PERMISOS.lectura,
    estado: { pagina: paginaDe([]), resumen: { ...resumenDe([], {}), estado: "abierto", excluidas: 0 } },
  });
  const delegado = globalThis.fetch;
  const pedidos: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (entrada: RequestInfo | URL, init?: RequestInit) => {
      if (String(entrada) !== EXCEL) return delegado(entrada, init);
      pedidos.push(String(entrada));
      return new Response("solo-cabeceras", { status: 200 });
    }),
  );
  render(<Pagina />);
  return pedidos;
}

beforeEach(() => reiniciarSesion());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Ventas · «Exportar a Excel» sin ventas (059a)", () => {
  it("feliz: con el periodo sin ventas se exporta igual", async () => {
    Object.assign(URL, { createObjectURL: vi.fn(() => "blob:excel-1"), revokeObjectURL: vi.fn() });
    const clic = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    const pedidos = montar(PERIODO);
    await screen.findByText(M.sinVentas);
    await userEvent.setup().click(screen.getByRole("button", { name: M.exportar }));
    await vi.waitFor(() => expect(clic).toHaveBeenCalledTimes(1));
    expect(pedidos).toEqual([EXCEL]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("error: sin periodo el botón está deshabilitado y no pide nada", async () => {
    const pedidos = montar("");
    const boton = (await screen.findByRole("button", { name: M.exportar })) as HTMLButtonElement;
    expect(boton.disabled).toBe(true);
    expect(pedidos).toEqual([]);
  });
});
