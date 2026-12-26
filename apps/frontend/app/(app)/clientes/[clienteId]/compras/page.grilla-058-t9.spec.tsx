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
  uuidDe,
  versionOriginalDe,
  type FetchCompras,
  type OpcionesCompras,
} from "../../../../../pruebas/compras";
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
