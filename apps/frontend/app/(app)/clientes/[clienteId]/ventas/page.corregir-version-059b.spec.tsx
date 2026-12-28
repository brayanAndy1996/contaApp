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
  versionVentaDe,
  versionesVentaDe,
  vistaVentaDe,
  type EstadoVentas,
  type MontosVista,
} from "../../../../../pruebas/ventas";

// Spec 059b · C10 (H-059b-2): tras un 409 de versión, «Corregir montos» relee `/versiones` aunque la fila ya no esté en la
// página, sin borrar lo tecleado.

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
const GUARDAR = `POST ${BASE}/${F12.id}/corregir`;
// Otra persona dejó la base en 100.00 y le puso 25.00 de ICBPER.
const VIGENTE = montosVentaDe(F12, { baseGravada: "100.00", igv: "18.00", icbper: "25.00", total: "143.00" });

async function abrirYPerderLaVersion(lecturaFalla: boolean) {
  busqueda.actual = new URLSearchParams(`periodo=${PERIODO}`);
  let estado!: EstadoVentas;
  let lecturas = 0;
  const f = instalarFetchVentas({
    permisos: PERMISOS.todos,
    estado: { pagina: paginaDe([V290, F12] as never), resumen: { ...resumenDe([], {}), estado: "abierto", excluidas: 0 } },
    extra: (e) => {
      estado = e;
      return {
        [`POST ${BASE}/${F12.id}/corregir/vista`]: (l: Llamada) => {
          const montos = (l.body as { montos: Partial<MontosVista> }).montos;
          return { status: 200, cuerpo: vistaVentaDe(VIGENTE, montosVentaDe(montos, { total: "674.00" })) };
        },
        [`GET ${BASE}/${F12.id}/versiones`]: () =>
          lecturaFalla && ++lecturas === 1
            ? { status: 500, cuerpo: {} }
            : {
                status: 200,
                cuerpo: versionesVentaDe([versionVentaDe(1, "original", montosVentaDe(F12)), versionVentaDe(2, "corregir", VIGENTE)]),
              },
        [GUARDAR]: (l: Llamada) =>
          (l.body as { versionBase: number }).versionBase === 2
            ? { status: 200, cuerpo: { ...F12, version: 3, corregida: true } }
            : { status: 409, cuerpo: { codigo: "version_obsoleta" } },
      };
    },
  });
  const { default: Pagina } = (await import("./page")) as { default: () => ReactElement };
  render(<Pagina />);
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: T.mas("F001-12") }));
  await user.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: T.corregir }));
  const dialogo = await screen.findByRole("dialog", { name: /F001-12/ });
  const campo = (c: "baseGravada" | "igv" | "icbper") => within(dialogo).getByLabelText<HTMLInputElement>(M.campos[c]);
  fireEvent.change(campo("baseGravada"), { target: { value: "550.00" } });
  fireEvent.change(campo("igv"), { target: { value: "99.00" } });
  const guardar = () => within(dialogo).getByRole<HTMLButtonElement>("button", { name: M.guardar });
  await vi.waitFor(() => expect(guardar().disabled).toBe(false));
  estado.pagina = paginaDe([V290] as never);
  await user.click(guardar());
  return { f, user, dialogo, campo, guardar };
}

beforeEach(() => reiniciarSesion());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Spec 059b · C10: 409 de versión con la venta fuera de la página", () => {
  it("toma los montos vigentes, conserva lo tecleado y guarda sobre la versión nueva", async () => {
    const { f, user, dialogo, campo, guardar } = await abrirYPerderLaVersion(false);
    await vi.waitFor(() => expect(campo("icbper").value).toBe("25.00"));
    expect(campo("baseGravada").value).toBe("550.00");
    expect(campo("igv").value).toBe("99.00");
    expect(within(dialogo).getByText("143.00")).toBeTruthy();
    expect(within(dialogo).getByText(T.versionObsoleta)).toBeTruthy();
    await vi.waitFor(() => expect(guardar().disabled).toBe(false));
    await user.click(guardar());
    await vi.waitFor(() => expect(f.de(GUARDAR)).toHaveLength(2));
    expect(f.de(GUARDAR)[1]!.body).toMatchObject({
      versionBase: 2,
      montos: { baseGravada: "550.00", igv: "99.00", icbper: "25.00" },
    });
  });

  it("si la lectura falla no deja guardar la versión vieja y permite reintentar", async () => {
    const { user, dialogo, campo, guardar } = await abrirYPerderLaVersion(true);
    const reintentar = await within(dialogo).findByRole("button", { name: M.reintentar });
    expect(guardar().disabled).toBe(true);
    await user.click(reintentar);
    await vi.waitFor(() => expect(campo("icbper").value).toBe("25.00"));
    expect(campo("baseGravada").value).toBe("550.00");
    await vi.waitFor(() => expect(guardar().disabled).toBe(false));
    expect(within(dialogo).queryByRole("button", { name: M.reintentar })).toBeNull();
  });
});
