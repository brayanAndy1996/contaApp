import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HistorialCompra } from "../../../../../components/compras/historial-compra";
import { reiniciarSesion } from "../../../../../lib/sesion";
import { contextoDe } from "../../../../../pruebas/contexto-compras";
import {
  BASE,
  C_2056_MIXTA,
  C_3064_BOLSAS,
  C_4062_USD,
  C_5070_ZAPATILLAS,
  FILAS_014,
  MENSAJES_COMPRAS as M,
  PERIODO,
  TEXTOS_058,
  accionDe,
  consultaDe,
  filaDe,
  instalarFetchCompras,
  listadoDe,
  montosDe,
  uuidDe,
  versionOriginalDe,
  type EstadoCompras,
  type FetchCompras,
  type OpcionesCompras,
} from "../../../../../pruebas/compras";
import { MENSAJES_LUPA as L } from "../../../../../lib/lupa-compras";
import { detalleLupaDe, rutaDetalle } from "../../../../../pruebas/lupa-compras";
import Pagina from "./page";

// Spec 058a · T9: lo que solo se ve con la grilla integrada en la página (selección mientras se reordena, pie con
// columnas ocultas y al día) y el motivo en blanco de las exclusiones antiguas (CA-5).

const busqueda = vi.hoisted(() => ({ actual: new URLSearchParams() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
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

async function montar(o: OpcionesCompras = {}): Promise<FetchCompras> {
  busqueda.actual = new URLSearchParams(`periodo=${PERIODO}`);
  const f = instalarFetchCompras(o);
  render((<Pagina />) as ReactElement);
  await screen.findByText(M.cargaCompleta(4));
  return f;
}

beforeEach(() => {
  reiniciarSesion();
  window.localStorage.clear();
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(6000);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(700);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const fila = (id: string) => document.querySelector<HTMLElement>(`[data-fila="${id}"]`);
const casilla = (comprobante: string) =>
  screen.getByRole("checkbox", { name: M.seleccionarFila(comprobante) }) as HTMLInputElement;
const columnasDe = (elemento: Element) =>
  [...elemento.querySelectorAll<HTMLElement>("[data-col]")].map((c) => [c.dataset.col, c.style.width]);
const pie = () => document.querySelector<HTMLElement>("[data-pie]")!;
const totalAlPie = () => pie().querySelector('[data-col="total"]')!.textContent;

describe("058a · T9 · grilla integrada", () => {
  it("al reordenar, la barra masiva espera a las seleccionadas que faltan cargar y lo explica", async () => {
    await montar({
      extra: {
        [`GET ${BASE}`]: (llamada) => {
          const consulta = consultaDe(llamada.url);
          if (!consulta.has("orden")) {
            return { status: 200, cuerpo: listadoDe([C_2056_MIXTA, C_3064_BOLSAS, C_4062_USD, C_5070_ZAPATILLAS]) };
          }
          return consulta.has("cursor")
            ? { status: 200, cuerpo: listadoDe([C_3064_BOLSAS, C_5070_ZAPATILLAS]) }
            : { status: 200, cuerpo: listadoDe([C_4062_USD, C_2056_MIXTA], "2") };
        },
      },
    });
    // El segundo bloque del orden nuevo se retiene hasta soltarlo.
    let soltar = () => {};
    const retenido = new Promise<void>((resolver) => (soltar = resolver));
    const pedir = globalThis.fetch;
    vi.stubGlobal("fetch", async (...args: Parameters<typeof fetch>) => {
      if (String(args[0]).includes("cursor=")) await retenido;
      return pedir(...args);
    });

    const user = userEvent.setup();
    await user.click(casilla("F001-3064"));
    await user.click(casilla("F001-4062"));
    const barra = () => screen.getByRole("toolbar", { name: M.barraMasiva });
    const excluir = () => within(barra()).getByRole("button", { name: M.excluir }) as HTMLButtonElement;
    expect(excluir().disabled).toBe(false);

    await user.selectOptions(screen.getByRole("combobox", { name: "Ordenar por" }), "total");
    await vi.waitFor(() => expect(fila(C_3064_BOLSAS.id)).toBeNull());
    expect(barra().textContent).toContain(M.seleccionadas(2));
    expect(barra().textContent).toContain(M.seleccionSinCargar);
    expect(excluir().disabled).toBe(true);
    // Marcar otra mientras tanto no suelta a la que falta.
    await user.click(casilla("F001-2056"));
    expect(barra().textContent).toContain(M.seleccionadas(3));

    soltar();
    await vi.waitFor(() => expect(fila(C_3064_BOLSAS.id)).not.toBeNull());
    await vi.waitFor(() => expect(excluir().disabled).toBe(false));
    expect(barra().textContent).not.toContain(M.seleccionSinCargar);
    expect(casilla("F001-3064").checked).toBe(true);
    expect(barra().textContent).toContain(M.seleccionadas(3));
  });

  it("el pie tiene las mismas columnas y anchos que las filas, también al mostrar u ocultar", async () => {
    await montar();
    const user = userEvent.setup();
    await vi.waitFor(() => expect(totalAlPie()).toBe("320.19"));
    expect(columnasDe(pie())).toEqual(columnasDe(fila(C_3064_BOLSAS.id)!));

    await user.click(screen.getByRole("button", { name: "Columnas" }));
    await user.click(screen.getByRole("checkbox", { name: "Estado" }));
    await user.click(screen.getByRole("checkbox", { name: "Glosa" }));
    expect(columnasDe(pie()).map(([id]) => id)).not.toContain("estado");
    expect(columnasDe(pie())).toEqual(columnasDe(fila(C_3064_BOLSAS.id)!));
  });

  it("el pie se vuelve a pedir tras editar una fila y tras deshacer", async () => {
    const guardada = filaDe({ ...C_3064_BOLSAS, version: 2 });
    const f = await montar({
      extra: {
        [`POST ${BASE}/${C_3064_BOLSAS.id}/calcular`]: {
          status: 200,
          cuerpo: { total: guardada.montos.total, cuadre: { cuadra: true, celdas: [] } },
        },
        [`POST ${BASE}/${C_3064_BOLSAS.id}/editar`]: { status: 200, cuerpo: accionDe(guardada) },
        [`POST ${BASE}/deshacer`]: {
          status: 200,
          cuerpo: { operacionId: guardada.id, filas: [C_3064_BOLSAS.id] },
        },
      },
    });
    const user = userEvent.setup();
    const pedidos = () => f.de(`GET ${BASE}/totales`).length;
    await vi.waitFor(() => expect(totalAlPie()).toBe("320.19"));
    expect(pedidos()).toBe(1);

    fila(C_3064_BOLSAS.id)!.querySelector<HTMLElement>('[data-col="biDg"]')!.focus();
    await user.keyboard("{Enter}");
    await user.keyboard("150.00{Enter}");
    await vi.waitFor(() => expect(pedidos()).toBe(2));

    await user.click(screen.getByRole("button", { name: M.deshacer }));
    await vi.waitFor(() => expect(pedidos()).toBe(3));
  });
});

describe("058a · T14b · el pie al día cuando otra persona cambió la fila", () => {
  // Otra persona deja la compra F001-3064 de 119.50 en 354.00: el pie pasa de 320.19 a 554.69.
  const AJENA = filaDe({
    ...C_3064_BOLSAS,
    version: 2,
    montos: montosDe({ biDg: "300.00", igvDg: "54.00" }),
  });
  const cambiarPorOtro = (estado: EstadoCompras) => {
    estado.filas = estado.filas.map((f) => (f.id === AJENA.id ? AJENA : f));
  };
  const descartarPorOtro = (estado: EstadoCompras) => {
    estado.filas = estado.filas.filter((f) => f.id !== AJENA.id);
  };
  const rechazo = (estado: EstadoCompras, cambio = cambiarPorOtro) => () => {
    cambio(estado);
    return { status: 409, cuerpo: { codigo: "version_obsoleta", versionVigente: 2 } };
  };
  const totalDeFila = () => fila(C_3064_BOLSAS.id)!.querySelector('[data-col="total"]')!.textContent;
  const pedidosDe = (f: FetchCompras) => f.de(`GET ${BASE}/totales`).length;

  async function editarEnGrilla(user: ReturnType<typeof userEvent.setup>) {
    fila(C_3064_BOLSAS.id)!.querySelector<HTMLElement>('[data-col="biDg"]')!.focus();
    await user.keyboard("{Enter}");
    await user.keyboard("150.00{Enter}");
  }

  const calcular = {
    [`POST ${BASE}/${C_3064_BOLSAS.id}/calcular`]: {
      status: 200,
      cuerpo: { total: "178.50", cuadre: { cuadra: true, celdas: [] } },
    },
  };

  it("tras un 409 version_obsoleta al editar en la grilla, el pie se vuelve a pedir y cuadra con la fila", async () => {
    const f = await montar({
      extra: (estado) => ({
        ...calcular,
        [`POST ${BASE}/${C_3064_BOLSAS.id}/editar`]: rechazo(estado),
      }),
    });
    const user = userEvent.setup();
    await vi.waitFor(() => expect(totalAlPie()).toBe("320.19"));

    await editarEnGrilla(user);

    await vi.waitFor(() => expect(totalDeFila()).toBe("354.00"));
    await vi.waitFor(() => expect(totalAlPie()).toBe("554.69"));
    expect(pedidosDe(f)).toBe(2);
    expect(f.de(`GET ${BASE}/resumen`)).toHaveLength(2);
  });

  it("tras un 409 version_obsoleta desde una acción de la fila, igual", async () => {
    const f = await montar({
      extra: (estado) => ({ [`POST ${BASE}/${C_3064_BOLSAS.id}/clasificar`]: rechazo(estado) }),
    });
    const user = userEvent.setup();
    await vi.waitFor(() => expect(totalAlPie()).toBe("320.19"));

    await user.click(
      within(fila(C_3064_BOLSAS.id)!).getByRole("button", { name: `${M.columnas.acciones} F001-3064` }),
    );
    await user.click(screen.getByRole("menuitem", { name: M.clasificarComo("DGNG") }));

    await vi.waitFor(() => expect(totalDeFila()).toBe("354.00"));
    await vi.waitFor(() => expect(totalAlPie()).toBe("554.69"));
    expect(pedidosDe(f)).toBe(2);
    expect(f.de(`GET ${BASE}/resumen`)).toHaveLength(2);
  });

  it("si la compra ya no existe (404) al editar en la grilla, sale de la lista y del pie", async () => {
    await montar({
      extra: (estado) => ({
        ...calcular,
        [`POST ${BASE}/${C_3064_BOLSAS.id}/editar`]: () => {
          descartarPorOtro(estado);
          return { status: 404, cuerpo: { codigo: "no_encontrada" } };
        },
      }),
    });
    const user = userEvent.setup();
    await vi.waitFor(() => expect(totalAlPie()).toBe("320.19"));

    await editarEnGrilla(user);

    await vi.waitFor(() => expect(fila(C_3064_BOLSAS.id)).toBeNull());
    await vi.waitFor(() => expect(totalAlPie()).toBe("200.69"));
  });

  async function abrirLupa(user: ReturnType<typeof userEvent.setup>) {
    await user.click(
      within(fila(C_3064_BOLSAS.id)!).getByRole("button", { name: `${M.columnas.lupa} F001-3064` }),
    );
    await screen.findByRole("region", { name: L.secciones.cabecera });
  }
  const detalleDeLupa = {
    [rutaDetalle(C_3064_BOLSAS.id)]: { status: 200, cuerpo: detalleLupaDe(C_3064_BOLSAS) },
  };

  it("al cerrar la lupa, si otra persona cambió la compra, el pie también se actualiza", async () => {
    let estado!: EstadoCompras;
    await montar({
      extra: (e) => {
        estado = e;
        return detalleDeLupa;
      },
    });
    const user = userEvent.setup();
    await vi.waitFor(() => expect(totalAlPie()).toBe("320.19"));
    await abrirLupa(user);
    cambiarPorOtro(estado);

    await user.keyboard("{Escape}");

    await vi.waitFor(() => expect(totalDeFila()).toBe("354.00"));
    await vi.waitFor(() => expect(totalAlPie()).toBe("554.69"));
  });

  it("cerrar la lupa sin cambios no vuelve a pedir el resumen ni el pie", async () => {
    const f = await montar({ extra: detalleDeLupa });
    const user = userEvent.setup();
    await vi.waitFor(() => expect(totalAlPie()).toBe("320.19"));
    await abrirLupa(user);
    const lecturas = () => f.de(`GET ${BASE}/${C_3064_BOLSAS.id}`).length;
    const antes = lecturas();

    await user.keyboard("{Escape}");

    await vi.waitFor(() => expect(lecturas()).toBe(antes + 1));
    await new Promise((resolver) => setTimeout(resolver, 50));
    expect(pedidosDe(f)).toBe(1);
    expect(f.de(`GET ${BASE}/resumen`)).toHaveLength(1);
  });
});

describe("058a · CA-5 · motivo en blanco de una exclusión antigua", () => {
  it("la grilla dice «Sin motivo registrado»", async () => {
    const enBlanco = filaDe({ id: uuidDe(3, 1), numero: "9001", excluida: true, motivo: "" });
    await montar({ estado: { filas: [...FILAS_014, enBlanco] } });
    const user = userEvent.setup();
    await user.click(screen.getByRole("radio", { name: M.vistas.excluidas }));
    await vi.waitFor(() =>
      expect(document.querySelector('[data-fila] [data-col="estado"]')?.textContent).toBe(
        `${M.excluida}${TEXTOS_058.sinMotivo}`,
      ),
    );
  });

  it("el historial también, con el motivo vacío o solo con espacios", async () => {
    const original = versionOriginalDe(C_3064_BOLSAS);
    const excluida = (n: number, motivo: string) => ({
      ...original,
      n,
      accion: "excluir" as const,
      operacionId: C_3064_BOLSAS.id,
      excluida: true,
      motivo,
    });
    instalarFetchCompras({
      extra: {
        [`GET ${BASE}/${C_3064_BOLSAS.id}`]: {
          status: 200,
          cuerpo: {
            original,
            vigente: filaDe({ ...C_3064_BOLSAS, version: 3, excluida: true, motivo: "   " }),
            versiones: [original, excluida(2, ""), excluida(3, "   ")],
            hallazgos: [],
          },
        },
      },
    });
    render(<HistorialCompra contexto={contextoDe()} compraId={C_3064_BOLSAS.id} alCerrar={vi.fn()} />);
    await screen.findByRole("table");

    const items = within(screen.getByRole("region", { name: M.versiones })).getAllByRole("listitem");
    expect(items.map((i) => i.textContent!.includes(TEXTOS_058.sinMotivo))).toEqual([false, true, true]);
  });
});
