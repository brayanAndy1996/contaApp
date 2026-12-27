import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MENSAJES_VENTAS as M, serieDe, type SerieVista } from "../../pruebas/ventas";
import { CorrelatividadVentas } from "./correlatividad-ventas";

// Spec 059a (R-3; CA-2): la excluida cuenta como presente. La serie completa lo dice en la misma línea
// («Numeración completa · 1 excluida: F001-11»); con faltantes, las excluidas van en una línea aparte.
// Formato de la lista fijado aquí: claves `SERIE-numero` separadas por «, » y, con más de 10, « y N más».

afterEach(() => cleanup());

function grupo(serie: SerieVista): HTMLElement {
  render(<CorrelatividadVentas correlatividad={{ series: [serie] }} puedeClasificar />);
  return screen.getByRole("group", { name: M.nombreSerie(serie.tipo, serie.serie) });
}
/** Algún elemento del grupo cuyo texto entero es `texto` (una línea propia). */
const linea = (donde: HTMLElement, texto: string): boolean =>
  Array.from(donde.querySelectorAll("*")).some((el) => el.textContent === texto);

const excluidas = (total: number, numeros: string[]) => ({ excluidas: { total, numeros } });

describe("<CorrelatividadVentas /> · excluidas (059a)", () => {
  it("CA-2: completa con una excluida: «Numeración completa · 1 excluida: F001-11», nunca «Falta»", () => {
    const g = grupo(serieDe("01", "F001", [], excluidas(1, ["11"])));
    expect(linea(g, "Numeración completa · 1 excluida: F001-11")).toBe(true);
    expect(g.textContent).not.toContain("Falta");
    expect(screen.getByText(M.porRevisar(0))).toBeTruthy();
  });

  it("caso real: la boleta B001-291 excluida no se reporta como faltante", () => {
    const g = grupo(serieDe("03", "B001", [], excluidas(1, ["291"])));
    expect(linea(g, "Numeración completa · 1 excluida: B001-291")).toBe(true);
    expect(g.textContent).not.toContain(M.faltaUno("B001-291"));
  });

  it("con dos, en plural y en el orden que llegan", () => {
    const g = grupo(serieDe("01", "F001", [], excluidas(2, ["11", "12"])));
    expect(linea(g, "Numeración completa · 2 excluidas: F001-11, F001-12")).toBe(true);
  });

  it("con 12 lista las 10 que manda el servidor y «y 2 más»", () => {
    const numeros = Array.from({ length: 10 }, (_, i) => String(i + 1));
    const g = grupo(serieDe("01", "F001", [], excluidas(12, numeros)));
    const lista = numeros.map((n) => `F001-${n}`).join(", ");
    expect(linea(g, `Numeración completa · 12 excluidas: ${lista} y 2 más`)).toBe(true);
  });

  it("con faltantes: el «Falta» sigue y las excluidas van en una línea aparte, sin «Numeración completa»", () => {
    const g = grupo(
      serieDe("01", "F001", [{ desde: 13, hasta: 13, estado: "pendiente" }], excluidas(1, ["11"])),
    );
    expect(linea(g, M.faltaUno("F001-13"))).toBe(true);
    expect(linea(g, "1 excluida: F001-11")).toBe(true);
    expect(g.textContent).not.toContain(M.numeracionCompleta);
    expect(screen.getByText(M.porRevisar(1))).toBeTruthy();
  });

  it("sin excluidas la serie completa dice solo «Numeración completa»", () => {
    const g = grupo(serieDe("01", "F001"));
    expect(linea(g, M.numeracionCompleta)).toBe(true);
    expect(g.textContent).not.toContain("excluida");
  });
});
