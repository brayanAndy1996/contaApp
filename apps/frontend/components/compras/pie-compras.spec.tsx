import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MENSAJES_COMPRAS as M, TEXTOS_058, montosDe } from "../../pruebas/compras";
import { PieCompras, type PropsPieCompras } from "./pie-compras";

// Spec 058a (R-2): el pie muestra lo que sumó el servidor, con sus avisos; si falla, no calcula nada.

afterEach(() => cleanup());

const COLUMNAS = ["comprobante", "fecha", "biDg", "igvDg", "isc", "total"].map((id) => ({ id, ancho: 112 }));
const CASILLEROS = montosDe({ biDg: "1234.50", igvDg: "222.21", isc: "770.00" });

function montar(extra: Partial<PropsPieCompras> = {}) {
  const props: PropsPieCompras = {
    columnas: COLUMNAS,
    totales: { n: 3, casilleros: CASILLEROS, porConfirmar: 0, sinConvertir: 0 },
    estado: "listo",
    alReintentar: vi.fn(),
    ...extra,
  };
  render(<PieCompras {...props} />);
  return props;
}
const pie = () => document.querySelector<HTMLElement>("[data-pie]")!;
const celda = (columna: string) => pie().querySelector<HTMLElement>(`[data-col="${columna}"]`)!;

describe("<PieCompras />", () => {
  it("una celda por columna, con los montos en miles y sin avisos de más", () => {
    montar();
    expect(pie().getAttribute("role")).toBe("row");
    expect([...pie().querySelectorAll("[data-col]")].map((c) => c.getAttribute("data-col"))).toEqual(
      COLUMNAS.map((c) => c.id),
    );
    expect(pie().textContent).toContain(TEXTOS_058.totales);
    expect(celda("biDg").textContent).toBe("1,234.50");
    expect(celda("igvDg").textContent).toBe("222.21");
    expect(celda("isc").textContent).toBe("770.00");
    expect(celda("total").textContent).toBe("2,226.71");
    expect(pie().textContent).not.toContain("por confirmar");
    expect(pie().textContent).not.toContain("sin tipo de cambio");
  });

  it("avisa cuántas van por confirmar y cuántas no suman por falta de tipo de cambio", () => {
    montar({ totales: { n: 3, casilleros: CASILLEROS, porConfirmar: 1, sinConvertir: 2 } });
    expect(pie().textContent).toContain("1 por confirmar");
    expect(pie().textContent).toContain("2 sin tipo de cambio");
  });

  it("si fallaron lo dice, sin cifras, y ofrece «Reintentar»", async () => {
    const props = montar({ totales: null, estado: "error" });
    expect(pie().textContent).toContain(TEXTOS_058.errorTotales);
    expect(pie().textContent).not.toMatch(/\d\.\d\d/);
    await userEvent.setup().click(screen.getByRole("button", { name: M.reintentar }));
    expect(props.alReintentar).toHaveBeenCalledTimes(1);
  });

  it("mientras carga no muestra cifras", () => {
    montar({ totales: null, estado: "cargando" });
    expect(pie().textContent).not.toMatch(/\d\.\d\d/);
  });
});
