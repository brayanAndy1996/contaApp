import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MENSAJES } from "../../../../lib/acceso";
import { MENSAJES_CATALOGO as L } from "../../../../lib/catalogo";
import { reiniciarSesion } from "../../../../lib/sesion";
import { MENSAJES_CATALOGO as M, RUTA_CATALOGO, RUTA_SENALES } from "../../../../pruebas/catalogo";
import { RUTA_PLATAFORMA_YO } from "../../../../pruebas/gastos";
import { crearRouterFalso, instalarFetchFalso, sesionDe } from "../../../../pruebas/soporte";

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
  usePathname: () => "/admin/catalogo",
  useSearchParams: () => new URLSearchParams(),
}));

import AdminCatalogo from "./page";

// Spec 033 (T20, cobertura): estados de la página `/admin/catalogo` que `page.spec.tsx` no recorre: «Cargando…» mientras se comprueba
// el alta de plataforma y el aviso general cuando esa comprobación falla por algo que no es un 403 (sin formulario ni datos).
beforeEach(() => {
  Object.assign(router, crearRouterFalso());
  reiniciarSesion();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("/admin/catalogo · estados de acceso", () => {
  it("mientras se comprueba el alta: «Cargando…» y ninguna acción", async () => {
    instalarFetchFalso({
      "GET /api/auth/sesion": { status: 200, cuerpo: sesionDe(null, "csrf-admin") },
      [RUTA_PLATAFORMA_YO]: { status: 200, cuerpo: { admin: true } },
      [RUTA_CATALOGO]: { status: 200, cuerpo: { proveedores: [] } },
      [RUTA_SENALES]: { status: 200, cuerpo: { senales: [] } },
    });
    render(<AdminCatalogo />);
    expect(screen.getByText(L.cargando)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(await screen.findByRole("heading", { name: L.tituloPagina })).toBeTruthy();
  });

  it("500 al comprobar el alta (no es un 403): aviso general, sin formulario, tablas ni peticiones del catálogo", async () => {
    const f = instalarFetchFalso({
      "GET /api/auth/sesion": { status: 200, cuerpo: sesionDe(null, "csrf-admin") },
      [RUTA_PLATAFORMA_YO]: { status: 500, cuerpo: { codigo: "interno" } },
    });
    render(<AdminCatalogo />);
    expect(await screen.findByText(MENSAJES.errorGeneral)).toBeTruthy();
    expect(f.de(RUTA_CATALOGO)).toHaveLength(0);
    expect(f.de(RUTA_SENALES)).toHaveLength(0);
    expect(screen.queryByLabelText(M.campoRuc)).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });
});
