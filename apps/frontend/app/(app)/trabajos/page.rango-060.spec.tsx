import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reiniciarSesion } from "../../../lib/sesion";
import { TIPO_DESCARGA, instalarFetchPanel, trabajoN } from "../../../pruebas/trabajos";
import Trabajos from "./page";

// Spec 060a · T10 (R-9; CA-6): el panel dice por qué se rechazó la descarga, no una celda vacía.

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/trabajos",
  useSearchParams: () => new URLSearchParams(),
}));

beforeEach(() => reiniciarSesion());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("060a · /trabajos: motivo «rango_no_soportado»", () => {
  it("la fila de la descarga nombra la columna «Nro Final (Rango)»", async () => {
    instalarFetchPanel({
      listado: () => ({ status: 200, cuerpo: [trabajoN(1, TIPO_DESCARGA, "error", "rango_no_soportado")] }),
    });
    render(<Trabajos />);
    const fila = (await screen.findByText("Con error")).closest("tr")!;
    expect(fila.textContent).toContain("Nro Final (Rango)");
  });
});
