import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MENSAJES_DATOS_SUNAT as D } from "../../../../../lib/datos-sunat";
import { reiniciarSesion } from "../../../../../lib/sesion";
import {
  BASE,
  PERIODO,
  PERMISOS,
  RESUMEN_BASE,
  V290,
  V292,
  instalarFetchVentas,
  paginaDe,
  ventaDe,
  type FetchVentas,
  type OpcionesVentas,
} from "../../../../../pruebas/ventas";

const router = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
  back: vi.fn(),
  forward: vi.fn(),
  prefetch: vi.fn(),
}));
const busqueda = vi.hoisted(() => ({ actual: new URLSearchParams() }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/clientes/c-1/ventas",
  useSearchParams: () => busqueda.actual,
  useParams: () => ({ clienteId: "c-1" }),
}));

async function cargarPagina(): Promise<ReactElement> {
  const modulo = (await import("./page")) as { default: () => ReactElement };
  const Pagina = modulo.default;
  return <Pagina />;
}

// Spec 043 · T8b (R-8): «Editar datos para SUNAT» en la fila de ventas. Mismo permiso (`sire.clasificar`) y mismo bloqueo por estado que
// el alta manual. Responde la `VentaDto` y la fila se refresca con ella.

const FACTURA = { ...ventaDe({ tipo: "01", serie: "F001", numero: "30" }), exclusion: null };
const RUTA = `POST ${BASE}/${FACTURA.id}/datos-sunat`;
const NOMBRE = "CLIENTE DE PRUEBA S.A.C.";

async function montar(permisos: readonly string[] = PERMISOS.todos, extra: NonNullable<OpcionesVentas["extra"]> = {}): Promise<FetchVentas> {
  busqueda.actual = new URLSearchParams(`periodo=${PERIODO}`);
  const f = instalarFetchVentas({
    permisos: [...permisos],
    estado: { pagina: paginaDe([V290, FACTURA, V292] as never), resumen: RESUMEN_BASE },
    extra,
  });
  render(await cargarPagina());
  await vi.waitFor(() => expect(f.de("GET /api/acceso/yo")).toHaveLength(1));
  return f;
}

const botonFila = () => screen.findByRole("button", { name: `${D.editarDatos} F001-30` });

beforeEach(() => reiniciarSesion());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Ventas · Editar datos para SUNAT (043, T8b)", () => {
  it("feliz: abre el diálogo, guarda el nombre del cliente y la fila queda con la venta de la respuesta", async () => {
    const f = await montar(PERMISOS.todos, {
      [RUTA]: { status: 200, cuerpo: { ...FACTURA, datosOficiales: { nombreContraparte: NOMBRE } } },
    });
    const usuario = userEvent.setup();

    await usuario.click(await botonFila());
    const dialogo = await screen.findByRole("dialog", { name: D.tituloEdicion("F001-30") });
    await usuario.type(within(dialogo).getByLabelText(new RegExp(D.campos.nombreContraparte)), NOMBRE);
    await usuario.click(within(dialogo).getByRole("button", { name: D.guardar }));

    expect(await screen.findByText(D.guardados)).toBeTruthy();
    expect(f.de(RUTA)[0]!.body).toEqual({ datosOficiales: { nombreContraparte: NOMBRE } });
    expect(screen.queryByRole("dialog", { name: D.tituloEdicion("F001-30") })).toBeNull();

    // La fila ya tiene los datos nuevos: al abrir de nuevo el nombre viene precargado.
    await usuario.click(await botonFila());
    const otra = await screen.findByRole("dialog", { name: D.tituloEdicion("F001-30") });
    expect((within(otra).getByLabelText(new RegExp(D.campos.nombreContraparte)) as HTMLInputElement).value).toBe(NOMBRE);
  });

  it("error: sin `sire.clasificar` no hay botón de editar datos", async () => {
    await montar(PERMISOS.soloDescargar);
    await screen.findByRole("table", { name: /ventas del periodo/i });
    expect(screen.queryByRole("button", { name: /^Editar datos para SUNAT / })).toBeNull();
  });

  it("error: el servidor responde 409 periodo_generado y el diálogo lo muestra sin cerrarse", async () => {
    await montar(PERMISOS.todos, { [RUTA]: { status: 409, cuerpo: { codigo: "periodo_generado" } } });
    const usuario = userEvent.setup();

    await usuario.click(await botonFila());
    const dialogo = await screen.findByRole("dialog", { name: D.tituloEdicion("F001-30") });
    await usuario.type(within(dialogo).getByLabelText(new RegExp(D.campos.nombreContraparte)), NOMBRE);
    await usuario.click(within(dialogo).getByRole("button", { name: D.guardar }));

    expect((await within(dialogo).findByRole("alert")).textContent).toMatch(/generado/i);
  });
});
