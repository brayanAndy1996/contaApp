import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FILA_ID, MENSAJES_ARCHIVO as M, previoConErrorDe } from "../../pruebas/archivos";
import { TEXTOS_060 as X } from "../../pruebas/ventas";
import { PrevioArchivo } from "./previo-archivo";

// Spec 060a · T10 (P-5): el aviso `IVAP_NO_CUADRA` del previo sale con nombre, no como código.

afterEach(cleanup);

describe("<PrevioArchivo /> · IVAP_NO_CUADRA", () => {
  it("muestra su nombre, el comprobante y la explicación del servidor", () => {
    const aviso = { filaId: FILA_ID, comprobante: "F001-3", codigo: "IVAP_NO_CUADRA", explicacion: "Explicación del servidor." };
    render(<PrevioArchivo previo={previoConErrorDe({ errores: [], avisos: [aviso as never] })} libro="ventas" />);

    const avisos = screen.getByRole("region", { name: M.tituloAvisos });
    expect(within(avisos).getByText(X.codigoIvapPrevio)).toBeTruthy();
    expect(avisos.textContent).toContain("F001-3");
    expect(avisos.textContent).toContain(aviso.explicacion);
    expect(avisos.textContent).not.toContain("IVAP_NO_CUADRA");
  });
});

describe("<PrevioArchivo /> · DESCUENTO_SIN_IGV (P-7)", () => {
  it("muestra su nombre, el comprobante y la explicación del servidor", () => {
    const aviso = { filaId: FILA_ID, comprobante: "F001-1", codigo: "DESCUENTO_SIN_IGV", explicacion: X.descuentoSinIgv };
    render(<PrevioArchivo previo={previoConErrorDe({ errores: [], avisos: [aviso as never] })} libro="ventas" />);

    const avisos = screen.getByRole("region", { name: M.tituloAvisos });
    expect(within(avisos).getByText(X.codigoDescuentoPrevio)).toBeTruthy();
    expect(avisos.textContent).toContain("F001-1");
    expect(avisos.textContent).toContain(X.descuentoSinIgv);
    expect(avisos.textContent).not.toContain("DESCUENTO_SIN_IGV");
  });
});
