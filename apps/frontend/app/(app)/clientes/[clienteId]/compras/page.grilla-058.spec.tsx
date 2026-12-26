import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FilaCompraVista } from "@contapp/shared";
import { MENSAJES_LUPA as L } from "../../../../../lib/lupa-compras";
import { reiniciarSesion } from "../../../../../lib/sesion";
import { detalleLupaDe, rutaDetalle } from "../../../../../pruebas/lupa-compras";
import {
  BASE,
  CLAVE_COLUMNAS,
  C_1040_ISC,
  C_2056_MIXTA,
  C_3064_BOLSAS,
  C_4062_USD,
  C_5070_ZAPATILLAS,
  C_USD_POR_CONFIRMAR,
  FILAS_014,
  MENSAJES_COMPRAS as M,
  PERIODO,
  TEXTOS_058,
  TEXTO_HOSTIL,
  accionDe,
  consultaDe,
  filaDe,
  instalarFetchCompras,
  montosDe,
  totalesDe,
  uuidDe,
  type FetchCompras,
  type OpcionesCompras,
} from "../../../../../pruebas/compras";

// Spec 058a · grilla de compras en la pantalla (CA-1, CA-3, CA-4, CA-5 y R-1 a R-3): columnas y su preferencia,
// orden en el servidor y totales al pie. Contrato del DOM: las filas de datos llevan `data-fila`, el pie `data-pie`
// (dentro de la grilla) y cada celda `data-col`; los encabezados que ordenan llevan un botón y `aria-sort`.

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

async function montar(o: OpcionesCompras = {}): Promise<FetchCompras> {
  busqueda.actual = new URLSearchParams(`periodo=${PERIODO}`);
  const f = instalarFetchCompras(o);
  render(await cargarPagina());
  await vi.waitFor(() => expect(document.querySelector("[data-fila]")).not.toBeNull());
  return f;
}

beforeEach(() => {
  reiniciarSesion();
  window.localStorage.clear();
  // jsdom no mide el diseño: un ancho que deja en el DOM todas las columnas.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(6000);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(700);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const MONTOS = [
  "biDg", "igvDg", "biDgng", "igvDgng", "biDng", "igvDng", "noGravado", "isc", "icbper", "otrosTributos",
];
const preferir = (ocultas: string[]) =>
  window.localStorage.setItem(CLAVE_COLUMNAS, JSON.stringify({ v: 1, ocultas }));

const grilla = () => screen.getByRole("grid", { name: M.tablaCompras });
const fila = (id: string) => document.querySelector<HTMLElement>(`[data-fila="${id}"]`);
const celda = (id: string, columna: string) => fila(id)?.querySelector<HTMLElement>(`[data-col="${columna}"]`) ?? null;
const texto = (id: string, columna: string) => celda(id, columna)?.textContent ?? null;
const encabezado = (name: string) => within(grilla()).queryByRole("columnheader", { name });
const botonDeOrden = (name: string) => within(encabezado(name)!).getByRole("button");
/** Filas de datos en el orden en que la grilla las anuncia. */
const orden = () =>
  [...document.querySelectorAll<HTMLElement>("[data-fila]")]
    .sort((a, b) => Number(a.getAttribute("aria-rowindex")) - Number(b.getAttribute("aria-rowindex")))
    .map((f) => f.dataset.fila);
const ultimaConsulta = (f: FetchCompras) => consultaDe(f.listados().at(-1)!.url);
const accionesDe = (comprobante: string) =>
  screen.getByRole("button", { name: `${M.columnas.acciones} ${comprobante}` });

describe("058a · columnas", () => {
  it("al inicio se ven Vencimiento y Estado; TC, Glosa y Origen están ocultas", async () => {
    await montar();
    for (const name of ["Vencimiento", "Estado"]) expect(encabezado(name)).not.toBeNull();
    for (const name of ["Tipo de cambio", "Glosa", "Origen"]) expect(encabezado(name)).toBeNull();
    for (const col of ["tipoCambio", "glosa", "origen"]) expect(celda(C_3064_BOLSAS.id, col)).toBeNull();
  });

  it("con todas visibles, el orden es fecha, vencimiento, moneda, TC, glosa, origen, destino, estado, alertas y montos", async () => {
    preferir([]);
    await montar();
    const columnas = [...fila(C_3064_BOLSAS.id)!.querySelectorAll("[data-col]")].map((c) => c.getAttribute("data-col"));
    expect(columnas).toEqual([
      "seleccionar", "tipo", "comprobante", "proveedor", "fecha", "vencimiento", "moneda", "tipoCambio", "glosa",
      "origen", "destino", "estado", "alertas", ...MONTOS, "total", "lupa", "acciones",
    ]);
  });

  it("«Columnas» muestra la glosa y la preferencia sobrevive a recargar", async () => {
    await montar();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Columnas" }));
    await user.click(screen.getByRole("checkbox", { name: "Glosa" }));
    await vi.waitFor(() => expect(celda(C_3064_BOLSAS.id, "glosa")).not.toBeNull());
    const guardada = JSON.parse(window.localStorage.getItem(CLAVE_COLUMNAS) ?? "null") as { ocultas: string[] };
    expect([...guardada.ocultas].sort()).toEqual(["origen", "tipoCambio"]);

    cleanup();
    await montar();
    expect(encabezado("Glosa")).not.toBeNull();
    expect(encabezado("Origen")).toBeNull();
  });

  const CON_TODO = filaDe({
    id: uuidDe(3, 1),
    numero: "9001",
    moneda: "USD",
    tipoCambio: "3.750",
    datosOficiales: { fechaVencimiento: "2026-10-30" },
    glosa: { texto: "Zapatilla deportiva", mas: 2 },
    corregida: true,
  });
  const SIN_DATOS = filaDe({ id: uuidDe(3, 2), numero: "9002" });
  const A_MANO = filaDe({
    id: uuidDe(3, 3),
    numero: "9003",
    origen: "agregada",
    glosa: { texto: TEXTO_HOSTIL, mas: 0 },
    hallazgos: C_3064_BOLSAS.hallazgos,
  });

  it("CA-3 · cada columna nueva con dato y sin dato", async () => {
    preferir([]);
    await montar({ estado: { filas: [CON_TODO, SIN_DATOS, A_MANO, C_USD_POR_CONFIRMAR] } });

    expect(texto(CON_TODO.id, "vencimiento")).toBe("2026-10-30");
    expect(texto(CON_TODO.id, "tipoCambio")).toBe("3.750");
    expect(texto(CON_TODO.id, "glosa")).toContain("Zapatilla deportiva");
    expect(texto(CON_TODO.id, "glosa")).toContain("y 2 más");
    expect(texto(CON_TODO.id, "estado")).toBe("OK");
    expect(texto(CON_TODO.id, "origen")).toBe("SUNAT · corregida");

    for (const col of ["vencimiento", "tipoCambio", "glosa"]) expect(texto(SIN_DATOS.id, col)).toBe(TEXTOS_058.vacio);
    expect(texto(SIN_DATOS.id, "origen")).toBe("SUNAT");

    expect(texto(A_MANO.id, "origen")).toBe("A mano");
    expect(texto(A_MANO.id, "estado")).toBe("Con observación");
    // La glosa es texto del XML: se ve tal cual, sin «y N más» ni HTML.
    expect(texto(A_MANO.id, "glosa")).toBe(TEXTO_HOSTIL);
    expect(document.querySelector("img")).toBeNull();
    expect(texto(C_USD_POR_CONFIRMAR.id, "estado")).toBe("Con observación");
  });

  it("CA-3 · al corregir un monto dice «SUNAT · corregida» y al deshacer vuelve a «SUNAT»", async () => {
    preferir([]);
    const corregida = filaDe({
      ...C_3064_BOLSAS,
      version: 2,
      corregida: true,
      clasificada: true,
      hallazgos: [],
      montos: montosDe({ biDng: "100.00", igvDng: "18.00", icbper: "1.50" }),
    });
    const operacionId = uuidDe(9, 1);
    await montar({
      extra: (estado) => {
        const poner = (nueva: FilaCompraVista) => {
          estado.filas = estado.filas.map((x) => (x.id === nueva.id ? nueva : x));
        };
        return {
          [`POST ${BASE}/${C_3064_BOLSAS.id}/clasificar`]: () => {
            poner(corregida);
            return { status: 200, cuerpo: accionDe(corregida) };
          },
          [`POST ${BASE}/deshacer`]: () => {
            poner(C_3064_BOLSAS);
            return { status: 200, cuerpo: { operacionId, filas: [C_3064_BOLSAS.id] } };
          },
        };
      },
    });
    const user = userEvent.setup();
    await screen.findByText(M.cargaCompleta(4));
    expect(texto(C_3064_BOLSAS.id, "origen")).toBe("SUNAT");

    await user.click(accionesDe("F001-3064"));
    await user.click(screen.getByRole("menuitem", { name: M.clasificarComo("DNG") }));
    await vi.waitFor(() => expect(texto(C_3064_BOLSAS.id, "origen")).toBe("SUNAT · corregida"));

    await user.click(screen.getByRole("button", { name: M.deshacer }));
    await vi.waitFor(() => expect(texto(C_3064_BOLSAS.id, "origen")).toBe("SUNAT"));
  });

  it("CA-5 · una exclusión antigua dice «Sin motivo registrado» y se puede restaurar; la de R-GP muestra su motivo", async () => {
    const antigua = filaDe({ ...C_3064_BOLSAS, version: 2, excluida: true, motivo: null });
    const zapatilla = filaDe({
      ...C_5070_ZAPATILLAS,
      version: 2,
      excluida: true,
      motivo: "Gasto personal (R-GP): zapatillas",
    });
    const f = await montar({
      estado: { filas: [C_2056_MIXTA, antigua, zapatilla] },
      extra: {
        [`POST ${BASE}/${antigua.id}/restaurar`]: {
          status: 200,
          cuerpo: accionDe({ ...antigua, version: 3, excluida: false }),
        },
      },
    });
    const user = userEvent.setup();
    await user.click(screen.getByRole("radio", { name: M.vistas.excluidas }));
    await vi.waitFor(() => expect(fila(antigua.id)).not.toBeNull());

    expect(texto(antigua.id, "estado")).toContain(M.excluida);
    expect(texto(antigua.id, "estado")).toContain(TEXTOS_058.sinMotivo);
    expect(texto(zapatilla.id, "estado")).toContain("Gasto personal (R-GP): zapatillas");
    expect(texto(zapatilla.id, "estado")).not.toContain(TEXTOS_058.sinMotivo);

    await user.click(accionesDe("F001-3064"));
    await user.click(screen.getByRole("menuitem", { name: M.restaurar }));
    await vi.waitFor(() => expect(f.de(`POST ${BASE}/${antigua.id}/restaurar`)).toHaveLength(1));
  });

  it("«Editar» desde la lupa con todos los montos ocultos explica qué hacer", async () => {
    preferir(MONTOS);
    const extra: NonNullable<OpcionesCompras["extra"]> = {};
    for (const x of FILAS_014) extra[rutaDetalle(x.id)] = { status: 200, cuerpo: detalleLupaDe(x) };
    await montar({ extra });
    const user = userEvent.setup();
    await screen.findByText(M.cargaCompleta(4));
    expect(celda(C_3064_BOLSAS.id, "biDg")).toBeNull();

    await user.click(screen.getByRole("button", { name: `${M.columnas.lupa} F001-3064` }));
    await user.click(await screen.findByRole("button", { name: L.editar }));

    expect(await screen.findByText(TEXTOS_058.editarSinMontos)).toBeTruthy();
    expect(document.querySelector("input[data-edicion]")).toBeNull();
  });
});

describe("058a · orden", () => {
  const POR_FECHA = [C_2056_MIXTA, C_3064_BOLSAS, C_4062_USD, C_5070_ZAPATILLAS].map((x) => x.id);
  const POR_TOTAL = [C_4062_USD, C_2056_MIXTA, C_3064_BOLSAS, C_5070_ZAPATILLAS].map((x) => x.id);

  it("el encabezado ordena en el servidor, alterna el sentido, lo anuncia y conserva la selección", async () => {
    const f = await montar();
    const user = userEvent.setup();
    await screen.findByText(M.cargaCompleta(4));
    expect(encabezado(M.columnas.fecha)!.getAttribute("aria-sort")).toBe("ascending");
    for (const sinOrden of [M.columnas.lupa, M.columnas.acciones]) {
      expect(within(encabezado(sinOrden)!).queryByRole("button")).toBeNull();
    }
    await user.click(screen.getByRole("checkbox", { name: M.seleccionarFila("F001-3064") }));
    expect(orden()).toEqual(POR_FECHA);

    await user.click(botonDeOrden(M.casilleros.total));
    await vi.waitFor(() => expect(orden()).toEqual(POR_TOTAL));
    expect([ultimaConsulta(f).get("orden"), ultimaConsulta(f).get("sentido")]).toEqual(["total", "asc"]);
    expect(encabezado(M.casilleros.total)!.getAttribute("aria-sort")).toBe("ascending");
    expect(encabezado(M.columnas.fecha)!.getAttribute("aria-sort") ?? "none").toBe("none");

    // Con teclado.
    act(() => botonDeOrden(M.casilleros.total).focus());
    await user.keyboard("{Enter}");
    await vi.waitFor(() => expect(orden()).toEqual([...POR_TOTAL].reverse()));
    expect(ultimaConsulta(f).get("sentido")).toBe("desc");
    expect(encabezado(M.casilleros.total)!.getAttribute("aria-sort")).toBe("descending");
    expect((screen.getByRole("checkbox", { name: M.seleccionarFila("F001-3064") }) as HTMLInputElement).checked).toBe(true);
  });

  it("la lista «Ordenar por» ordena igual y el encabezado lo refleja", async () => {
    const f = await montar();
    const user = userEvent.setup();
    await screen.findByText(M.cargaCompleta(4));
    await user.selectOptions(screen.getByRole("combobox", { name: "Ordenar por" }), "vencimiento");
    await vi.waitFor(() => expect(ultimaConsulta(f).get("orden")).toBe("vencimiento"));
    expect(encabezado("Vencimiento")!.getAttribute("aria-sort")).toBe("ascending");
  });

  async function editarBaseDg(user: ReturnType<typeof userEvent.setup>, valor: string) {
    await screen.findByText(M.cargaCompleta(4));
    act(() => celda(C_3064_BOLSAS.id, "biDg")!.focus());
    await user.keyboard("{Enter}");
    await user.keyboard(valor);
  }

  it("con una fila en edición primero la guarda y después ordena", async () => {
    const guardada = filaDe({ ...C_3064_BOLSAS, version: 2, montos: montosDe({ biDg: "150.00", igvDg: "27.00" }) });
    const f = await montar({
      extra: (estado) => ({
        [`POST ${BASE}/${C_3064_BOLSAS.id}/calcular`]: {
          status: 200,
          cuerpo: { total: guardada.montos.total, cuadre: { cuadra: true, celdas: [] } },
        },
        [`POST ${BASE}/${C_3064_BOLSAS.id}/editar`]: () => {
          estado.filas = estado.filas.map((x) => (x.id === guardada.id ? guardada : x));
          return { status: 200, cuerpo: accionDe(guardada) };
        },
      }),
    });
    const user = userEvent.setup();
    await editarBaseDg(user, "150.00");

    await user.click(botonDeOrden(M.casilleros.total));
    await vi.waitFor(() => expect(f.listados().some((l) => l.url.includes("orden=total"))).toBe(true));

    const posicion = (cumple: (url: string) => boolean) => f.llamadas.findIndex((l) => cumple(l.url));
    expect(posicion((u) => u.endsWith("/editar"))).toBeGreaterThanOrEqual(0);
    expect(posicion((u) => u.endsWith("/editar"))).toBeLessThan(posicion((u) => u.includes("orden=total")));
  });

  it("si la fila en edición no se puede guardar, no ordena", async () => {
    const f = await montar();
    const user = userEvent.setup();
    await editarBaseDg(user, "1.005");

    await user.click(botonDeOrden(M.casilleros.total));

    expect(document.querySelector<HTMLInputElement>("input[data-edicion]")!.value).toBe("1.005");
    expect(f.listados().some((l) => l.url.includes("orden=total"))).toBe(false);
    expect(encabezado(M.casilleros.total)!.getAttribute("aria-sort") ?? "none").toBe("none");
  });
});

describe("058a · totales al pie", () => {
  const pie = () => grilla().querySelector<HTMLElement>("[data-pie]");
  const total = (columna: string) => pie()?.querySelector(`[data-col="${columna}"]`)?.textContent ?? null;

  it("CA-1 · muestra lo que sumó el servidor, no lo cargado, con «1 por confirmar»", async () => {
    const f = await montar({
      estado: {
        totales: totalesDe([], {
          n: 5,
          casilleros: montosDe({ biDg: "795.00", igvDg: "143.10" }),
          porConfirmar: 1,
        }),
      },
    });
    await vi.waitFor(() => expect(total("total")).toBe("938.10"));
    expect(total("biDg")).toBe("795.00");
    expect(total("igvDg")).toBe("143.10");
    expect(pie()!.textContent).toContain("1 por confirmar");
    expect(consultaDe(f.de(`GET ${BASE}/totales`)[0]!.url).get("vista")).toBe("con_igv");
  });

  it("San Juan · el ISC va en su columna del pie y avisa la compra sin tipo de cambio", async () => {
    await montar({
      estado: {
        filas: [C_1040_ISC, C_2056_MIXTA],
        totales: totalesDe([], { n: 2, casilleros: montosDe({ isc: "1770.00" }), sinConvertir: 1 }),
      },
    });
    await vi.waitFor(() => expect(total("isc")).toBe("1,770.00"));
    for (const columna of MONTOS.filter((c) => c !== "isc")) expect(total(columna)).toBe("0.00");
    expect(pie()!.textContent).toContain("1 sin tipo de cambio");
  });

  it("se vuelve a pedir al cambiar de vista y tras excluir", async () => {
    const excluida = filaDe({ ...C_5070_ZAPATILLAS, version: 2, excluida: true, motivo: "Gasto personal" });
    await montar({
      extra: (estado) => ({
        [`POST ${BASE}/${C_5070_ZAPATILLAS.id}/excluir`]: () => {
          estado.filas = estado.filas.map((x) => (x.id === excluida.id ? excluida : x));
          return { status: 200, cuerpo: accionDe(excluida) };
        },
      }),
    });
    const user = userEvent.setup();
    // «Con IGV» de 014: 23.09 + 119.50 + 0.60 + 177.00.
    await vi.waitFor(() => expect(total("total")).toBe("320.19"));

    await user.click(accionesDe("F001-5070"));
    await user.click(screen.getByRole("menuitem", { name: M.excluir }));
    const dialogo = await screen.findByRole("dialog", { name: `${M.excluir} F001-5070` });
    await user.type(within(dialogo).getByLabelText(M.motivoExclusion), "Gasto personal");
    await user.click(within(dialogo).getByRole("button", { name: M.excluir }));
    await vi.waitFor(() => expect(total("total")).toBe("143.19"));

    await user.click(screen.getByRole("radio", { name: M.vistas.excluidas }));
    await vi.waitFor(() => expect(total("total")).toBe("177.00"));
  });

  it("si fallan lo dice sin sumar en el navegador y «Reintentar» los vuelve a pedir", async () => {
    await montar({
      extra: {
        [`GET ${BASE}/totales`]: (_llamada, vez) =>
          vez === 1 ? { status: 500, cuerpo: {} } : { status: 200, cuerpo: totalesDe([C_2056_MIXTA]) },
      },
    });
    const user = userEvent.setup();
    await vi.waitFor(() => expect(pie()?.textContent).toContain(TEXTOS_058.errorTotales));
    expect(pie()!.textContent).not.toMatch(/\d\.\d\d/);

    await user.click(within(pie()!).getByRole("button", { name: M.reintentar }));
    await vi.waitFor(() => expect(total("total")).toBe("23.09"));
    expect(pie()!.textContent).not.toContain(TEXTOS_058.errorTotales);
  });
});
