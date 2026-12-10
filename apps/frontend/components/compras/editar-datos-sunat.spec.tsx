import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MENSAJES_DATOS_SUNAT as D } from "../../lib/datos-sunat";
import { reiniciarSesion } from "../../lib/sesion";
import { BASE, accionDe, filaDe, instalarFetchCompras, uuidDe } from "../../pruebas/compras";
import { contextoDe } from "../../pruebas/contexto-compras";
import { EditarDatosSunat } from "./editar-datos-sunat";

// Spec 043 · T6 (R-4, C-2 a C-4): «Datos para SUNAT» en la edición de una compra. Mezcla por dato: `null` borra, nunca `{}`.

const ID = uuidDe(43, 1);
const RUTA = `POST ${BASE}/${ID}/editar`;

beforeEach(() => reiniciarSesion());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function montar(fila = filaDe({ id: ID, tipo: "14", serie: "E001", numero: "77" })) {
  const contexto = contextoDe();
  const alTerminar = vi.fn();
  const alAvisar = vi.fn();
  render(<EditarDatosSunat contexto={contexto} fila={fila} alTerminar={alTerminar} alCancelar={vi.fn()} alAvisar={alAvisar} />);
  return { contexto, alTerminar, alAvisar, usuario: userEvent.setup() };
}

describe("EditarDatosSunat · caso feliz", () => {
  it("tipo 14: envía solo el vencimiento escrito con la versión base, recarga y cierra", async () => {
    const f = instalarFetchCompras({ extra: { [RUTA]: { status: 200, cuerpo: accionDe(filaDe({ id: ID, tipo: "14", version: 2 })) } } });
    const { contexto, alTerminar, alAvisar, usuario } = montar();

    await usuario.type(screen.getByLabelText(D.campos.fechaVencimiento), "2026-11-05");
    await usuario.click(screen.getByRole("button", { name: D.guardar }));

    await vi.waitFor(() => expect(alTerminar).toHaveBeenCalledTimes(1));
    expect(f.de(RUTA)[0]!.body).toEqual({ versionBase: 1, cambios: { datosOficiales: { fechaVencimiento: "2026-11-05" } } });
    expect(contexto.recargarFila).toHaveBeenCalledWith(ID);
    expect(alAvisar).toHaveBeenCalledWith(D.guardados, "ok");
  });

  it("vaciar un dato que existía envía null (no {}); el CAR se muestra y no se edita", async () => {
    const fila = filaDe({
      id: ID,
      tipo: "14",
      datosOficiales: { car: "ABC123", fechaVencimiento: "2026-11-05" },
    });
    const f = instalarFetchCompras({ extra: { [RUTA]: { status: 200, cuerpo: accionDe(fila) } } });
    const { alTerminar, usuario } = montar(fila);

    expect(screen.getByText("ABC123").tagName).toBe("OUTPUT");
    expect(screen.queryByRole("textbox", { name: D.campos.car })).toBeNull();
    await usuario.clear(screen.getByLabelText(D.campos.fechaVencimiento));
    await usuario.click(screen.getByRole("button", { name: D.guardar }));

    await vi.waitFor(() => expect(alTerminar).toHaveBeenCalled());
    expect(f.de(RUTA)[0]!.body).toEqual({ versionBase: 1, cambios: { datosOficiales: { fechaVencimiento: null } } });
  });

  it("nota de crédito 07 sobre una DAM: pide el código de aduana y envía el documento modificado completo", async () => {
    const fila = filaDe({ id: ID, tipo: "07" });
    const f = instalarFetchCompras({ extra: { [RUTA]: { status: 200, cuerpo: accionDe(fila) } } });
    const { alTerminar, usuario } = montar(fila);

    expect(screen.queryByLabelText(D.campos.modDam)).toBeNull();
    await usuario.type(screen.getByLabelText(D.campos.modFecha), "2026-09-01");
    await usuario.type(screen.getByLabelText(D.campos.modTipo), "50");
    await usuario.type(screen.getByLabelText(D.campos.modSerie), "118");
    await usuario.type(screen.getByLabelText(D.campos.modNumero), "123456");
    await usuario.type(screen.getByLabelText(D.campos.modDam), "235");
    await usuario.click(screen.getByRole("button", { name: D.guardar }));

    await vi.waitFor(() => expect(alTerminar).toHaveBeenCalled());
    expect(f.de(RUTA)[0]!.body).toEqual({
      versionBase: 1,
      cambios: { datosOficiales: { modificado: { fecha: "2026-09-01", tipo: "50", serie: "118", numero: "123456", dam: "235" } } },
    });
  });

  it("tipo DAM 52: muestra año de la DAM y vencimiento", () => {
    montar(filaDe({ id: ID, tipo: "52" }));
    expect(screen.getByLabelText(D.campos.damAnio)).toBeTruthy();
    expect(screen.getByLabelText(D.campos.fechaVencimiento)).toBeTruthy();
    expect(screen.queryByLabelText(D.campos.nombreContraparte)).toBeNull();
  });
});

describe("EditarDatosSunat · errores", () => {
  it("sin cambios no envía nada y lo dice", async () => {
    const f = instalarFetchCompras();
    const { usuario } = montar();
    await usuario.click(screen.getByRole("button", { name: D.guardar }));
    expect((await screen.findByRole("alert")).textContent).toBe(D.sinCambios);
    expect(f.de(RUTA)).toHaveLength(0);
  });

  it("documento modificado a medias no se envía y lo explica", async () => {
    const f = instalarFetchCompras();
    const { usuario } = montar(filaDe({ id: ID, tipo: "08" }));
    await usuario.type(screen.getByLabelText(D.campos.modSerie), "F001");
    await usuario.click(screen.getByRole("button", { name: D.guardar }));
    expect((await screen.findByRole("alert")).textContent).toBe(D.modificadoIncompleto);
    expect(f.de(RUTA)).toHaveLength(0);
  });

  it("año de la DAM inválido (1980) no se envía", async () => {
    const f = instalarFetchCompras();
    const { usuario } = montar(filaDe({ id: ID, tipo: "50" }));
    await usuario.type(screen.getByLabelText(D.campos.damAnio), "1980");
    await usuario.click(screen.getByRole("button", { name: D.guardar }));
    expect((await screen.findByRole("alert")).textContent).toContain(D.campos.damAnio);
    expect(f.de(RUTA)).toHaveLength(0);
  });

  it("el servidor rechaza (409 periodo_generado): muestra el mensaje y no cierra", async () => {
    instalarFetchCompras({ extra: { [RUTA]: { status: 409, cuerpo: { codigo: "periodo_generado" } } } });
    const { alTerminar, alAvisar, usuario } = montar();
    await usuario.type(screen.getByLabelText(D.campos.fechaVencimiento), "2026-11-05");
    await usuario.click(screen.getByRole("button", { name: D.guardar }));
    expect((await screen.findByText(/generado/i)).textContent).toMatch(/generado/i);
    expect(alAvisar).toHaveBeenCalledWith(expect.stringMatching(/generado/i), "error");
    expect(alTerminar).not.toHaveBeenCalled();
  });
});
