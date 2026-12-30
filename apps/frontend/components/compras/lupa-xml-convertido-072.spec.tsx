import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DetalleLupa, FilaCompraVista, HallazgoVista } from "@contapp/shared";
import { MENSAJES_LUPA as L } from "../../lib/lupa-compras";
import { reiniciarSesion } from "../../lib/sesion";
import {
  BASE,
  MENSAJES_COMPRAS as M,
  filaDe,
  instalarFetchCompras,
  montosDe,
  uuidDe,
  type OpcionesCompras,
} from "../../pruebas/compras";
import { contextoDe } from "../../pruebas/contexto-compras";
import { detalleLupaDe, rutaDetalle } from "../../pruebas/lupa-compras";
import { BarraMasiva } from "./barra-masiva";
import { LupaCompra } from "./lupa-compra";

// Spec 072 · A3 (R-11, CA-15): la lupa de compras con el XML en dólares convertido a soles. Cada estado a 1366 y 390 px:
// convertido sin diferencias, con una diferencia, sin poder convertir y sin conversión. Las sugerencias convertidas
// se confirman en pantalla, no se aceptan en lote y, si quedaron viejas, el aviso dice qué hacer. Datos inventados.

const C = L.comparacion;
const TC = "3.750";

beforeEach(() => reiniciarSesion());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const EXPLICACION_ISC = "Base gravada con IGV 0: el XML indica ISC 187.50, de US$ 50.00 con TC 3.750";

const ISC_CONVERTIDO: HallazgoVista = {
  regla: "R-ISC",
  destino: "DG",
  explicacion: EXPLICACION_ISC,
  sugerencia: { tipo: "mover", origen: "biDg", destino: "isc", monto: "187.50" },
  requiereConfirmacion: true,
  dato: null,
  masiva: false,
};

const ICB_CONVERTIDO: HallazgoVista = {
  regla: "R-ICB",
  destino: "DG",
  explicacion: "El XML indica ICBPER 1.88, de US$ 0.50 con TC 3.750: 1.88 no está en su columna",
  sugerencia: { tipo: "mover", origen: "biDg", destino: "icbper", monto: "1.88" },
  requiereConfirmacion: true,
  dato: null,
  masiva: false,
};

const filaUsd = (hallazgos: HallazgoVista[] = [], biDg = "375.11"): FilaCompraVista =>
  filaDe({
    id: uuidDe(1, 7201),
    serie: "F007",
    numero: "7201",
    moneda: "USD",
    tipoCambio: TC,
    montos: montosDe({ biDg, igvDg: "67.54" }),
    hallazgos,
  });

/** Lo que manda el servidor: `xml` en soles y `xmlOriginal` en dólares. */
const comparacionConvertida = (
  sireBi = "375.11",
  sireTotal = "442.65",
  difiereBase = false,
): DetalleLupa["comparacion"] => [
  {
    columna: "bi",
    sire: sireBi,
    xml: "375.11",
    xmlOriginal: "100.03",
    difiere: difiereBase,
    ...(difiereBase ? { regla: "R-ISC" as const, explicacion: EXPLICACION_ISC } : {}),
  },
  { columna: "igv", sire: "67.54", xml: "67.54", xmlOriginal: "18.01", difiere: false },
  { columna: "noGravado", sire: "0.00", xml: "0.00", xmlOriginal: "0.00", difiere: false },
  { columna: "isc", sire: "0.00", xml: "0.00", xmlOriginal: "0.00", difiere: false },
  { columna: "icbper", sire: "0.00", xml: "0.00", xmlOriginal: "0.00", difiere: false },
  { columna: "otrosTributos", sire: "0.00", xml: "0.00", xmlOriginal: "0.00", difiere: false },
  { columna: "total", sire: sireTotal, xml: "442.65", xmlOriginal: "118.04", difiere: false },
];

function montar(
  fila: FilaCompraVista,
  detalle: Partial<DetalleLupa>,
  opciones: {
    extra?: NonNullable<OpcionesCompras["extra"]>;
    contexto?: ReturnType<typeof contextoDe>;
  } = {},
) {
  const f = instalarFetchCompras({
    extra: {
      [rutaDetalle(fila.id)]: { status: 200, cuerpo: detalleLupaDe(fila, detalle) },
      ...(opciones.extra as object),
    },
  });
  render(
    <LupaCompra
      contexto={opciones.contexto ?? contextoDe()}
      filas={[fila]}
      orden={[fila.id]}
      compraId={fila.id}
      alCambiar={vi.fn()}
      alCerrar={vi.fn()}
    />,
  );
  return { f, usuario: userEvent.setup() };
}

const tabla = () => screen.findByRole("table", { name: C.tabla });
const cabeceras = (t: HTMLElement) =>
  within(t)
    .getAllByRole("columnheader")
    .map((h) => h.textContent);
/** Celdas de la fila de una columna: [SIRE, XML, Resultado]. */
const celdas = (t: HTMLElement, columna: keyof typeof C.columnas) =>
  within(within(t).getByRole("rowheader", { name: C.columnas[columna] }).closest("tr")!).getAllByRole("cell");

describe.each([
  ["1366 px", false],
  ["390 px", true],
])("lupa con XML en dólares a %s", (_ancho, angosta) => {
  beforeEach(() =>
    vi.stubGlobal("matchMedia", () => ({ matches: angosta, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );

  it("convertido: soles con los dólares debajo, el tipo de cambio y los ítems rotulados en dólares", async () => {
    montar(filaUsd(), { comparacion: comparacionConvertida() });

    const t = await tabla();
    expect(screen.getByText(C.convertido(TC))).not.toBeNull();
    expect(screen.getByText(L.items.enDolares)).not.toBeNull();
    expect(cabeceras(t)).toEqual([C.columna, C.sireSoles, C.xmlSoles, C.estado]);

    const [sire, xml, estado] = celdas(t, "bi");
    expect(sire!.textContent).toBe("375.11");
    expect(xml!.textContent).toBe(`375.11${C.dolares("100.03")}`);
    expect(estado!.textContent).toBe(C.coincide);
    expect(celdas(t, "total")[1]!.textContent).toBe(`442.65${C.dolares("118.04")}`);
    expect(screen.queryByText(C.difiere)).toBeNull();
    expect(screen.queryByText(C.noSeCompara)).toBeNull();
  });

  it("convertido con diferencia: «Difiere» con la regla y la explicación en dólares y soles", async () => {
    montar(filaUsd([ISC_CONVERTIDO], "375.13"), {
      comparacion: comparacionConvertida("375.13", "442.67", true),
    });

    const t = await tabla();
    const estado = celdas(t, "bi")[2]!;
    expect(within(estado).getByText(C.difiere)).not.toBeNull();
    expect(within(estado).getByText(`R-ISC · ${M.hallazgos["R-ISC"]}`)).not.toBeNull();
    expect(within(estado).getByText(EXPLICACION_ISC)).not.toBeNull();
  });

  it("sin poder convertir: el aviso de siempre, el XML en dólares y nada «difiere»", async () => {
    montar(filaUsd(), {
      comparable: false,
      comparacion: detalleLupaDe(filaUsd()).comparacion.map((f) => ({ ...f, difiere: false })),
    });

    const t = await tabla();
    expect(screen.getByText(C.noSeCompara)).not.toBeNull();
    expect(cabeceras(t)).toEqual([C.columna, C.sireSoles, C.xmlDolares, C.estado]);
    expect(screen.queryByText(C.convertido(TC))).toBeNull();
    expect(screen.queryByText(L.items.enDolares)).toBeNull();
    expect(within(t).queryByText(/US\$ \d/)).toBeNull();
    expect(screen.queryByText(C.difiere)).toBeNull();
  });

  it("sin conversión (XML en soles o montos en dólares): como antes", async () => {
    const fila = filaUsd();
    montar(fila, {});

    const t = await tabla();
    expect(cabeceras(t)).toEqual([C.columna, C.sire, C.xml, C.estado]);
    expect(screen.queryByText(C.convertido(TC))).toBeNull();
    expect(screen.queryByText(L.items.enDolares)).toBeNull();
    expect(within(t).queryByText(/US\$ \d/)).toBeNull();
  });
});

const aceptarRuta = (id: string) => `POST ${BASE}/${id}/sugerencias/aceptar`;

async function abrirAceptar(usuario: ReturnType<typeof userEvent.setup>, regla: string) {
  await usuario.click(await screen.findByRole("button", { name: L.hallazgos.aceptar }));
  await usuario.click(screen.getByRole("button", { name: `${M.aceptar} ${regla}` }));
}

describe("sugerencia convertida", () => {
  it("se confirma en pantalla con sus dólares y el tipo de cambio antes de enviarse", async () => {
    const fila = filaUsd([ISC_CONVERTIDO]);
    const { f, usuario } = montar(
      fila,
      { comparacion: comparacionConvertida() },
      { extra: { [aceptarRuta(fila.id)]: { status: 200, cuerpo: fila } } },
    );

    await abrirAceptar(usuario, "R-ISC");
    const confirmacion = screen.getByRole("alertdialog");
    expect(confirmacion.textContent).toContain(M.confirmarSugerencia);
    expect(confirmacion.textContent).toContain(EXPLICACION_ISC);
    expect(f.de(aceptarRuta(fila.id))).toHaveLength(0);

    await usuario.click(within(confirmacion).getByRole("button", { name: "Confirmar" }));
    expect(f.de(aceptarRuta(fila.id))[0]!.body).toEqual({ versionBase: fila.version, regla: "R-ISC", confirmar: true });
  });

  it("con dato pendiente (compra mixta) se ven las cifras convertidas y solo se envía al confirmar el monto", async () => {
    const explicacion =
      "67.54 no es 18 % de 375.11; el gravado del XML (300.00, de US$ 80.00 con TC 3.750) no produce ese IGV: confirma el monto";
    const fila = filaUsd([
      {
        regla: "R-MIX",
        destino: "DG",
        explicacion,
        sugerencia: {
          tipo: "separar",
          columnaBi: "biDg",
          min: "375.08",
          max: "375.36",
          estimado: "375.22",
          exacto: null,
        },
        requiereConfirmacion: true,
        dato: "gravado",
        masiva: false,
      },
    ]);
    let llamadas = 0;
    const { f, usuario } = montar(
      fila,
      {},
      {
        extra: {
          [aceptarRuta(fila.id)]: () =>
            (llamadas += 1) === 1
              ? { status: 422, cuerpo: { codigo: "requiere_dato", dato: "gravado" } }
              : { status: 200, cuerpo: fila },
        },
      },
    );

    await abrirAceptar(usuario, "R-MIX");
    const form = await screen.findByRole("form", { name: `R-MIX · ${M.pedirGravado}` });
    expect(within(form).getByText(explicacion)).not.toBeNull();
    expect(f.de(aceptarRuta(fila.id))).toHaveLength(1);
    expect(f.de(aceptarRuta(fila.id))[0]!.body).not.toHaveProperty("confirmar");

    await usuario.type(within(form).getByLabelText(M.pedirGravado), "375.22");
    await usuario.click(within(form).getByRole("button", { name: M.aceptarSugerencia }));
    expect(f.de(aceptarRuta(fila.id))[1]!.body).toEqual({
      versionBase: fila.version,
      regla: "R-MIX",
      confirmar: true,
      dato: { gravado: "375.22" },
    });
  });

  it.each([
    ["abierto", M.errores.revisar_de_nuevo!],
    ["revisado", M.sugerenciaViejaPeriodoCerrado],
  ] as const)("vieja, con el periodo %s: el aviso dice que use «Volver a evaluar»", async (estado, mensaje) => {
    const fila = filaUsd([ISC_CONVERTIDO]);
    const { usuario } = montar(
      fila,
      {},
      {
        contexto: contextoDe({ estado }),
        extra: { [aceptarRuta(fila.id)]: { status: 409, cuerpo: { codigo: "revisar_de_nuevo" } } },
      },
    );

    await abrirAceptar(usuario, "R-ISC");
    await usuario.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Confirmar" }));

    expect(await screen.findByText(mensaje)).not.toBeNull();
    expect(mensaje).toContain("«Volver a evaluar»");
  });

  it("no se ofrece aceptarla en lote", () => {
    instalarFetchCompras();
    const filas = [filaUsd([ISC_CONVERTIDO]), filaDe({ ...filaUsd([ICB_CONVERTIDO]), id: uuidDe(1, 7202) })];
    render(<BarraMasiva contexto={contextoDe()} filas={filas} seleccion={new Set(filas.map((f) => f.id))} />);

    const aceptar = screen.getAllByRole<HTMLButtonElement>("button", { name: /^Aceptar/ });
    expect(aceptar.length).toBeGreaterThan(0);
    expect(aceptar.every((b) => b.disabled)).toBe(true);
  });
});
