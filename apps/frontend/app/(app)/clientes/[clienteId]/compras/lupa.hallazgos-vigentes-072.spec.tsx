import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FilaCompraVista, HallazgoVista } from "@contapp/shared";
import { MENSAJES_LUPA as L } from "../../../../../lib/lupa-compras";
import { reiniciarSesion } from "../../../../../lib/sesion";
import {
  archivoXml,
  detalleLupaDe,
  detalleSinXml,
  rutaDetalle,
  rutaSubirXml,
} from "../../../../../pruebas/lupa-compras";
import {
  MENSAJES_COMPRAS as M,
  PERIODO,
  filaDe,
  instalarFetchCompras,
  montosDe,
  uuidDe,
  type OpcionesCompras,
} from "../../../../../pruebas/compras";

// Spec 072 (H-A6-1): subir el XML en la lupa cambia los hallazgos sin cambiar la versión de la compra. El botón, el menú y
// la confirmación muestran los que el servidor aplicará y la grilla de detrás se actualiza; mientras se releen, o si eso
// falla, no se puede confirmar. Página completa con el servidor simulado. Datos inventados.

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
    seguirTrabajos: vi.fn(
      (o: { senal: AbortSignal }) =>
        new Promise<void>((resolver) => o.senal.addEventListener("abort", () => resolver(), { once: true })),
    ),
  };
});

const RUTA_PAGINA = "./page";
async function cargarPagina(): Promise<ReactElement> {
  const modulo = (await import(/* @vite-ignore */ RUTA_PAGINA)) as { default: () => ReactElement };
  const Pagina = modulo.default;
  return <Pagina />;
}

const isc = (explicacion: string, monto: string): HallazgoVista => ({
  regla: "R-ISC",
  destino: "DG",
  explicacion,
  sugerencia: { tipo: "mover", origen: "biDg", destino: "isc", monto },
  requiereConfirmacion: true,
  dato: null,
  masiva: false,
});
const VIEJA = isc("Base gravada 1000.00 con IGV 0: posible ISC", "1000.00");
const NUEVA = isc("El XML indica ISC 187.50, de US$ 50.00 con TC 3.750", "187.50");

const filaCon = (hallazgos: HallazgoVista[]): FilaCompraVista =>
  filaDe({
    id: uuidDe(1, 7260),
    serie: "F001",
    numero: "7260",
    moneda: "USD",
    tipoCambio: "3.750",
    montos: montosDe({ biDg: "1000.00", igvDg: "180.00" }),
    hallazgos,
  });
const COMPROBANTE = "F001-7260";

interface Servidor {
  /** Los hallazgos guardados: los que aplicaría el servidor al aceptar. */
  hallazgos: HallazgoVista[];
  xml: boolean;
  /** Cómo responde el detalle después de subir: bien, sin responder todavía o con error. */
  detalle: "ok" | "pendiente" | "error";
  /** Suelta las respuestas retenidas en «pendiente». */
  liberar: () => void;
}

async function abrirLupa(antes: HallazgoVista[], despues: HallazgoVista[]) {
  busqueda.actual = new URLSearchParams(`periodo=${PERIODO}`);
  const fila = filaCon(antes);
  let soltar: () => void = () => undefined;
  const retenida = new Promise<void>((resolver) => (soltar = resolver));
  const servidor: Servidor = { hallazgos: antes, xml: false, detalle: "ok", liberar: () => soltar() };
  const actual = () => filaDe({ ...fila, hallazgos: servidor.hallazgos });
  const detalle = () =>
    servidor.xml
      ? detalleLupaDe(actual(), { xml: { estado: "disponible", origen: "real" } })
      : detalleSinXml(actual(), { estado: "no_disponible", codigo: "no_encontrado" });
  const extra: NonNullable<OpcionesCompras["extra"]> = (estado) => ({
    [rutaDetalle(fila.id)]: () =>
      servidor.xml && servidor.detalle === "error"
        ? { status: 500, cuerpo: { codigo: "error_interno" } }
        : { status: 200, cuerpo: detalle() },
    [rutaSubirXml(fila.id)]: () => {
      servidor.xml = true;
      servidor.hallazgos = despues;
      estado.filas = [actual()];
      return { status: 200, cuerpo: detalle() };
    },
  });
  const f = instalarFetchCompras({ estado: { filas: [fila] }, extra });
  const simulado = globalThis.fetch;
  vi.stubGlobal("fetch", async (...args: Parameters<typeof fetch>) => {
    const respuesta = await simulado(...args);
    if (servidor.detalle === "pendiente" && String(args[0]).endsWith(`/${fila.id}/detalle`) && servidor.xml) await retenida;
    return respuesta;
  });
  render(await cargarPagina());
  const usuario = userEvent.setup();
  await screen.findByText(M.cargaCompleta(1));
  await usuario.click(screen.getByRole("button", { name: `${M.columnas.lupa} ${COMPROBANTE}` }));
  const lupa = await screen.findByRole("dialog", { name: L.tituloModal(COMPROBANTE) });
  await within(lupa).findByText(L.xml.noDisponible);
  const subir = () => usuario.upload(within(lupa).getByLabelText(L.subir.boton), archivoXml());
  return { f, usuario, servidor, lupa, fila, subir };
}

const botonAceptar = (lupa: HTMLElement) =>
  within(lupa).queryByRole<HTMLButtonElement>("button", { name: L.hallazgos.aceptar });
/** La fila de la grilla de detrás. */
const enGrilla = (id: string) => document.querySelector<HTMLElement>(`[data-fila="${id}"]`)!;

async function pedirConfirmacion(usuario: ReturnType<typeof userEvent.setup>) {
  await usuario.click(screen.getByRole("button", { name: `${M.aceptar} R-ISC` }));
  return screen.getByRole("alertdialog");
}

beforeEach(() => {
  reiniciarSesion();
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(3200);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(700);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Lupa · hallazgos vigentes tras subir el XML (072, H-A6-1)", () => {
  it("la confirmación muestra la sugerencia nueva y la grilla de detrás se actualiza", async () => {
    const { usuario, lupa, fila, subir } = await abrirLupa([VIEJA], [NUEVA]);
    await subir();
    await within(enGrilla(fila.id)).findByText(`R-ISC: ${NUEVA.explicacion}`);

    await usuario.click(botonAceptar(lupa)!);
    const confirmacion = await pedirConfirmacion(usuario);
    expect(confirmacion.textContent).toContain(NUEVA.explicacion);
    expect(confirmacion.textContent).not.toContain(VIEJA.explicacion);
  });

  it("desde el menú «Acciones» de la lupa se confirma la misma sugerencia nueva", async () => {
    const { usuario, lupa, subir } = await abrirLupa([VIEJA], [NUEVA]);
    await subir();
    await within(lupa).findByText(NUEVA.explicacion);

    await usuario.click(within(lupa).getByRole("button", { name: `${M.columnas.acciones} ${COMPROBANTE}` }));
    await usuario.click(screen.getByRole("menuitem", { name: M.aceptarSugerencias }));
    const confirmacion = await pedirConfirmacion(usuario);
    expect(confirmacion.textContent).toContain(NUEVA.explicacion);
    expect(confirmacion.textContent).not.toContain(VIEJA.explicacion);
  });

  it("sin hallazgos antes: el botón aparece sin cerrar la lupa", async () => {
    const { lupa, subir } = await abrirLupa([], [NUEVA]);
    expect(botonAceptar(lupa)).toBeNull();
    await subir();
    await vi.waitFor(() => expect(botonAceptar(lupa)?.disabled).toBe(false));
  });

  it("si deja de haber hallazgos, el botón y la opción del menú desaparecen", async () => {
    const { usuario, lupa, subir } = await abrirLupa([VIEJA], []);
    expect(botonAceptar(lupa)).not.toBeNull();
    await subir();
    await vi.waitFor(() => expect(botonAceptar(lupa)).toBeNull());

    await usuario.click(within(lupa).getByRole("button", { name: `${M.columnas.acciones} ${COMPROBANTE}` }));
    expect(screen.queryByRole("menuitem", { name: M.aceptarSugerencias })).toBeNull();
  });

  it("error: mientras se releen no se puede confirmar; al llegar, se habilita", async () => {
    const { usuario, servidor, lupa, subir } = await abrirLupa([VIEJA], [NUEVA]);
    servidor.detalle = "pendiente";
    await subir();

    expect(botonAceptar(lupa)!.disabled).toBe(true);
    await usuario.click(within(lupa).getByRole("button", { name: `${M.columnas.acciones} ${COMPROBANTE}` }));
    await usuario.click(screen.getByRole("menuitem", { name: M.aceptarSugerencias }));
    const dialogo = screen.getByRole("dialog", { name: `${M.aceptarSugerencias} ${COMPROBANTE}` });
    expect(within(dialogo).getByText(L.hallazgos.actualizando)).not.toBeNull();
    expect(within(dialogo).getByRole<HTMLButtonElement>("button", { name: `${M.aceptar} R-ISC` }).disabled).toBe(true);

    servidor.detalle = "ok";
    await act(async () => servidor.liberar());
    const confirmacion = await pedirConfirmacion(usuario);
    expect(confirmacion.textContent).toContain(NUEVA.explicacion);
  });

  it("error: si la relectura falla, el botón queda deshabilitado con el motivo; «Reintentar» lo recupera", async () => {
    const { usuario, servidor, lupa, subir } = await abrirLupa([VIEJA], [NUEVA]);
    servidor.detalle = "error";
    await subir();
    const reintentar = await within(lupa).findByRole("button", { name: L.reintentar });

    expect(botonAceptar(lupa)!.disabled).toBe(true);
    expect(botonAceptar(lupa)!.title).toBe(L.hallazgos.sinActualizar);

    servidor.detalle = "ok";
    await usuario.click(reintentar);
    await vi.waitFor(() => expect(botonAceptar(lupa)!.disabled).toBe(false));
    await usuario.click(botonAceptar(lupa)!);
    expect((await pedirConfirmacion(usuario)).textContent).toContain(NUEVA.explicacion);
  });
});
