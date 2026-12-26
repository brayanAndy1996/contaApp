import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { MENSAJES_GASTOS } from "../../lib/gastos";
import { C_5070_ZAPATILLAS, MENSAJES_COMPRAS as M, filaDe } from "../../pruebas/compras";
import { TEXTOS_GRILLA as T } from "./columnas-compras";
import { ComprobanteCompra } from "./comprobante-compra";

// Spec 058a: la fila tiene alto fijo, así que el número no puede encogerse ni cortarse por las marcas. jsdom no mide:
// se fijan las clases que lo aseguran y que ninguna marca se pierda.

afterEach(cleanup);

const insignias = () => [...document.querySelectorAll<HTMLElement>("[data-slot=badge]")];
const numero = (texto: string) => screen.getByText(texto);

describe("ComprobanteCompra", () => {
  it("sin marcas solo pinta el número", () => {
    render(<ComprobanteCompra fila={filaDe({ numero: "7" })} resaltada={false} />);
    expect(numero("F001-7").className).toContain("shrink-0");
    expect(insignias()).toHaveLength(0);
  });

  it("con una marca conserva su alto de siempre y no hay «+N»", () => {
    render(<ComprobanteCompra fila={filaDe({ numero: "7", origen: "agregada" })} resaltada={false} />);
    expect(insignias().map((i) => i.textContent)).toEqual([M.agregada]);
    expect(insignias()[0]!.className).toContain("h-5");
    expect(document.body.textContent).not.toContain("+");
  });

  it("con dos marcas van en dos líneas bajas, en una sola línea de texto cada una", () => {
    render(<ComprobanteCompra fila={C_5070_ZAPATILLAS} resaltada={false} />);
    expect(numero("F001-5070").className).toContain("leading-4");
    expect(insignias()).toHaveLength(2);
    for (const i of insignias()) {
      expect(i.className).toContain("h-4");
      expect(i.className).not.toContain("h-auto");
    }
    const gasto = screen.getByText(MENSAJES_GASTOS.chipSinPuntaje);
    expect(gasto.className).toContain("truncate");
    expect(gasto.closest("[data-slot=badge]")!.getAttribute("title")).toBe(MENSAJES_GASTOS.chipSinPuntaje);
  });

  it("con más de dos, las que no caben se cuentan en «+N» y su texto se anuncia y sale al pasar el cursor", () => {
    const fila = filaDe({ ...C_5070_ZAPATILLAS, origen: "agregada", excluida: true, estadoMontos: "por_revisar" });
    render(<ComprobanteCompra fila={fila} resaltada />);
    expect(insignias()).toHaveLength(2);
    const ocultas = [M.agregada, M.excluida, T.porRevisar, T.actualizada];
    const mas = screen.getByText("+4").parentElement!;
    expect(mas.getAttribute("title")).toBe(ocultas.join(" · "));
    for (const texto of ocultas) expect(screen.getByText(texto).className).toBe("sr-only");
  });
});
