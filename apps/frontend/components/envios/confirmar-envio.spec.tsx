import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reiniciarSesion } from "../../lib/sesion";
import {
  BASE,
  BASE_VENTAS,
  CLIENTE_ID,
  CONFIRMACION_ID,
  ENVIO_ID,
  JOB_ID,
  MENSAJES_ENVIO as M,
  PERIODO,
  RUC,
  SHA_ZIP,
  instalarFetchEnvios,
  preparacionDe,
} from "../../pruebas/envios";
import { ConfirmarEnvio } from "./confirmar-envio";

// Modal de doble confirmación (spec 032, T6; R-5, CA-1, CA-2, CA-9). Segunda mitad de R-5: `confirmar` exige el
// `confirmacionId`, el SHA-256 completo del ZIP y el periodo AAAAMM que la persona ESCRIBE. El servidor vuelve a
// decidir (409/422); aquí solo se prueba lo que la pantalla muestra, envía y avisa.
// Contrato: <ConfirmarEnvio clienteId periodo libro operacion confirmacion sha256Zip alConfirmado alCancelar />
//  - `confirmacion` = respuesta de `preparar` (prepararEnvioRespuestaSchema); `sha256Zip` = el de la versión (64 hex).
//  - `alConfirmado({envioId, jobId})` se llama con el 202; `alCancelar()` con «Cancelar», Escape o la X.

const RUTA = `POST ${BASE}/confirmar`;
const CUERPO = { confirmacionId: CONFIRMACION_ID, sha256Zip: SHA_ZIP, periodoEscrito: PERIODO };

function montar(
  o: {
    libro?: "compras" | "ventas";
    operacion?: "reemplazar" | "aceptar" | "preliminar";
    confirmacion?: ReturnType<typeof preparacionDe>;
  } = {},
) {
  const alConfirmado = vi.fn();
  const alCancelar = vi.fn();
  render(
    <ConfirmarEnvio
      clienteId={CLIENTE_ID}
      periodo={PERIODO}
      libro={o.libro ?? "compras"}
      operacion={o.operacion ?? "reemplazar"}
      confirmacion={o.confirmacion ?? preparacionDe()}
      sha256Zip={SHA_ZIP}
      alConfirmado={alConfirmado}
      alCancelar={alCancelar}
    />,
  );
  return { alConfirmado, alCancelar };
}

const dialogo = () => screen.getByRole("dialog", { name: M.tituloConfirmar });
const botonConfirmar = () => within(dialogo()).getByRole("button", { name: M.confirmar }) as HTMLButtonElement;
const campoPeriodo = () => within(dialogo()).getByLabelText(M.etiquetaPeriodo) as HTMLInputElement;

describe("ConfirmarEnvio (spec 032 T6)", () => {
  beforeEach(() => reiniciarSesion());
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("muestra el resumen de R-5: RUC, razón social, periodo, libro, versión, archivo, filas, cambios, IGV y SHA-256 abreviado", () => {
    instalarFetchEnvios();
    montar();
    const d = dialogo();
    const dd = (etiqueta: string): string | null => {
      const dt = within(d).getByText(etiqueta, { selector: "dt" });
      return dt.nextElementSibling?.textContent ?? null;
    };
    expect(dd(M.resumen.ruc)).toBe(RUC);
    expect(dd(M.resumen.razonSocial)).toBe("Estudio Sintético SAC");
    expect(dd(M.resumen.periodo)).toBe(PERIODO);
    expect(dd(M.resumen.libro)).toBe(M.libros.compras);
    expect(dd(M.resumen.version)).toBe("2");
    expect(dd(M.resumen.archivo)).toBe("LE20700000002202610080400021112.zip");
    expect(dd(M.resumen.filas)).toBe("14");
    expect(dd(M.resumen.modificadas)).toBe("2");
    expect(dd(M.resumen.excluidas)).toBe("1");
    expect(dd(M.resumen.agregadas)).toBe("0");
    expect(dd(M.resumen.impactoIgv)).toContain("-12.30");
    // El SHA-256 se muestra abreviado: el completo nunca sale en pantalla.
    expect(dd(M.resumen.sha256)).toBe("dddddddddddd");
    expect(d.textContent).not.toContain(SHA_ZIP);
    expect(within(d).getByText(M.advertencia)).toBeTruthy();
  });

  it("ventas: el libro se muestra como Ventas", () => {
    instalarFetchEnvios();
    montar({ libro: "ventas", confirmacion: preparacionDe({ resumen: { ...preparacionDe().resumen, libro: "ventas" } }) });
    expect(within(dialogo()).getByText(M.libros.ventas, { selector: "dd" })).toBeTruthy();
  });

  it("aceptar y preliminar tienen su propio título (CA-9)", () => {
    instalarFetchEnvios();
    montar({ operacion: "aceptar" });
    expect(screen.getByRole("dialog", { name: M.tituloConfirmarAceptar })).toBeTruthy();
    cleanup();
    montar({ operacion: "preliminar" });
    expect(screen.getByRole("dialog", { name: M.tituloConfirmarPreliminar })).toBeTruthy();
  });

  it("exige escribir el periodo: el botón «Confirmar envío» solo se habilita con el AAAAMM exacto (R-5)", async () => {
    const f = instalarFetchEnvios();
    montar();
    const user = userEvent.setup();
    expect(botonConfirmar().disabled).toBe(true);

    for (const mal of ["2026", "202611", "2026-10", "10/2026", "oct 2026", "2026101"]) {
      await user.clear(campoPeriodo());
      await user.type(campoPeriodo(), mal);
      expect(botonConfirmar().disabled, mal).toBe(true);
    }
    await user.clear(campoPeriodo());
    await user.type(campoPeriodo(), PERIODO);
    expect(botonConfirmar().disabled).toBe(false);
    // Sin pulsar nada no se llamó al servidor.
    expect(f.de(RUTA)).toHaveLength(0);
  });

  it("no deja confirmar pulsando Enter con el periodo sin escribir", async () => {
    const f = instalarFetchEnvios();
    montar();
    const user = userEvent.setup();
    await user.click(campoPeriodo());
    await user.keyboard("{Enter}");
    expect(f.de(RUTA)).toHaveLength(0);
  });

  it("feliz: envía {confirmacionId, sha256Zip completo, periodoEscrito} y avisa con {envioId, jobId} (CA-1)", async () => {
    const f = instalarFetchEnvios({ [RUTA]: { status: 202, cuerpo: { envioId: ENVIO_ID, jobId: JOB_ID } } });
    const { alConfirmado } = montar();
    const user = userEvent.setup();
    await user.type(campoPeriodo(), PERIODO);
    await user.click(botonConfirmar());

    await vi.waitFor(() => expect(alConfirmado).toHaveBeenCalledWith({ envioId: ENVIO_ID, jobId: JOB_ID }));
    expect(f.de(RUTA)).toHaveLength(1);
    expect(f.de(RUTA)[0]!.body).toEqual(CUERPO);
    expect(f.de(RUTA)[0]!.headers["x-csrf-token"]).toBeTruthy();
  });

  it("ventas: confirma contra la ruta de ventas", async () => {
    const ruta = `POST ${BASE_VENTAS}/confirmar`;
    const f = instalarFetchEnvios({ [ruta]: { status: 202, cuerpo: { envioId: ENVIO_ID, jobId: JOB_ID } } });
    const { alConfirmado } = montar({ libro: "ventas" });
    const user = userEvent.setup();
    await user.type(campoPeriodo(), PERIODO);
    await user.click(botonConfirmar());
    await vi.waitFor(() => expect(alConfirmado).toHaveBeenCalledTimes(1));
    expect(f.de(ruta)).toHaveLength(1);
  });

  it("doble clic: una sola petición (CA-8)", async () => {
    const f = instalarFetchEnvios({ [RUTA]: { status: 202, cuerpo: { envioId: ENVIO_ID, jobId: JOB_ID } } });
    const { alConfirmado } = montar();
    const user = userEvent.setup();
    await user.type(campoPeriodo(), PERIODO);
    await user.dblClick(botonConfirmar());

    await vi.waitFor(() => expect(alConfirmado).toHaveBeenCalledTimes(1));
    expect(f.de(RUTA)).toHaveLength(1);
  });

  it.each(Object.keys(M.errores))("409/422 %s: muestra su aviso, no avisa éxito y el modal sigue abierto con lo escrito", async (codigo) => {
    instalarFetchEnvios({ [RUTA]: { status: codigo === "periodo_escrito_distinto" ? 422 : 409, cuerpo: { codigo } } });
    const { alConfirmado } = montar();
    const user = userEvent.setup();
    await user.type(campoPeriodo(), PERIODO);
    await user.click(botonConfirmar());

    expect((await within(dialogo()).findByRole("alert")).textContent).toBe(M.errores[codigo]);
    expect(alConfirmado).not.toHaveBeenCalled();
    expect(campoPeriodo().value).toBe(PERIODO);
  });

  it.each([
    [403, M.sinPermiso],
    [404, M.noEncontrado],
    [500, M.errorGeneral],
  ])("%i: aviso genérico sin revelar el cuerpo del servidor", async (status, texto) => {
    instalarFetchEnvios({ [RUTA]: { status, cuerpo: { codigo: "otro", detalle: "stack canario-secreto" } } });
    montar();
    const user = userEvent.setup();
    await user.type(campoPeriodo(), PERIODO);
    await user.click(botonConfirmar());

    const aviso = await within(dialogo()).findByRole("alert");
    expect(aviso.textContent).toBe(texto);
    expect(document.body.textContent).not.toContain("canario-secreto");
  });

  it("202 con cuerpo inválido (sin jobId): error general y no avisa éxito", async () => {
    instalarFetchEnvios({ [RUTA]: { status: 202, cuerpo: { envioId: ENVIO_ID } } });
    const { alConfirmado } = montar();
    const user = userEvent.setup();
    await user.type(campoPeriodo(), PERIODO);
    await user.click(botonConfirmar());

    expect((await within(dialogo()).findByRole("alert")).textContent).toBe(M.errorGeneral);
    expect(alConfirmado).not.toHaveBeenCalled();
  });

  it("tras un error se puede corregir y reintentar sin cerrar el modal", async () => {
    const f = instalarFetchEnvios({
      [RUTA]: (_l, vez) =>
        vez === 1
          ? { status: 409, cuerpo: { codigo: "confirmacion_usada" } }
          : { status: 202, cuerpo: { envioId: ENVIO_ID, jobId: JOB_ID } },
    });
    const { alConfirmado } = montar();
    const user = userEvent.setup();
    await user.type(campoPeriodo(), PERIODO);
    await user.click(botonConfirmar());
    await within(dialogo()).findByRole("alert");
    await user.click(botonConfirmar());

    await vi.waitFor(() => expect(alConfirmado).toHaveBeenCalledTimes(1));
    expect(f.de(RUTA)).toHaveLength(2);
  });

  it("«Cancelar» y Escape cierran sin llamar al servidor", async () => {
    const f = instalarFetchEnvios();
    const { alCancelar } = montar();
    const user = userEvent.setup();
    await user.type(campoPeriodo(), PERIODO);
    await user.click(within(dialogo()).getByRole("button", { name: M.cancelar }));
    expect(alCancelar).toHaveBeenCalledTimes(1);

    await user.keyboard("{Escape}");
    expect(alCancelar.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(f.de(RUTA)).toHaveLength(0);
  });

  it("texto hostil en la razón social o el archivo se muestra como texto, no como HTML", () => {
    instalarFetchEnvios();
    const base = preparacionDe();
    montar({
      confirmacion: preparacionDe({
        resumen: { ...base.resumen, razonSocial: `<img src=x onerror=alert(1)>`, nombreArchivo: `<b>x</b>.zip` },
      }),
    });
    const d = dialogo();
    expect(d.querySelector("img")).toBeNull();
    expect(d.querySelector("b")).toBeNull();
    expect(within(d).getByText("<img src=x onerror=alert(1)>")).toBeTruthy();
  });
});
