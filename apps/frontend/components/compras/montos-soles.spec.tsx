import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FilaCompraVista } from "@contapp/shared";
import { FILTROS_INICIALES, consultaDeListado } from "../../lib/compras";
import { MENSAJES_LUPA as L } from "../../lib/lupa-compras";
import { reiniciarSesion } from "../../lib/sesion";
import {
  BASE,
  C_3064_BOLSAS,
  C_4062_USD,
  C_USD_POR_CONFIRMAR,
  C_USD_POR_REVISAR,
  MENSAJES_COMPRAS as M,
  detalleDe,
  instalarFetchCompras,
  montosDe,
  resumenDe,
  uuidDe,
  versionOriginalDe,
  type OpcionesCompras,
} from "../../pruebas/compras";
import { contextoDe } from "../../pruebas/contexto-compras";
import { detalleLupaDe } from "../../pruebas/lupa-compras";
import { ComparacionXml } from "../lupa/comparacion-xml";
import { AccionesFilaCompras } from "./acciones-fila-compras";
import { BarraMasiva } from "./barra-masiva";
import { FiltrosListado } from "./filtros-compras";
import { GrillaCompras } from "./grilla-compras";
import { HistorialCompra } from "./historial-compra";
import { ResumenCompras } from "./resumen-compras";

// Spec 072 · T10: compras en dólares con los montos en soles. Cada estado (en soles, por confirmar, por revisar), las
// dos acciones por fila y en lote con su antes y después (que calcula el servidor: `vista-soles`), el aviso del
// resumen, el filtro, la lupa sin comparación, a 1366 y 390 px, y solo lectura.

const T = M.montosSoles;
const VISTA = `POST ${BASE}/vista-soles`;
const LOTE = `POST ${BASE}/masivas/moneda-montos`;
/** Lo que responde el servidor para US$ 100.00 + 18.00 con TC 3.750. */
const EN_SOLES = montosDe({ biDg: "375.00", igvDg: "67.50" });
const HECHO = { status: 200, cuerpo: { operacionId: uuidDe(9, 1), aplicadas: 1, rechazadas: [] } };

beforeEach(() => {
  reiniciarSesion();
  // jsdom no mide el diseño: se da un ancho que deja en el DOM todas las columnas de la grilla.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(3200);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(480);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const instalar = (extra: NonNullable<OpcionesCompras["extra"]> = {}) =>
  instalarFetchCompras({
    extra: { [VISTA]: { status: 200, cuerpo: { montos: EN_SOLES } }, ...(extra as object) },
  });

function grilla(filas: FilaCompraVista[]) {
  render(
    <GrillaCompras
      filas={filas}
      cargando={false}
      seleccion={new Set()}
      alCambiarSeleccion={vi.fn()}
      renderAcciones={() => null}
      alAbrirHistorial={vi.fn()}
    />,
  );
}

const filaDeComprobante = (fila: FilaCompraVista) => document.querySelector<HTMLElement>(`[data-fila="${fila.id}"]`)!;

describe.each([
  ["1366 px", false],
  ["390 px", true],
])("grilla a %s", (_ancho, angosta) => {
  beforeEach(() =>
    vi.stubGlobal("matchMedia", () => ({ matches: angosta, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );

  it("rotula cada estado: en soles, por confirmar (en dólares) y por revisar", () => {
    grilla([C_4062_USD, C_USD_POR_CONFIRMAR, C_USD_POR_REVISAR]);

    expect(screen.getByText(`${T.notaLista} ${T.notaPorConfirmar}`)).not.toBeNull();

    const enSoles = within(filaDeComprobante(C_4062_USD));
    expect(enSoles.getByText(T.celdaEnSoles)).not.toBeNull();
    expect(enSoles.queryByText(T.marca.por_confirmar)).toBeNull();
    expect(enSoles.queryByText(T.marca.por_revisar)).toBeNull();

    const porConfirmar = within(filaDeComprobante(C_USD_POR_CONFIRMAR));
    expect(porConfirmar.getByText(T.marca.por_confirmar)).not.toBeNull();
    expect(porConfirmar.getByText(T.celdaEnDolares)).not.toBeNull();
    expect(porConfirmar.getByText(T.totalEnDolares)).not.toBeNull();

    const porRevisar = within(filaDeComprobante(C_USD_POR_REVISAR));
    expect(porRevisar.getByText(T.marca.por_revisar)).not.toBeNull();
    expect(porRevisar.getByText(T.celdaEnSoles)).not.toBeNull();
    expect(porRevisar.queryByText(T.totalEnDolares)).toBeNull();
  });
});

it("sin compras en dólares la grilla no añade notas ni rótulos", () => {
  grilla([C_3064_BOLSAS]);
  expect(screen.queryByText(T.notaLista)).toBeNull();
  expect(screen.queryByText(T.celdaEnSoles)).toBeNull();
});

describe("filtro y resumen", () => {
  it("«Montos por confirmar» viaja al servidor y al desmarcarlo se quita", async () => {
    const alCambiar = vi.fn();
    const usuario = userEvent.setup();
    const { rerender } = render(<FiltrosListado filtros={FILTROS_INICIALES} alCambiar={alCambiar} />);

    await usuario.click(screen.getByRole("checkbox", { name: T.filtro.por_confirmar }));
    const marcado = { ...FILTROS_INICIALES, montos: "por_confirmar" as const };
    expect(alCambiar).toHaveBeenLastCalledWith(marcado);
    expect(consultaDeListado(marcado)).toContain("montos=por_confirmar");

    rerender(<FiltrosListado filtros={marcado} alCambiar={alCambiar} />);
    await usuario.click(screen.getByRole("checkbox", { name: T.filtro.por_confirmar }));
    expect(alCambiar.mock.lastCall![0]).not.toHaveProperty("montos");
    expect(consultaDeListado(FILTROS_INICIALES)).not.toContain("montos=");
  });

  it("el resumen dice que está en soles y avisa las compras por confirmar y por revisar", () => {
    render(<ResumenCompras resumen={resumenDe([C_USD_POR_CONFIRMAR, C_USD_POR_REVISAR])} />);
    expect(screen.getByText(T.avisoPorConfirmar(1))).not.toBeNull();
    expect(screen.getByText(T.avisoPorRevisar(1))).not.toBeNull();
    expect(screen.getByText("Montos en soles (S/).")).not.toBeNull();
  });

  it("sin compras pendientes no hay avisos de moneda", () => {
    render(<ResumenCompras resumen={resumenDe([C_4062_USD])} />);
    expect(screen.queryByText(/por confirmar|por revisar/)).toBeNull();
  });
});

async function elegirEnMenu(comprobante: string, opcion: string) {
  const usuario = userEvent.setup();
  await usuario.click(screen.getByRole("button", { name: `${M.columnas.acciones} ${comprobante}` }));
  await usuario.click(screen.getByRole("menuitem", { name: opcion }));
  return usuario;
}

/** Celdas [antes, después] de un casillero en la confirmación de una compra. */
const ladosDe = (dialogo: HTMLElement, casillero: string) =>
  within(within(dialogo).getByRole("rowheader", { name: casillero }).closest("tr")!)
    .getAllByRole("cell")
    .map((c) => c.textContent);

describe("acciones de una fila", () => {
  it("«Convertir a soles»: muestra dólares y soles del servidor y solo escribe al confirmar", async () => {
    const f = instalar({ [LOTE]: HECHO });
    const contexto = contextoDe();
    const alAvisar = vi.fn();
    render(<AccionesFilaCompras contexto={contexto} fila={C_USD_POR_CONFIRMAR} alAvisar={alAvisar} />);

    const usuario = await elegirEnMenu("F007-7001", T.convertir);
    const dialogo = await screen.findByRole("dialog", { name: T.convertir });
    await within(dialogo).findByRole("table");
    expect(ladosDe(dialogo, M.casilleros.igvDg)).toEqual(["US$ 18.00", "S/ 67.50"]);
    expect(ladosDe(dialogo, M.casilleros.total)).toEqual(["US$ 118.00", "S/ 442.50"]);
    expect(f.de(VISTA)[0]!.body).toMatchObject({ moneda: "USD", tipoCambio: "3.750", montos: { igvDg: "18.00" } });
    expect((f.de(VISTA)[0]!.body as { montos: object }).montos).not.toHaveProperty("total");
    expect(f.de(LOTE)).toHaveLength(0);

    await usuario.click(within(dialogo).getByRole("button", { name: T.confirmarConvertir }));
    await vi.waitFor(() => expect(alAvisar).toHaveBeenCalledWith(T.convertida, "ok"));
    expect(f.de(LOTE)[0]!.body).toEqual({
      items: [{ compraId: C_USD_POR_CONFIRMAR.id, versionBase: C_USD_POR_CONFIRMAR.version }],
      decision: "convertir",
    });
    expect(contexto.recargarFila).toHaveBeenCalledWith(C_USD_POR_CONFIRMAR.id);
    expect(contexto.recargarResumen).toHaveBeenCalled();
  });

  it("«Ya están en soles» por confirmar: antes, como cuenta hoy; después, las mismas cifras en soles", async () => {
    const f = instalar({ [LOTE]: HECHO });
    render(<AccionesFilaCompras contexto={contextoDe()} fila={C_USD_POR_CONFIRMAR} />);

    const usuario = await elegirEnMenu("F007-7001", T.yaEnSoles);
    const dialogo = await screen.findByRole("dialog", { name: T.yaEnSoles });
    await within(dialogo).findByRole("table");
    expect(within(dialogo).getByRole("columnheader", { name: T.antesHoy })).not.toBeNull();
    expect(ladosDe(dialogo, M.casilleros.total)).toEqual(["S/ 442.50", "S/ 118.00"]);

    await usuario.click(within(dialogo).getByRole("button", { name: T.confirmarYaEnSoles }));
    await vi.waitFor(() => expect(f.de(LOTE)).toHaveLength(1));
    expect(f.de(LOTE)[0]!.body).toMatchObject({ decision: "ya_en_soles" });
  });

  it("por revisar: solo ofrece «Ya están en soles», no calcula nada y las cifras no cambian", async () => {
    const f = instalar({ [LOTE]: HECHO });
    render(<AccionesFilaCompras contexto={contextoDe()} fila={C_USD_POR_REVISAR} />);
    const usuario = userEvent.setup();
    await usuario.click(screen.getByRole("button", { name: `${M.columnas.acciones} F007-7002` }));
    expect(screen.queryByRole("menuitem", { name: T.convertir })).toBeNull();
    await usuario.click(screen.getByRole("menuitem", { name: T.yaEnSoles }));

    const dialogo = await screen.findByRole("dialog", { name: T.yaEnSoles });
    await within(dialogo).findByRole("table");
    expect(within(dialogo).getByText(T.explicacionRevisada)).not.toBeNull();
    expect(ladosDe(dialogo, M.casilleros.total)).toEqual(["S/ 442.50", "S/ 442.50"]);
    expect(f.de(VISTA)).toHaveLength(0);
  });

  it("si no se puede calcular no deja confirmar; al volver a calcular sí; Cancelar no escribe", async () => {
    const f = instalar({
      [VISTA]: (_llamada, vez) =>
        vez === 1 ? { status: 500 } : { status: 200, cuerpo: { montos: EN_SOLES } },
    });
    render(<AccionesFilaCompras contexto={contextoDe()} fila={C_USD_POR_CONFIRMAR} />);

    const usuario = await elegirEnMenu("F007-7001", T.convertir);
    const dialogo = await screen.findByRole("dialog", { name: T.convertir });
    expect((await within(dialogo).findByRole("alert")).textContent).toBe(T.errorVista);
    const confirmar = within(dialogo).getByRole<HTMLButtonElement>("button", { name: T.confirmarConvertir });
    expect(confirmar.disabled).toBe(true);

    await usuario.click(within(dialogo).getByRole("button", { name: T.reintentarVista }));
    await within(dialogo).findByRole("table");
    expect(confirmar.disabled).toBe(false);
    await usuario.click(within(dialogo).getByRole("button", { name: M.cancelar }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(f.de(LOTE)).toHaveLength(0);
  });

  it("un rechazo del servidor se explica con su texto", async () => {
    instalar({
      [LOTE]: {
        status: 200,
        cuerpo: {
          operacionId: null,
          aplicadas: 0,
          rechazadas: [{ compraId: C_USD_POR_CONFIRMAR.id, codigo: "montos_ya_confirmados" }],
        },
      },
    });
    render(<AccionesFilaCompras contexto={contextoDe()} fila={C_USD_POR_CONFIRMAR} />);
    const usuario = await elegirEnMenu("F007-7001", T.convertir);
    const dialogo = await screen.findByRole("dialog", { name: T.convertir });
    await within(dialogo).findByRole("table");
    await usuario.click(within(dialogo).getByRole("button", { name: T.confirmarConvertir }));
    expect((await screen.findByRole("alert")).textContent).toBe(M.rechazoMasiva.montos_ya_confirmados);
  });

  it("solo lectura y sin permiso: no se puede abrir", () => {
    const { rerender } = render(
      <AccionesFilaCompras
        contexto={contextoDe({ soloLectura: M.soloLectura.generado })}
        fila={C_USD_POR_CONFIRMAR}
      />,
    );
    expect(screen.getByRole<HTMLButtonElement>("button", { name: /F007-7001/ }).disabled).toBe(true);
    rerender(
      <AccionesFilaCompras contexto={contextoDe({ permisos: { clasificar: false } })} fila={C_USD_POR_CONFIRMAR} />,
    );
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("en lote", () => {
  const filas = [C_USD_POR_CONFIRMAR, C_USD_POR_REVISAR, C_3064_BOLSAS];
  const barra = (contexto = contextoDe(), elegidas = filas) =>
    render(<BarraMasiva contexto={contexto} filas={filas} seleccion={new Set(elegidas.map((f) => f.id))} />);

  it("«Ya están en soles» muestra cada compra, avisa las que no cambian y envía solo las que aplican", async () => {
    const f = instalar({ [LOTE]: { status: 200, cuerpo: { ...HECHO.cuerpo, aplicadas: 2 } } });
    const contexto = contextoDe();
    barra(contexto);
    const usuario = userEvent.setup();

    await usuario.click(screen.getByRole("button", { name: T.yaEnSoles }));
    const dialogo = await screen.findByRole("dialog", { name: T.yaEnSoles });
    await within(dialogo).findByRole("table");
    expect(within(dialogo).getByText(T.soloAplica(2, 3))).not.toBeNull();
    const lados = ladosDe(dialogo, "F007-7001");
    expect(lados).toEqual(["IGV DG S/ 67.50Total S/ 442.50", "IGV DG S/ 18.00Total S/ 118.00"]);

    await usuario.click(within(dialogo).getByRole("button", { name: T.confirmarYaEnSoles }));
    await vi.waitFor(() => expect(contexto.recargarFilas).toHaveBeenCalled());
    expect(f.de(LOTE)[0]!.body).toEqual({
      items: [C_USD_POR_CONFIRMAR, C_USD_POR_REVISAR].map((c) => ({ compraId: c.id, versionBase: c.version })),
      decision: "ya_en_soles",
    });
    expect(contexto.recargarFilas).toHaveBeenCalledWith([C_USD_POR_CONFIRMAR.id, C_USD_POR_REVISAR.id]);
  });

  it("sin compras que lo admitan no hay botones; con solo lectura quedan deshabilitados", () => {
    barra(contextoDe(), [C_3064_BOLSAS]);
    expect(screen.queryByRole("button", { name: T.convertir })).toBeNull();
    expect(screen.queryByRole("button", { name: T.yaEnSoles })).toBeNull();
    cleanup();

    barra(contextoDe({ soloLectura: M.soloLectura.generado }));
    expect(screen.getByRole<HTMLButtonElement>("button", { name: T.convertir }).disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: T.yaEnSoles }).disabled).toBe(true);
  });
});

describe("lupa e historial", () => {
  const comparacion = detalleLupaDe(C_4062_USD).comparacion.map((f) => ({ ...f, difiere: true }));

  it("XML en dólares con la compra en soles: avisa y nada «difiere»", () => {
    render(<ComparacionXml filas={comparacion} hayXml comparable={false} />);
    expect(screen.getByText(L.comparacion.noSeCompara)).not.toBeNull();
    expect(screen.queryByText(L.comparacion.difiere)).toBeNull();
    expect(screen.getAllByText(L.comparacion.sinComparar).length).toBeGreaterThan(0);
    expect(document.querySelector('[data-difiere="true"]')).toBeNull();
  });

  it("comparable: como antes", () => {
    render(<ComparacionXml filas={comparacion} hayXml />);
    expect(screen.queryByText(L.comparacion.noSeCompara)).toBeNull();
    expect(screen.getAllByText(L.comparacion.difiere).length).toBeGreaterThan(0);
  });

  it("el historial dice la moneda y nombra la conversión", async () => {
    const fila = { ...C_USD_POR_CONFIRMAR, estadoMontos: "en_soles" as const, version: 2, montos: EN_SOLES };
    const original = versionOriginalDe(C_USD_POR_CONFIRMAR);
    instalar({
      [`GET ${BASE}/${fila.id}`]: {
        status: 200,
        cuerpo: {
          ...detalleDe(fila),
          original,
          versiones: [original, { ...original, n: 2, accion: "convertir_soles", montos: EN_SOLES }],
        },
      },
    });
    render(<HistorialCompra contexto={contextoDe()} compraId={fila.id} alCerrar={vi.fn()} />);
    expect(await screen.findByText(T.historialDolares("3.750"))).not.toBeNull();
    expect(screen.getByText(T.estado.en_soles)).not.toBeNull();
    expect(screen.getByText(T.historialAntes)).not.toBeNull();
    expect(screen.getByText(new RegExp(M.accionesVersion.convertir_soles + " ·"))).not.toBeNull();
  });
});
