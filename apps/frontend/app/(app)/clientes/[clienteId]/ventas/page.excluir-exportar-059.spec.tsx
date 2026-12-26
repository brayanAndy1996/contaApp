import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MENSAJES } from "../../../../../lib/acceso";
import { reiniciarSesion } from "../../../../../lib/sesion";
import { MENSAJES_VENTAS as TEXTOS } from "../../../../../lib/ventas";
import { MENSAJES_ARCHIVO as MA, USUARIO_ID, previoDe } from "../../../../../pruebas/archivos";
import { clienteDe } from "../../../../../pruebas/clientes";
import { E291, cruceDe } from "../../../../../pruebas/cruce-ventas";
import type { Manejador } from "../../../../../pruebas/soporte";
import {
  BASE,
  CLIENTE_ID,
  MENSAJES_VENTAS as TEXTOS_PRUEBA,
  PERIODO,
  PERMISOS,
  TEXTOS_059 as T,
  V290,
  V292,
  V_DESCUADRADA,
  V_MANUAL,
  V_NC,
  V_USD_SIN_TC,
  instalarFetchVentas,
  paginaDe,
  resumenDe,
  resumenTipoDe,
  serieDe,
  ventaDe,
  type EstadoVentas,
  type FetchVentas,
  type VentaVista,
} from "../../../../../pruebas/ventas";

const M = { ...TEXTOS_PRUEBA, ...TEXTOS };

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

// Spec 059a (T2): la pantalla de ventas excluye cualquier venta del SIRE, recarga todo tras cada cambio y exporta el
// periodo a Excel. El `fetch` simula el contrato del plan; los montos son cadenas del servidor.

const ARCH = `${BASE}/archivos`;
const TODOS_Y_GENERAR = [...PERMISOS.todos, "sire.aprobar_generar"];
const EN = "2026-11-05T15:30:00.000Z";
const MOTIVO = "Factura emitida por error";

const previoVentas = (parcial: Parameters<typeof previoDe>[0] = {}) =>
  previoDe({
    formato: { id: "rvie-8.1", version: "1", oficial: true },
    resumen: {
      modificadas: 0,
      excluidas: 0,
      agregadas: 0,
      impactoIgv: { DG: null, DGNG: null, DNG: null, total: "0.00" },
      filasSinConvertir: [],
    },
    ...parcial,
  });

const conExclusion = (v: VentaVista, motivo = MOTIVO) => ({
  ...v,
  exclusion: { motivo, por: USUARIO_ID, en: EN },
});

interface Opciones {
  permisos?: readonly string[];
  estado?: Partial<EstadoVentas>;
  estadoPeriodo?: "abierto" | "generado";
  previo?: () => { status: number; cuerpo?: unknown };
  extra?: (e: EstadoVentas) => Record<string, Manejador>;
}

async function montar(o: Opciones = {}): Promise<FetchVentas> {
  busqueda.actual = new URLSearchParams(`periodo=${PERIODO}`);
  const f = instalarFetchVentas({
    permisos: o.permisos ?? TODOS_Y_GENERAR,
    estado: {
      pagina: paginaDe([V290, V292]),
      resumen: { ...resumenDe([], {}), estado: o.estadoPeriodo ?? "abierto", excluidas: 0 },
      ...o.estado,
    },
    extra: (e) => ({
      [`GET ${ARCH}/previo`]: () => (o.previo ?? (() => ({ status: 200, cuerpo: previoVentas() })))(),
      [`GET ${ARCH}`]: { status: 200, cuerpo: [] },
      ...o.extra?.(e),
    }),
  });
  render(await cargarPagina());
  await vi.waitFor(() => expect(f.de("GET /api/acceso/yo")).toHaveLength(1));
  await vi.waitFor(() => expect(f.lecturas("/resumen").length).toBeGreaterThan(0));
  return f;
}

const grilla = () => screen.findByRole("region", { name: M.tablaVentas });
function filaDe(contenedor: HTMLElement, texto: string): HTMLElement {
  const f = within(contenedor)
    .queryAllByRole("row")
    .find((r) => r.textContent?.includes(texto));
  if (!f) throw new Error(`no hay fila con "${texto}"`);
  return f;
}
const fila = async (clave: string) => {
  const g = await grilla();
  return vi.waitFor(() => filaDe(g, clave));
};
const excluirDe = (donde: HTMLElement, clave: string) =>
  within(donde).queryByRole("button", { name: M.excluirComprobante(clave) }) as HTMLButtonElement | null;

async function abrirPanel(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: MA.abrir }));
  return screen.findByRole("complementary", { name: MA.titulo });
}

beforeEach(() => reiniciarSesion());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Ventas · «Excluir» en toda venta del SIRE (059a R-1, P-1)", () => {
  const EXCLUIDA = ventaDe({ tipo: "01", serie: "F001", numero: "11" });

  it("feliz: la tienen la que cuadra, la nota de crédito y la USD; no la manual ni la ya excluida", async () => {
    await montar({
      estado: { pagina: paginaDe([V290, V_NC, V_USD_SIN_TC, V_MANUAL, conExclusion(EXCLUIDA)] as never) },
    });
    await fila("B001-290");
    const g = await grilla();
    for (const clave of ["B001-290", "FC01-1", "F001-5"])
      expect(excluirDe(filaDe(g, clave), clave), clave).toBeTruthy();
    expect(excluirDe(filaDe(g, "B001-291"), "B001-291")).toBeNull();
    expect(excluirDe(filaDe(g, "F001-11"), "F001-11")).toBeNull();
    expect(within(filaDe(g, "F001-11")).getByRole("button", { name: `${M.restaurar} F001-11` })).toBeTruthy();
  });

  it("error: sin sire.clasificar no hay «Excluir»", async () => {
    await montar({ permisos: PERMISOS.soloDescargar });
    expect(excluirDe(await fila("B001-290"), "B001-290")).toBeNull();
  });

  it("error: con el periodo generado, «Excluir» de una venta sin error está deshabilitado", async () => {
    await montar({ estadoPeriodo: "generado" });
    const b = excluirDe(await fila("B001-290"), "B001-290");
    expect(b).toBeTruthy();
    expect(b!.disabled).toBe(true);
  });
});

describe("Ventas · excluir F001-11 sin error (059a CA-1)", () => {
  const venta = (serie: string, numero: string, base: string, igv: string, total: string, extra = {}) =>
    ventaDe({ tipo: serie.startsWith("F") ? "01" : "03", serie, numero, baseGravada: base, igv, total, ...extra });
  const F10 = venta("F001", "10", "1000.00", "180.00", "1180.00");
  const F11 = venta("F001", "11", "200.00", "36.00", "236.00");
  const F12 = venta("F001", "12", "500.00", "90.00", "590.00");
  const B20 = venta("B001", "20", "0.00", "0.00", "300.00", { exonerada: "300.00" });

  const resumen = (cantidad: number, baseGravada: string, igv: string, total: string, excluidas: number) => ({
    ...resumenDe([resumenTipoDe("01", cantidad, { baseGravada, igv, exonerada: "300.00", total })], {
      baseGravada,
      igv,
      exonerada: "300.00",
      total,
    }),
    estado: "abierto",
    excluidas,
  });
  const ANTES = resumen(4, "1700.00", "306.00", "2306.00", 0);
  const DESPUES = resumen(3, "1500.00", "270.00", "2070.00", 1);
  const serie = (conExcluida: boolean) => ({
    series: [serieDe("01", "F001", [], conExcluida ? { excluidas: { total: 1, numeros: ["11"] } } : {})],
  });

  it("feliz: resumen, grilla, serie y previo muestran la exclusión y restaurar lo revierte", async () => {
    let excluida = false;
    const POST = `POST ${BASE}/${F11.id}/excluir`;
    const f = await montar({
      estado: { pagina: paginaDe([F10, F11, F12, B20]), resumen: ANTES, correlatividad: serie(false) },
      previo: () => ({
        status: 200,
        cuerpo: excluida
          ? previoVentas({
              excluidas: [{ filaId: F11.id, comprobante: "F001-11", motivo: MOTIVO }],
              resumen: {
                ...previoVentas().resumen,
                excluidas: 1,
                impactoIgv: { DG: null, DGNG: null, DNG: null, total: "-36.00" },
              },
            })
          : previoVentas(),
      }),
      extra: (e) => ({
        [POST]: () => {
          excluida = true;
          e.pagina = paginaDe([F10, conExclusion(F11), F12, B20] as never);
          e.resumen = DESPUES;
          e.correlatividad = serie(true);
          return { status: 200, cuerpo: conExclusion(F11) };
        },
        [`POST ${BASE}/${F11.id}/restaurar`]: () => {
          excluida = false;
          e.pagina = paginaDe([F10, F11, F12, B20]);
          e.resumen = ANTES;
          e.correlatividad = serie(false);
          return { status: 200, cuerpo: { ...F11, exclusion: null } };
        },
      }),
    });
    const user = userEvent.setup();
    const tarjetaResumen = await screen.findByRole("region", { name: "Resumen" });
    await vi.waitFor(() => expect(tarjetaResumen.textContent).toContain("2306.00"));
    const panel = await abrirPanel(user);

    const boton = excluirDe(await fila("F001-11"), "F001-11");
    expect(boton).toBeTruthy();
    await user.click(boton!);
    const dialogo = await screen.findByRole("alertdialog");
    await user.type(within(dialogo).getByLabelText(M.motivoExclusion), MOTIVO);
    await user.click(within(dialogo).getByRole("button", { name: M.confirmar }));

    await vi.waitFor(() => expect(f.de(POST)).toHaveLength(1));
    expect(f.de(POST)[0]!.body).toEqual({ motivo: MOTIVO });
    await vi.waitFor(() => expect(tarjetaResumen.textContent).toContain("2070.00"));
    expect(tarjetaResumen.textContent).toContain("1500.00");
    expect(tarjetaResumen.textContent).toContain("270.00");
    await vi.waitFor(async () =>
      expect(within(await fila("F001-11")).getByText(M.marcaExcluida)).toBeTruthy(),
    );
    const correlatividad = await screen.findByRole("region", { name: "Correlatividad" });
    await vi.waitFor(() =>
      expect(correlatividad.textContent).toContain("Numeración completa · 1 excluida: F001-11"),
    );
    expect(correlatividad.textContent).not.toContain("Falta");
    expect(await within(panel).findByText(T.previoExcluidas)).toBeTruthy();
    expect(panel.textContent).toContain("-36.00");

    await user.click(within(await fila("F001-11")).getByRole("button", { name: `${M.restaurar} F001-11` }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: M.confirmar }));
    await vi.waitFor(() => expect(tarjetaResumen.textContent).toContain("2306.00"));
    await vi.waitFor(() => expect(correlatividad.textContent).not.toContain("excluida"));
    await vi.waitFor(async () => expect(excluirDe(await fila("F001-11"), "F001-11")).toBeTruthy());
  });
});

describe("Ventas · recarga única tras excluir, restaurar, quitar y agregar (059a)", () => {
  const EXCLUIDA = conExclusion(ventaDe({ tipo: "01", serie: "F001", numero: "11" }));
  const CODIGOS: Record<number, string> = { 403: "periodo_revisado", 404: "no_encontrado", 409: "periodo_generado" };
  const respuesta = (status: number, ok: unknown) =>
    status < 300 ? { status, cuerpo: ok } : { status, cuerpo: { codigo: CODIGOS[status] } };

  const pedidos = (f: FetchVentas) => ({
    grilla: f.lecturas().length,
    resumen: f.lecturas("/resumen").length,
    correlatividad: f.lecturas("/correlatividad").length,
    sol: f.lecturas("/cruce-sol").length,
    previo: f.lecturas("/archivos/previo").length,
  });

  /** Monta con el panel abierto y todo ya cargado; devuelve cuántas veces se pidió cada cosa. */
  async function preparar(o: Opciones) {
    const f = await montar(o);
    const user = userEvent.setup();
    await abrirPanel(user);
    await fila("B001-290");
    await vi.waitFor(() => {
      for (const n of Object.values(pedidos(f))) expect(n).toBeGreaterThan(0);
    });
    await screen.findByText(MA.generable);
    return { f, user, antes: pedidos(f) };
  }
  async function esperarRecarga(f: FetchVentas, antes: ReturnType<typeof pedidos>) {
    await vi.waitFor(() => {
      const ahora = pedidos(f);
      // El mensaje de fallo nombra lo que no se volvió a pedir.
      const sinReleer = Object.entries(ahora)
        .filter(([k, n]) => n <= antes[k as keyof typeof antes])
        .map(([k]) => k);
      expect(sinReleer, `sin volver a pedir: ${sinReleer.join(", ")}`).toEqual([]);
    });
  }

  it.each([200, 403, 404, 409])("excluir con %i vuelve a pedir grilla, resumen, serie, SOL y previo", async (status) => {
    const POST = `POST ${BASE}/${V_DESCUADRADA.id}/excluir`;
    const { f, user, antes } = await preparar({
      estado: { pagina: paginaDe([V290, V_DESCUADRADA]) },
      extra: () => ({ [POST]: respuesta(status, conExclusion(V_DESCUADRADA)) }),
    });
    await user.click(excluirDe(await fila("B001-294"), "B001-294")!);
    const dialogo = await screen.findByRole("alertdialog");
    await user.type(within(dialogo).getByLabelText(M.motivoExclusion), MOTIVO);
    await user.click(within(dialogo).getByRole("button", { name: M.confirmar }));
    await vi.waitFor(() => expect(f.de(POST)).toHaveLength(1));
    await esperarRecarga(f, antes);
  });

  it.each([200, 403, 404, 409])("restaurar con %i vuelve a pedir grilla, resumen, serie, SOL y previo", async (status) => {
    const POST = `POST ${BASE}/${EXCLUIDA.id}/restaurar`;
    const { f, user, antes } = await preparar({
      estado: { pagina: paginaDe([V290, EXCLUIDA] as never) },
      extra: () => ({ [POST]: respuesta(status, { ...EXCLUIDA, exclusion: null }) }),
    });
    await user.click(within(await fila("F001-11")).getByRole("button", { name: `${M.restaurar} F001-11` }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: M.confirmar }));
    await vi.waitFor(() => expect(f.de(POST)).toHaveLength(1));
    await esperarRecarga(f, antes);
  });

  it.each([204, 403, 404, 409])("quitar con %i vuelve a pedir grilla, resumen, serie, SOL y previo", async (status) => {
    const DELETE = `DELETE ${BASE}/${V_MANUAL.id}`;
    const { f, user, antes } = await preparar({
      estado: { pagina: paginaDe([V290, V_MANUAL]) },
      extra: () => ({ [DELETE]: respuesta(status, undefined) }),
    });
    await user.click(within(await fila("B001-291")).getByRole("button", { name: M.quitar }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: M.confirmar }));
    await vi.waitFor(() => expect(f.de(DELETE)).toHaveLength(1));
    await esperarRecarga(f, antes);
  });

  it.each([201, 403, 404, 409])(
    "«Agregar» desde la tarjeta de SOL con %i vuelve a pedir grilla, resumen, serie, SOL y previo",
    async (status) => {
      const POST = `POST ${BASE}`;
      const { f, user, antes } = await preparar({
        estado: { cruce: cruceDe([E291]) },
        extra: () => ({ [POST]: respuesta(status, V_MANUAL) }),
      });
      const tarjeta = await screen.findByRole("region", { name: "Cruce con SOL" });
      await user.click(await within(tarjeta).findByRole("button", { name: M.agregar }));
      const form = await screen.findByRole("form", { name: M.formularioAgregar });
      await user.click(within(form).getByRole("button", { name: M.agregar }));
      await vi.waitFor(() => expect(f.de(POST)).toHaveLength(1));
      await esperarRecarga(f, antes);
      // Rechazado, el formulario sigue abierto con su aviso.
      if (status >= 300) expect(within(form).getByRole("alert")).toBeTruthy();
    },
  );

  it.each([201, 409])("«Agregar venta manual» con %i vuelve a pedir grilla, resumen, serie, SOL y previo", async (status) => {
    const POST = `POST ${BASE}`;
    const { f, user, antes } = await preparar({
      extra: () => ({ [POST]: respuesta(status, V_MANUAL) }),
    });
    await user.click(screen.getByRole("button", { name: M.agregarVentaManual }));
    const form = await screen.findByRole("form", { name: M.formularioAgregar });
    const escribir = (etiqueta: string, valor: string) =>
      fireEvent.change(within(form).getByLabelText(etiqueta), { target: { value: valor } });
    escribir(M.campos.tipo, "03");
    escribir(M.campos.serie, "B001");
    escribir(M.campos.numero, "291");
    escribir(M.campos.fecha, "2026-10-12");
    escribir(M.campos.baseGravada, "100.00");
    escribir(M.campos.igv, "18.00");
    escribir(M.campos.total, "118.00");
    await user.click(within(form).getByRole("button", { name: M.agregar }));
    await vi.waitFor(() => expect(f.de(POST)).toHaveLength(1));
    await esperarRecarga(f, antes);
  });
});

describe("Ventas · exportar a Excel (059a R-6)", () => {
  const EXCEL = `${BASE}/exportar.xlsx`;
  let clics: string[] = [];

  beforeEach(() => {
    clics = [];
    Object.assign(URL, { createObjectURL: vi.fn(() => "blob:excel-1"), revokeObjectURL: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      if (this.download !== "") clics.push(this.download);
    });
  });

  /** El Excel responde con un archivo (no JSON) como el backend; el resto sigue en el `fetch` simulado. */
  function conExcel(responder: () => Response) {
    const delegado = globalThis.fetch;
    const pedidos: { url: string; headers: Headers }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (entrada: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof entrada === "string" ? entrada : String(entrada);
        if (url.split("?")[0] === EXCEL) {
          pedidos.push({ url, headers: new Headers(init?.headers) });
          return responder();
        }
        return delegado(entrada, init);
      }),
    );
    return pedidos;
  }
  const archivo = (nombre?: string) => () =>
    new Response("contenido-xlsx", {
      status: 200,
      headers: nombre ? { "content-disposition": `attachment; filename="${nombre}"` } : {},
    });
  const error = (status: number, codigo: string) => () =>
    new Response(JSON.stringify({ codigo }), { status, headers: { "content-type": "application/json" } });
  const boton = () => screen.findByRole("button", { name: T.exportar }) as Promise<HTMLButtonElement>;

  it("feliz: con un filtro puesto pide el periodo entero y guarda el archivo con el nombre del servidor", async () => {
    await montar();
    const pedidos = conExcel(archivo("ventas-202610.xlsx"));
    const user = userEvent.setup();
    const g = await grilla();
    await user.type(within(g).getByLabelText(M.buscar), "B001-290");
    await user.click(within(g).getByRole("button", { name: M.filtrar }));
    await user.click(await boton());
    await vi.waitFor(() => expect(clics).toEqual(["ventas-202610.xlsx"]));
    expect(pedidos.map((p) => p.url)).toEqual([EXCEL]);
    expect(pedidos[0]!.headers.get("x-estudio")).toBe("e-a");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("sin nombre en la respuesta usa «ventas-AAAAMM.xlsx»", async () => {
    await montar();
    conExcel(archivo());
    await userEvent.setup().click(await boton());
    await vi.waitFor(() => expect(clics).toEqual(["ventas-202610.xlsx"]));
  });

  it.each([
    ["solo lectura (clientes.ver)", { permisos: PERMISOS.lectura }],
    ["periodo generado", { estadoPeriodo: "generado" as const }],
    [
      "cliente archivado",
      {
        extra: () => ({
          [`GET /api/clientes/${CLIENTE_ID}`]: {
            status: 200,
            cuerpo: clienteDe({ id: CLIENTE_ID, archivado: true }),
          },
        }),
      },
    ],
  ])("se puede exportar con %s", async (_caso, opciones) => {
    await montar(opciones);
    const pedidos = conExcel(archivo("ventas-202610.xlsx"));
    await fila("B001-290");
    const b = await boton();
    expect(b.disabled).toBe(false);
    await userEvent.setup().click(b);
    await vi.waitFor(() => expect(pedidos).toHaveLength(1));
  });

  it("error: un 500 avisa, no guarda nada y deja reintentar", async () => {
    await montar();
    conExcel(error(500, "error_interno"));
    await userEvent.setup().click(await boton());
    expect((await screen.findByText(T.errorExportar)).closest('[role="alert"]')).toBeTruthy();
    expect(clics).toHaveLength(0);
    expect((await boton()).disabled).toBe(false);
  });

  it("error: un 403 lo explica con el mensaje de permiso", async () => {
    await montar();
    conExcel(error(403, "permiso_denegado"));
    await userEvent.setup().click(await boton());
    expect(await screen.findByText(MENSAJES.sinPermiso)).toBeTruthy();
    expect(clics).toHaveLength(0);
  });
});
