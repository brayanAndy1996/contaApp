import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MENSAJES_LUPA_VENTA as L } from "../../lib/lupa-ventas";
import { comoVentaDto } from "../../pruebas/lupa-ventas";
import { V290, V292 } from "../../pruebas/ventas";
import { GrillaVentas } from "./grilla-ventas";

// Spec 034 · T5 (nivel C; CA-1): el botón de lupa de cada fila de la grilla. Feliz: abre la lupa de esa venta.
// Error: sin la función que abre la lupa no se ofrece el botón.

afterEach(cleanup);

describe("GrillaVentas · lupa por fila", () => {
  it("cada fila ofrece su lupa y al pulsarla entrega esa venta", async () => {
    const alAbrirLupa = vi.fn();
    render(<GrillaVentas filas={[V290, V292].map(comoVentaDto)} alAbrirLupa={alAbrirLupa} />);

    await userEvent.setup().click(screen.getByRole("button", { name: L.abrir("B001-292") }));

    expect(alAbrirLupa).toHaveBeenCalledTimes(1);
    expect(alAbrirLupa.mock.calls[0]![0]).toMatchObject({ id: V292.id });
    expect(screen.getAllByRole("button", { name: /^Ver comprobante / })).toHaveLength(2);
  });

  it("error: sin `alAbrirLupa` no hay botón de lupa", () => {
    render(<GrillaVentas filas={[V290].map(comoVentaDto)} />);

    expect(screen.queryByRole("button", { name: /^Ver comprobante / })).toBeNull();
  });
});
