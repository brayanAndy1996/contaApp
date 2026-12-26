import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ORDENES_COMPRAS } from "@contapp/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OrdenarPor } from "./orden-compras";

// Spec 058a (R-3): la lista «Ordenar por» sirve con teclado y en celular (listas nativas).

afterEach(() => cleanup());

describe("<OrdenarPor />", () => {
  it("ofrece todas las columnas ordenables, muestra el orden vigente y avisa los cambios", async () => {
    const alCambiar = vi.fn();
    const usuario = userEvent.setup();
    render(<OrdenarPor orden="fecha" sentido="asc" alCambiar={alCambiar} />);

    const columna = screen.getByRole("combobox", { name: "Ordenar por" }) as HTMLSelectElement;
    const sentido = screen.getByRole("combobox", { name: "Sentido" }) as HTMLSelectElement;
    expect(columna.value).toBe("fecha");
    expect(sentido.value).toBe("asc");
    const valores = within(columna).getAllByRole("option").map((o) => (o as HTMLOptionElement).value);
    expect([...valores].sort()).toEqual([...ORDENES_COMPRAS].sort());

    await usuario.selectOptions(columna, "vencimiento");
    expect(alCambiar).toHaveBeenLastCalledWith({ orden: "vencimiento", sentido: "asc" });
    await usuario.selectOptions(sentido, "Descendente");
    expect(alCambiar).toHaveBeenLastCalledWith({ orden: "fecha", sentido: "desc" });
  });
});
