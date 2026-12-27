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
  type VentaVista,
} from "../../../../../pruebas/ventas";

// Spec 059b · segunda ronda adversarial (adversario), sobre la relectura de `/versiones` de C10 en «Corregir montos». La venta sale de la
// página filtrada y la otra persona sigue cambiándola, la quita, la excluye o la devuelve a un original que no cuadra.

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/clientes/c-1/ventas",
  useSearchParams: () => new URLSearchParams(`periodo=${PERIODO}`),
  useParams: () => ({ clienteId: "c-1" }),
}));

type Respuesta = { status: number; cuerpo: unknown };
const F12 = ventaDe({ tipo: "01", serie: "F001", numero: "12", tipoDocContraparte: "6", docContraparte: "20700000002", baseGravada: "500.00", igv: "90.00", total: "590.00" });
const rechazo = (status: number, codigo: string): Respuesta => ({ status, cuerpo: { codigo } });
const m = (baseGravada: string, igv: string, total: string) => montosVentaDe(F12, { baseGravada, igv, total });

/** Abre «Corregir montos», teclea base e IGV y saca la venta de la página. `guardar` y `versiones` responden según cuántas veces se pidieron. */
async function abrir(o: { venta?: VentaVista; teclea: [string, string]; guardar: (n: number, versionBase: number) => Respuesta; versiones: (n: number) => Respuesta }) {
  const venta = o.venta ?? F12;
  let estado!: EstadoVentas;
  let [guardados, leidas] = [0, 0];
  const GUARDAR = `POST ${BASE}/${venta.id}/corregir`;
  const f = instalarFetchVentas({
    permisos: PERMISOS.todos,
    estado: { pagina: paginaDe([V290, venta] as never), resumen: { ...resumenDe([], {}), estado: "abierto", excluidas: 0 } },
    extra: (e) => {
      estado = e;
      return {
        [`${GUARDAR}/vista`]: (l: Llamada) => ({
          status: 200,
          cuerpo: vistaVentaDe(montosVentaDe(venta), montosVentaDe((l.body as { montos: Partial<MontosVista> }).montos, { total: "1.00" })),
        }),
        [`GET ${BASE}/${venta.id}/versiones`]: () => o.versiones(++leidas),
        [GUARDAR]: (l: Llamada) => o.guardar(++guardados, (l.body as { versionBase: number }).versionBase),
      };
    },
  });
  const { default: Pagina } = (await import("./page")) as { default: () => ReactElement };
  render(<Pagina />);
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: T.mas("F001-12") }));
  await user.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: T.corregir }));
  const dialogo = await screen.findByRole("dialog", { name: /F001-12/ });
  fireEvent.change(within(dialogo).getByLabelText(M.campos.baseGravada), { target: { value: o.teclea[0] } });
  fireEvent.change(within(dialogo).getByLabelText(M.campos.igv), { target: { value: o.teclea[1] } });
  const boton = () => within(dialogo).getByRole<HTMLButtonElement>("button", { name: M.guardar });
  const guardar = async () => {
    await vi.waitFor(() => expect(boton().disabled).toBe(false));
    await user.click(boton());
  };
  estado.pagina = paginaDe([V290] as never);
  const bases = () => f.de(GUARDAR).map((l) => (l.body as { versionBase: number }).versionBase);
  return { f, dialogo, boton, guardar, bases };
}

beforeEach(() => reiniciarSesion());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ADV-059b-11 · después del 409", () => {
  it("dos 409 seguidos (la ponen en 0.00 y luego la corrigen): cada intento va sobre lo último leído y al final guarda lo tecleado", async () => {
    const todas = [versionVentaDe(1, "original", montosVentaDe(F12)), versionVentaDe(2, "cero", m("0.00", "0.00", "0.00")), versionVentaDe(3, "corregir", m("7.00", "1.26", "8.26"))];
    const x = await abrir({
      teclea: ["550.00", "99.00"],
      guardar: (_n, base) => (base === 3 ? { status: 200, cuerpo: { ...F12, version: 4, corregida: true } } : rechazo(409, "version_obsoleta")),
      versiones: (n) => ({ status: 200, cuerpo: versionesVentaDe(todas.slice(0, n + 1)) }),
    });
    for (const base of [1, 2, 3]) {
      await x.guardar();
      await vi.waitFor(() => expect(x.bases().at(-1)).toBe(base));
      if (base === 1) await vi.waitFor(() => expect(within(x.dialogo).getAllByText("0.00").length).toBeGreaterThan(0));
      if (base === 2) await vi.waitFor(() => expect(within(x.dialogo).getByText("8.26")).toBeTruthy());
    }
    expect(x.bases()).toEqual([1, 2, 3]);
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("la quitan entre el 409 y la relectura: lo dice y no vuelve a guardar; la excluyen después: el segundo rechazo se explica sin releer", async () => {
    const quitada = await abrir({ teclea: ["550.00", "99.00"], guardar: () => rechazo(409, "version_obsoleta"), versiones: () => rechazo(404, "no_encontrado") });
    await quitada.guardar();
    await within(quitada.dialogo).findByRole("button", { name: M.reintentar });
    expect(quitada.boton().disabled).toBe(true);
    expect(quitada.bases()).toEqual([1]);
    cleanup();

    reiniciarSesion();
    let leidas = 0;
    const excluida = await abrir({
      teclea: ["550.00", "99.00"],
      guardar: (n) => (n === 1 ? rechazo(409, "version_obsoleta") : rechazo(409, "venta_excluida")),
      versiones: (n) => {
        leidas = n;
        return { status: 200, cuerpo: versionesVentaDe([versionVentaDe(1, "original", montosVentaDe(F12)), versionVentaDe(2, "corregir", m("7.00", "1.26", "8.26"))]) };
      },
    });
    await excluida.guardar();
    await within(excluida.dialogo).findByText("8.26");
    await excluida.guardar();
    expect(await within(excluida.dialogo).findByText(T.ventaExcluida)).toBeTruthy();
    expect([excluida.bases(), leidas]).toEqual([[1, 2], 1]);
  });

  it("H-059b-4 · la devuelven a un original que no cuadra y lo tecleado son justo esos 7 montos: sigue siendo un cambio y se puede guardar", async () => {
    // Original del SIRE: 100.00 + 18.00 con total 119.00. Estaba corregida (versión 2) cuando se abrió el diálogo.
    const corregida = { ...F12, version: 2, corregida: true, cuadra: true } as VentaVista;
    const original = m("100.00", "18.00", "119.00");
    const x = await abrir({
      venta: corregida,
      teclea: ["100.00", "18.00"],
      guardar: (_n, base) => (base === 3 ? { status: 200, cuerpo: { ...F12, version: 4, corregida: true } } : rechazo(409, "version_obsoleta")),
      versiones: () => ({
        status: 200,
        cuerpo: versionesVentaDe([versionVentaDe(1, "original", original), versionVentaDe(2, "corregir", montosVentaDe(F12)), versionVentaDe(3, "original", original)]),
      }),
    });
    await x.guardar();
    await within(x.dialogo).findByText("119.00");
    await x.guardar();
    await vi.waitFor(() => expect(x.bases()).toEqual([2, 3]));
  });
});
