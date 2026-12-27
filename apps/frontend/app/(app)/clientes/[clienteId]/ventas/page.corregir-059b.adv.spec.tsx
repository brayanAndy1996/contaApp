import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reiniciarSesion } from "../../../../../lib/sesion";
import { MENSAJES_VENTAS as M } from "../../../../../lib/ventas";
import type { Llamada } from "../../../../../pruebas/soporte";
import {
  BASE,
  PERIODO,
  PERMISOS,
  TEXTOS_059B as T,
  V290,
  instalarFetchVentas,
  montosVentaDe,
  paginaDe,
  resumenDe,
  ventaDe,
  vistaVentaDe,
  type EstadoVentas,
  type MontosVista,
} from "../../../../../pruebas/ventas";

// Spec 059b · C9, ronda adversarial (adversario). «Corregir montos» con la grilla filtrada por monto: otra persona cambia la venta, el
// guardado da 409 `version_obsoleta` y, al recargar, la venta ya no cumple el filtro y no viene en la página.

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

const F12 = ventaDe({
  tipo: "01",
  serie: "F001",
  numero: "12",
  tipoDocContraparte: "6",
  docContraparte: "20700000002",
  baseGravada: "500.00",
  igv: "90.00",
  total: "590.00",
});
const VISTA = `POST ${BASE}/${F12.id}/corregir/vista`;
const GUARDAR = `POST ${BASE}/${F12.id}/corregir`;

async function pagina(): Promise<ReactElement> {
  const { default: Pagina } = (await import("./page")) as { default: () => ReactElement };
  return <Pagina />;
}

beforeEach(() => reiniciarSesion());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ADV-059b-9 · la venta sale de la página filtrada mientras se corrige", () => {
  it.each([
    ["control: la venta sigue en la página con su versión 2", true],
    ["H-059b-2: ya no está en la página (el filtro por monto la deja fuera)", false],
  ])("%s: tras el 409 no se vuelve a mandar la versión vieja", async (_caso, sigue) => {
    busqueda.actual = new URLSearchParams(`periodo=${PERIODO}`);
    let estado!: EstadoVentas;
    const f = instalarFetchVentas({
      permisos: PERMISOS.todos,
      estado: { pagina: paginaDe([V290, F12] as never), resumen: { ...resumenDe([], {}), estado: "abierto", excluidas: 0 } },
      extra: (e) => {
        estado = e;
        return {
          [VISTA]: (l: Llamada) => {
            const montos = (l.body as { montos: Partial<MontosVista> }).montos;
            return { status: 200, cuerpo: vistaVentaDe(montosVentaDe(F12), montosVentaDe(montos, { total: "649.00" })) };
          },
          // El servidor: la vigente ya es la 2 (otra persona la dejó en 0.00).
          [GUARDAR]: (l: Llamada) =>
            (l.body as { versionBase: number }).versionBase === 2
              ? { status: 200, cuerpo: { ...F12, version: 3, corregida: true } }
              : { status: 409, cuerpo: { codigo: "version_obsoleta" } },
        };
      },
    });
    render(await pagina());
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: T.mas("F001-12") }));
    await user.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: T.corregir }));
    const dialogo = await screen.findByRole("dialog", { name: /F001-12/ });
    fireEvent.change(within(dialogo).getByLabelText(M.campos.baseGravada!), { target: { value: "550.00" } });
    fireEvent.change(within(dialogo).getByLabelText(M.campos.igv!), { target: { value: "99.00" } });
    const guardar = () => within(dialogo).queryByRole<HTMLButtonElement>("button", { name: M.guardar });
    await vi.waitFor(() => expect(guardar()!.disabled).toBe(false));

    estado.pagina = paginaDe((sigue ? [V290, { ...F12, baseGravada: "0.00", igv: "0.00", total: "0.00", version: 2, corregida: true }] : [V290]) as never);
    const lecturas = f.lecturas("").length;
    await user.click(guardar()!);
    await vi.waitFor(() => expect(f.de(GUARDAR)).toHaveLength(1));
    expect((await within(dialogo).findAllByText(T.versionObsoleta)).length).toBeGreaterThan(0);
    await vi.waitFor(() => expect(f.lecturas("").length).toBeGreaterThan(lecturas));
    if (!sigue) await vi.waitFor(() => expect(screen.queryByRole("button", { name: T.mas("F001-12"), hidden: true })).toBeNull());

    // «Revisa los montos y vuelve a intentarlo»: si el diálogo deja guardar, tiene que ser sobre la versión nueva.
    if (sigue) await vi.waitFor(() => expect(guardar()!.disabled).toBe(false));
    const boton = guardar();
    if (boton !== null && !boton.disabled) {
      await user.click(boton);
      await vi.waitFor(() => expect(f.de(GUARDAR)).toHaveLength(2));
      expect((f.de(GUARDAR)[1]!.body as { versionBase: number }).versionBase).toBe(2);
    }
  });
});
