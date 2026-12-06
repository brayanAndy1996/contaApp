import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { VentaDto } from "@contapp/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MENSAJES } from "../../lib/acceso";
import { MENSAJES_DATOS_SUNAT as D } from "../../lib/datos-sunat";
import { reiniciarSesion } from "../../lib/sesion";
import { BASE, ventaDe, uuidDe } from "../../pruebas/ventas";
import { rutaSesion } from "../../pruebas/acceso";
import { instalarFetchFalso, type Manejador } from "../../pruebas/soporte";
import { EditarDatosSunatVenta } from "./editar-datos-sunat-venta";

// Spec 043 · T8b (R-8): «Editar datos para SUNAT» en una venta. Mezcla por dato: `null` borra, nunca `{}`. Se espera al servidor
// y la fila se refresca con la `VentaDto` de la respuesta.

const ID = uuidDe(43, 8);
const RUTA = `POST ${BASE}/${ID}/datos-sunat`;
const CLIENTE_ID = "c-1";
const PERIODO = "202610";

beforeEach(() => reiniciarSesion());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ventaConDatos = (parcial: Partial<VentaDto> = {}): VentaDto =>
  ({ ...ventaDe({ id: ID, tipo: "14", serie: "E001", numero: "77" }), exclusion: null, ...parcial }) as VentaDto;

function montar(venta: VentaDto, respuesta: Manejador) {
  const f = instalarFetchFalso({ ...rutaSesion(), [RUTA]: respuesta });
  const alTerminar = vi.fn();
  const alFallar = vi.fn();
  render(
    <EditarDatosSunatVenta
      clienteId={CLIENTE_ID}
      periodo={PERIODO}
      venta={venta}
      alTerminar={alTerminar}
      alCancelar={vi.fn()}
      alFallar={alFallar}
    />,
  );
  return { f, alTerminar, alFallar, usuario: userEvent.setup() };
}

describe("EditarDatosSunatVenta · caso feliz", () => {
  it("tipo 14: envía vencimiento y nombre como { datosOficiales } y entrega la venta de la respuesta", async () => {
    const venta = ventaConDatos();
    const actualizada = ventaConDatos({
      datosOficiales: { fechaVencimiento: "2026-11-05", nombreContraparte: "CLIENTE DE PRUEBA S.A.C." },
    });
    const { f, alTerminar, usuario } = montar(venta, { status: 200, cuerpo: actualizada });

    await usuario.type(screen.getByLabelText(D.campos.fechaVencimiento), "2026-11-05");
    await usuario.type(screen.getByLabelText(new RegExp(D.campos.nombreContraparte)), "CLIENTE DE PRUEBA S.A.C.");
    await usuario.click(screen.getByRole("button", { name: D.guardar }));

    await vi.waitFor(() => expect(alTerminar).toHaveBeenCalledTimes(1));
    expect(f.de(RUTA)[0]!.body).toEqual({
      datosOficiales: { fechaVencimiento: "2026-11-05", nombreContraparte: "CLIENTE DE PRUEBA S.A.C." },
    });
    expect(alTerminar).toHaveBeenCalledWith(actualizada);
  });

  it("vaciar un dato que existía envía null (no {}) y lo que no cambió no viaja", async () => {
    const venta = ventaConDatos({
      datosOficiales: { fechaVencimiento: "2026-11-05", nombreContraparte: "CLIENTE DE PRUEBA S.A.C." },
    });
    const { f, alTerminar, usuario } = montar(venta, { status: 200, cuerpo: ventaConDatos() });

    await usuario.clear(screen.getByLabelText(D.campos.fechaVencimiento));
    await usuario.click(screen.getByRole("button", { name: D.guardar }));

    await vi.waitFor(() => expect(alTerminar).toHaveBeenCalled());
    expect(f.de(RUTA)[0]!.body).toEqual({ datosOficiales: { fechaVencimiento: null } });
  });

  it("nota de crédito 07: pide el documento modificado completo, sin código de aduana, y no pide vencimiento", async () => {
    const venta = ventaConDatos({ tipo: "07", serie: "FC01", numero: "1" });
    const { f, alTerminar, usuario } = montar(venta, { status: 200, cuerpo: venta });

    expect(screen.queryByLabelText(D.campos.fechaVencimiento)).toBeNull();
    await usuario.type(screen.getByLabelText(D.campos.modFecha), "2026-09-01");
    await usuario.type(screen.getByLabelText(D.campos.modTipo), "01");
    await usuario.type(screen.getByLabelText(D.campos.modSerie), "f001");
    await usuario.type(screen.getByLabelText(D.campos.modNumero), "123");
    expect(screen.queryByLabelText(D.campos.modDam)).toBeNull();
    await usuario.click(screen.getByRole("button", { name: D.guardar }));

    await vi.waitFor(() => expect(alTerminar).toHaveBeenCalled());
    expect(f.de(RUTA)[0]!.body).toEqual({
      datosOficiales: { modificado: { fecha: "2026-09-01", tipo: "01", serie: "F001", numero: "123" } },
    });
  });
});

describe("EditarDatosSunatVenta · errores", () => {
  it("sin cambios no envía nada y lo dice", async () => {
    const { f, usuario } = montar(ventaConDatos(), { status: 200, cuerpo: ventaConDatos() });
    await usuario.click(screen.getByRole("button", { name: D.guardar }));
    expect((await screen.findByRole("alert")).textContent).toBe(D.sinCambios);
    expect(f.de(RUTA)).toHaveLength(0);
  });

  it.each([
    ["con «|»", "CLIENTE|X"],
    ["con «/»", "CLIENTE/X"],
    ["con «\\»", "CLIENTE\\X"],
    ["solo con espacios", "   "],
  ])("nombre %s no se envía: el error sale junto al campo (esquema de shared)", async (_caso, nombre) => {
    const { f, usuario } = montar(ventaConDatos({ tipo: "01" }), { status: 200, cuerpo: ventaConDatos() });
    const campo = screen.getByLabelText(new RegExp(D.campos.nombreContraparte));
    await usuario.type(campo, nombre);
    await usuario.click(screen.getByRole("button", { name: D.guardar }));
    expect((await screen.findByRole("alert")).textContent).toBe(D.nombreClienteInvalido);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(campo.getAttribute("aria-invalid")).toBe("true");
    expect(f.de(RUTA)).toHaveLength(0);
    // Al corregirlo, el error se va.
    await usuario.clear(campo);
    await usuario.type(campo, "CLIENTE SAC");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(campo.getAttribute("aria-invalid")).toBe("false");
  });

  it("el nombre se recorta igual que en el servidor", async () => {
    const venta = ventaConDatos({ tipo: "01" });
    const { f, alTerminar, usuario } = montar(venta, { status: 200, cuerpo: venta });
    await usuario.type(screen.getByLabelText(new RegExp(D.campos.nombreContraparte)), "  CLIENTE SAC  ");
    await usuario.click(screen.getByRole("button", { name: D.guardar }));
    await vi.waitFor(() => expect(alTerminar).toHaveBeenCalled());
    expect(f.de(RUTA)[0]!.body).toEqual({ datosOficiales: { nombreContraparte: "CLIENTE SAC" } });
  });

  it("un nombre igual al guardado (con espacios de más) no cuenta como cambio", async () => {
    const { f, usuario } = montar(ventaConDatos({ tipo: "01", datosOficiales: { nombreContraparte: "CLIENTE SAC" } }), {
      status: 200,
      cuerpo: ventaConDatos(),
    });
    await usuario.type(screen.getByLabelText(new RegExp(D.campos.nombreContraparte)), "  ");
    await usuario.click(screen.getByRole("button", { name: D.guardar }));
    expect((await screen.findByRole("alert")).textContent).toBe(D.sinCambios);
    expect(f.de(RUTA)).toHaveLength(0);
  });

  it("documento modificado a medias no se envía y lo explica", async () => {
    const { f, usuario } = montar(ventaConDatos({ tipo: "08" }), { status: 200, cuerpo: ventaConDatos() });
    await usuario.type(screen.getByLabelText(D.campos.modSerie), "F001");
    await usuario.click(screen.getByRole("button", { name: D.guardar }));
    expect((await screen.findByRole("alert")).textContent).toBe(D.modificadoIncompleto);
    expect(f.de(RUTA)).toHaveLength(0);
  });

  it.each([
    [400, {}, "Revisa los datos: la solicitud no es válida.", false],
    [403, {}, MENSAJES.sinPermiso, true],
    [403, { codigo: "periodo_revisado" }, "El periodo está revisado: solo quien puede aprobar y generar lo modifica.", true],
    [404, {}, MENSAJES.noEncontrado, true],
    [409, { codigo: "periodo_generado" }, "El periodo ya está generado: reábrelo para modificarlo.", true],
  ])("el servidor responde %i: muestra el mensaje, no cierra y %s avisa a la pantalla", async (status, cuerpo, texto, avisa) => {
    const { alTerminar, alFallar, usuario } = montar(ventaConDatos(), { status, cuerpo });
    await usuario.type(screen.getByLabelText(D.campos.fechaVencimiento), "2026-11-05");
    await usuario.click(screen.getByRole("button", { name: D.guardar }));

    expect((await screen.findByRole("alert")).textContent).toBe(texto);
    expect(alTerminar).not.toHaveBeenCalled();
    expect(alFallar).toHaveBeenCalledTimes(avisa ? 1 : 0);
    expect((screen.getByRole("button", { name: D.guardar }) as HTMLButtonElement).disabled).toBe(false);
  });
});
