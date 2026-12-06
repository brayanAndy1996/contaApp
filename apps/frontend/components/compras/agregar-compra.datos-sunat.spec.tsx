import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MENSAJES_DATOS_SUNAT as D } from "../../lib/datos-sunat";
import { reiniciarSesion } from "../../lib/sesion";
import { BASE, MENSAJES_COMPRAS as M, accionDe, filaDe, instalarFetchCompras } from "../../pruebas/compras";
import { contextoDe } from "../../pruebas/contexto-compras";
import { AgregarCompra } from "./agregar-compra";

// Spec 043 · T6 (R-4): «Datos para SUNAT» en el alta manual de compras, según el tipo de comprobante.

const AGREGAR = `POST ${BASE}`;

beforeEach(() => reiniciarSesion());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function escribir(usuario: ReturnType<typeof userEvent.setup>, etiqueta: string, valor: string) {
  const campo = screen.getByLabelText(etiqueta);
  await usuario.clear(campo);
  await usuario.type(campo, valor);
}

async function montarYLlenar(tipo: string) {
  const alAgregar = vi.fn();
  render(
    <AgregarCompra contexto={contextoDe()} alAgregar={alAgregar} alCancelar={vi.fn()} alUbicarExistente={vi.fn()} />,
  );
  const usuario = userEvent.setup();
  await escribir(usuario, M.campos.tipo, tipo);
  await escribir(usuario, M.campos.serie, "e001");
  await escribir(usuario, M.campos.numero, "55");
  await escribir(usuario, M.campos.documento, "20100070970");
  await escribir(usuario, M.campos.razonSocial, "PROVEEDOR DE PRUEBA S.A.C.");
  await usuario.type(screen.getByLabelText(M.campos.fecha), "2026-10-20");
  await escribir(usuario, M.casilleros.noGravado, "100");
  return { usuario, alAgregar };
}

describe("AgregarCompra · Datos para SUNAT (043)", () => {
  it("tipo 14: aparece el vencimiento y viaja en datosOficiales", async () => {
    const f = instalarFetchCompras({ extra: { [AGREGAR]: { status: 201, cuerpo: accionDe(filaDe({ origen: "agregada", tipo: "14" })) } } });
    const { usuario, alAgregar } = await montarYLlenar("14");

    await usuario.type(screen.getByLabelText(D.campos.fechaVencimiento), "2026-10-25");
    await usuario.click(screen.getByRole("button", { name: M.agregar }));

    await vi.waitFor(() => expect(alAgregar).toHaveBeenCalled());
    expect(f.de(AGREGAR)[0]!.body).toMatchObject({ tipo: "14", datosOficiales: { fechaVencimiento: "2026-10-25" } });
  });

  it("tipo 01 no muestra la sección ni envía datosOficiales; el CAR no se pide en el alta", async () => {
    const f = instalarFetchCompras({ extra: { [AGREGAR]: { status: 201, cuerpo: accionDe(filaDe({ origen: "agregada" })) } } });
    const { usuario, alAgregar } = await montarYLlenar("01");

    expect(screen.queryByRole("group", { name: D.titulo })).toBeNull();
    expect(screen.queryByLabelText(D.campos.car)).toBeNull();
    await usuario.click(screen.getByRole("button", { name: M.agregar }));

    await vi.waitFor(() => expect(alAgregar).toHaveBeenCalled());
    expect(f.de(AGREGAR)[0]!.body).not.toHaveProperty("datosOficiales");
  });

  it("error: una NC con el documento modificado a medias no se envía", async () => {
    const f = instalarFetchCompras();
    const { usuario } = await montarYLlenar("07");

    await usuario.type(screen.getByLabelText(D.campos.modSerie), "F001");
    await usuario.click(screen.getByRole("button", { name: M.agregar }));

    expect((await screen.findByRole("alert")).textContent).toBe(D.modificadoIncompleto);
    expect(f.de(AGREGAR)).toHaveLength(0);
  });
});
