import { cleanup, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { reiniciarSesion } from "../../../../../lib/sesion";
import type { OpcionesSeguimiento } from "../../../../../lib/trabajos";
import { PERIODO, instalarFetchCompras, type OpcionesCompras } from "../../../../../pruebas/compras";
import { MENSAJES_IMPORTAR_COMPRAS as M } from "../../../../../pruebas/importar-sire";

// Spec 059b · segunda ronda adversarial (adversario): lectores que siguen tratando `enviado` como abierto. Con `generado` la pantalla de
// compras no ofrece «Importar propuesta» (044, A3); con `enviado`, que cierra igual (C10), tampoco debe.

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/clientes/c-1/compras",
  useSearchParams: () => new URLSearchParams(`periodo=${PERIODO}`),
  useParams: () => ({ clienteId: "c-1" }),
}));
vi.mock("../../../../../lib/trabajos", async (original) => ({
  ...(await original<typeof import("../../../../../lib/trabajos")>()),
  seguirTrabajos: vi.fn(async (o: OpcionesSeguimiento) => {
    await new Promise<void>((fin) => o.senal.addEventListener("abort", () => fin(), { once: true }));
  }),
}));

beforeEach(() => reiniciarSesion());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each([
  ["control: generado", "generado"],
  ["H-059b-3: enviado", "enviado"],
] as const)("%s: solo lectura y sin enlace «Importar propuesta»", async (_n, estado) => {
  const f = instalarFetchCompras({ estado: { estado } } as OpcionesCompras);
  const { default: Pagina } = (await import("./page")) as { default: () => ReactElement };
  render(<Pagina />);
  await vi.waitFor(() => expect(f.de("GET /api/acceso/yo")).toHaveLength(1));
  await screen.findByRole("button", { name: /^Reabrir/ }); // ya se conoce el estado del periodo
  expect(screen.queryByRole("link", { name: M.enlaceImportar })).toBeNull();
});
