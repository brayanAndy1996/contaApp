import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ArmazonLupa } from "./armazon-lupa";

// Spec 034 · T2 (nivel C; D-6, CA-6, CA-10): el armazón compartido del modal. Caso feliz: ← → cambian de
// comprobante en el orden recibido y Esc cierra y devuelve el foco. Caso de error: si no hay origen de foco
// (nada enfocado al abrir) el armazón no falla.

afterEach(cleanup);

const TEXTOS = {
  titulo: "Comprobante F001-1",
  cerrar: "Cerrar",
  anterior: "Anterior",
  siguiente: "Siguiente",
  posicion: (i: number, n: number) => `${i} de ${n}`,
  ayudaTeclado: "← → cambian · Esc cierra",
};

function Prueba({ alCerrar, orden = ["a", "b", "c"] }: { alCerrar: () => void; orden?: string[] }) {
  const [actual, setActual] = useState("b");
  return (
    <ArmazonLupa
      idTitulo="t"
      textos={TEXTOS}
      actualId={actual}
      orden={orden}
      alCambiar={setActual}
      alCerrar={alCerrar}
    >
      <p>{`Actual ${actual}`}</p>
    </ArmazonLupa>
  );
}

describe("ArmazonLupa · caso feliz", () => {
  it("← → recorren el orden sin cerrar, Esc cierra y el foco vuelve a quien abrió", async () => {
    const usuario = userEvent.setup();
    const origen = document.createElement("button");
    document.body.appendChild(origen);
    origen.focus();
    const alCerrar = vi.fn();
    const { unmount } = render(<Prueba alCerrar={alCerrar} />);

    const dialogo = screen.getByRole("dialog", { name: TEXTOS.titulo });
    expect(document.activeElement).toBe(dialogo);
    expect(screen.getByText("2 de 3")).toBeTruthy();

    await usuario.keyboard("{ArrowRight}");
    expect(screen.getByText("Actual c")).toBeTruthy();
    await usuario.keyboard("{ArrowRight}");
    expect(screen.getByText("Actual c")).toBeTruthy();
    await usuario.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(screen.getByText("Actual a")).toBeTruthy();
    expect(alCerrar).not.toHaveBeenCalled();

    await usuario.keyboard("{Escape}");
    expect(alCerrar).toHaveBeenCalledTimes(1);

    unmount();
    expect(document.activeElement).toBe(origen);
    origen.remove();
  });
});

describe("ArmazonLupa · caso de error", () => {
  it("sin origen de foco no falla al abrir ni al cerrar", () => {
    (document.activeElement as HTMLElement | null)?.blur();
    const { unmount } = render(<Prueba alCerrar={vi.fn()} />);
    expect(document.activeElement).toBe(screen.getByRole("dialog"));
    expect(() => unmount()).not.toThrow();
  });

  it("un comprobante fuera del orden no muestra navegación y Enter no hace nada", async () => {
    const usuario = userEvent.setup();
    const alCerrar = vi.fn();
    render(<Prueba alCerrar={alCerrar} orden={["x"]} />);
    expect(screen.queryByRole("button", { name: TEXTOS.anterior })).toBeNull();
    await usuario.keyboard("{Enter}");
    expect(alCerrar).not.toHaveBeenCalled();
  });
});
