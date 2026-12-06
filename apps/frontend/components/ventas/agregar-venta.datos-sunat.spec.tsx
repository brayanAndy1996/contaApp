import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VentaAgregarInput } from "@contapp/shared";
import { MENSAJES_DATOS_SUNAT as D } from "../../lib/datos-sunat";
import { reiniciarSesion } from "../../lib/sesion";
import { CLIENTE_ID, PERIODO, RUTA_AGREGAR, VENTA_CREADA, instalarFetchCruce } from "../../pruebas/cruce-ventas";
import { MENSAJES_VENTAS as M } from "../../pruebas/ventas";
import { AgregarVenta } from "./agregar-venta";

// Spec 043 · T6 (R-4, C-3): «Datos para SUNAT» en el alta manual de ventas. Nombre del cliente marcado como obligatorio en facturas y en boletas 03/12 de S/ 700.00 o más (aviso, sin bloquear).

const BASE: VentaAgregarInput = {
  tipo: "01",
  serie: "F001",
  numero: "30",
  fechaEmision: "2026-10-12",
  moneda: "PEN",
  tipoDocContraparte: "6",
  docContraparte: "20100070970",
  baseGravada: "100.00",
  igv: "18.00",
  exonerada: "0.00",
  inafecta: "0.00",
  isc: "0.00",
  icbper: "0.00",
  otros: "0.00",
  total: "118.00",
};

beforeEach(() => reiniciarSesion());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function montar(prellenado: VentaAgregarInput) {
  const f = instalarFetchCruce({ extra: { [RUTA_AGREGAR]: { status: 201, cuerpo: VENTA_CREADA } } });
  const alAgregar = vi.fn();
  render(<AgregarVenta clienteId={CLIENTE_ID} periodo={PERIODO} salto={null} prellenado={prellenado} alAgregar={alAgregar} alCancelar={vi.fn()} />);
  return { f, alAgregar, usuario: userEvent.setup() };
}
const form = () => screen.getByRole("form", { name: M.formularioAgregar });

describe("AgregarVenta · Datos para SUNAT (043)", () => {
  it("factura: envía el nombre del cliente en datosOficiales", async () => {
    const { f, alAgregar, usuario } = montar(BASE);

    await usuario.type(within(form()).getByLabelText(new RegExp(D.campos.nombreContraparte)), "CLIENTE DE PRUEBA S.A.C.");
    await usuario.click(within(form()).getByRole("button", { name: M.agregar }));

    await vi.waitFor(() => expect(alAgregar).toHaveBeenCalled());
    expect(f.de(RUTA_AGREGAR)[0]!.body).toMatchObject({ datosOficiales: { nombreContraparte: "CLIENTE DE PRUEBA S.A.C." } });
  });

  it.each([["con «|»", "A|B"], ["con «/»", "A/B"], ["solo con espacios", "   "]])(
    "nombre %s: el error sale junto al campo y no se envía (misma regla que la edición)",
    async (_caso, nombre) => {
      const { f, alAgregar, usuario } = montar(BASE);
      const campo = within(form()).getByLabelText(new RegExp(D.campos.nombreContraparte));
      await usuario.type(campo, nombre);
      await usuario.click(within(form()).getByRole("button", { name: M.agregar }));
      expect((await screen.findByRole("alert")).textContent).toBe(D.nombreClienteInvalido);
      expect(campo.getAttribute("aria-invalid")).toBe("true");
      expect(f.de(RUTA_AGREGAR)).toHaveLength(0);
      expect(alAgregar).not.toHaveBeenCalled();
    },
  );

  it("factura sin nombre: lo marca como falta pero no bloquea el alta (el previo del archivo lo exige)", async () => {
    const { f, alAgregar, usuario } = montar(BASE);
    expect(within(form()).getByText(D.nombreClienteFaltante)).toBeTruthy();
    await usuario.click(within(form()).getByRole("button", { name: M.agregar }));
    await vi.waitFor(() => expect(alAgregar).toHaveBeenCalled());
    expect(f.de(RUTA_AGREGAR)[0]!.body).not.toHaveProperty("datosOficiales");
  });

  it("boleta de S/ 699.99 no marca el nombre como faltante; de S/ 700.00 sí", () => {
    montar({ ...BASE, tipo: "03", serie: "B001", total: "699.99" });
    expect(within(form()).queryByText(D.nombreClienteFaltante)).toBeNull();
    cleanup();
    montar({ ...BASE, tipo: "03", serie: "B001", total: "700.00" });
    expect(within(form()).getByText(D.nombreClienteFaltante)).toBeTruthy();
  });

  it("tipo 14 pide el vencimiento; una NC 07 pide el documento modificado sin código de aduana", async () => {
    const { f, alAgregar, usuario } = montar({ ...BASE, tipo: "07", serie: "FC01", total: "-118.00", baseGravada: "-100.00", igv: "-18.00" });
    expect(within(form()).queryByLabelText(D.campos.modDam)).toBeNull();
    await usuario.type(within(form()).getByLabelText(D.campos.modFecha), "2026-10-01");
    await usuario.type(within(form()).getByLabelText(D.campos.modTipo), "01");
    await usuario.type(within(form()).getByLabelText(D.campos.modSerie), "F001");
    await usuario.type(within(form()).getByLabelText(D.campos.modNumero), "30");
    await usuario.click(within(form()).getByRole("button", { name: M.agregar }));
    await vi.waitFor(() => expect(alAgregar).toHaveBeenCalled());
    expect(f.de(RUTA_AGREGAR)[0]!.body).toMatchObject({
      datosOficiales: { modificado: { fecha: "2026-10-01", tipo: "01", serie: "F001", numero: "30" } },
    });
  });
});
