import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MENSAJES_VENTAS as M } from "../../lib/ventas";
import { V290, V_MANUAL } from "../../pruebas/ventas";
import { GrillaVentas } from "./grilla-ventas";

// Spec 059a: el foco no se pierde al cerrar el diálogo de una fila, ni cuando la fila desaparece al recargar.

afterEach(() => cleanup());

const tabla = () => screen.getByRole("table", { name: M.tablaVentas }).closest<HTMLElement>("[tabindex='0']")!;

describe("<GrillaVentas /> · foco de la fila (059a)", () => {
  it("feliz: al quitar la venta que tenía el foco, pasa a la grilla", () => {
    const { rerender } = render(<GrillaVentas filas={[V290, V_MANUAL] as never} alQuitar={vi.fn()} />);
    screen.getByRole("button", { name: M.quitar }).focus();
    rerender(<GrillaVentas filas={[V290] as never} alQuitar={vi.fn()} />);
    expect(document.activeElement).toBe(tabla());
  });

  it("feliz: al excluirla, el foco sigue en el mismo botón, ya como «Restaurar»", () => {
    const excluida = { ...V290, exclusion: { motivo: "Error", por: "u", en: "2026-11-05T15:30:00.000Z" } };
    const props = { alExcluir: vi.fn(), alRestaurar: vi.fn() };
    const { rerender } = render(<GrillaVentas filas={[V290] as never} {...props} />);
    const boton = screen.getByRole("button", { name: M.excluirComprobante("B001-290") });
    boton.focus();
    rerender(<GrillaVentas filas={[excluida] as never} {...props} />);
    expect(screen.getByRole("button", { name: `${M.restaurar} B001-290` })).toBe(boton);
    expect(document.activeElement).toBe(boton);
  });
});
