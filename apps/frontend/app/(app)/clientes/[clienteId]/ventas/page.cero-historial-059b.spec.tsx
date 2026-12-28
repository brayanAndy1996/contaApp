import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MENSAJES } from "../../../../../lib/acceso";
import { MENSAJES_AUTOR } from "../../../../../lib/autor";
import { fechaHoraLima } from "../../../../../lib/fechas";
import { reiniciarSesion } from "../../../../../lib/sesion";
import { MENSAJES_VENTAS as M } from "../../../../../lib/ventas";
import { MENSAJES_ARCHIVO as MA, previoDe } from "../../../../../pruebas/archivos";
import type { Manejador } from "../../../../../pruebas/soporte";
import {
  AUTORA,
  BASE,
  EN_VERSION,
  PERIODO,
  PERMISOS,
  TEXTOS_059B as T,
  V290,
  V_MANUAL,
  instalarFetchVentas,
  montosVentaDe,
  paginaDe,
  resumenDe,
  serieDe,
  uuidDe,
  ventaDe,
  versionVentaDe,
  versionesVentaDe,
  type EstadoVentas,
  type FetchVentas,
  type VentaVista,
} from "../../../../../pruebas/ventas";

// Spec 059b · C7 (R-9, R-10; CA-8, CA-10; P-5, P-8): «Poner en 0.00», «Volver al original», «Historial», el botón del
// diálogo de excluir, el aviso de notas y la nota del previo.
//
// CONTRATO que fija para C8 (textos en `TEXTOS_059B`):
//  - `alertdialog` «Poner en 0.00 F001-10» y «Volver al original F001-10» (el nombre empieza así y lleva el comprobante):
//    al abrir piden `GET …/:id/versiones`, muestran la tabla «Antes y después» (Base gravada, IGV, Total…) y «Confirmar»
//    («Cancelar»). Se envía `{versionBase}` = `version` de esa respuesta. «Confirmar» espera a las versiones.
//  - El de 0.00 lleva el texto del plan y, si la correlatividad trae notas de la venta (también en una manual), el aviso
//    P-8: comprobantes unidos con «, » y « y », con « y N más» si `total` supera la lista, sin «(a mano: se quita)».
//  - El diálogo de excluir ofrece el botón «Poner en 0.00»: cierra ese y abre el de 0.00, sin excluir. Desde el previo
//    funciona aunque la venta no esté en la página cargada.
//  - `dialog` «Historial de F001-10»: un `listitem` por versión, en orden, con «Versión n», la acción, quién, cuándo y
//    una línea «Etiqueta: antes → después» por monto cambiado. Botón «Cerrar» y Esc.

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
const factura = (numero: string, baseGravada: string, igv: string, total: string, extra: Partial<VentaVista> = {}) =>
  ventaDe({
    tipo: "01",
    serie: "F001",
    numero,
    tipoDocContraparte: "6",
    docContraparte: RUC_CLIENTE,
    baseGravada,
    igv,
    total,
    ...extra,
  });

/** CA-8: F001-10, 1000.00 + 180.00. */
const F10 = factura("10", "1000.00", "180.00", "1180.00");
const ORIGINAL = montosVentaDe(F10);
const CERO = montosVentaDe();
const F10_EN_CERO: VentaVista = { ...F10, ...CERO, version: 2, corregida: true };

const V1 = versionVentaDe(1, "original", ORIGINAL, null);
const V2_CERO = versionVentaDe(2, "cero", CERO);
const V3_ORIGINAL = versionVentaDe(3, "original", ORIGINAL, { ...AUTORA, nombre: "Luis Poma", activo: false });

const rutaVersiones = (id: string) => `GET ${BASE}/${id}/versiones`;
const rutaCero = (id: string) => `POST ${BASE}/${id}/cero`;
const rutaOriginal = (id: string) => `POST ${BASE}/${id}/original`;
const rutaExcluir = (id: string) => `POST ${BASE}/${id}/excluir`;

const ok = (cuerpo: unknown) => ({ status: 200, cuerpo });
const rechazo = (status: number, codigo: string) => ({ status, cuerpo: { codigo } });
const respuesta = (v: VentaVista) => ok({ ...v, exclusion: null });

interface Opciones {
  filas?: VentaVista[] | unknown[];
  permisos?: readonly string[];
  estado?: "abierto" | "generado";
  notas?: { ventaId: string; total: number; notas: { comprobante: string; manual: boolean }[] }[];
  extra?: (e: EstadoVentas) => Record<string, Manejador>;
}

async function montar(o: Opciones = {}): Promise<FetchVentas> {
  busqueda.actual = new URLSearchParams(`periodo=${PERIODO}`);
  const f = instalarFetchVentas({
    permisos: o.permisos ?? PERMISOS.todos,
    estado: {
      pagina: paginaDe((o.filas ?? [F10, V290]) as never),
      resumen: { ...resumenDe([], {}), estado: o.estado ?? "abierto", excluidas: 0 },
      correlatividad: { series: [serieDe("01", "F001")], ...(o.notas ? { notas: o.notas } : {}) },
    },
    extra: (e) => ({ ...o.extra?.(e) }),
  });
  render(await cargarPagina());
  await vi.waitFor(() => expect(f.lecturas("/resumen").length).toBeGreaterThan(0));
  await screen.findByRole("region", { name: M.tablaVentas });
  return f;
}

beforeEach(() => reiniciarSesion());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type Usuario = ReturnType<typeof userEvent.setup>;
const botonMas = (clave: string) => screen.findByRole<HTMLButtonElement>("button", { name: T.mas(clave) });
const tituloDe = (accion: string, clave: string) => new RegExp(`^${accion.replaceAll(".", "\\.")}.*${clave}`);

async function elegir(user: Usuario, clave: string, item: string): Promise<void> {
  await user.click(await botonMas(clave));
  await user.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: item }));
}

function confirmacionDe(accion: string, clave: string) {
  return screen.findByRole("alertdialog", { name: tituloDe(accion, clave) });
}
const confirmar = (dialogo: HTMLElement) =>
  within(dialogo).getByRole<HTMLButtonElement>("button", { name: M.confirmar });
const habilitado = (dialogo: HTMLElement) => vi.waitFor(() => expect(confirmar(dialogo).disabled).toBe(false));

/** Texto de la fila de la tabla «Antes y después» que empieza por `etiqueta`. */
async function renglon(dialogo: HTMLElement, etiqueta: string): Promise<string> {
  const tabla = await within(dialogo).findByRole("table", { name: T.tablaAntesDespues });
  const fila = within(tabla)
    .getAllByRole("row")
    .find((r) => r.textContent?.startsWith(etiqueta));
  if (!fila) throw new Error(`no hay renglón "${etiqueta}"`);
  return fila.textContent!;
}

const SUFIJOS = ["", "/resumen", "/correlatividad", "/cruce-sol"];
const lecturas = (f: FetchVentas) => SUFIJOS.map((s) => f.lecturas(s).length);
async function esperarRecarga(f: FetchVentas, antes: number[]) {
  await vi.waitFor(() => {
    const ahora = lecturas(f);
    SUFIJOS.forEach((s, i) => expect(ahora[i], `lectura ${s || "grilla"}`).toBeGreaterThan(antes[i]!));
  });
}

/** Servidor de F001-10 sin versiones: ponerla en 0.00 cambia la grilla. */
const servidorCero = (e: EstadoVentas): Record<string, Manejador> => ({
  [rutaVersiones(F10.id)]: ok(versionesVentaDe([V1])),
  [rutaCero(F10.id)]: () => {
    e.pagina = paginaDe([F10_EN_CERO, V290]);
    return respuesta(F10_EN_CERO);
  },
});

describe("059b · «Poner en 0.00» desde la grilla (CA-8)", () => {
  it("lee las versiones, muestra antes y después, confirma con su versión, recarga y avisa", async () => {
    const f = await montar({ extra: servidorCero });
    const user = userEvent.setup();
    await elegir(user, "F001-10", T.cero);
    const dialogo = await confirmacionDe(T.cero, "F001-10");
    expect(within(dialogo).getByText(T.avisoCero)).toBeTruthy();
    expect(await renglon(dialogo, M.campos.baseGravada)).toMatch(/1,?000\.00.*0\.00/);
    expect(await renglon(dialogo, M.campos.igv)).toMatch(/180\.00.*0\.00/);
    expect(await renglon(dialogo, M.campos.total)).toMatch(/1,?180\.00\D*0\.00/);
    expect(f.de(rutaCero(F10.id))).toHaveLength(0);

    await habilitado(dialogo);
    const antes = lecturas(f);
    await user.click(confirmar(dialogo));
    await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(f.de(rutaCero(F10.id))).toHaveLength(1);
    expect(f.de(rutaCero(F10.id))[0]!.body).toEqual({ versionBase: 1 });
    expect(await screen.findByText(T.puestaEnCero)).toBeTruthy();
    await esperarRecarga(f, antes);
    // La venta sigue en la grilla, ahora con la insignia.
    const fila = (await botonMas("F001-10")).closest("tr")!;
    await vi.waitFor(() => expect(within(fila).getByText(T.insigniaCorregida)).toBeTruthy());
  });

  it("la `versionBase` sale de `/versiones`, no de la fila que se ve", async () => {
    const f = await montar({
      extra: () => ({
        [rutaVersiones(F10.id)]: ok(versionesVentaDe([V1, V2_CERO, V3_ORIGINAL])),
        [rutaCero(F10.id)]: respuesta(F10_EN_CERO),
      }),
    });
    const user = userEvent.setup();
    await elegir(user, "F001-10", T.cero);
    const dialogo = await confirmacionDe(T.cero, "F001-10");
    await habilitado(dialogo);
    await user.click(confirmar(dialogo));
    await vi.waitFor(() => expect(f.de(rutaCero(F10.id))).toHaveLength(1));
    expect(f.de(rutaCero(F10.id))[0]!.body).toEqual({ versionBase: 3 });
  });

  it("si las versiones no llegan, lo explica y no deja confirmar", async () => {
    const f = await montar({ extra: () => ({ [rutaVersiones(F10.id)]: rechazo(404, "no_encontrada") }) });
    const user = userEvent.setup();
    await elegir(user, "F001-10", T.cero);
    await vi.waitFor(() => expect(screen.getAllByText(MENSAJES.noEncontrado).length).toBeGreaterThan(0));
    const boton = screen.queryByRole<HTMLButtonElement>("button", { name: M.confirmar });
    expect(boton === null || boton.disabled).toBe(true);
    expect(f.de(rutaCero(F10.id))).toHaveLength(0);
  });

  it.each([
    ["otra persona la cambió (CA-10)", 409, "version_obsoleta", T.versionObsoleta],
    ["la excluyeron", 409, "venta_excluida", T.ventaExcluida],
    ["el periodo se generó", 409, "periodo_generado", M.errores.periodo_generado!],
    ["el periodo se revisó", 403, "periodo_revisado", M.errores.periodo_revisado!],
    ["ya no existe", 404, "no_encontrada", MENSAJES.noEncontrado],
  ])("si %s (%i): lo explica, recarga y no dice que quedó en 0.00", async (_caso, status, codigo, mensaje) => {
    const f = await montar({
      extra: () => ({
        [rutaVersiones(F10.id)]: ok(versionesVentaDe([V1])),
        [rutaCero(F10.id)]: rechazo(status, codigo),
      }),
    });
    const user = userEvent.setup();
    await elegir(user, "F001-10", T.cero);
    const dialogo = await confirmacionDe(T.cero, "F001-10");
    await habilitado(dialogo);
    const antes = lecturas(f);
    await user.click(confirmar(dialogo));
    await vi.waitFor(() => expect(screen.getAllByText(mensaje).length).toBeGreaterThan(0));
    await esperarRecarga(f, antes);
    expect(screen.queryByText(T.puestaEnCero)).toBeNull();
  });

  it.each(["Esc", "Cancelar"])("%s cierra sin escribir y devuelve el foco a «Más»", async (como) => {
    const f = await montar({ extra: servidorCero });
    const user = userEvent.setup();
    await elegir(user, "F001-10", T.cero);
    const dialogo = await confirmacionDe(T.cero, "F001-10");
    await habilitado(dialogo);
    await vi.waitFor(() => expect(dialogo.contains(document.activeElement)).toBe(true));
    if (como === "Esc") await user.keyboard("{Escape}");
    else await user.click(within(dialogo).getByRole("button", { name: M.cancelar }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(f.de(rutaCero(F10.id))).toHaveLength(0);
    const mas = await botonMas("F001-10");
    await vi.waitFor(() => expect(document.activeElement).toBe(mas));
  });

  it("390 px: los botones del diálogo miden 44 px y el diálogo se desplaza por dentro", async () => {
    await montar({ extra: servidorCero });
    await elegir(userEvent.setup(), "F001-10", T.cero);
    const dialogo = await confirmacionDe(T.cero, "F001-10");
    for (const nombre of [M.confirmar, M.cancelar]) {
      expect(within(dialogo).getByRole("button", { name: nombre }).className).toContain("max-lg:h-11");
    }
    expect(dialogo.className).toContain("overflow-y-auto");
  });
});

describe("059b · «Volver al original» (CA-8)", () => {
  it("muestra 0.00 → 1180.00, envía la versión vigente, recarga y avisa", async () => {
    const f = await montar({
      filas: [F10_EN_CERO, V290],
      extra: (e) => ({
        [rutaVersiones(F10.id)]: ok(versionesVentaDe([V1, V2_CERO])),
        [rutaOriginal(F10.id)]: () => {
          e.pagina = paginaDe([{ ...F10, version: 3, corregida: false }, V290]);
          return respuesta({ ...F10, version: 3 });
        },
      }),
    });
    const user = userEvent.setup();
    await elegir(user, "F001-10", T.volver);
    const dialogo = await confirmacionDe(T.volver, "F001-10");
    expect(within(dialogo).queryByText(T.avisoCero)).toBeNull();
    expect(await renglon(dialogo, M.campos.total)).toMatch(/0\.00\D*1,?180\.00/);
    await habilitado(dialogo);
    const antes = lecturas(f);
    await user.click(confirmar(dialogo));
    await vi.waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(f.de(rutaOriginal(F10.id))[0]!.body).toEqual({ versionBase: 2 });
    expect(await screen.findByText(T.devuelta)).toBeTruthy();
    await esperarRecarga(f, antes);
    const fila = (await botonMas("F001-10")).closest("tr")!;
    await vi.waitFor(() => expect(within(fila).queryByText(T.insigniaCorregida)).toBeNull());
  });

  it("409 version_obsoleta: lo explica y recarga", async () => {
    const f = await montar({
      filas: [F10_EN_CERO],
      extra: () => ({
        [rutaVersiones(F10.id)]: ok(versionesVentaDe([V1, V2_CERO])),
        [rutaOriginal(F10.id)]: rechazo(409, "version_obsoleta"),
      }),
    });
    const user = userEvent.setup();
    await elegir(user, "F001-10", T.volver);
    const dialogo = await confirmacionDe(T.volver, "F001-10");
    await habilitado(dialogo);
    const antes = lecturas(f);
    await user.click(confirmar(dialogo));
    await vi.waitFor(() => expect(screen.getAllByText(T.versionObsoleta).length).toBeGreaterThan(0));
    await esperarRecarga(f, antes);
    expect(screen.queryByText(T.devuelta)).toBeNull();
  });
});

describe("059b · aviso de notas en «Poner en 0.00» (P-8)", () => {
  const nota = (comprobante: string, manual = false) => ({ comprobante, manual });

  async function abrirCero(v: VentaVista, notas: Opciones["notas"]) {
    const clave = `${v.serie}-${v.numero}`;
    const f = await montar({
      filas: [v],
      notas,
      extra: () => ({
        [rutaVersiones(v.id)]: ok(versionesVentaDe([versionVentaDe(1, "original", montosVentaDe(v), null)])),
        [rutaCero(v.id)]: respuesta(v),
      }),
    });
    await vi.waitFor(() => expect(f.lecturas("/correlatividad").length).toBeGreaterThan(0));
    const user = userEvent.setup();
    await elegir(user, clave, T.cero);
    const dialogo = await confirmacionDe(T.cero, clave);
    await habilitado(dialogo);
    return { f, user, dialogo };
  }

  it("nombra la nota vigente y no bloquea", async () => {
    const m = await abrirCero(F10, [{ ventaId: F10.id, total: 1, notas: [nota("FC01-1")] }]);
    expect(within(m.dialogo).getByText(T.notasCero("FC01-1"))).toBeTruthy();
    await m.user.click(confirmar(m.dialogo));
    await vi.waitFor(() => expect(m.f.de(rutaCero(F10.id))).toHaveLength(1));
  });

  it.each([
    ["dos, una de ellas a mano", 2, [nota("FC01-1"), nota("FD01-2", true)], "FC01-1 y FD01-2"],
    ["tres", 3, [nota("FC01-1"), nota("FC01-2"), nota("FD01-3")], "FC01-1, FC01-2 y FD01-3"],
    [
      "once, con diez nombradas",
      11,
      Array.from({ length: 10 }, (_, i) => nota(`FC01-${i + 1}`)),
      "FC01-1, FC01-2, FC01-3, FC01-4, FC01-5, FC01-6, FC01-7, FC01-8, FC01-9, FC01-10 y 1 más",
    ],
  ])("con %s notas", async (_caso, total, notas, lista) => {
    const m = await abrirCero(F10, [{ ventaId: F10.id, total, notas }]);
    expect(within(m.dialogo).getByText(T.notasCero(lista))).toBeTruthy();
  });

  it("también en una venta agregada a mano (boleta 291)", async () => {
    const m = await abrirCero(V_MANUAL, [{ ventaId: V_MANUAL.id, total: 1, notas: [nota("BC01-1")] }]);
    expect(within(m.dialogo).getByText(T.notasCero("BC01-1"))).toBeTruthy();
  });

  it("sin notas de esta venta no hay aviso", async () => {
    const m = await abrirCero(F10, [{ ventaId: uuidDe(99, 1), total: 1, notas: [nota("FC01-9")] }]);
    expect(within(m.dialogo).queryByText(/notas vigentes/)).toBeNull();
  });
});

describe("059b · «Poner en 0.00» desde el diálogo de excluir (P-5)", () => {
  it("cierra el de excluir y abre el de 0.00, sin excluir ni pedir motivo", async () => {
    const f = await montar({
      notas: [{ ventaId: F10.id, total: 1, notas: [{ comprobante: "FC01-1", manual: false }] }],
      extra: servidorCero,
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: M.excluirComprobante("F001-10") }));
    const excluir = await screen.findByRole("alertdialog", { name: M.excluirComprobante("F001-10") });
    expect(within(excluir).getByText(M.avisoExcluirAnulada)).toBeTruthy();
    await user.click(within(excluir).getByRole("button", { name: T.cero }));

    const dialogo = await confirmacionDe(T.cero, "F001-10");
    expect(screen.queryByLabelText(M.motivoExclusion)).toBeNull();
    expect(screen.getAllByRole("alertdialog")).toHaveLength(1);
    expect(within(dialogo).getByText(T.avisoCero)).toBeTruthy();
    expect(within(dialogo).getByText(T.notasCero("FC01-1"))).toBeTruthy();
    await habilitado(dialogo);
    await user.click(confirmar(dialogo));
    await vi.waitFor(() => expect(f.de(rutaCero(F10.id))).toHaveLength(1));
    expect(f.de(rutaExcluir(F10.id))).toHaveLength(0);
  });

  it("desde el previo, con la venta fuera de la página cargada", async () => {
    const ID = uuidDe(59, 500);
    const ARCH = `${BASE}/archivos`;
    const venta = factura("500", "100.00", "18.00", "118.01", { id: ID });
    const previo = previoDe({
      formato: { id: "rvie-8.1", version: "1", oficial: true },
      apto: false,
      generable: false,
      motivo: "prevalidacion_fallida",
      errores: [
        {
          filaId: ID,
          comprobante: "F001-500",
          codigo: "CUADRE",
          campo: "total",
          destino: null,
          explicacion: "El total 118.01 no cuadra con la suma de los componentes 118.00.",
          diferencia: "0.01",
          excluible: true,
        },
      ],
    });
    const f = await montar({
      permisos: [...PERMISOS.todos, "sire.aprobar_generar"],
      filas: [V290],
      extra: () => ({
        [`GET ${ARCH}/previo`]: ok(previo),
        [`GET ${ARCH}`]: ok([]),
        [rutaVersiones(ID)]: ok(versionesVentaDe([versionVentaDe(1, "original", montosVentaDe(venta), null)])),
        [rutaCero(ID)]: respuesta(venta),
      }),
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: MA.abrir }));
    const panel = await screen.findByRole("complementary", { name: MA.titulo });
    await user.click(await within(panel).findByRole("button", { name: MA.excluirComprobante("F001-500") }));
    const excluir = await screen.findByRole("alertdialog", { name: M.excluirComprobante("F001-500") });
    await user.click(within(excluir).getByRole("button", { name: T.cero }));

    const dialogo = await confirmacionDe(T.cero, "F001-500");
    expect(await renglon(dialogo, M.campos.total)).toMatch(/118\.01\D*0\.00/);
    await habilitado(dialogo);
    await user.click(confirmar(dialogo));
    await vi.waitFor(() => expect(f.de(rutaCero(ID))).toHaveLength(1));
    expect(f.de(rutaCero(ID))[0]!.body).toEqual({ versionBase: 1 });
  });

  it("la nota del previo manda al menú «Más» o a excluir, y ya no al sistema de facturación", async () => {
    const ARCH = `${BASE}/archivos`;
    const previo = previoDe({
      formato: { id: "rvie-8.1", version: "1", oficial: true },
      apto: false,
      generable: false,
      motivo: "prevalidacion_fallida",
      errores: [
        {
          filaId: F10.id,
          codigo: "IGV",
          campo: "igv",
          destino: null,
          explicacion: "El IGV no corresponde a la base.",
          diferencia: "1.00",
          excluible: true,
        },
      ],
    });
    await montar({ extra: () => ({ [`GET ${ARCH}/previo`]: ok(previo), [`GET ${ARCH}`]: ok([]) }) });
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: MA.abrir }));
    const panel = await screen.findByRole("complementary", { name: MA.titulo });
    expect(await within(panel).findByText(T.notaPrevio)).toBeTruthy();
    expect(panel.textContent).not.toContain("sistema de facturación");
  });
});

describe("059b · «Historial» (CA-8)", () => {
  const VERSIONES = versionesVentaDe([V1, V2_CERO, V3_ORIGINAL]);

  async function abrirHistorial(o: Opciones = {}) {
    const f = await montar({
      filas: [{ ...F10, version: 3, corregida: false }],
      extra: () => ({ [rutaVersiones(F10.id)]: ok(VERSIONES) }),
      ...o,
    });
    const user = userEvent.setup();
    await elegir(user, "F001-10", T.historial);
    const dialogo = await screen.findByRole("dialog", { name: tituloDe(T.historial, "F001-10") });
    return { f, user, dialogo };
  }

  it("3 versiones en orden: acción, quién, cuándo y antes → después de lo que cambió", async () => {
    const m = await abrirHistorial();
    await vi.waitFor(() => expect(within(m.dialogo).getAllByRole("listitem")).toHaveLength(3));
    const [uno, dos, tres] = within(m.dialogo).getAllByRole("listitem").map((li) => li.textContent!);

    for (const texto of [T.version(1), T.accionesVersion.primera, T.autorSire, fechaHoraLima(EN_VERSION)]) {
      expect(uno).toContain(texto);
    }
    expect(uno).not.toContain("→");
    for (const texto of [T.version(2), T.accionesVersion.cero, "Rosa Quispe", fechaHoraLima(EN_VERSION)]) {
      expect(dos).toContain(texto);
    }
    expect(dos).toMatch(/Base gravada: 1,?000\.00 → 0\.00/);
    expect(dos).toMatch(/IGV: 180\.00 → 0\.00/);
    expect(dos).toMatch(/Total: 1,?180\.00 → 0\.00/);
    expect(dos).not.toContain(`${M.campos.exonerada}:`);
    for (const texto of [T.version(3), T.accionesVersion.original, MENSAJES_AUTOR.inactivo("Luis Poma")]) {
      expect(tres).toContain(texto);
    }
    expect(tres).toMatch(/Total: 0\.00 → 1,?180\.00/);
  });

  it("una corrección se llama «Corrección» y muestra CA-6 (590.00 → 649.00)", async () => {
    const f12 = factura("12", "550.00", "99.00", "649.00", { version: 2, corregida: true });
    await montar({
      filas: [f12],
      extra: () => ({
        [rutaVersiones(f12.id)]: ok(
          versionesVentaDe([
            versionVentaDe(1, "original", montosVentaDe({ baseGravada: "500.00", igv: "90.00", total: "590.00" }), null),
            versionVentaDe(2, "corregir", montosVentaDe(f12)),
          ]),
        ),
      }),
    });
    await elegir(userEvent.setup(), "F001-12", T.historial);
    const dialogo = await screen.findByRole("dialog", { name: tituloDe(T.historial, "F001-12") });
    await vi.waitFor(() => expect(within(dialogo).getAllByRole("listitem")).toHaveLength(2));
    const dos = within(dialogo).getAllByRole("listitem")[1]!.textContent!;
    expect(dos).toContain(T.accionesVersion.corregir);
    expect(dos).toContain("Total: 590.00 → 649.00");
  });

  it("se ve en solo lectura (periodo generado y sin sire.clasificar) y no escribe nada", async () => {
    const m = await abrirHistorial({ estado: "generado", permisos: PERMISOS.lectura });
    await vi.waitFor(() => expect(within(m.dialogo).getAllByRole("listitem")).toHaveLength(3));
    expect(m.f.llamadas.filter((l) => l.method === "POST")).toHaveLength(0);
    expect(within(m.dialogo).queryByRole("button", { name: M.confirmar })).toBeNull();
  });

  it("si falla, lo explica y no inventa versiones", async () => {
    await montar({ extra: () => ({ [rutaVersiones(F10.id)]: rechazo(404, "no_encontrada") }) });
    await elegir(userEvent.setup(), "F001-10", T.historial);
    expect(await screen.findByText(MENSAJES.noEncontrado)).toBeTruthy();
    expect(screen.queryByText(T.version(1))).toBeNull();
  });

  it.each(["Esc", "Cerrar"])("%s lo cierra y devuelve el foco a «Más»", async (como) => {
    const m = await abrirHistorial();
    await vi.waitFor(() => expect(m.dialogo.contains(document.activeElement)).toBe(true));
    if (como === "Esc") await m.user.keyboard("{Escape}");
    else await m.user.click(within(m.dialogo).getByRole("button", { name: T.cerrar }));
    expect(screen.queryByRole("dialog")).toBeNull();
    const mas = await botonMas("F001-10");
    await vi.waitFor(() => expect(document.activeElement).toBe(mas));
  });

  it("390 px: «Cerrar» mide 44 px y el panel se desplaza por dentro", async () => {
    const m = await abrirHistorial();
    expect(within(m.dialogo).getByRole("button", { name: T.cerrar }).className).toContain("max-lg:h-11");
    expect(m.dialogo.className).toMatch(/overflow-(y-)?auto/);
  });
});
