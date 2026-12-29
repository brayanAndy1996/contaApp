import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { COLUMNAS_VENTA_OPCIONALES } from "@contapp/shared";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reiniciarSesion } from "../../../../../lib/sesion";
import { MENSAJES_ARCHIVO_SIRE as SIRE } from "../../../../../pruebas/importar-sire";
import type { Llamada, Manejador } from "../../../../../pruebas/soporte";
import { idTrabajo } from "../../../../../pruebas/trabajos";
import {
  BASE,
  DOCE_MONTOS,
  MENSAJES_VENTAS as M,
  PERIODO,
  TEXTOS_059B as T,
  TEXTOS_060 as X,
  componentesDe,
  instalarFetchVentas,
  montosVentaDe,
  paginaDe,
  propuestaDe,
  resumenDe,
  resumenTipoDe,
  seVe,
  trabajoDescarga,
  ventaDe,
  versionVentaDe,
  versionesVentaDe,
  vistaVentaDe,
  type EstadoVentas,
  type FetchVentas,
  type MontosVista,
  type VentaVista,
} from "../../../../../pruebas/ventas";

// Spec 060a · T10 (R-1, R-6, R-9; CA-1, CA-3, CA-6 en pantalla): exportación, IVAP y descuentos en la pantalla de ventas.
//
// CONTRATO que fija para T11 (etiquetas en `MENSAJES_VENTAS.campos` de `pruebas/ventas.ts`, textos en `TEXTOS_060`):
//  - Grilla y resumen: las 5 columnas salen solo si `resumen.columnasEnUso` las trae (aunque la página esté en 0.00);
//    los montos se muestran tal como llegan. Sin `columnasEnUso` (servidor anterior), ninguna.
//  - «Corregir montos»: los 5 van en un grupo «Exportación, IVAP y descuentos» (un `<details>` o un botón que despliega),
//    plegado si todos están en 0.00 y abierto si alguno no. La vista y el guardado llevan siempre los 12 componentes.
//  - Los descuentos van en negativo: su teclado no puede ser solo decimal (no trae «-»).
//  - Aviso `ivap_no_cuadra`: `TEXTOS_060.ivapNoCuadra`; no impide guardar.
//  - Diálogos de 0.00 y de volver, historial y diferencias: con las etiquetas de las 5.
//  - Descarga fallida con `rango_no_soportado`: el texto de R-9, literal.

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

const NUEVAS = COLUMNAS_VENTA_OPCIONALES;
const etiqueta = (c: keyof typeof M.campos) => M.campos[c];
const cliente = { tipoDocContraparte: "6", docContraparte: "20700000002" };
const factura = (numero: string, montos: Partial<VentaVista>) =>
  ventaDe({ tipo: "01", serie: "F001", numero, ...cliente, baseGravada: "0.00", igv: "0.00", ...montos });

// Las cinco ventas de 202610 de los criterios de aceptación.
const F1 = factura("1", { baseGravada: "1000.00", igv: "180.00", total: "1180.00" });
/** Exportación sin cliente (R-5). */
const F2 = factura("2", { tipoDocContraparte: null, docContraparte: "-", exportacion: "2000.00", total: "2000.00" });
const F3 = factura("3", { baseIvap: "500.00", ivap: "20.00", total: "520.00" });
const B1 = ventaDe({ serie: "B001", numero: "1", baseGravada: "0.00", igv: "0.00", exonerada: "300.00", total: "300.00" });
const NC = ventaDe({
  tipo: "07",
  serie: "FC01",
  numero: "1",
  baseGravada: "0.00",
  igv: "0.00",
  descuentoBase: "-100.00",
  descuentoIgv: "-18.00",
  total: "-118.00",
});
const MES = [F1, F2, F3, B1, NC];

const RESUMEN_CA1 = resumenDe(
  [
    resumenTipoDe("01", 3, {
      baseGravada: "1000.00",
      igv: "180.00",
      exportacion: "2000.00",
      baseIvap: "500.00",
      ivap: "20.00",
      total: "3700.00",
    }),
    resumenTipoDe("03", 1, { exonerada: "300.00", total: "300.00" }),
    resumenTipoDe("07", 1, { descuentoBase: "-100.00", descuentoIgv: "-18.00", total: "-118.00" }),
  ],
  {
    baseGravada: "1000.00",
    igv: "180.00",
    exportacion: "2000.00",
    descuentoBase: "-100.00",
    descuentoIgv: "-18.00",
    exonerada: "300.00",
    baseIvap: "500.00",
    ivap: "20.00",
    total: "3882.00",
  },
  { columnasEnUso: [...NUEVAS] },
);

const ok = (cuerpo: unknown) => ({ status: 200, cuerpo });
const rutaVista = (v: VentaVista) => `POST ${BASE}/${v.id}/corregir/vista`;
const rutaGuardar = (v: VentaVista) => `POST ${BASE}/${v.id}/corregir`;
const rutaVersiones = (v: VentaVista) => `GET ${BASE}/${v.id}/versiones`;
const guardada = (v: VentaVista) => ok({ ...v, exclusion: null, version: v.version + 1, corregida: true });
const vistaDe =
  (v: VentaVista, total: string, extra: Parameters<typeof vistaVentaDe>[2] = {}) =>
  (l: Llamada) => {
    const montos = (l.body as { montos: Partial<MontosVista> }).montos;
    return ok(vistaVentaDe(montosVentaDe(v), montosVentaDe(montos, { total }), extra));
  };

interface Opciones {
  filas?: VentaVista[];
  resumen?: unknown;
  estado?: Partial<EstadoVentas>;
  extra?: (e: EstadoVentas) => Record<string, Manejador>;
}

async function montar(o: Opciones = {}): Promise<FetchVentas> {
  busqueda.actual = new URLSearchParams(`periodo=${PERIODO}`);
  const f = instalarFetchVentas({
    estado: {
      pagina: paginaDe(o.filas ?? MES),
      resumen: { ...((o.resumen ?? resumenDe([], {})) as object), estado: "abierto", excluidas: 0 },
      ...o.estado,
    },
    extra: (e) => ({ ...o.extra?.(e) }),
  });
  render(await cargarPagina());
  await vi.waitFor(() => expect(f.lecturas("/resumen").length).toBeGreaterThan(0));
  await screen.findByRole("table", { name: M.tablaVentas });
  if ((o.filas ?? MES).length > 0) await screen.findAllByRole("button", { name: /^Más acciones de / });
  return f;
}

beforeEach(() => reiniciarSesion());
afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.unstubAllGlobals();
});

type Usuario = ReturnType<typeof userEvent.setup>;
const botonMas = (clave: string) => screen.findByRole<HTMLButtonElement>("button", { name: T.mas(clave) });
async function elegir(user: Usuario, v: VentaVista, item: string): Promise<void> {
  await user.click(await botonMas(`${v.serie}-${v.numero}`));
  await user.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: item }));
}

/** Encabezados de una tabla y, por fila, el texto de la celda bajo cada encabezado. */
const encabezados = (tabla: HTMLElement) => within(tabla).getAllByRole("columnheader").map((c) => c.textContent!.trim());
function celdaDe(tabla: HTMLElement, fila: HTMLElement, columna: string): string {
  const i = encabezados(tabla).indexOf(columna);
  expect(i, `columna «${columna}»`).toBeGreaterThanOrEqual(0);
  return fila.querySelectorAll("th,td")[i]!.textContent!.trim();
}
const filaQueEmpieza = (tabla: HTMLElement, inicio: string) => {
  const fila = within(tabla)
    .getAllByRole("row")
    .find((r) => r.querySelector("th,td")?.textContent?.trim() === inicio);
  if (!fila) throw new Error(`no hay fila "${inicio}"`);
  return fila;
};
const grilla = () => screen.getByRole("table", { name: M.tablaVentas });
const tablaResumen = () => within(screen.getByRole("region", { name: "Resumen" })).findByRole("table");

describe("060a · grilla y resumen: las columnas nuevas solo si el periodo las usa", () => {
  it("CA-1: con las cinco ventas, resumen por tipo y total en cada columna", async () => {
    await montar({ resumen: RESUMEN_CA1 });
    const tabla = await tablaResumen();
    await vi.waitFor(() => expect(encabezados(tabla)).toContain(etiqueta("exportacion")));
    const total = filaQueEmpieza(tabla, "Total");
    const esperado = {
      baseGravada: "1000.00",
      descuentoBase: "-100.00",
      igv: "180.00",
      descuentoIgv: "-18.00",
      exportacion: "2000.00",
      exonerada: "300.00",
      baseIvap: "500.00",
      ivap: "20.00",
      total: "3882.00",
    } as const;
    for (const [columna, monto] of Object.entries(esperado)) {
      expect(celdaDe(tabla, total, etiqueta(columna as keyof typeof esperado)), columna).toBe(monto);
    }
    const nota = filaQueEmpieza(tabla, "07");
    expect(celdaDe(tabla, nota, etiqueta("descuentoBase"))).toBe("-100.00");
    expect(celdaDe(tabla, nota, etiqueta("descuentoIgv"))).toBe("-18.00");
    expect(celdaDe(tabla, filaQueEmpieza(tabla, "01"), etiqueta("exportacion"))).toBe("2000.00");
  });

  it("cada monto sale bajo su columna, en la grilla y en el resumen (doce valores distintos)", async () => {
    const doce = factura("12", { ...DOCE_MONTOS });
    await montar({
      filas: [doce],
      resumen: resumenDe([resumenTipoDe("01", 1, DOCE_MONTOS)], DOCE_MONTOS, { columnasEnUso: [...NUEVAS] }),
    });
    const resumen = await tablaResumen();
    await vi.waitFor(() => expect(encabezados(grilla())).toContain(etiqueta("ivap")));
    const enGrilla = within(grilla()).getByText("F001-12").closest("tr")!;
    for (const [columna, monto] of Object.entries(DOCE_MONTOS)) {
      const titulo = etiqueta(columna as keyof typeof DOCE_MONTOS);
      expect(celdaDe(grilla(), enGrilla, titulo), `grilla ${columna}`).toBe(monto);
      expect(celdaDe(resumen, filaQueEmpieza(resumen, "Total"), titulo), `resumen ${columna}`).toBe(monto);
    }
    // P-2: la fila sigue en 36 px con las columnas nuevas.
    expect(enGrilla.style.height).toBe("36px");
  });

  it.each([...NUEVAS])("con solo «%s» en uso sale esa columna y ninguna otra, aunque la página esté en 0.00", async (columna) => {
    await montar({ filas: [F1], resumen: resumenDe([resumenTipoDe("01", 1, {})], {}, { columnasEnUso: [columna] }) });
    const resumen = await tablaResumen();
    await vi.waitFor(() => expect(encabezados(grilla())).toContain(etiqueta(columna)));
    expect(encabezados(resumen)).toContain(etiqueta(columna));
    for (const otra of NUEVAS.filter((c) => c !== columna)) {
      expect(encabezados(grilla()), otra).not.toContain(etiqueta(otra));
      expect(encabezados(resumen), otra).not.toContain(etiqueta(otra));
    }
    expect(celdaDe(grilla(), within(grilla()).getByText("F001-1").closest("tr")!, etiqueta(columna))).toBe("0.00");
  });

  it.each([
    ["vacío", { columnasEnUso: [] as string[] }],
    ["ausente (servidor anterior)", { columnasEnUso: undefined }],
  ])("con `columnasEnUso` %s la grilla y el resumen quedan como antes", async (_caso, extra) => {
    await montar({ filas: [F1], resumen: { ...resumenDe([], {}), ...extra } });
    const resumen = await tablaResumen();
    for (const c of NUEVAS) {
      expect(encabezados(grilla())).not.toContain(etiqueta(c));
      expect(encabezados(resumen)).not.toContain(etiqueta(c));
    }
  });
});

// --- Corregir ------------------------------------------------------------------------------------

async function abrirCorregir(user: Usuario, v: VentaVista) {
  await elegir(user, v, T.corregir);
  const dialogo = await screen.findByRole("dialog", { name: new RegExp(`^${T.corregir}.*${v.serie}-${v.numero}`) });
  const d = within(dialogo);
  const campo = (c: keyof typeof M.campos) => d.getByLabelText<HTMLInputElement>(etiqueta(c));
  const quiza = (c: keyof typeof M.campos) => d.queryByLabelText<HTMLInputElement>(etiqueta(c));
  const poner = (c: keyof typeof M.campos, valor: string) => fireEvent.change(campo(c), { target: { value: valor } });
  const guardar = () => d.getByRole<HTMLButtonElement>("button", { name: M.guardar });
  const habilitado = () => vi.waitFor(() => expect(guardar().disabled).toBe(false));
  const control = () => {
    const el = d.getByText(X.grupo).closest<HTMLElement>("summary, button");
    expect(el, "control que despliega el grupo").not.toBeNull();
    return el!;
  };
  return { dialogo, d, campo, quiza, poner, guardar, habilitado, control };
}

describe("060a · «Corregir montos»: grupo «Exportación, IVAP y descuentos»", () => {
  it("con los 5 en 0.00 está plegado; al abrirlo salen los 5 campos en 0.00", async () => {
    await montar();
    const user = userEvent.setup();
    const m = await abrirCorregir(user, F1);
    const control = m.control();
    for (const c of NUEVAS) expect(seVe(m.quiza(c)), c).toBe(false);
    await user.click(control);
    for (const c of NUEVAS) {
      expect(seVe(m.quiza(c)), c).toBe(true);
      expect(m.campo(c).value).toBe("0.00");
    }
  });

  it.each([...NUEVAS])("si «%s» no es 0.00 se abre solo y muestra su monto", async (columna) => {
    const monto = columna.startsWith("descuento") ? "-7.00" : "7.00";
    const v = factura("20", { [columna]: monto, total: monto });
    await montar({ filas: [v] });
    const m = await abrirCorregir(userEvent.setup(), v);
    expect(seVe(m.quiza(columna))).toBe(true);
    expect(m.campo(columna).value).toBe(monto);
  });

  it("trae los 12 montos, cada uno en su campo", async () => {
    const v = factura("12", { ...DOCE_MONTOS });
    await montar({ filas: [v] });
    const m = await abrirCorregir(userEvent.setup(), v);
    for (const [columna, monto] of Object.entries(componentesDe(montosVentaDe(v)))) {
      expect(m.campo(columna as keyof typeof M.campos).value, columna).toBe(monto);
    }
  });

  it("CA-3: F001-2 de 2000.00 a 2500.00 envía los 12 en la vista y al guardar", async () => {
    const f = await montar({ extra: () => ({ [rutaVista(F2)]: vistaDe(F2, "2500.00"), [rutaGuardar(F2)]: guardada(F2) }) });
    const user = userEvent.setup();
    const m = await abrirCorregir(user, F2);
    m.poner("exportacion", "2500.00");
    await vi.waitFor(() => expect(m.dialogo.textContent).toMatch(/2,?500\.00/));
    await m.habilitado();
    await user.click(m.guardar());
    await vi.waitFor(() => expect(f.de(rutaGuardar(F2))).toHaveLength(1));
    const montos = { ...componentesDe(montosVentaDe(F2)), exportacion: "2500.00" };
    expect(Object.keys(montos)).toHaveLength(12);
    expect(f.de(rutaVista(F2)).at(-1)!.body).toEqual({ montos });
    expect(f.de(rutaGuardar(F2))[0]!.body).toEqual({ versionBase: 1, montos });
  });

  it("con el grupo plegado se envían igual los 12, los nuevos en 0.00", async () => {
    const f = await montar({ extra: () => ({ [rutaVista(F1)]: vistaDe(F1, "1270.00"), [rutaGuardar(F1)]: guardada(F1) }) });
    const user = userEvent.setup();
    const m = await abrirCorregir(user, F1);
    m.poner("igv", "270.00");
    await m.habilitado();
    await user.click(m.guardar());
    await vi.waitFor(() => expect(f.de(rutaGuardar(F1))).toHaveLength(1));
    const { montos } = f.de(rutaGuardar(F1))[0]!.body as { montos: Record<string, string> };
    expect(Object.keys(montos).sort()).toEqual(Object.keys(componentesDe(montosVentaDe(F1))).sort());
    for (const c of NUEVAS) expect(montos[c], c).toBe("0.00");
  });

  it("lo escrito en cada campo nuevo viaja en su propia clave", async () => {
    const f = await montar({ extra: () => ({ [rutaVista(F1)]: vistaDe(F1, "1.00"), [rutaGuardar(F1)]: guardada(F1) }) });
    const user = userEvent.setup();
    const m = await abrirCorregir(user, F1);
    await user.click(m.control());
    const escritos = { exportacion: "11.00", descuentoBase: "-12.00", descuentoIgv: "-2.16", baseIvap: "14.00", ivap: "0.56" };
    for (const c of NUEVAS) m.poner(c, escritos[c]);
    await m.habilitado();
    await user.click(m.guardar());
    await vi.waitFor(() => expect(f.de(rutaGuardar(F1))).toHaveLength(1));
    expect(f.de(rutaGuardar(F1))[0]!.body).toMatchObject({ montos: escritos });
  });

  it.each([
    ["vacía (nunca se rellena con 0.00)", ""],
    ["con coma", "2500,00"],
    ["con letras", "abc"],
    ["con tres decimales", "2500.001"],
  ])("la exportación %s no se envía ni se puede guardar", async (_caso, valor) => {
    const f = await montar({ extra: () => ({ [rutaVista(F2)]: vistaDe(F2, "0.00") }) });
    const m = await abrirCorregir(userEvent.setup(), F2);
    const campo = m.campo("exportacion");
    vi.useFakeTimers();
    fireEvent.change(campo, { target: { value: valor } });
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(f.de(rutaVista(F2))).toHaveLength(0);
    expect(m.guardar().disabled).toBe(true);
  });

  it("tras un 409, una venta de exportación releída cuadra con los 12: sin cambios no se puede guardar", async () => {
    const releida = montosVentaDe(F2, { exportacion: "2200.00", total: "2200.00" });
    const f = await montar({
      extra: () => ({
        [rutaVista(F2)]: vistaDe(F2, "2500.00"),
        [rutaGuardar(F2)]: { status: 409, cuerpo: { codigo: "version_obsoleta" } },
        [rutaVersiones(F2)]: ok(
          versionesVentaDe([versionVentaDe(1, "original", montosVentaDe(F2), null), versionVentaDe(2, "corregir", releida)]),
        ),
      }),
    });
    const user = userEvent.setup();
    const m = await abrirCorregir(user, F2);
    m.poner("exportacion", "2500.00");
    await m.habilitado();
    await user.click(m.guardar());
    await vi.waitFor(() => expect(f.de(rutaVersiones(F2))).toHaveLength(1));
    await vi.waitFor(() => expect(m.dialogo.textContent).toMatch(/2,200\.00/));
    // Lo tecleado (2500.00) se conserva y se vuelve a pedir la vista sobre la versión 2.
    await vi.waitFor(() => expect(f.de(rutaVista(F2))).toHaveLength(2));
    vi.useFakeTimers();
    m.poner("exportacion", "2200.00");
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(f.de(rutaVista(F2))).toHaveLength(2);
    expect(m.guardar().disabled).toBe(true);
  });

  it("P-5: el IVAP que no es el 4 % avisa y se puede guardar", async () => {
    const f = await montar({
      extra: () => ({
        [rutaVista(F3)]: vistaDe(F3, "520.02", { avisos: ["ivap_no_cuadra"] }),
        [rutaGuardar(F3)]: guardada(F3),
      }),
    });
    const user = userEvent.setup();
    const m = await abrirCorregir(user, F3);
    expect(m.d.queryByText(X.ivapNoCuadra)).toBeNull();
    m.poner("ivap", "20.02");
    expect(await m.d.findByText(X.ivapNoCuadra)).toBeTruthy();
    await m.habilitado();
    await user.click(m.guardar());
    await vi.waitFor(() => expect(f.de(rutaGuardar(F3))).toHaveLength(1));
  });

  it("P-7: el descuento de base sin descuento de IGV avisa y se puede guardar", async () => {
    const f = await montar({
      extra: () => ({
        [rutaVista(F1)]: vistaDe(F1, "1080.00", { avisos: ["descuento_sin_igv"] }),
        [rutaGuardar(F1)]: guardada(F1),
      }),
    });
    const user = userEvent.setup();
    const m = await abrirCorregir(user, F1);
    expect(m.d.queryByText(X.descuentoSinIgv)).toBeNull();
    m.poner("descuentoBase", "-100.00");
    expect(await m.d.findByText(X.descuentoSinIgv)).toBeTruthy();
    await m.habilitado();
    await user.click(m.guardar());
    await vi.waitFor(() => expect(f.de(rutaGuardar(F1))).toHaveLength(1));
  });

  it("los descuentos admiten el signo «-» en el celular", async () => {
    await montar();
    const user = userEvent.setup();
    const m = await abrirCorregir(user, F1);
    await user.click(m.control());
    for (const c of ["descuentoBase", "descuentoIgv"] as const) expect(m.campo(c).inputMode, c).not.toBe("decimal");
  });

  it("teclado y 390 px: se llega al grupo con Tab, se abre sin ratón y todo mide 44 px sin salir del diálogo", async () => {
    await montar();
    const user = userEvent.setup();
    const m = await abrirCorregir(user, F1);
    const control = m.control();
    for (let i = 0; i < 30 && document.activeElement !== control; i += 1) await user.tab();
    expect(document.activeElement).toBe(control);
    // Un `<summary>` abre con Intro de forma nativa (jsdom no lo simula); un botón, aquí.
    if (control.tagName === "SUMMARY") await user.click(control);
    else await user.keyboard("{Enter}");
    for (const c of NUEVAS) {
      expect(seVe(m.quiza(c)), c).toBe(true);
      expect(m.campo(c).className, c).toContain("max-lg:h-11");
    }
    expect(control.className).toMatch(/(^|\s)(max-lg:)?(min-)?h-11(\s|$)/);
    for (let i = 0; i < 20; i += 1) {
      await user.tab();
      expect(m.dialogo.contains(document.activeElement)).toBe(true);
    }
  });
});

// --- 0.00, volver, historial, diferencias y descarga ---------------------------------------------

const ORIGINAL = montosVentaDe(F2);
const CORREGIDA_2500 = montosVentaDe(F2, { exportacion: "2500.00", total: "2500.00" });

async function renglon(dialogo: HTMLElement, titulo: string): Promise<string> {
  const tabla = await within(dialogo).findByRole("table", { name: T.tablaAntesDespues });
  const fila = within(tabla)
    .getAllByRole("row")
    .find((r) => r.querySelector("th,td")?.textContent === titulo);
  if (!fila) throw new Error(`no hay renglón "${titulo}"`);
  return fila.textContent!;
}

describe("060a · «Poner en 0.00», «Volver al original» e historial incluyen las 5", () => {
  it("poner en 0.00 muestra antes y después de los doce", async () => {
    const v = factura("12", { ...DOCE_MONTOS });
    await montar({
      filas: [v],
      extra: () => ({ [rutaVersiones(v)]: ok(versionesVentaDe([versionVentaDe(1, "original", montosVentaDe(v), null)])) }),
    });
    await elegir(userEvent.setup(), v, T.cero);
    const dialogo = await screen.findByRole("alertdialog");
    for (const c of NUEVAS) {
      const antes = DOCE_MONTOS[c].replace(".", "\\.");
      expect(await renglon(dialogo, etiqueta(c)), c).toMatch(new RegExp(`${antes}0\\.00$`));
    }
  });

  it("CA-3: volver al original muestra la exportación de 2,500.00 a 2,000.00", async () => {
    const corregida = { ...F2, ...CORREGIDA_2500, version: 2, corregida: true };
    await montar({
      filas: [corregida],
      extra: () => ({
        [rutaVersiones(F2)]: ok(
          versionesVentaDe([versionVentaDe(1, "original", ORIGINAL, null), versionVentaDe(2, "corregir", CORREGIDA_2500)]),
        ),
      }),
    });
    await elegir(userEvent.setup(), corregida, T.volver);
    const dialogo = await screen.findByRole("alertdialog");
    expect(await renglon(dialogo, etiqueta("exportacion"))).toMatch(/2,?500\.00.*2,?000\.00$/);
  });

  it("el historial nombra cada monto nuevo, con su antes y después", async () => {
    const cambiada = montosVentaDe(F2, {
      exportacion: "2500.00",
      descuentoBase: "-10.00",
      descuentoIgv: "-1.80",
      baseIvap: "50.00",
      ivap: "2.00",
      total: "2540.20",
    });
    await montar({
      filas: [F2],
      extra: () => ({
        [rutaVersiones(F2)]: ok(
          versionesVentaDe([versionVentaDe(1, "original", ORIGINAL, null), versionVentaDe(2, "corregir", cambiada)]),
        ),
      }),
    });
    await elegir(userEvent.setup(), F2, T.historial);
    const dialogo = await screen.findByRole("dialog");
    const [primera, segunda] = await within(dialogo).findAllByRole("listitem");
    expect(primera!.textContent).toMatch(new RegExp(`${etiqueta("exportacion")}: 2,?000\\.00`));
    expect(segunda!.textContent).toMatch(/Exportación: 2,?000\.00 → 2,?500\.00/);
    expect(within(segunda!).getByText(/^Dscto\. base: 0\.00 → -10\.00$/)).toBeTruthy();
    expect(within(segunda!).getByText(/^Dscto\. IGV: 0\.00 → -1\.80$/)).toBeTruthy();
    expect(within(segunda!).getByText(/^Base IVAP: 0\.00 → 50\.00$/)).toBeTruthy();
    expect(within(segunda!).getByText(/^IVAP: 0\.00 → 2\.00$/)).toBeTruthy();
  });
});

describe("060a · diferencias de la última descarga", () => {
  it("las 5 columnas salen con su etiqueta, no con la clave interna", async () => {
    const p = propuestaDe(1);
    const valoresSire = {
      exportacion: "2000.00",
      descuentoBase: "-100.00",
      descuentoIgv: "-18.00",
      baseIvap: "500.00",
      ivap: "0.00",
    };
    await montar({
      estado: {
        propuestas: [p],
        diferencias: {
          [p.id]: [
            {
              clave: "01|F001|2",
              tipo: "01",
              serie: "F001",
              numero: "2",
              origenExistente: "manual",
              campos: Object.keys(valoresSire),
              valoresSire,
            },
          ],
        },
      },
    });
    const region = await screen.findByRole("region", { name: M.tituloDiferencias });
    for (const [c, monto] of Object.entries(valoresSire)) {
      expect(await within(region).findByText(`${etiqueta(c as keyof typeof M.campos)}: ${monto}`)).toBeTruthy();
    }
  });
});

describe("060a · descarga rechazada por rango (R-9, CA-6)", () => {
  it.each([
    ["rango_no_soportado", SIRE.rangoNoSoportado],
    ["datos_invalidos", "Datos inválidos"],
  ])("motivo %s: se explica en la región «Descarga» y ofrece reintentar", async (motivo, texto) => {
    await montar({
      filas: [],
      estado: { trabajos: [trabajoDescarga(1, "error", { motivo })] },
      extra: () => ({ [`POST ${BASE}/descargar`]: { status: 202, cuerpo: { trabajoId: idTrabajo(1) } } }),
    });
    await userEvent.setup().click(await screen.findByRole("button", { name: M.descargar }));
    const region = screen.getByRole("region", { name: "Descarga" });
    await vi.waitFor(() => expect(region.textContent).toContain(texto));
    expect(within(region).getByRole("button", { name: M.reintentar })).toBeTruthy();
  });
});
