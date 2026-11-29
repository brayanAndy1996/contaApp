import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reiniciarSesion } from "../../../lib/sesion";
import { MENSAJES_ACCESO, celdas, esperarFila } from "../../../pruebas/acceso";
import { ESTUDIOS_036 } from "../../../pruebas/estudios-036";
import { PLANES } from "../../../pruebas/planes";
import {
  crearRouterFalso,
  instalarFetchFalso,
  sesionDe,
  type Manejador,
} from "../../../pruebas/soporte";

const router = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
  back: vi.fn(),
  forward: vi.fn(),
  prefetch: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/admin",
  useSearchParams: () => new URLSearchParams(),
}));

import AdminEstudios from "./page";

// Spec 036 (T5, CA-3, CA-4, CA-7): columnas de uso y vencimiento en /admin, marca «vencida» (P-3), precarga de
// «RUCs adicionales» con el valor vigente (P-4) y error de carga del GET con role=alert.

function rutas(extra: Record<string, Manejador> = {}): Record<string, Manejador> {
  return {
    "GET /api/auth/sesion": { status: 200, cuerpo: sesionDe(null, "csrf-admin") },
    "GET /api/plataforma/yo": { status: 200, cuerpo: { admin: true } },
    "GET /api/plataforma/estudios": { status: 200, cuerpo: ESTUDIOS_036 },
    "GET /api/plataforma/planes": { status: 200, cuerpo: PLANES },
    ...extra,
  };
}

describe("/admin · columnas de la spec 036", () => {
  beforeEach(() => {
    Object.assign(router, crearRouterFalso());
    reiniciarSesion();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("muestra RUCs, usuarios, último uso, vencimiento con «vencida» y precarga los RUCs adicionales", async () => {
    instalarFetchFalso(rutas());
    const { container } = render(<AdminEstudios />);

    const uno = await esperarFila("Estudio Uno");
    const c1 = celdas(uno);
    expect(c1).toContain("activa");
    expect(c1).toContain("7 / 12");
    expect(c1).toContain("3 / 5");
    expect(c1.some((t) => /^20\/11\/26, 10:30 a\. m\.$/.test(t))).toBe(true);
    expect((within(uno).getByLabelText("RUCs adicionales") as HTMLInputElement).value).toBe("2");

    const dos = await esperarFila("Estudio Dos");
    const c2 = celdas(dos);
    expect(c2).toContain("prueba");
    expect(c2).toContain("1 / 1");
    expect(c2).toContain("Nunca");
    expect(c2).toContain("1/10/2026 (vencida)");

    const tres = celdas(await esperarFila("Estudio Tres"));
    expect(tres).toContain("15/1/2099");
    expect(tres).toContain("2 / sin tope");
    expect(tres.join("|")).not.toContain("vencida");

    // Fuera de prueba la columna «Vence la prueba» queda vacía.
    expect(c1.join("|")).not.toContain("vencida");

    const cuatro = celdas(await esperarFila("Estudio Cuatro"));
    expect(cuatro).toContain("Sin plan");
    expect(cuatro).toContain("4 / —");
    expect(cuatro).toContain("—");
    expect(cuatro).toContain("Nunca");
    expect(
      (within(await esperarFila("Estudio Cuatro")).getByLabelText("RUCs adicionales") as HTMLInputElement).value,
    ).toBe("0");
    expect(container.textContent).not.toMatch(/null|undefined|NaN/);
    for (const columna of ["RUCs", "Usuarios", "Último uso", "Vence la prueba"]) {
      expect(screen.getByRole("columnheader", { name: columna })).toBeTruthy();
    }
  });

  it("si falla la carga de estudios muestra un aviso con role=alert, sin eco del servidor", async () => {
    instalarFetchFalso(
      rutas({
        "GET /api/plataforma/estudios": { status: 500, cuerpo: { codigo: "fallo_interno" } },
      }),
    );
    render(<AdminEstudios />);
    const alerta = await screen.findByRole("alert");
    expect(within(alerta).getByText(MENSAJES_ACCESO.errorGeneral)).toBeTruthy();
    expect(alerta.textContent).not.toContain("fallo_interno");
  });
});
