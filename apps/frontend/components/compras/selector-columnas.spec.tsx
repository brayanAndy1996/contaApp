import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MENSAJES_COMPRAS as M } from "../../pruebas/compras";
import { SelectorColumnas } from "./selector-columnas";

// Spec 058a (R-3, P-6): botón «Columnas» con una casilla por columna no fija; se usa con teclado.

afterEach(() => cleanup());

describe("<SelectorColumnas />", () => {
  it("con teclado: abre, marca las visibles, no ofrece las fijas y avisa lo que queda oculto", async () => {
    const alCambiar = vi.fn();
    const usuario = userEvent.setup();
    render(<SelectorColumnas ocultas={["glosa", "origen"]} alCambiar={alCambiar} />);

    const boton = screen.getByRole("button", { name: "Columnas" });
    expect(boton.getAttribute("aria-expanded")).toBe("false");
    await usuario.tab();
    expect(document.activeElement).toBe(boton);
    await usuario.keyboard("{Enter}");
    expect(boton.getAttribute("aria-expanded")).toBe("true");

    const grupo = within(screen.getByRole("group", { name: "Columnas visibles" }));
    const casilla = (name: string) => grupo.getByRole("checkbox", { name }) as HTMLInputElement;
    expect(casilla("Glosa").checked).toBe(false);
    expect(casilla("Origen").checked).toBe(false);
    for (const visible of ["Vencimiento", "Tipo de cambio", "Estado", M.columnas.fecha, M.casilleros.isc]) {
      expect(casilla(visible).checked).toBe(true);
    }
    for (const fija of [M.columnas.tipo, M.columnas.comprobante, M.columnas.proveedor, M.casilleros.total, M.columnas.acciones]) {
      expect(grupo.queryByRole("checkbox", { name: fija })).toBeNull();
    }

    casilla("Glosa").focus();
    await usuario.keyboard(" ");
    expect(alCambiar).toHaveBeenLastCalledWith(["origen"]);
    casilla(M.casilleros.isc).focus();
    await usuario.keyboard(" ");
    expect([...alCambiar.mock.lastCall![0]].sort()).toEqual(["glosa", "isc", "origen"]);
  });
});
