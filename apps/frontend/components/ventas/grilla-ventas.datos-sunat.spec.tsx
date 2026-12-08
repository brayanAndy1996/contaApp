import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MENSAJES_DATOS_SUNAT as D } from "../../lib/datos-sunat";
import { comoVentaDto } from "../../pruebas/lupa-ventas";
import { V290, V292 } from "../../pruebas/ventas";
import { GrillaVentas } from "./grilla-ventas";

// Spec 043 · T8b: el botón «Editar datos para SUNAT» de cada fila de la grilla de ventas.

afterEach(cleanup);

describe("GrillaVentas · editar datos para SUNAT", () => {
  it("cada fila ofrece su botón y al pulsarlo entrega esa venta", async () => {
    const alEditarDatos = vi.fn();
    render(<GrillaVentas filas={[V290, V292].map(comoVentaDto)} alEditarDatos={alEditarDatos} />);

    await userEvent.setup().click(screen.getByRole("button", { name: `${D.editarDatos} B001-292` }));

    expect(alEditarDatos).toHaveBeenCalledTimes(1);
    expect(alEditarDatos.mock.calls[0]![0]).toMatchObject({ id: V292.id });
    expect(screen.getAllByRole("button", { name: new RegExp(`^${D.editarDatos} `) })).toHaveLength(2);
  });

  it("error: con el periodo bloqueado queda deshabilitado con el motivo; sin la función no hay botón", () => {
    const { unmount } = render(<GrillaVentas filas={[V290].map(comoVentaDto)} alEditarDatos={vi.fn()} bloqueo="Periodo generado" />);
    const boton = screen.getByRole("button", { name: `${D.editarDatos} B001-290` }) as HTMLButtonElement;
    expect(boton.disabled).toBe(true);
    expect(boton.title).toBe("Periodo generado");
    unmount();

    render(<GrillaVentas filas={[V290].map(comoVentaDto)} />);
    expect(screen.queryByRole("button", { name: new RegExp(`^${D.editarDatos}`) })).toBeNull();
  });
});
