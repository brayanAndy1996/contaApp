import { cleanup, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reiniciarSesion } from "../../../../../lib/sesion";
import type { OpcionesSeguimiento } from "../../../../../lib/trabajos";
import {
  CLIENTE_ID,
  PERIODO,
  PERMISOS,
  instalarFetchCompras,
  type OpcionesCompras,
} from "../../../../../pruebas/compras";
import { MENSAJES_IMPORTAR_COMPRAS as M } from "../../../../../pruebas/importar-sire";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
const busqueda = vi.hoisted(() => ({ actual: new URLSearchParams() }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/clientes/c-1/compras",
  useSearchParams: () => busqueda.actual,
  useParams: () => ({ clienteId: "c-1" }),
}));
vi.mock("../../../../../lib/trabajos", async (original) => {
  const real = await original<typeof import("../../../../../lib/trabajos")>();
  return {
    ...real,
    seguirTrabajos: vi.fn(async (o: OpcionesSeguimiento) => {
      await new Promise<void>((resolver) => o.senal.addEventListener("abort", () => resolver(), { once: true }));
    }),
  };
});

const RUTA_PAGINA = "./page";
async function cargarPagina(): Promise<ReactElement> {
  const modulo = (await import(/* @vite-ignore */ RUTA_PAGINA)) as { default: () => ReactElement };
  const Pagina = modulo.default;
  return <Pagina />;
}

// Spec 044 · T2 (rojo). Enlace «Importar propuesta» en la pantalla de compras (A3), como el de ventas (013):
//  - con `sire.descargar`, cliente no archivado y periodo que se puede escribir: un enlace M.enlaceImportar con href
//    /clientes/c-1/compras/importar?periodo=AAAAMM;
//  - sin `sire.descargar`, con el cliente archivado o con el periodo `generado`: no hay enlace (ni se puede navegar a importar).
async function montar(o: OpcionesCompras = {}): Promise<void> {
  busqueda.actual = new URLSearchParams(`periodo=${PERIODO}`);
  const f = instalarFetchCompras({ permisos: o.permisos, cliente: o.cliente, estado: o.estado, extra: o.extra });
  render(await cargarPagina());
  await vi.waitFor(() => expect(f.de("GET /api/acceso/yo")).toHaveLength(1));
  await screen.findByRole("heading", { name: "Compras", level: 1 });
}
const enlace = () => screen.queryByRole("link", { name: M.enlaceImportar });

describe("/clientes/:id/compras · enlace «Importar propuesta» (044)", () => {
  beforeEach(() => {
    Object.assign(router, { push: vi.fn(), replace: vi.fn() });
    reiniciarSesion();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("con sire.descargar y el periodo abierto: enlace a /compras/importar con el periodo", async () => {
    await montar();
    const a = await screen.findByRole("link", { name: M.enlaceImportar });
    expect(a.getAttribute("href")).toBe(`/clientes/${CLIENTE_ID}/compras/importar?periodo=${PERIODO}`);
  });

  it.each([
    ["sin sire.descargar", { permisos: PERMISOS.lectura }],
    ["cliente archivado", { cliente: { archivado: true } }],
    ["periodo generado", { estado: { estado: "generado" as const } }],
  ] as const)("%s: no hay enlace «Importar propuesta»", async (_n, opciones) => {
    await montar(opciones as OpcionesCompras);
    expect(enlace()).toBeNull();
  });
});
