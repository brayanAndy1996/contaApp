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
const alertaZapatillas = T.alertaDe(C_5070_ZAPATILLAS.hallazgos.map((h) => h.regla).join(", "));
const textoDe = (i: HTMLElement) => i.textContent!.replace("⚠ ", "");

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
    const ocultas = [alertaZapatillas, MENSAJES_GASTOS.chipSinPuntaje, T.actualizada, M.agregada];
    const mas = screen.getByText("+4").parentElement!;
    expect(mas.getAttribute("title")).toBe(ocultas.join(" · "));
    for (const texto of ocultas) expect(screen.getByText(texto).className).toBe("sr-only");
  });

  // Las dos visibles son las de más peso; el resto queda en «+N», en el mismo orden para el `title` y el lector.
  it.each([
    {
      caso: "3 marcas: excluida y por confirmar quedan a la vista",
      cambios: { origen: "agregada", excluida: true, estadoMontos: "por_confirmar" },
      resaltada: false,
      visibles: [M.excluida, T.porConfirmar],
      ocultas: [M.agregada],
    },
    {
      caso: "3 marcas: por confirmar no lo esconden la alerta ni el gasto",
      cambios: { ...C_5070_ZAPATILLAS, estadoMontos: "por_confirmar" },
      resaltada: false,
      visibles: [T.porConfirmar, alertaZapatillas],
      ocultas: [MENSAJES_GASTOS.chipSinPuntaje],
    },
    {
      caso: "4 marcas: excluida va antes que la alerta",
      cambios: { ...C_5070_ZAPATILLAS, origen: "agregada", excluida: true },
      resaltada: false,
      visibles: [M.excluida, alertaZapatillas],
      ocultas: [MENSAJES_GASTOS.chipSinPuntaje, M.agregada],
    },
    {
      caso: "4 marcas: por revisar primero y actualizada antes que agregada",
      cambios: { ...C_5070_ZAPATILLAS, origen: "agregada", estadoMontos: "por_revisar" },
      resaltada: false,
      visibles: [T.porRevisar, alertaZapatillas],
      ocultas: [MENSAJES_GASTOS.chipSinPuntaje, M.agregada],
    },
    {
      caso: "3 marcas sin alerta: actualizada antes que agregada",
      cambios: { origen: "agregada", excluida: true },
      resaltada: true,
      visibles: [M.excluida, T.actualizada],
      ocultas: [M.agregada],
    },
  ] as const)("$caso", ({ cambios, resaltada, visibles, ocultas }) => {
    render(<ComprobanteCompra fila={filaDe({ ...cambios })} resaltada={resaltada} />);
    expect(insignias().map(textoDe)).toEqual(visibles);
    const mas = screen.getByText(`+${ocultas.length}`).parentElement!;
    expect(mas.getAttribute("title")).toBe(ocultas.join(" · "));
    expect([...mas.querySelectorAll(".sr-only")].map((n) => n.textContent!.trim())).toEqual(ocultas);
  });
});
