import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FilaCompraVista } from "@contapp/shared";
import { MENSAJES } from "../../lib/acceso";
import { reiniciarSesion } from "../../lib/sesion";
import {
  BASE,
  C_USD_POR_CONFIRMAR,
  C_USD_POR_REVISAR,
  MENSAJES_COMPRAS as M,
  instalarFetchCompras,
  montosDe,
  resumenDe,
  uuidDe,
  type OpcionesCompras,
} from "../../pruebas/compras";
import { contextoDe } from "../../pruebas/contexto-compras";
import { AccionesFilaCompras } from "./acciones-fila-compras";
import { BarraMasiva } from "./barra-masiva";
import { ConfirmarMontos, TOPE_VISTA_MONTOS } from "./confirmar-montos";
import { ResumenCompras } from "./resumen-compras";

// Spec 072 · T14: la confirmación de «Convertir a soles» (teclado, muchas compras, sin tipo de cambio) y los fallos de
// la acción de una fila.

const T = M.montosSoles;
const VISTA = `POST ${BASE}/vista-soles`;
const LOTE = `POST ${BASE}/masivas/moneda-montos`;
const EN_SOLES = montosDe({ biDg: "375.00", igvDg: "67.50" });

beforeEach(() => reiniciarSesion());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const instalar = (extra: NonNullable<OpcionesCompras["extra"]> = {}) =>
  instalarFetchCompras({
    extra: { [VISTA]: { status: 200, cuerpo: { montos: EN_SOLES } }, ...(extra as object) },
  });

function confirmacion(filas: FilaCompraVista[]) {
  const alConfirmar = vi.fn();
  const alCancelar = vi.fn();
  render(
    <ConfirmarMontos
      contexto={contextoDe()}
      decision="convertir"
      filas={filas}
      alConfirmar={alConfirmar}
      alCancelar={alCancelar}
    />,
  );
  return { alConfirmar, alCancelar, usuario: userEvent.setup() };
}

describe("confirmación de los montos", () => {
  it("Tab y Mayús+Tab no salen del diálogo y Esc lo cancela sin confirmar", async () => {
    instalar();
    const { alConfirmar, alCancelar, usuario } = confirmacion([C_USD_POR_CONFIRMAR]);
    const dialogo = await screen.findByRole("dialog", { name: T.convertir });
    await within(dialogo).findByRole("table");
    const confirmar = within(dialogo).getByRole("button", { name: T.confirmarConvertir });
    const cancelar = within(dialogo).getByRole("button", { name: M.cancelar });

    expect(document.activeElement).toBe(cancelar);
    await usuario.tab();
    expect(document.activeElement).toBe(confirmar);
    await usuario.tab({ shift: true });
    expect(document.activeElement).toBe(cancelar);
    await usuario.tab({ shift: true });
    expect(document.activeElement).toBe(confirmar);

    await usuario.keyboard("{Escape}");
    expect(alCancelar).toHaveBeenCalledTimes(1);
    expect(alConfirmar).not.toHaveBeenCalled();
  });

  it(`con más de ${TOPE_VISTA_MONTOS} compras calcula solo las primeras y lo dice`, async () => {
    const f = instalar();
    const filas = Array.from({ length: TOPE_VISTA_MONTOS + 2 }, (_, i) => ({
      ...C_USD_POR_CONFIRMAR,
      id: uuidDe(7, i + 1),
      numero: String(8000 + i),
    }));
    confirmacion(filas);
    const dialogo = await screen.findByRole("dialog", { name: T.convertir });
    await within(dialogo).findByRole("table");
    expect(within(dialogo).getAllByRole("rowheader")).toHaveLength(TOPE_VISTA_MONTOS);
    expect(within(dialogo).getByText(T.mostradas(TOPE_VISTA_MONTOS, TOPE_VISTA_MONTOS + 2))).not.toBeNull();
    expect(f.de(VISTA)).toHaveLength(TOPE_VISTA_MONTOS);
  });

  it("sin tipo de cambio no hay vista, no se pide nada y no se puede confirmar", async () => {
    const f = instalar();
    confirmacion([{ ...C_USD_POR_CONFIRMAR, tipoCambio: null }]);
    const dialogo = await screen.findByRole("dialog", { name: T.convertir });
    expect((await within(dialogo).findByRole("alert")).textContent).toBe(T.errorVista);
    expect(within(dialogo).getByRole<HTMLButtonElement>("button", { name: T.confirmarConvertir }).disabled).toBe(true);
    expect(f.de(VISTA)).toHaveLength(0);
  });
});

describe("la acción de una fila falla", () => {
  async function confirmar(alAvisar = vi.fn()) {
    const contexto = contextoDe();
    render(<AccionesFilaCompras contexto={contexto} fila={C_USD_POR_CONFIRMAR} alAvisar={alAvisar} />);
    const usuario = userEvent.setup();
    await usuario.click(screen.getByRole("button", { name: `${M.columnas.acciones} F007-7001` }));
    await usuario.click(screen.getByRole("menuitem", { name: T.convertir }));
    const dialogo = await screen.findByRole("dialog", { name: T.convertir });
    await within(dialogo).findByRole("table");
    await usuario.click(within(dialogo).getByRole("button", { name: T.confirmarConvertir }));
    return { contexto, alAvisar };
  }

  it("con el periodo generado (409) lo explica y no dice que se convirtió", async () => {
    instalar({ [LOTE]: { status: 409, cuerpo: { codigo: "periodo_generado" } } });
    const { alAvisar } = await confirmar();
    // Con `alAvisar` el único anunciador es la pantalla: aquí queda el texto junto al botón.
    expect(await screen.findByText(M.errores.periodo_generado)).not.toBeNull();
    expect(alAvisar).toHaveBeenCalledWith(M.errores.periodo_generado, "error");
    expect(alAvisar).not.toHaveBeenCalledWith(T.convertida, "ok");
  });

  it("si falla la recarga se muestra el error general", async () => {
    instalar({ [LOTE]: { status: 200, cuerpo: { operacionId: uuidDe(9, 1), aplicadas: 1, rechazadas: [] } } });
    const contexto = contextoDe();
    vi.mocked(contexto.recargarFila).mockRejectedValue(new Error("sin red"));
    render(<AccionesFilaCompras contexto={contexto} fila={C_USD_POR_CONFIRMAR} />);
    const usuario = userEvent.setup();
    await usuario.click(screen.getByRole("button", { name: `${M.columnas.acciones} F007-7001` }));
    await usuario.click(screen.getByRole("menuitem", { name: T.convertir }));
    const dialogo = await screen.findByRole("dialog", { name: T.convertir });
    await within(dialogo).findByRole("table");
    await usuario.click(within(dialogo).getByRole("button", { name: T.confirmarConvertir }));
    expect((await screen.findByRole("alert")).textContent).toBe(MENSAJES.errorGeneral);
  });
});

it("en lote, «Convertir a soles» abre la confirmación y «Cancelar» no escribe", async () => {
  const f = instalar();
  render(
    <BarraMasiva
      contexto={contextoDe()}
      filas={[C_USD_POR_CONFIRMAR]}
      seleccion={new Set([C_USD_POR_CONFIRMAR.id])}
    />,
  );
  const usuario = userEvent.setup();
  await usuario.click(screen.getByRole("button", { name: T.convertir }));
  const dialogo = await screen.findByRole("dialog", { name: T.convertir });
  await within(dialogo).findByRole("table");
  await usuario.click(within(dialogo).getByRole("button", { name: M.cancelar }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(f.de(LOTE)).toHaveLength(0);
});

it("el aviso del resumen concuerda en plural", () => {
  render(
    <ResumenCompras
      resumen={resumenDe([
        C_USD_POR_CONFIRMAR,
        { ...C_USD_POR_CONFIRMAR, id: uuidDe(7, 1) },
        C_USD_POR_REVISAR,
        { ...C_USD_POR_REVISAR, id: uuidDe(7, 2) },
      ])}
    />,
  );
  expect(screen.getByText(/^2 compras en dólares tienen los montos por confirmar\./)).not.toBeNull();
  expect(screen.getByText(/^2 compras en dólares están por revisar:/)).not.toBeNull();
});
