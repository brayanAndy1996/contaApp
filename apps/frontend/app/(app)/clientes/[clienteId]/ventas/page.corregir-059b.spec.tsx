import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MENSAJES } from "../../../../../lib/acceso";
import { reiniciarSesion } from "../../../../../lib/sesion";
import { MENSAJES_VENTAS as M } from "../../../../../lib/ventas";
import { clienteDe } from "../../../../../pruebas/clientes";
import type { Llamada, Manejador } from "../../../../../pruebas/soporte";
import {
  BASE,
  CLIENTE_ID,
  MENSAJES_VENTAS as PRUEBA,
  PERIODO,
  PERMISOS,
  TEXTOS_059B as T,
  V290,
  V_MANUAL,
  V_NC,
  V_USD_SIN_TC,
  componentesDe,
  instalarFetchVentas,
  montosVentaDe,
  paginaDe,
  resumenDe,
  ventaDe,
  vistaVentaDe,
  type EstadoVentas,
  type FetchVentas,
  type MontosVista,
  type VentaVista,
} from "../../../../../pruebas/ventas";

// Spec 059b · C7 (R-7, R-8, R-11, R-12; CA-6, CA-7, CA-10, CA-12): menú «Más» de la fila, insignias y el diálogo
// «Corregir montos». El navegador no calcula ni decide: total, bloqueos y avisos salen de `POST …/corregir/vista`.
//
// Spec 060a (R-6): los componentes pasan de 7 a 12; el diálogo y los cuerpos de vista y guardado llevan los 12 (cambia el
// contrato: con 7 el servidor responde 400). Lo propio de la 060a está en `page.exportacion-060.spec.tsx`.
//
// CONTRATO que fija para C8 (textos en `TEXTOS_059B`):
//  - Cada fila: botón «Más» (nombre «Más acciones de B001-290») que abre un `menu` (`components/ui/dropdown-menu`).
//    Ítems, en orden: «Corregir montos» (PEN, o USD con TC y sin estar «Por confirmar», 072), «Poner en 0.00», «Volver al original» (solo `corregida`), «Historial».
//    Excluida o sin `sire.clasificar` o cliente archivado: solo «Historial». Periodo bloqueado: las escrituras no se
//    pueden usar (ausentes o deshabilitadas) e «Historial» sí.
//  - `dialog` «Corregir montos B001-290» (el nombre empieza así y lleva el comprobante): 12 campos (060a) con las etiquetas de
//    `M.campos` (sin campo «Total»), el total de `despues.total`, cada `bloqueos[].explicacion`, el aviso de nota en
//    positivo, «Guardar» y «Cancelar».
//  - Vista: `POST …/:id/corregir/vista {montos}`, con espera. Sin cambios en una venta que cuadra no se pide; en una que
//    no cuadra, reenviar los mismos montos sí es un cambio. Guardar: `POST …/:id/corregir {versionBase, montos}`.
//  - Tras 200, 403, 404 y 409: se recargan grilla, resumen, correlatividad y cruce con SOL.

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

const RUC_CLIENTE = "20700000002";

/** CA-6: F001-12, 500.00 + 90.00 = 590.00. */
const F12 = ventaDe({
  tipo: "01",
  serie: "F001",
  numero: "12",
  tipoDocContraparte: "6",
  docContraparte: RUC_CLIENTE,
  baseGravada: "500.00",
  igv: "90.00",
  total: "590.00",
});
const rutaVista = (v: VentaVista) => `POST ${BASE}/${v.id}/corregir/vista`;
const rutaGuardar = (v: VentaVista) => `POST ${BASE}/${v.id}/corregir`;

const ok = (cuerpo: unknown) => ({ status: 200, cuerpo });
const rechazo = (status: number, codigo?: string) => ({ status, cuerpo: codigo ? { codigo } : {} });
const guardada = (v: VentaVista) => ok({ ...v, exclusion: null, version: v.version + 1, corregida: true });
const excluida = (v: VentaVista) =>
  ({ ...v, exclusion: { motivo: "Duplicada", por: "00000000-0000-4000-8000-0000000000a1", en: "2026-11-05T15:30:00.000Z" } });

/** Vista que responde con el total pedido por la prueba: el navegador no suma. */
const vistaDe =
  (v: VentaVista, total: string, extra: Parameters<typeof vistaVentaDe>[2] = {}) =>
  (l: Llamada) => {
    const montos = (l.body as { montos: Partial<MontosVista> }).montos;
    return ok(vistaVentaDe(montosVentaDe(v), montosVentaDe(montos, { total }), extra));
  };

interface Opciones {
  filas?: VentaVista[] | unknown[];
  permisos?: readonly string[];
  estado?: "abierto" | "revisado" | "generado" | "enviado";
  archivado?: boolean;
  extra?: (e: EstadoVentas) => Record<string, Manejador>;
}

async function montar(o: Opciones = {}): Promise<FetchVentas> {
  busqueda.actual = new URLSearchParams(`periodo=${PERIODO}`);
  const f = instalarFetchVentas({
    permisos: o.permisos ?? PERMISOS.todos,
    estado: {
      pagina: paginaDe((o.filas ?? [V290, F12]) as never),
      resumen: { ...resumenDe([], {}), estado: o.estado ?? "abierto", excluidas: 0 },
    },
    extra: (e) => ({
      [`GET /api/clientes/${CLIENTE_ID}`]: {
        status: 200,
        cuerpo: clienteDe({ id: CLIENTE_ID, archivado: o.archivado ?? false }),
      },
      ...o.extra?.(e),
    }),
  });
  render(await cargarPagina());
  await vi.waitFor(() => expect(f.lecturas("/resumen").length).toBeGreaterThan(0));
  await screen.findByRole("region", { name: M.tablaVentas });
  return f;
}

beforeEach(() => reiniciarSesion());
afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.unstubAllGlobals();
});

const botonMas = (clave: string) => screen.findByRole<HTMLButtonElement>("button", { name: T.mas(clave) });
type Usuario = ReturnType<typeof userEvent.setup>;

async function abrirMenu(user: Usuario, clave: string): Promise<HTMLElement> {
  await user.click(await botonMas(clave));
  return screen.findByRole("menu");
}
const itemsDe = (menu: HTMLElement) => within(menu).getAllByRole("menuitem").map((i) => i.textContent);

async function abrirCorregir(user: Usuario, v: VentaVista) {
  const clave = `${v.serie}-${v.numero}`;
  const menu = await abrirMenu(user, clave);
  await user.click(within(menu).getByRole("menuitem", { name: T.corregir }));
  const dialogo = await screen.findByRole("dialog", { name: new RegExp(`^${T.corregir}.*${clave}`) });
  return piezasDe(dialogo);
}

function piezasDe(dialogo: HTMLElement) {
  const d = within(dialogo);
  const campo = (etiqueta: string) => d.getByLabelText<HTMLInputElement>(etiqueta);
  const guardar = () => d.getByRole<HTMLButtonElement>("button", { name: M.guardar });
  const poner = (etiqueta: string, valor: string) => fireEvent.change(campo(etiqueta), { target: { value: valor } });
  const habilitado = () => vi.waitFor(() => expect(guardar().disabled).toBe(false));
  return { dialogo, d, campo, guardar, poner, habilitado };
}

/** Base 550.00 e IGV 99.00 sobre F001-12 (CA-6). */
async function corregirF12(m: ReturnType<typeof piezasDe>) {
  m.poner(M.campos.baseGravada, "550.00");
  m.poner(M.campos.igv, "99.00");
  await m.habilitado();
}
const MONTOS_CA6 = { ...componentesDe(montosVentaDe(F12)), baseGravada: "550.00", igv: "99.00" };

/** Las cuatro lecturas que `recargarTrasCambio` repite. */
const SUFIJOS = ["", "/resumen", "/correlatividad", "/cruce-sol"];
const lecturas = (f: FetchVentas) => SUFIJOS.map((s) => f.lecturas(s).length);
async function esperarRecarga(f: FetchVentas, antes: number[]) {
  await vi.waitFor(() => {
    const ahora = lecturas(f);
    SUFIJOS.forEach((s, i) => expect(ahora[i], `lectura ${s || "grilla"}`).toBeGreaterThan(antes[i]!));
  });
}

describe("059b · menú «Más» de cada fila", () => {
  it("una venta en soles: «Corregir montos», «Poner en 0.00» e «Historial», sin «Volver al original»", async () => {
    await montar();
    const user = userEvent.setup();
    expect((await botonMas("F001-12")).textContent).toBe(T.masCorto);
    expect(itemsDe(await abrirMenu(user, "F001-12"))).toEqual([T.corregir, T.cero, T.historial]);
  });

  it("corregida: suma «Volver al original»; una con versiones pero devuelta al original, no", async () => {
    const corregida = ventaDe({ numero: "300", version: 2, corregida: true });
    const devuelta = ventaDe({ numero: "301", version: 3, corregida: false });
    await montar({ filas: [corregida, devuelta] });
    const user = userEvent.setup();
    expect(itemsDe(await abrirMenu(user, "B001-300"))).toEqual([T.corregir, T.cero, T.volver, T.historial]);
    await user.keyboard("{Escape}");
    expect(itemsDe(await abrirMenu(user, "B001-301"))).toEqual([T.corregir, T.cero, T.historial]);
  });

  it("CA-10 y P-7: una venta en dólares no se corrige, pero se pone en 0.00", async () => {
    await montar({ filas: [V_USD_SIN_TC] });
    expect(itemsDe(await abrirMenu(userEvent.setup(), "F001-5"))).toEqual([T.cero, T.historial]);
  });

  it("una venta en dólares puesta en 0.00 puede volver al original y sigue sin «Corregir montos»", async () => {
    const enCero = { ...V_USD_SIN_TC, baseGravada: "0.00", igv: "0.00", total: "0.00", version: 2, corregida: true };
    await montar({ filas: [enCero] });
    const items = itemsDe(await abrirMenu(userEvent.setup(), "F001-5"));
    expect(items).toContain(T.volver);
    expect(items).toContain(T.historial);
    expect(items).not.toContain(T.corregir);
  });

  it("una excluida (aunque esté corregida) solo ofrece «Historial»", async () => {
    await montar({ filas: [excluida({ ...F12, version: 2, corregida: true })] });
    expect(itemsDe(await abrirMenu(userEvent.setup(), "F001-12"))).toEqual([T.historial]);
  });

  it("una agregada a mano (boleta 291) se corrige y se pone en 0.00, y conserva «Quitar»", async () => {
    await montar({ filas: [V_MANUAL] });
    const user = userEvent.setup();
    expect(await screen.findByRole("button", { name: M.quitar })).toBeTruthy();
    expect(itemsDe(await abrirMenu(user, "B001-291"))).toEqual([T.corregir, T.cero, T.historial]);
  });

  it.each([
    ["sin sire.clasificar", { permisos: PERMISOS.lectura }],
    ["solo con sire.descargar", { permisos: PERMISOS.soloDescargar }],
    ["con el cliente archivado", { archivado: true }],
  ])("%s solo ofrece «Historial»", async (_caso, opciones) => {
    await montar({ ...opciones, filas: [{ ...F12, version: 2, corregida: true }] });
    expect(itemsDe(await abrirMenu(userEvent.setup(), "F001-12"))).toEqual([T.historial]);
  });

  it.each(["generado", "enviado", "revisado"] as const)(
    "con el periodo %s no se escribe desde el menú e «Historial» sigue",
    async (estado) => {
      const f = await montar({
        estado,
        permisos: PERMISOS.todos,
        filas: [{ ...F12, version: 2, corregida: true }],
      });
      await screen.findByText(
        estado === "revisado" ? M.soloLectura.revisadoSinAprobar : M.soloLectura[estado],
        { selector: "p" },
      );
      const user = userEvent.setup({ pointerEventsCheck: 0 });
      const menu = await abrirMenu(user, "F001-12");
      for (const nombre of [T.corregir, T.cero, T.volver]) {
        const item = within(menu).queryByRole("menuitem", { name: nombre });
        if (item === null) continue;
        expect(item.getAttribute("aria-disabled"), nombre).toBe("true");
        await user.click(item);
      }
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.queryByRole("alertdialog")).toBeNull();
      expect(f.llamadas.filter((l) => l.url.includes("/versiones"))).toHaveLength(0);
      expect(within(menu).getByRole("menuitem", { name: T.historial }).getAttribute("aria-disabled")).not.toBe("true");
    },
  );

  it("se abre y se recorre con el teclado, y Esc devuelve el foco a «Más»", async () => {
    await montar();
    const user = userEvent.setup();
    const mas = await botonMas("F001-12");
    mas.focus();
    await user.keyboard("{Enter}");
    const menu = await screen.findByRole("menu");
    await vi.waitFor(() => expect(menu.contains(document.activeElement)).toBe(true));
    await user.keyboard("{Escape}");
    await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(document.activeElement).toBe(mas);
  });

  it("a 390 px: la fila sigue en 36 px, «Más» amplía su área táctil y los botones de antes siguen", async () => {
    await montar();
    const mas = await botonMas("F001-12");
    expect(mas.closest("tr")!.style.height).toBe("36px");
    for (const clase of ["h-7", "relative", "max-lg:before:absolute", "max-lg:before:min-h-11"]) {
      expect(mas.className).toContain(clase);
    }
    const fila = within(mas.closest("tr")!);
    expect(fila.getByRole("button", { name: M.excluirComprobante("F001-12") })).toBeTruthy();
  });
});

describe("059b · insignias de la grilla", () => {
  const filaDe = async (clave: string) => (await botonMas(clave)).closest("tr")!;

  it("«Corregida» si algún monto difiere del original; «IGV no cuadra» solo si el servidor lo marca", async () => {
    await montar({
      filas: [
        ventaDe({ numero: "300", version: 2, corregida: true }),
        ventaDe({ numero: "301", version: 2, corregida: true, igvNoCuadra: true }),
        ventaDe({ numero: "302", version: 3, corregida: false }),
      ],
    });
    const corregida = within(await filaDe("B001-300"));
    expect(corregida.getByText(T.insigniaCorregida)).toBeTruthy();
    expect(corregida.queryByText(T.insigniaIgv)).toBeNull();
    const sinCuadre = within(await filaDe("B001-301"));
    expect(sinCuadre.getByText(T.insigniaCorregida)).toBeTruthy();
    expect(sinCuadre.getByText(T.insigniaIgv)).toBeTruthy();
    const devuelta = within(await filaDe("B001-302"));
    expect(devuelta.queryByText(T.insigniaCorregida)).toBeNull();
    expect(devuelta.queryByText(T.insigniaIgv)).toBeNull();
  });
});

describe("059b · «Corregir montos»", () => {
  it("trae los 12 montos vigentes, sin campo «Total», y sin cambios no pide la vista ni deja guardar", async () => {
    const f = await montar({ extra: () => ({ [rutaVista(F12)]: vistaDe(F12, "590.00") }) });
    const user = userEvent.setup();
    const menu = await abrirMenu(user, "F001-12");
    // El reloj falso entra antes de abrir: una vista pedida al montar el diálogo también saldría.
    vi.useFakeTimers();
    fireEvent.click(within(menu).getByRole("menuitem", { name: T.corregir }));
    await act(() => vi.advanceTimersByTimeAsync(5000));
    const m = piezasDe(screen.getByRole("dialog", { name: new RegExp(`^${T.corregir}.*F001-12`) }));
    for (const [campo, valor] of Object.entries(componentesDe(montosVentaDe(F12)))) {
      expect(m.campo(PRUEBA.campos[campo as keyof typeof PRUEBA.campos]).value).toBe(valor);
    }
    expect(m.d.queryByLabelText(M.campos.total)).toBeNull();
    expect(f.de(rutaVista(F12))).toHaveLength(0);
    expect(m.guardar().disabled).toBe(true);
    // «500» es el mismo monto que «500.00».
    m.poner(M.campos.baseGravada, "500");
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(f.de(rutaVista(F12))).toHaveLength(0);
    expect(m.guardar().disabled).toBe(true);
  });

  it("espera a que se termine de escribir: una sola vista, con los 12 montos", async () => {
    const f = await montar({ extra: () => ({ [rutaVista(F12)]: vistaDe(F12, "649.00") }) });
    const user = userEvent.setup();
    const m = await abrirCorregir(user, F12);
    vi.useFakeTimers();
    for (const parcial of ["5.00", "55.00", "550.00"]) {
      m.poner(M.campos.baseGravada, parcial);
      await act(() => vi.advanceTimersByTimeAsync(50));
    }
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(f.de(rutaVista(F12))).toHaveLength(1);
    expect(f.de(rutaVista(F12))[0]!.body).toEqual({
      montos: { ...componentesDe(montosVentaDe(F12)), baseGravada: "550.00" },
    });
  });

  it("CA-6: muestra el total del servidor, guarda con la versión base, recarga, avisa y cierra", async () => {
    const f = await montar({
      filas: [V290, { ...F12, version: 3 }],
      extra: () => ({
        [rutaVista(F12)]: vistaDe(F12, "649.00"),
        [rutaGuardar(F12)]: guardada({ ...F12, version: 3 }),
      }),
    });
    const user = userEvent.setup();
    const m = await abrirCorregir(user, F12);
    expect(m.dialogo.textContent).not.toContain("649.00");
    await corregirF12(m);
    await vi.waitFor(() => expect(m.dialogo.textContent).toContain("649.00"));
    expect(f.de(rutaVista(F12)).at(-1)!.body).toEqual({ montos: MONTOS_CA6 });
    expect(f.de(rutaGuardar(F12))).toHaveLength(0);

    const antes = lecturas(f);
    await user.click(m.guardar());
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(f.de(rutaGuardar(F12))).toHaveLength(1);
    expect(f.de(rutaGuardar(F12))[0]!.body).toEqual({ versionBase: 3, montos: MONTOS_CA6 });
    expect(await screen.findByText(T.corregida)).toBeTruthy();
    await esperarRecarga(f, antes);
  });

  it("dos clics en «Guardar» envían una sola corrección", async () => {
    const f = await montar({
      extra: () => ({ [rutaVista(F12)]: vistaDe(F12, "649.00"), [rutaGuardar(F12)]: guardada(F12) }),
    });
    const user = userEvent.setup();
    const m = await abrirCorregir(user, F12);
    await corregirF12(m);
    await user.dblClick(m.guardar());
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(f.de(rutaGuardar(F12))).toHaveLength(1);
  });

  it("al cambiar otra vez, «Guardar» se deshabilita y una vista que llega tarde no pisa la nueva", async () => {
    const f = await montar({
      extra: () => ({
        [rutaVista(F12)]: (l) => {
          const nueva = (l.body as { montos: MontosVista }).montos.baseGravada === "550.00" ? "649.00" : "708.00";
          return vistaDe(F12, nueva)(l);
        },
        [rutaGuardar(F12)]: guardada(F12),
      }),
    });
    const user = userEvent.setup();
    const m = await abrirCorregir(user, F12);
    // Retiene solo la respuesta de la vista con 550.00.
    const real = globalThis.fetch;
    let soltar: (() => void) | null = null;
    vi.stubGlobal("fetch", async (entrada: RequestInfo | URL, init?: RequestInit) => {
      const respuesta = await real(entrada, init);
      if (String(init?.body ?? "").includes('"550.00"')) await new Promise<void>((r) => (soltar = r));
      return respuesta;
    });
    m.poner(M.campos.baseGravada, "550.00");
    await vi.waitFor(() => expect(soltar).not.toBeNull());
    expect(m.guardar().disabled).toBe(true);
    m.poner(M.campos.baseGravada, "600.00");
    expect(m.guardar().disabled).toBe(true);
    await m.habilitado();
    await act(async () => soltar!());

    expect(m.dialogo.textContent).toContain("708.00");
    expect(m.dialogo.textContent).not.toContain("649.00");
    await user.click(m.guardar());
    await vi.waitFor(() => expect(f.de(rutaGuardar(F12))).toHaveLength(1));
    expect((f.de(rutaGuardar(F12))[0]!.body as { montos: MontosVista }).montos.baseGravada).toBe("600.00");
  });

  it.each([
    ["vacío", ""],
    ["con coma", "550,50"],
    ["con letras", "abc"],
    ["con tres decimales", "550.001"],
  ])("un monto %s no se envía ni se puede guardar", async (_caso, valor) => {
    const f = await montar({ extra: () => ({ [rutaVista(F12)]: vistaDe(F12, "649.00") }) });
    const user = userEvent.setup();
    const m = await abrirCorregir(user, F12);
    vi.useFakeTimers();
    m.poner(M.campos.baseGravada, valor);
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(f.de(rutaVista(F12))).toHaveLength(0);
    expect(m.guardar().disabled).toBe(true);
  });

  it.each([
    ["CA-7: IGV 99.02 sobre 550.00", "IGV", "El IGV 99.02 no corresponde a la base 550.00."],
    ["CA-12: boleta que pasa a 708.00", "FALTA_NOMBRE_CLIENTE", "Una boleta desde 700.00 pide el documento y el nombre del cliente."],
    ["mixta 21.48 / 1.61", "IGV", "El IGV 1.61 no corresponde al 18 % ni al 10.5 % de la base 21.48."],
  ])("%s: el bloqueo del servidor se muestra y no impide guardar", async (_caso, codigo, explicacion) => {
    const f = await montar({
      extra: () => ({
        [rutaVista(F12)]: vistaDe(F12, "649.02", { bloqueos: [{ codigo, campo: null, explicacion }] }),
        [rutaGuardar(F12)]: guardada(F12),
      }),
    });
    const user = userEvent.setup();
    const m = await abrirCorregir(user, F12);
    m.poner(M.campos.igv, "99.02");
    expect(await m.d.findByText(explicacion)).toBeTruthy();
    await m.habilitado();
    await user.click(m.guardar());
    await vi.waitFor(() => expect(f.de(rutaGuardar(F12))).toHaveLength(1));
  });

  it("San Juan (ISC) y redondeo: el ISC y los céntimos viajan tal como se escriben", async () => {
    const f = await montar({
      extra: () => ({ [rutaVista(F12)]: vistaDe(F12, "679.67"), [rutaGuardar(F12)]: guardada(F12) }),
    });
    const user = userEvent.setup();
    const m = await abrirCorregir(user, F12);
    m.poner(M.campos.isc, "30.56");
    m.poner(M.campos.otros, "0.11");
    m.poner(M.campos.icbper, "1.00");
    await m.habilitado();
    await user.click(m.guardar());
    await vi.waitFor(() => expect(f.de(rutaGuardar(F12))).toHaveLength(1));
    expect(f.de(rutaGuardar(F12))[0]!.body).toEqual({
      versionBase: 1,
      montos: { ...componentesDe(montosVentaDe(F12)), isc: "30.56", otros: "0.11", icbper: "1.00" },
    });
  });

  it("una nota de crédito en positivo avisa y se puede guardar", async () => {
    const f = await montar({
      filas: [V_NC],
      extra: () => ({
        [rutaVista(V_NC)]: vistaDe(V_NC, "59.00", { avisos: ["nota_en_positivo"] }),
        [rutaGuardar(V_NC)]: guardada(V_NC),
      }),
    });
    const user = userEvent.setup();
    const m = await abrirCorregir(user, V_NC);
    expect(m.campo(M.campos.baseGravada).value).toBe("-50.00");
    expect(m.d.queryByText(T.notaEnPositivo)).toBeNull();
    m.poner(M.campos.baseGravada, "50.00");
    m.poner(M.campos.igv, "9.00");
    expect(await m.d.findByText(T.notaEnPositivo)).toBeTruthy();
    await m.habilitado();
    await user.click(m.guardar());
    await vi.waitFor(() => expect(f.de(rutaGuardar(V_NC))).toHaveLength(1));
  });

  it("P-10: una factura en negativo avisa y se puede guardar", async () => {
    const avisos = ["venta_en_negativo" as const];
    const f = await montar({
      extra: () => ({
        [rutaVista(F12)]: vistaDe(F12, "-590.00", { avisos }),
        [rutaGuardar(F12)]: guardada(F12),
      }),
    });
    const user = userEvent.setup();
    const m = await abrirCorregir(user, F12);
    expect(m.d.queryByText(T.ventaEnNegativo)).toBeNull();
    m.poner(M.campos.baseGravada, "-500.00");
    m.poner(M.campos.igv, "-90.00");
    expect(await m.d.findByText(T.ventaEnNegativo)).toBeTruthy();
    expect(m.d.queryByText(T.notaEnPositivo)).toBeNull();
    await m.habilitado();
    await user.click(m.guardar());
    await vi.waitFor(() => expect(f.de(rutaGuardar(F12))).toHaveLength(1));
  });

  it("si el total del SIRE no cuadraba, reenviar los mismos 12 montos sí es un cambio", async () => {
    const descuadrada = ventaDe({ numero: "294", total: "118.01", cuadra: false });
    const f = await montar({
      filas: [descuadrada],
      extra: () => ({
        [rutaVista(descuadrada)]: vistaDe(descuadrada, "118.00"),
        [rutaGuardar(descuadrada)]: guardada(descuadrada),
      }),
    });
    const user = userEvent.setup();
    const m = await abrirCorregir(user, descuadrada);
    await m.habilitado();
    await user.click(m.guardar());
    await vi.waitFor(() => expect(f.de(rutaGuardar(descuadrada))).toHaveLength(1));
    expect(f.de(rutaGuardar(descuadrada))[0]!.body).toEqual({
      versionBase: 1,
      montos: componentesDe(montosVentaDe(descuadrada)),
    });
  });

  it.each([
    ["CA-10: otra persona la cambió", 409, "version_obsoleta", T.versionObsoleta],
    ["la excluyeron", 409, "venta_excluida", T.ventaExcluida],
    // 072 (B8): `venta_en_dolares` salió del contrato; los rechazos de una venta en dólares son estos dos.
    ["está por confirmar", 409, "montos_sin_confirmar", "Primero confirma si los montos están en dólares o en soles."],
    [
      "no tiene tipo de cambio",
      409,
      "venta_sin_tipo_cambio",
      "La venta está en dólares y no tiene tipo de cambio: no se puede corregir. Exclúyela o corrígela en el origen.",
    ],
    ["el periodo se generó", 409, "periodo_generado", M.errores.periodo_generado!],
    ["el periodo se revisó", 403, "periodo_revisado", M.errores.periodo_revisado!],
    ["ya no existe", 404, "no_encontrada", MENSAJES.noEncontrado],
  ])("al guardar, %s (%i): lo explica, recarga y no dice que se corrigió", async (_caso, status, codigo, mensaje) => {
    const f = await montar({
      extra: () => ({ [rutaVista(F12)]: vistaDe(F12, "649.00"), [rutaGuardar(F12)]: rechazo(status, codigo) }),
    });
    const user = userEvent.setup();
    const m = await abrirCorregir(user, F12);
    await corregirF12(m);
    const antes = lecturas(f);
    await user.click(m.guardar());
    await vi.waitFor(() => expect(screen.getAllByText(mensaje).length).toBeGreaterThan(0));
    await esperarRecarga(f, antes);
    expect(screen.queryByText(T.corregida)).toBeNull();
  });

  it.each([
    [409, "venta_excluida", T.ventaExcluida],
    [404, "no_encontrada", MENSAJES.noEncontrado],
  ])("la vista responde %i %s: lo explica, recarga y no deja guardar", async (status, codigo, mensaje) => {
    const f = await montar({ extra: () => ({ [rutaVista(F12)]: rechazo(status, codigo) }) });
    const user = userEvent.setup();
    const m = await abrirCorregir(user, F12);
    const antes = lecturas(f);
    m.poner(M.campos.igv, "99.00");
    await vi.waitFor(() => expect(screen.getAllByText(mensaje).length).toBeGreaterThan(0));
    await esperarRecarga(f, antes);
    const guardar = screen.queryByRole<HTMLButtonElement>("button", { name: M.guardar });
    expect(guardar === null || guardar.disabled).toBe(true);
  });

  it.each(["Esc", "Cancelar"])("%s cierra sin guardar y devuelve el foco a «Más»", async (como) => {
    const f = await montar({ extra: () => ({ [rutaVista(F12)]: vistaDe(F12, "649.00") }) });
    const user = userEvent.setup();
    const m = await abrirCorregir(user, F12);
    await corregirF12(m);
    if (como === "Esc") await user.keyboard("{Escape}");
    else await user.click(m.d.getByRole("button", { name: M.cancelar }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(f.de(rutaGuardar(F12))).toHaveLength(0);
    const mas = await botonMas("F001-12");
    await vi.waitFor(() => expect(document.activeElement).toBe(mas));
  });

  it("teclado y 390 px: el foco no sale del diálogo, los controles miden 44 px y se desplaza por dentro", async () => {
    await montar({ extra: () => ({ [rutaVista(F12)]: vistaDe(F12, "649.00") }) });
    const user = userEvent.setup();
    const m = await abrirCorregir(user, F12);
    await vi.waitFor(() => expect(m.dialogo.contains(document.activeElement)).toBe(true));
    await corregirF12(m);
    for (const shift of [false, true]) {
      for (let i = 0; i < 11; i += 1) {
        await user.tab({ shift });
        expect(m.dialogo.contains(document.activeElement)).toBe(true);
      }
    }
    for (const control of [m.campo(M.campos.baseGravada), m.guardar(), m.d.getByRole("button", { name: M.cancelar })]) {
      expect(control.className).toContain("max-lg:h-11");
    }
    expect(m.dialogo.className).toContain("overflow-y-auto");
  });
});
