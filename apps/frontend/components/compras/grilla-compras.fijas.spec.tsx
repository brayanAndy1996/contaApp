import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { C_1040_ISC, C_3064_BOLSAS, MENSAJES_COMPRAS as M } from "../../pruebas/compras";
import { COLUMNAS_OCULTABLES } from "../../lib/columnas-compras";
import { GrillaCompras } from "./grilla-compras";

// Spec 058a (usuario, 2026-12-26): entre 1024 y 1440 px quedan fijas solo la casilla, el comprobante y el total; por
// encima sigue 015 P-8 y por debajo no se fija nada. jsdom no mide: `matchMedia` se simula con un ancho de ventana.

let ancho = 0;
const oyentes = new Set<() => void>();

const cumple = (consulta: string): boolean => {
  const max = /max-width: (\d+)px/.exec(consulta);
  const min = /min-width: (\d+)px/.exec(consulta);
  return (!max || ancho <= Number(max[1])) && (!min || ancho >= Number(min[1]));
};

beforeEach(() => {
  oyentes.clear();
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(6000);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(480);
  vi.stubGlobal("matchMedia", (consulta: string) => ({
    get matches() {
      return cumple(consulta);
    },
    media: consulta,
    addEventListener: (_: string, f: () => void) => oyentes.add(f),
    removeEventListener: (_: string, f: () => void) => oyentes.delete(f),
  }));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function montar(px: number) {
  ancho = px;
  render(
    <GrillaCompras
      filas={[C_1040_ISC, C_3064_BOLSAS]}
      cargando={false}
      seleccion={new Set<string>()}
      alCambiarSeleccion={vi.fn()}
      renderAcciones={(f) => <span>acciones {f.numero}</span>}
      alAbrirHistorial={vi.fn()}
      totales={{ totales: null, estado: "cargando", alReintentar: vi.fn() }}
    />,
  );
}

const redimensionar = (px: number) =>
  act(() => {
    ancho = px;
    for (const f of [...oyentes]) f();
  });

/** Celdas de la primera fila que casa con el selector (la primera fila de datos, o el pie). */
const celdas = (fila: string): HTMLElement[] => [
  ...document.querySelector(fila)!.querySelectorAll<HTMLElement>("[data-col]"),
];
const fijas = (fila: string): string[] =>
  celdas(fila)
    .filter((c) => c.style.position === "sticky")
    .map((c) => c.dataset.col!);
const orden = (fila: string): string[] => celdas(fila).map((c) => c.dataset.col!);
const grupos = (): string[] =>
  [...document.querySelector('[role="row"][aria-rowindex="1"]')!.children].map((c) => c.textContent ?? "");

const AMPLIA = ["seleccionar", "tipo", "comprobante", "proveedor", "total", "lupa", "acciones"];
const MEDIA = ["seleccionar", "comprobante", "total"];

describe("<GrillaCompras /> · columnas fijas según el ancho (058a)", () => {
  it.each([
    [1023, []],
    [1024, MEDIA],
    [1366, MEDIA],
    [1440, MEDIA],
    [1441, AMPLIA],
  ])("a %i px quedan fijas las que tocan, en las filas y en el pie", (px, esperadas) => {
    montar(px);
    expect(fijas("[data-fila]")).toEqual(esperadas);
    expect(fijas("[data-pie]")).toEqual(esperadas);
    // El pie sigue columna a columna el orden de las filas.
    expect(orden("[data-pie]")).toEqual(orden("[data-fila]"));
  });

  it("en el rango medio el total va al final, tras lupa y acciones, y los grupos nombran lo que abarcan", () => {
    montar(1366);
    const columnas = orden("[data-pie]");
    expect(columnas.slice(0, 4)).toEqual(["seleccionar", "comprobante", "tipo", "proveedor"]);
    expect(columnas.slice(-3)).toEqual(["lupa", "acciones", "total"]);
    const titulos = grupos();
    expect(titulos.slice(0, 3)).toEqual(["Comprobante", "Tipo y proveedor", "Datos"]);
    expect(titulos.slice(-2)).toEqual(["Acciones", "Total"]);
    const grilla = screen.getByRole("grid", { name: M.tablaCompras });
    expect(grilla.style.scrollPaddingLeft).toBe("260px");
    expect(grilla.style.scrollPaddingRight).toBe("130px");
  });

  it.each([1023, 1441])("fuera del rango (%i px) los grupos y el desplazamiento siguen como antes", (px) => {
    montar(px);
    expect(grupos()).not.toContain("Tipo y proveedor");
    expect(screen.getByRole("grid", { name: M.tablaCompras }).style.scrollPaddingLeft).toBe("");
  });

  it("al redimensionar cambian sin recargar", () => {
    montar(1441);
    expect(fijas("[data-fila]")).toEqual(AMPLIA);
    redimensionar(1366);
    expect(fijas("[data-fila]")).toEqual(MEDIA);
    redimensionar(390);
    expect(fijas("[data-fila]")).toEqual([]);
    redimensionar(1600);
    expect(fijas("[data-fila]")).toEqual(AMPLIA);
  });

  it("el rango medio no permite ocultar ninguna columna más", () => {
    for (const id of AMPLIA) expect(COLUMNAS_OCULTABLES).not.toContain(id);
  });
});
