import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FILA_ID, MENSAJES_ARCHIVO as M, previoDe } from "../../pruebas/archivos";
import { TEXTOS_059 as T } from "../../pruebas/ventas";
import { PrevioArchivo } from "./previo-archivo";

// Spec 059a (R-3): el previo de ventas avisa del salto ante SUNAT en la lista de excluidas.

afterEach(() => cleanup());

describe("<PrevioArchivo /> · excluidas de ventas (059a)", () => {
  it("lista la excluida con su motivo y avisa del salto en la numeración", () => {
    const previo = previoDe({
      excluidas: [{ filaId: FILA_ID, comprobante: "F001-11", motivo: "Sin motivo registrado" }],
    });
    render(<PrevioArchivo previo={previo} libro="ventas" />);
    const seccion = screen.getByRole("region", { name: M.tituloExcluidas });
    expect(within(seccion).getByText(T.previoExcluidas)).toBeTruthy();
    expect(within(seccion).getByText("F001-11")).toBeTruthy();
    expect(within(seccion).getByText(M.excluidaMotivo("Sin motivo registrado"))).toBeTruthy();
  });

  it("error: un motivo de 200 caracteres sin espacios parte línea y se lee entero", () => {
    const motivo = "x".repeat(200);
    const previo = previoDe({ excluidas: [{ filaId: FILA_ID, comprobante: "F001-11", motivo }] });
    render(<PrevioArchivo previo={previo} libro="ventas" />);
    const texto = screen.getByText(M.excluidaMotivo(motivo));
    // jsdom no mide el ancho: se fija la regla que deja cortar la palabra y que no lo recorta.
    expect(texto.classList.contains("wrap-anywhere")).toBe(true);
    expect(texto.className).not.toMatch(/truncate|line-clamp/);
  });
});
