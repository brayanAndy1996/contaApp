import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reiniciarSesion } from "../../lib/sesion";
import {
  TEXTOS_058,
  BASE,
  MENSAJES_COMPRAS as M,
  filaDe,
  generarFilas,
  instalarFetchCompras,
  uuidDe,
} from "../../pruebas/compras";
import { contextoDe } from "../../pruebas/contexto-compras";
import { BarraMasiva } from "./barra-masiva";

// Spec 015 · T8 (CA-7, D-8): 12 filas seleccionadas con 2 obsoletas, 1 excluida y 1 con R-ISC sin XML; una sola
// petición con el versionBase de cada una; informe con aplicadas y rechazadas y las obsoletas recargadas.

const OP = uuidDe(9, 1);
const ruta = (sufijo: string) => `POST ${BASE}/masivas/${sufijo}`;

beforeEach(() => reiniciarSesion());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** 12 filas con versiones distintas (la 12 es la de R-ISC, la 11 está excluida). */
function docefilas() {
  return generarFilas(12).map((f, i) =>
    filaDe({
      ...f,
      excluida: i === 10,
      version: i + 1,
      serie: "F001",
      numero: String(100 + i),
    }),
  );
}

function montar(opciones: { filas?: ReturnType<typeof docefilas>; contexto?: ReturnType<typeof contextoDe> } = {}) {
  const filas = opciones.filas ?? docefilas();
  const contexto = opciones.contexto ?? contextoDe();
  const alOperacion = vi.fn();
  const alAvisar = vi.fn();
  const alLimpiarSeleccion = vi.fn();
  const resultado = render(
    <BarraMasiva
      contexto={contexto}
      filas={filas}
      seleccion={new Set(filas.map((f) => f.id))}
      alAvisar={alAvisar}
      alOperacion={alOperacion}
      alLimpiarSeleccion={alLimpiarSeleccion}
    />,
  );
  return { filas, contexto, alOperacion, alAvisar, alLimpiarSeleccion, resultado, usuario: userEvent.setup() };
}

describe("BarraMasiva · clasificar en masa (CA-7)", () => {
  it("una sola petición con el versionBase de las 12; informe con 8 aplicadas y 4 rechazadas con su motivo; las obsoletas se recargan", async () => {
    const filas = docefilas();
    const [a, b, k, l] = [filas[0], filas[1], filas[10], filas[11]];
    const rechazadas = [
      { compraId: a!.id, codigo: "version_obsoleta" },
      { compraId: b!.id, codigo: "version_obsoleta" },
      { compraId: k!.id, codigo: "fila_excluida" },
      { compraId: l!.id, codigo: "no_masiva" },
    ];
    const f = instalarFetchCompras({
      extra: { [ruta("clasificar")]: { status: 200, cuerpo: { operacionId: OP, aplicadas: 8, rechazadas } } },
    });
    const { contexto, alOperacion, alAvisar, alLimpiarSeleccion, usuario } = montar({ filas });

    await usuario.click(screen.getByRole("button", { name: M.clasificarComo("DNG") }));

    const dialogo = await screen.findByRole("dialog", { name: M.informeMasivo });
    expect(f.de(ruta("clasificar"))).toHaveLength(1);
    const cuerpo = f.de(ruta("clasificar"))[0]!.body as { items: { compraId: string; versionBase: number }[]; destino: string };
    expect(cuerpo.destino).toBe("DNG");
    expect(cuerpo.items).toHaveLength(12);
    expect(cuerpo.items.map((x) => x.versionBase)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);

    expect(within(dialogo).getByText(M.aplicadas(8))).toBeTruthy();
    const tabla = within(dialogo).getByRole("table", { name: M.tablaRechazadas });
    const textos = within(tabla).getAllByRole("row").map((r) => r.textContent);
    expect(textos).toContain(`F001-100${M.rechazoMasiva.version_obsoleta}`);
    expect(textos).toContain(`F001-110${M.rechazoMasiva.fila_excluida}`);
    expect(textos).toContain(`F001-111${M.rechazoMasiva.no_masiva}`);

    // Se recargan las 8 aplicadas y las 2 obsoletas (nada más), y el resumen.
    const ids = contexto.recargarFilas.mock.calls[0]![0];
    expect([...ids].sort()).toEqual([...filas.filter((x) => x.id !== k!.id && x.id !== l!.id).map((x) => x.id)].sort());
    expect(contexto.recargarResumen).toHaveBeenCalledTimes(1);
    expect(alOperacion).toHaveBeenCalledTimes(1);
    expect(alAvisar).toHaveBeenCalled();
    // Hubo rechazadas: la selección se conserva.
    expect(alLimpiarSeleccion).not.toHaveBeenCalled();
  });

  it("409 periodo_generado: muestra el mensaje, no hay informe ni operación registrada", async () => {
    instalarFetchCompras({
      extra: { [ruta("clasificar")]: { status: 409, cuerpo: { codigo: "periodo_generado" } } },
    });
    const { contexto, alOperacion, usuario } = montar();

    await usuario.click(screen.getByRole("button", { name: M.clasificarComo("DG") }));

    // La pantalla anuncia el error (`alAvisar`); aquí solo se muestra, sin `role` (018, P-2).
    expect(await screen.findByText(M.errores.periodo_generado)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(contexto.recargarFilas).not.toHaveBeenCalled();
    expect(alOperacion).not.toHaveBeenCalled();
  });
});

describe("BarraMasiva · excluir, restaurar y R-RED", () => {
  it.each([
    ["vacío", ""],
    ["solo espacios", "   "],
  ])("058 CA-4 · excluir en lote con motivo %s: ninguna petición y lo pide", async (_caso, texto) => {
    const f = instalarFetchCompras();
    const { usuario } = montar();

    await usuario.click(screen.getByRole("button", { name: M.excluir }));
    if (texto !== "") await usuario.type(screen.getByLabelText(M.motivoExclusion), texto);
    await usuario.click(within(screen.getByRole("form")).getByRole("button", { name: M.excluir }));

    expect(await screen.findByText(TEXTOS_058.motivoObligatorio)).toBeTruthy();
    expect(screen.getByLabelText(M.motivoExclusion).getAttribute("aria-invalid")).toBe("true");
    expect(f.de(ruta("excluir"))).toHaveLength(0);
  });

  it("058 CA-4 · excluir en lote con 201 caracteres: ninguna petición", async () => {
    const f = instalarFetchCompras();
    const { usuario } = montar();

    await usuario.click(screen.getByRole("button", { name: M.excluir }));
    await usuario.click(screen.getByLabelText(M.motivoExclusion));
    await usuario.paste("x".repeat(201));
    await usuario.click(within(screen.getByRole("form")).getByRole("button", { name: M.excluir }));

    expect(await screen.findByText(M.motivoMaximo)).toBeTruthy();
    expect(f.de(ruta("excluir"))).toHaveLength(0);
  });

  it("excluir con motivo manda items y motivo en una petición; sin rechazadas limpia la selección", async () => {
    const f = instalarFetchCompras({
      extra: { [ruta("excluir")]: { status: 200, cuerpo: { operacionId: OP, aplicadas: 12, rechazadas: [] } } },
    });
    const { alLimpiarSeleccion, usuario } = montar();

    await usuario.click(screen.getByRole("button", { name: M.excluir }));
    await usuario.type(screen.getByLabelText(M.motivoExclusion), "Gasto personal");
    await usuario.click(within(screen.getByRole("form")).getByRole("button", { name: M.excluir }));

    await screen.findByRole("dialog", { name: M.informeMasivo });
    const cuerpo = f.de(ruta("excluir"))[0]!.body as { items: unknown[]; motivo: string };
    // Un solo motivo para las 12 (058a, CA-4).
    expect(cuerpo.items).toHaveLength(12);
    expect(cuerpo.motivo).toBe("Gasto personal");
    expect(alLimpiarSeleccion).toHaveBeenCalledTimes(1);
  });

  it("«Aceptar R-RED» solo se habilita si alguna seleccionada tiene R-RED y manda regla R-RED sin dato ni confirmar", async () => {
    const filas = docefilas();
    const conRed = filaDe({
      ...filas[0]!,
      hallazgos: [
        {
          regla: "R-RED",
          destino: "DG",
          explicacion: "Diferencia de redondeo de 0.01.",
          sugerencia: { tipo: "ajustar", valores: { igvDg: "18.00" } },
          requiereConfirmacion: false,
          dato: null,
          masiva: true,
        },
      ],
    });
    const f = instalarFetchCompras({
      extra: { [ruta("aceptar")]: { status: 200, cuerpo: { operacionId: OP, aplicadas: 1, rechazadas: [] } } },
    });
    const usuario = userEvent.setup();
    const sin = render(
      <BarraMasiva contexto={contextoDe()} filas={filas} seleccion={new Set([filas[0]!.id])} />,
    );
    expect((screen.getByRole("button", { name: M.aceptarRed }) as HTMLButtonElement).disabled).toBe(true);
    sin.unmount();

    render(<BarraMasiva contexto={contextoDe()} filas={[conRed]} seleccion={new Set([conRed.id])} />);
    await usuario.click(screen.getByRole("button", { name: M.aceptarRed }));
    await screen.findByRole("dialog", { name: M.informeMasivo });
    expect(f.de(ruta("aceptar"))[0]!.body).toEqual({
      items: [{ compraId: conRed.id, versionBase: conRed.version }],
      regla: "R-RED",
    });
  });
});

describe("BarraMasiva · permisos y solo lectura", () => {
  it("sin sire.clasificar no se pinta; en solo lectura los botones quedan deshabilitados con el motivo", () => {
    instalarFetchCompras();
    const filas = docefilas();
    const a = render(
      <BarraMasiva contexto={contextoDe({ permisos: { clasificar: false } })} filas={filas} seleccion={new Set([filas[0]!.id])} />,
    );
    expect(a.container.childElementCount).toBe(0);
    a.unmount();

    render(
      <BarraMasiva
        contexto={contextoDe({ soloLectura: M.soloLectura.generado })}
        filas={filas}
        seleccion={new Set([filas[0]!.id])}
      />,
    );
    const boton = screen.getByRole("button", { name: M.clasificarComo("DG") }) as HTMLButtonElement;
    expect(boton.disabled).toBe(true);
    expect(boton.title).toBe(M.soloLectura.generado);
  });
});

describe("BarraMasiva · formulario de motivo (058a, T12)", () => {
  it("«Cancelar» cierra el formulario con su error y no pide nada", async () => {
    const f = instalarFetchCompras({});
    const { usuario } = montar();

    await usuario.click(screen.getByRole("button", { name: M.excluir }));
    const formulario = screen.getByRole("form");
    await usuario.click(within(formulario).getByRole("button", { name: M.excluir }));
    expect(screen.getByRole("alert").textContent).toBe(M.motivoObligatorio);
    await usuario.click(within(formulario).getByRole("button", { name: M.cancelar }));

    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(f.de(ruta("excluir"))).toHaveLength(0);
  });

  it("con seleccionadas aún sin cargar, Enter en el motivo no excluye solo una parte", async () => {
    const f = instalarFetchCompras({});
    const filas = docefilas();
    const seleccion = new Set(filas.map((x) => x.id));
    const contexto = contextoDe();
    const usuario = userEvent.setup();
    const barra = (cargadas: typeof filas) => (
      <BarraMasiva contexto={contexto} filas={cargadas} seleccion={seleccion} />
    );
    const { rerender } = render(barra(filas));

    await usuario.click(screen.getByRole("button", { name: M.excluir }));
    rerender(barra(filas.slice(0, 5)));
    await usuario.type(screen.getByRole("textbox", { name: M.motivoExclusion }), "gasto ajeno al giro{Enter}");

    expect(screen.getByText(M.seleccionSinCargar)).toBeTruthy();
    expect(f.de(ruta("excluir"))).toHaveLength(0);
  });
});
