import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MENSAJES_COMPRAS as M } from "../../pruebas/compras";
import { OrdenarPor } from "./orden-compras";
import { PieCompras } from "./pie-compras";
import { SelectorColumnas } from "./selector-columnas";

// Spec 058a: piezas de la grilla en celular (44 px táctiles) y teclado del desplegable y del pie. jsdom no mide el
// diseño: se fijan las clases que producen el alto.

afterEach(() => cleanup());

describe("piezas de la grilla · táctil y teclado", () => {
  it("«Columnas» y sus casillas miden 44 px bajo 1024 px; Esc cierra y devuelve el foco", async () => {
    const usuario = userEvent.setup();
    render(<SelectorColumnas ocultas={[]} alCambiar={vi.fn()} />);
    const boton = screen.getByRole("button", { name: "Columnas" });
    expect(boton.className).toContain("max-lg:h-11");

    await usuario.click(boton);
    const casilla = screen.getByRole("checkbox", { name: "Glosa" });
    expect(casilla.closest("label")!.className).toContain("min-h-11");

    casilla.focus();
    await usuario.keyboard("{Escape}");
    expect(screen.queryByRole("group")).toBeNull();
    expect(document.activeElement).toBe(boton);
  });

  it("al salir con Tab o pulsar fuera, el desplegable se cierra", async () => {
    const usuario = userEvent.setup();
    render(
      <>
        <SelectorColumnas ocultas={[]} alCambiar={vi.fn()} />
        <button type="button">Fuera</button>
      </>,
    );
    const boton = screen.getByRole("button", { name: "Columnas" });

    await usuario.click(boton);
    await usuario.click(screen.getByRole("button", { name: "Fuera" }));
    expect(screen.queryByRole("group")).toBeNull();

    await usuario.click(boton);
    screen.getAllByRole("checkbox").at(-1)!.focus();
    await usuario.tab();
    expect(screen.queryByRole("group")).toBeNull();
  });

  it("las listas de orden miden 44 px bajo 1024 px", () => {
    render(<OrdenarPor orden="fecha" sentido="asc" alCambiar={vi.fn()} />);
    for (const lista of screen.getAllByRole("combobox")) expect(lista.className).toContain("max-lg:h-11");
  });

  it("«Reintentar» del pie mide 44 px, anuncia el fallo y responde al teclado", async () => {
    const alReintentar = vi.fn();
    const usuario = userEvent.setup();
    render(
      <PieCompras
        columnas={[{ id: "comprobante", ancho: 216 }]}
        totales={null}
        estado="error"
        alReintentar={alReintentar}
      />,
    );
    expect(screen.getByRole("alert").textContent).toBe("No se pudieron calcular los totales");
    const boton = screen.getByRole("button", { name: M.reintentar });
    expect(boton.className).toContain("max-lg:h-11");
    await usuario.tab();
    await usuario.keyboard("{Enter}");
    expect(alReintentar).toHaveBeenCalledTimes(1);
  });
});
