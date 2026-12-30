import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MENSAJES_ALTA_SOLES as A } from "../../../../../lib/alta-soles";
import { MENSAJES_CORREGIR_VENTA as COR } from "../../../../../lib/corregir-venta";
import { MENSAJES_DATOS_SUNAT as D } from "../../../../../lib/datos-sunat";
import { MENSAJES_LUPA as LC } from "../../../../../lib/lupa-compras";
import { MENSAJES_LUPA_VENTA as L } from "../../../../../lib/lupa-ventas";
import { reiniciarSesion } from "../../../../../lib/sesion";
import { MENSAJES_VENTAS as M } from "../../../../../lib/ventas";
import { clienteDe } from "../../../../../pruebas/clientes";
import type { Manejador } from "../../../../../pruebas/soporte";
import {
  BASE,
  CLIENTE_ID,
  PERIODO,
  PERMISOS,
  V290,
  instalarFetchVentas,
  montosVentaDe,
  paginaDe,
  resumenDe,
  ventaDe,
  versionVentaDe,
  versionesVentaDe,
  vistaVentaDe,
  type FetchVentas,
  type VentaVista,
} from "../../../../../pruebas/ventas";

// Spec 072 · corte 2 · B8 (CA-10 a CA-13 en pantalla): ventas en dólares. Los soles SIEMPRE llegan del servidor
// (`vista-soles`, `versiones`): aquí las respuestas son simuladas según el contrato de `shared` y las cifras, inventadas.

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

const T = M.montosSoles;

/** Agregada antigua: 100.00 + 18.00 en dólares, sin confirmar. */
const POR_CONFIRMAR = ventaDe({
  origen: "manual",
  tipo: "01",
  serie: "F001",
  numero: "7",
  moneda: "USD",
  tipoCambio: "3.750",
  total: "118.00",
  estadoMontos: "por_confirmar",
});
/** Venta del SIRE en dólares: sus montos ya son soles (375.00 + 67.50). */
const USD_SIRE = ventaDe({
  tipo: "01",
  serie: "F001",
  numero: "8",
  moneda: "USD",
  tipoCambio: "3.750",
  baseGravada: "375.00",
  igv: "67.50",
  total: "442.50",
  estadoMontos: "en_soles",
});
/** La misma agregada sin su id, para crear otras filas parecidas. */
const COMO_AGREGADA: Partial<VentaVista> = { ...POR_CONFIRMAR };
delete COMO_AGREGADA.id;
const USD_EN_CERO = ventaDe({ ...COMO_AGREGADA, numero: "9", baseGravada: "0.00", igv: "0.00", total: "0.00" });
const USD_SIN_TC = ventaDe({ tipo: "01", serie: "F001", numero: "10", moneda: "USD", tipoCambio: null });

const EN_DOLARES = montosVentaDe({ baseGravada: "100.00", igv: "18.00", total: "118.00" });
const EN_SOLES = montosVentaDe({ baseGravada: "375.00", igv: "67.50", total: "442.50" });
const VISTA = `POST ${BASE}/vista-soles`;
const rutaVersiones = (v: VentaVista) => `GET ${BASE}/${v.id}/versiones`;
const rutaMoneda = (v: VentaVista) => `POST ${BASE}/${v.id}/moneda-montos`;
const ok = (cuerpo: unknown) => ({ status: 200, cuerpo });

const versionUsd = (n: number, accion: "original" | "convertir", montos = EN_DOLARES) => ({
  ...versionVentaDe(n, accion, montos),
  monedaMontos: "USD" as const,
});

interface Opciones {
  filas?: VentaVista[];
  permisos?: readonly string[];
  estado?: "abierto" | "generado";
  extra?: Record<string, Manejador>;
  resumen?: Record<string, unknown>;
}

async function montar(o: Opciones = {}): Promise<FetchVentas> {
  busqueda.actual = new URLSearchParams(`periodo=${PERIODO}`);
  const f = instalarFetchVentas({
    permisos: o.permisos ?? PERMISOS.todos,
    estado: {
      pagina: paginaDe(o.filas ?? [POR_CONFIRMAR, USD_SIRE]),
      resumen: { ...resumenDe([], {}), estado: o.estado ?? "abierto", excluidas: 0, ...o.resumen },
    },
    extra: {
      [`GET /api/clientes/${CLIENTE_ID}`]: { status: 200, cuerpo: clienteDe({ id: CLIENTE_ID }) },
      ...o.extra,
    },
  });
  const { default: Pagina } = (await import("./page")) as { default: () => ReactElement };
  render(<Pagina />);
  await screen.findByRole("region", { name: M.tablaVentas });
  return f;
}

beforeEach(() => reiniciarSesion());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const fila = (v: VentaVista) => document.querySelector<HTMLElement>(`tr[data-venta="${v.id}"]`)!;

async function itemsDe(user: ReturnType<typeof userEvent.setup>, clave: string) {
  await user.click(await screen.findByRole("button", { name: COR.mas(clave) }));
  return within(await screen.findByRole("menu")).getAllByRole("menuitem");
}
const textos = (items: HTMLElement[]) => items.map((i) => i.textContent);

async function elegir(user: ReturnType<typeof userEvent.setup>, clave: string, nombre: string) {
  await itemsDe(user, clave);
  await user.click(screen.getByRole("menuitem", { name: nombre }));
}

describe("072 · grilla de ventas en dólares", () => {
  it("rotula cada estado: en soles, por confirmar, en 0.00 y sin tipo de cambio", async () => {
    await montar({ filas: [POR_CONFIRMAR, USD_SIRE, USD_EN_CERO, USD_SIN_TC] });
    await vi.waitFor(() => expect(fila(POR_CONFIRMAR)).not.toBeNull());
    expect(within(fila(POR_CONFIRMAR)).getByText(T.marca.por_confirmar)).toBeTruthy();
    expect(within(fila(POR_CONFIRMAR)).getByText(T.celdaEnDolares)).toBeTruthy();
    expect(within(fila(POR_CONFIRMAR)).getByText(T.totalEnDolares)).toBeTruthy();
    expect(within(fila(USD_SIRE)).getByText(T.celdaEnSoles)).toBeTruthy();
    expect(within(fila(USD_SIRE)).queryByText(T.marca.por_confirmar)).toBeNull();
    // En 0.00 no hay nada que confirmar.
    expect(within(fila(USD_EN_CERO)).queryByText(T.marca.por_confirmar)).toBeNull();
    // Sin tipo de cambio no se sabe en soles cuánto es: no se rotula «en soles».
    expect(within(fila(USD_SIN_TC)).queryByText(T.celdaEnSoles)).toBeNull();
    expect(screen.getByText(`${T.notaLista} ${T.notaPorConfirmar}`)).toBeTruthy();
  });

  it("«Más»: por confirmar no se corrige; en soles sí; en 0.00 y sin TC no hay acciones de montos", async () => {
    await montar({ filas: [POR_CONFIRMAR, USD_SIRE, USD_EN_CERO, USD_SIN_TC] });
    const user = userEvent.setup();
    const esperado: [string, string[]][] = [
      ["F001-7", [T.convertir, T.yaEnSoles, COR.cero, COR.historial]],
      ["F001-8", [COR.corregir, COR.cero, COR.historial]],
      ["F001-9", [COR.corregir, COR.cero, COR.historial]],
      ["F001-10", [COR.cero, COR.historial]],
    ];
    for (const [clave, items] of esperado) {
      expect(textos(await itemsDe(user, clave)), clave).toEqual(items);
      await user.keyboard("{Escape}");
    }
  });

  it("solo lectura: la marca se ve y «Más» solo ofrece «Historial»", async () => {
    await montar({ permisos: PERMISOS.lectura });
    const user = userEvent.setup();
    expect(textos(await itemsDe(user, "F001-7"))).toEqual([COR.historial]);
    await user.keyboard("{Escape}");
    expect(within(fila(POR_CONFIRMAR)).getByText(T.marca.por_confirmar)).toBeTruthy();
  });

  it("periodo generado: las acciones de montos están deshabilitadas", async () => {
    await montar({ estado: "generado" });
    const items = await itemsDe(userEvent.setup(), "F001-7");
    for (const nombre of [T.convertir, T.yaEnSoles]) {
      expect(items.find((i) => i.textContent === nombre)?.getAttribute("aria-disabled")).toBe("true");
    }
  });

  it("el resumen avisa cuántas están por confirmar", async () => {
    await montar({ resumen: { avisos: ["usd_por_confirmar"], porConfirmar: 1 } });
    expect(await screen.findByText(M.avisoUsdPorConfirmar(1))).toBeTruthy();
  });
});

describe("072 · «Convertir a soles» y «Ya están en soles»", () => {
  const extra = (mas: Record<string, Manejador> = {}): Record<string, Manejador> => ({
    [rutaVersiones(POR_CONFIRMAR)]: ok(versionesVentaDe([versionUsd(1, "original")])),
    [VISTA]: ok({ montos: EN_SOLES }),
    [rutaMoneda(POR_CONFIRMAR)]: ok({ ...POR_CONFIRMAR, ...EN_SOLES, estadoMontos: "en_soles", version: 2 }),
    ...mas,
  });
  const celdas = (dialogo: HTMLElement, nombre: string) =>
    within(within(dialogo).getByRole("rowheader", { name: nombre }).closest("tr")!)
      .getAllByRole("cell")
      .map((c) => c.textContent);
  const dialogoDe = (nombre: string) => screen.findByRole("alertdialog", { name: nombre });

  it("convertir: dólares → soles del servidor y solo escribe al confirmar", async () => {
    const f = await montar({ extra: extra() });
    const user = userEvent.setup();
    await elegir(user, "F001-7", T.convertir);
    const dialogo = await dialogoDe(T.convertir);
    await within(dialogo).findByRole("table");
    expect(celdas(dialogo, M.campos.baseGravada)).toEqual(["US$ 100.00", "S/ 375.00"]);
    expect(celdas(dialogo, M.campos.total)).toEqual(["US$ 118.00", "S/ 442.50"]);
    expect(f.de(VISTA)[0]!.body).toMatchObject({ moneda: "USD", tipoCambio: "3.750", montos: { baseGravada: "100.00" } });
    expect((f.de(VISTA)[0]!.body as { montos: object }).montos).not.toHaveProperty("total");
    expect(f.de(rutaMoneda(POR_CONFIRMAR))).toHaveLength(0);

    const lecturas = f.lecturas().length;
    await user.click(within(dialogo).getByRole("button", { name: T.confirmarConvertir }));
    expect(await screen.findByText(T.convertida)).toBeTruthy();
    expect(f.de(rutaMoneda(POR_CONFIRMAR))[0]!.body).toEqual({ versionBase: 1, decision: "convertir" });
    await vi.waitFor(() => expect(f.lecturas().length).toBeGreaterThan(lecturas));
  });

  it("ya están en soles: antes como cuenta hoy, después las mismas cifras en soles", async () => {
    const f = await montar({ extra: extra() });
    const user = userEvent.setup();
    await elegir(user, "F001-7", T.yaEnSoles);
    const dialogo = await dialogoDe(T.yaEnSoles);
    await within(dialogo).findByRole("table");
    expect(celdas(dialogo, M.campos.total)).toEqual(["S/ 442.50", "S/ 118.00"]);
    await user.click(within(dialogo).getByRole("button", { name: T.confirmarYaEnSoles }));
    expect(await screen.findByText(T.confirmada)).toBeTruthy();
    expect(f.de(rutaMoneda(POR_CONFIRMAR))[0]!.body).toEqual({ versionBase: 1, decision: "ya_en_soles" });
  });

  it("si la vista en soles falla no se puede confirmar; «Volver a calcular» la pide de nuevo", async () => {
    await montar({ extra: extra({ [VISTA]: (_l, vez) => (vez === 1 ? { status: 500, cuerpo: {} } : ok({ montos: EN_SOLES })) }) });
    const user = userEvent.setup();
    await elegir(user, "F001-7", T.convertir);
    const dialogo = await dialogoDe(T.convertir);
    const confirmar = within(dialogo).getByRole<HTMLButtonElement>("button", { name: T.confirmarConvertir });
    expect(await within(dialogo).findByText(T.errorVista)).toBeTruthy();
    expect(confirmar.disabled).toBe(true);
    await user.click(within(dialogo).getByRole("button", { name: T.reintentarVista }));
    await vi.waitFor(() => expect(confirmar.disabled).toBe(false));
  });

  it("versión obsoleta: lo dice, relee las versiones y recarga la grilla", async () => {
    const f = await montar({
      extra: extra({
        [rutaVersiones(POR_CONFIRMAR)]: (_l, vez) =>
          ok(
            versionesVentaDe(
              vez === 1
                ? [versionUsd(1, "original")]
                : [versionUsd(1, "original"), { ...versionVentaDe(2, "convertir", EN_SOLES) }],
            ),
          ),
        [rutaMoneda(POR_CONFIRMAR)]: { status: 409, cuerpo: { codigo: "version_obsoleta" } },
      }),
    });
    const user = userEvent.setup();
    await elegir(user, "F001-7", T.convertir);
    const dialogo = await dialogoDe(T.convertir);
    await within(dialogo).findByRole("table");
    const lecturas = f.lecturas().length;
    await user.click(within(dialogo).getByRole("button", { name: T.confirmarConvertir }));
    expect(await within(dialogo).findByText(M.errores.version_obsoleta!)).toBeTruthy();
    expect(await within(dialogo).findByText(T.yaConfirmada)).toBeTruthy();
    expect(within(dialogo).getByRole<HTMLButtonElement>("button", { name: T.confirmarConvertir }).disabled).toBe(true);
    await vi.waitFor(() => expect(f.lecturas().length).toBeGreaterThan(lecturas));
  });
});

describe("072 · rechazo por montos ya confirmados", () => {
  it("409 `montos_ya_confirmados`: lo dice, no deja repetir y recarga la fila", async () => {
    const f = await montar({
      extra: {
        [rutaVersiones(POR_CONFIRMAR)]: ok(versionesVentaDe([versionUsd(1, "original")])),
        [VISTA]: ok({ montos: EN_SOLES }),
        [rutaMoneda(POR_CONFIRMAR)]: { status: 409, cuerpo: { codigo: "montos_ya_confirmados" } },
      },
    });
    const user = userEvent.setup();
    await elegir(user, "F001-7", T.convertir);
    const dialogo = await screen.findByRole("alertdialog", { name: T.convertir });
    await within(dialogo).findByRole("table");
    const lecturas = f.lecturas().length;
    const confirmar = within(dialogo).getByRole<HTMLButtonElement>("button", { name: T.confirmarConvertir });
    await user.click(confirmar);
    expect(await within(dialogo).findByText(M.errores.montos_ya_confirmados!)).toBeTruthy();
    expect(confirmar.disabled).toBe(true);
    await vi.waitFor(() => expect(f.lecturas().length).toBeGreaterThan(lecturas));
    expect(screen.queryByText(T.convertida)).toBeNull();
  });
});

describe("072 · historial, volver al original y corrección", () => {
  // Como en compras: convertir o confirmar no deja la venta «Corregida», pero hay a qué volver.
  const convertida = ventaDe({
    ...COMO_AGREGADA,
    numero: "11",
    ...EN_SOLES,
    estadoMontos: "en_soles",
    version: 2,
    puedeVolverAlOriginal: true,
  });
  const confirmadaEnSoles = ventaDe({
    ...COMO_AGREGADA,
    numero: "12",
    estadoMontos: "en_soles",
    version: 2,
    puedeVolverAlOriginal: true,
  });

  it.each([
    ["convertida", convertida, "F001-11"],
    ["«Ya están en soles»", confirmadaEnSoles, "F001-12"],
  ])("%s: ofrece «Volver al original» sin decir «Corregida»; sin permiso de escritura, no", async (_caso, venta, clave) => {
    await montar({ filas: [venta] });
    const user = userEvent.setup();
    expect(textos(await itemsDe(user, clave))).toEqual([COR.corregir, COR.cero, COR.volver, COR.historial]);
    expect(within(fila(venta)).queryByText(COR.insigniaCorregida)).toBeNull();
    cleanup();
    await montar({ filas: [venta], permisos: PERMISOS.lectura });
    expect(textos(await itemsDe(user, clave))).toEqual([COR.historial]);
  });

  it("si el servidor dice que no hay a qué volver, no se ofrece", async () => {
    await montar({ filas: [{ ...convertida, puedeVolverAlOriginal: false }] });
    expect(textos(await itemsDe(userEvent.setup(), "F001-11"))).not.toContain(COR.volver);
  });

  it("«Ya están en soles»: volver al original muestra los dólares y avisa que quedará por confirmar", async () => {
    const confirmada = versionesVentaDe([versionUsd(1, "original"), versionVentaDe(2, "confirmar", EN_DOLARES)]);
    const f = await montar({
      filas: [confirmadaEnSoles],
      extra: {
        [rutaVersiones(confirmadaEnSoles)]: ok(confirmada),
        [`POST ${BASE}/${confirmadaEnSoles.id}/original`]: ok({ ...confirmadaEnSoles, version: 3 }),
      },
    });
    const user = userEvent.setup();
    await elegir(user, "F001-12", COR.volver);
    const dialogo = await screen.findByRole("alertdialog", { name: `${COR.volver} F001-12` });
    await within(dialogo).findByRole("table");
    expect(within(dialogo).getByText("S/ 118.00")).toBeTruthy();
    expect(within(dialogo).getByText("US$ 118.00")).toBeTruthy();
    expect(within(dialogo).getByText(`${COR.volveraADolares} ${COR.volveraPorConfirmar}`)).toBeTruthy();
    await user.click(within(dialogo).getByRole("button", { name: M.confirmar }));
    expect(await screen.findByText(COR.devuelta)).toBeTruthy();
    expect(f.de(`POST ${BASE}/${confirmadaEnSoles.id}/original`)[0]!.body).toEqual({ versionBase: 2 });
  });
  const versiones = versionesVentaDe([versionUsd(1, "original"), versionVentaDe(2, "convertir", EN_SOLES)]);

  it("el historial dice la moneda de cada versión y el nombre de la acción", async () => {
    await montar({ filas: [convertida], extra: { [rutaVersiones(convertida)]: ok(versiones) } });
    const user = userEvent.setup();
    await elegir(user, "F001-11", COR.historial);
    const dialogo = await screen.findByRole("dialog", { name: COR.historialDe("F001-11") });
    expect(await within(dialogo).findByText(COR.accionesVersion.convertir)).toBeTruthy();
    expect(within(dialogo).getByText(`${M.campos.baseGravada}: US$ 100.00`)).toBeTruthy();
    expect(within(dialogo).getByText(`${M.campos.baseGravada}: US$ 100.00 → S/ 375.00`)).toBeTruthy();
  });

  it("«Volver al original» muestra los dólares y avisa que quedará por confirmar", async () => {
    await montar({ filas: [convertida], extra: { [rutaVersiones(convertida)]: ok(versiones) } });
    const user = userEvent.setup();
    await elegir(user, "F001-11", COR.volver);
    const dialogo = await screen.findByRole("alertdialog", { name: `${COR.volver} F001-11` });
    await within(dialogo).findByRole("table");
    expect(within(dialogo).getByText("US$ 118.00")).toBeTruthy();
    expect(within(dialogo).getByText("S/ 442.50")).toBeTruthy();
    expect(within(dialogo).getByText(`${COR.volveraADolares} ${COR.volveraPorConfirmar}`)).toBeTruthy();
  });

  it("corregir una venta en dólares: avisa que se escribe en soles y guarda con la vista del servidor", async () => {
    const despues = montosVentaDe({ baseGravada: "370.00", igv: "66.60", total: "436.60" });
    const f = await montar({
      filas: [USD_SIRE],
      extra: {
        [`POST ${BASE}/${USD_SIRE.id}/corregir/vista`]: ok(vistaVentaDe(EN_SOLES, despues)),
        [`POST ${BASE}/${USD_SIRE.id}/corregir`]: ok({ ...USD_SIRE, version: 2 }),
      },
    });
    const user = userEvent.setup();
    await elegir(user, "F001-8", COR.corregir);
    const dialogo = await screen.findByRole("dialog", { name: `${COR.corregir} F001-8` });
    expect(within(dialogo).getByText(COR.enSoles("3.750"))).toBeTruthy();
    fireEvent.change(within(dialogo).getByLabelText(M.campos.baseGravada), { target: { value: "370.00" } });
    fireEvent.change(within(dialogo).getByLabelText(M.campos.igv), { target: { value: "66.60" } });
    const guardar = within(dialogo).getByRole<HTMLButtonElement>("button", { name: M.guardar });
    await vi.waitFor(() => expect(guardar.disabled).toBe(false));
    await user.click(guardar);
    expect(await screen.findByText(COR.corregida)).toBeTruthy();
    expect(f.de(`POST ${BASE}/${USD_SIRE.id}/corregir`)).toHaveLength(1);
  });
});

describe("072 · agregar una venta en dólares (R-7)", () => {
  const AGREGAR = `POST ${BASE}`;
  async function abrir(extra: Record<string, Manejador>) {
    const f = await montar({ filas: [V290], extra });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: M.agregarVentaManual }));
    const form = await screen.findByRole("form", { name: M.formularioAgregar });
    const poner = (etiqueta: string, valor: string) =>
      fireEvent.change(within(form).getByLabelText(etiqueta), { target: { value: valor } });
    const agregar = () => within(form).getByRole<HTMLButtonElement>("button", { name: M.agregar });
    const llenar = () => {
      poner(M.campos.tipo, "03");
      poner(M.campos.serie, "B001");
      poner(M.campos.numero, "300");
      poner(M.campos.fecha, "2026-10-05");
      poner(M.campos.moneda, "USD");
      poner(M.campos.baseGravada, "200.00");
      poner(M.campos.igv, "36.00");
      poner(M.campos.total, "236.00");
    };
    return { f, user, form, poner, agregar, llenar };
  }
  const soles = montosVentaDe({ baseGravada: "750.00", igv: "135.00", total: "885.00" });

  it("muestra los soles antes de guardar, no deja guardar mientras calcula y exige el cliente por el total en soles", async () => {
    const m = await abrir({ [VISTA]: ok({ montos: soles }), [AGREGAR]: { status: 201, cuerpo: V290 } });
    m.llenar();
    expect(within(m.form).getByText(A.escribeEnDolares)).toBeTruthy();
    expect(within(m.form).getByText(A.falta)).toBeTruthy();
    expect(within(m.form).queryByText(D.nombreClienteFaltante)).toBeNull();
    m.poner(M.campos.tipoCambio, "3.750");
    expect(m.agregar().disabled).toBe(true);
    expect(await within(m.form).findByText("S/ 885.00")).toBeTruthy();
    // 236.00 en dólares no llega a 700.00; 885.00 en soles sí.
    expect(within(m.form).getByText(D.nombreClienteFaltante)).toBeTruthy();
    expect(m.agregar().disabled).toBe(false);
    // Cambiar el tipo de cambio deja vieja la vista: hasta la nueva no se guarda.
    m.poner(M.campos.tipoCambio, "3.751");
    expect(m.agregar().disabled).toBe(true);
    await vi.waitFor(() => expect(m.agregar().disabled).toBe(false));
    await m.user.click(m.agregar());
    await vi.waitFor(() => expect(m.f.de(AGREGAR)).toHaveLength(1));
    // Viajan los dólares del comprobante, no los soles de la vista.
    expect(m.f.de(AGREGAR)[0]!.body).toMatchObject({ moneda: "USD", tipoCambio: "3.751", total: "236.00" });
  });

  it("si la vista falla no se puede guardar", async () => {
    const m = await abrir({ [VISTA]: { status: 500, cuerpo: {} } });
    m.llenar();
    m.poner(M.campos.tipoCambio, "3.750");
    expect(await within(m.form).findByText(A.error)).toBeTruthy();
    expect(m.agregar().disabled).toBe(true);
    expect(m.f.de(AGREGAR)).toHaveLength(0);
  });

  it("sin tipo de cambio lo pide y no envía nada", async () => {
    const m = await abrir({});
    m.llenar();
    await m.user.click(m.agregar());
    expect(await within(m.form).findByText(M.tipoCambioObligatorio)).toBeTruthy();
    expect(m.f.de(AGREGAR)).toHaveLength(0);
  });
});

describe("072 · lupa de una venta en dólares (R-11)", () => {
  const detalle = (mas: Record<string, unknown>) => ({
    cabecera: {
      ruc: "20700000002",
      contraparte: { docTipo: "6", docNumero: "20100000002", razonSocial: null, consumidorFinal: false },
      tipo: "01",
      serie: "F001",
      numero: "8",
      fecha: "2026-10-05",
      moneda: "USD",
      tipoCambio: "3.750",
      origen: "sire",
      origenSerie: null,
      noCuadra: false,
      excluida: false,
      corregida: false,
    },
    items: [],
    xml: { estado: "disponible", origen: "real" },
    ...mas,
  });

  async function abrirLupa(cuerpo: unknown) {
    await montar({ filas: [USD_SIRE], extra: { [`GET ${BASE}/${USD_SIRE.id}/detalle`]: ok(cuerpo) } });
    await userEvent.setup().click(await screen.findByRole("button", { name: L.abrir("F001-8") }));
    const dialogo = await screen.findByRole("dialog", { name: L.tituloModal("F001-8") });
    await within(dialogo).findByRole("table", { name: LC.comparacion.tabla });
    return dialogo;
  }

  it("XML convertido: soles con sus dólares debajo, el tipo de cambio y «en soles»", async () => {
    const dialogo = await abrirLupa(
      detalle({ comparacion: [{ columna: "bi", sire: "375.00", xml: "375.00", xmlOriginal: "100.00", difiere: false }] }),
    );
    expect(within(dialogo).getByText(LC.comparacion.convertido("3.750"))).toBeTruthy();
    expect(within(dialogo).getByText(LC.comparacion.dolares("100.00"))).toBeTruthy();
    expect(within(dialogo).getByText(LC.comparacion.xmlSoles)).toBeTruthy();
    expect(within(dialogo).getByText(T.estado.en_soles)).toBeTruthy();
    expect(within(dialogo).getByText(LC.comparacion.coincide)).toBeTruthy();
  });

  it("sin poder convertir: dice que no se compara y nada «difiere»", async () => {
    const dialogo = await abrirLupa(
      detalle({ comparable: false, comparacion: [{ columna: "bi", sire: "375.00", xml: "100.00", difiere: true }] }),
    );
    expect(within(dialogo).getByText(L.noSeCompara)).toBeTruthy();
    expect(within(dialogo).queryByText(LC.comparacion.difiere)).toBeNull();
  });
});

describe("072 · «Datos para SUNAT» de una venta en dólares", () => {
  it.each([
    ["en soles, total de 750.00", { baseGravada: "750.00", igv: "0.00", total: "750.00" }, "en_soles" as const, true],
    ["por confirmar, aún en dólares", { baseGravada: "750.00", igv: "0.00", total: "750.00" }, "por_confirmar" as const, false],
  ])("boleta %s: marca el nombre según el total en soles", async (_caso, montos, estadoMontos, obligatorio) => {
    const boleta = ventaDe({ moneda: "USD", tipoCambio: "3.750", numero: "400", ...montos, estadoMontos, origen: "manual" });
    await montar({ filas: [boleta] });
    await userEvent.setup().click(await screen.findByRole("button", { name: `${D.editarDatos} B001-400` }));
    const dialogo = await screen.findByRole("dialog", { name: D.tituloEdicion("B001-400") });
    expect(within(dialogo).queryByText(D.nombreClienteFaltante) !== null).toBe(obligatorio);
  });
});
