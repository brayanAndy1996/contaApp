import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VentaAgregarInput } from "@contapp/shared";
import { MENSAJES_VENTAS as ML } from "../../lib/ventas";
import { reiniciarSesion } from "../../lib/sesion";
import {
  CLIENTE_ID,
  PERIODO,
  RUTA_AGREGAR,
  VENTA_CREADA,
  instalarFetchCruce,
} from "../../pruebas/cruce-ventas";
import { BASE, MENSAJES_VENTAS as M, montosVentaDe } from "../../pruebas/ventas";
import { AgregarVenta } from "./agregar-venta";

// Spec 035 · T6 (rojo; CA-1, CA-2, CA-5, CA-6, D-7). `AgregarVenta` (013, D9) gana la prop opcional `prellenado`.
// Contrato (T12), `components/ventas/agregar-venta.tsx`:
//   - `prellenado?: VentaAgregarInput` (cadenas, la forma del POST de 013). Si viene, MANDA sobre `salto`: los 16 campos parten de él.
//     Los opcionales ausentes (`tipoCambio`, `tipoDocContraparte`) quedan vacíos; moneda USD muestra «Tipo de cambio».
//   - Sin `prellenado` el formulario se comporta como hasta ahora (lo cubren las pruebas de 013, que no se tocan).
//   - Sigue enviando a POST …/ventas con las cadenas tal cual (sin pasar por `number`) y muestra 400, 409 y 403 como ya lo hacía.

const BASE_PEN: VentaAgregarInput = {
  tipo: "03",
  serie: "B001",
  numero: "291",
  fechaEmision: "2026-10-12",
  moneda: "PEN",
  tipoDocContraparte: "1",
  docContraparte: "12345678",
  baseGravada: "100.00",
  igv: "18.00",
  exonerada: "0.00",
  inafecta: "0.00",
  isc: "0.00",
  icbper: "0.00",
  otros: "0.00",
  total: "118.00",
};
const NOTA_CREDITO: VentaAgregarInput = {
  ...BASE_PEN,
  tipo: "07",
  serie: "FC01",
  numero: "7",
  baseGravada: "-100.00",
  igv: "-18.00",
  total: "-118.00",
};
const FACTURA_USD: VentaAgregarInput = {
  ...BASE_PEN,
  tipo: "01",
  serie: "F001",
  numero: "15",
  moneda: "USD",
  tipoCambio: "3.752",
  baseGravada: "1000.00",
  igv: "180.00",
  total: "1180.00",
};

beforeEach(() => reiniciarSesion());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function montar(
  prellenado: VentaAgregarInput,
  respuesta: { status: number; cuerpo?: unknown } = { status: 201, cuerpo: VENTA_CREADA },
  salto: { tipo: string; serie: string; desde: number; hasta: number } | null = null,
) {
  // 072 (B8): el alta en USD pide la vista en soles; las cifras son inventadas y las da el servidor.
  const f = instalarFetchCruce({
    extra: {
      [RUTA_AGREGAR]: respuesta,
      [`POST ${BASE}/vista-soles`]: {
        status: 200,
        cuerpo: { montos: montosVentaDe({ baseGravada: "3752.00", igv: "675.36", total: "4427.36" }) },
      },
    },
  });
  const alAgregar = vi.fn();
  const alCancelar = vi.fn();
  render(
    <AgregarVenta
      clienteId={CLIENTE_ID}
      periodo={PERIODO}
      salto={salto as never}
      prellenado={prellenado}
      alAgregar={alAgregar}
      alCancelar={alCancelar}
    />,
  );
  return { f, alAgregar, alCancelar, usuario: userEvent.setup() };
}
const form = () => screen.getByRole("form", { name: M.formularioAgregar });
const valor = (etiqueta: string) => (within(form()).getByLabelText(etiqueta) as HTMLInputElement).value;

describe("<AgregarVenta prellenado /> · valores de partida (D-7)", () => {
  it("CA-1: parte de los datos de SOL (los 16 campos) en lugar de los vacíos de 013", () => {
    montar(BASE_PEN);
    expect(valor(M.campos.tipo)).toBe("03");
    expect(valor(M.campos.serie)).toBe("B001");
    expect(valor(M.campos.numero)).toBe("291");
    expect(valor(M.campos.fecha)).toBe("2026-10-12");
    expect((within(form()).getByLabelText(M.campos.moneda) as HTMLSelectElement).value).toBe("PEN");
    expect(valor(M.campos.tipoDoc)).toBe("1");
    expect(valor(M.campos.documento)).toBe("12345678");
    expect(valor(M.campos.baseGravada)).toBe("100.00");
    expect(valor(M.campos.igv)).toBe("18.00");
    expect(valor(M.campos.exonerada)).toBe("0.00");
    expect(valor(M.campos.total)).toBe("118.00");
    expect(within(form()).queryByLabelText(M.campos.tipoCambio)).toBeNull();
  });

  it("manda sobre el salto: con ambos, valen los datos de SOL", () => {
    montar(BASE_PEN, undefined, { tipo: "01", serie: "F009", desde: 5, hasta: 6 });
    expect(valor(M.campos.tipo)).toBe("03");
    expect(valor(M.campos.serie)).toBe("B001");
    expect(valor(M.campos.numero)).toBe("291");
  });

  it("CA-2: la nota de crédito 07 queda con montos negativos", () => {
    montar(NOTA_CREDITO);
    expect(valor(M.campos.tipo)).toBe("07");
    expect(valor(M.campos.baseGravada)).toBe("-100.00");
    expect(valor(M.campos.igv)).toBe("-18.00");
    expect(valor(M.campos.total)).toBe("-118.00");
  });

  it("CA-5: USD con tipo de cambio 3.752 muestra el campo con los tres decimales", () => {
    montar(FACTURA_USD);
    expect((within(form()).getByLabelText(M.campos.moneda) as HTMLSelectElement).value).toBe("USD");
    expect(valor(M.campos.tipoCambio)).toBe("3.752");
    expect(valor(M.campos.total)).toBe("1180.00");
  });

  it("el contador puede corregir un campo prellenado antes de guardar", async () => {
    const { f, usuario } = montar(BASE_PEN);
    const exonerada = within(form()).getByLabelText(M.campos.exonerada);
    await usuario.clear(exonerada);
    await usuario.type(exonerada, "5.00");
    const total = within(form()).getByLabelText(M.campos.total);
    await usuario.clear(total);
    await usuario.type(total, "123.00");
    await usuario.click(within(form()).getByRole("button", { name: M.agregar }));
    await vi.waitFor(() => expect(f.de(RUTA_AGREGAR)).toHaveLength(1));
    expect(f.de(RUTA_AGREGAR)[0]!.body).toMatchObject({ exonerada: "5.00", total: "123.00" });
  });
});

describe("<AgregarVenta prellenado /> · envío a 013 (cadenas, sin perder decimales)", () => {
  it("CA-1: envía el prellenado tal cual y avisa con alAgregar", async () => {
    const { f, usuario, alAgregar } = montar(BASE_PEN);
    await usuario.click(within(form()).getByRole("button", { name: M.agregar }));
    await vi.waitFor(() => expect(alAgregar).toHaveBeenCalledTimes(1));
    expect(f.de(RUTA_AGREGAR)).toHaveLength(1);
    expect(f.de(RUTA_AGREGAR)[0]!.body).toEqual(BASE_PEN);
  });

  it("CA-2: la nota de crédito viaja con sus montos negativos como cadenas", async () => {
    const { f, usuario } = montar(NOTA_CREDITO);
    await usuario.click(within(form()).getByRole("button", { name: M.agregar }));
    await vi.waitFor(() => expect(f.de(RUTA_AGREGAR)).toHaveLength(1));
    const cuerpo = f.de(RUTA_AGREGAR)[0]!.body as Record<string, unknown>;
    expect(cuerpo).toEqual(NOTA_CREDITO);
    expect(typeof cuerpo.total).toBe("string");
  });

  // 072 (B8): no se guarda sin ver los soles; se espera la vista antes de pulsar «Agregar».
  it("CA-5: la factura USD viaja con tipoCambio «3.752» exacto", async () => {
    const { f, usuario } = montar(FACTURA_USD);
    await screen.findByText("S/ 4,427.36");
    await usuario.click(within(form()).getByRole("button", { name: M.agregar }));
    await vi.waitFor(() => expect(f.de(RUTA_AGREGAR)).toHaveLength(1));
    const cuerpo = f.de(RUTA_AGREGAR)[0]!.body as Record<string, unknown>;
    expect(cuerpo).toEqual(FACTURA_USD);
    expect(cuerpo.tipoCambio).toBe("3.752");
  });
});

describe("<AgregarVenta prellenado /> · errores de 013 mostrados (CA-5, CA-6)", () => {
  async function enviar(respuesta: { status: number; cuerpo?: unknown }) {
    const m = montar(BASE_PEN, respuesta);
    await m.usuario.click(within(form()).getByRole("button", { name: M.agregar }));
    const alerta = await within(form()).findByRole("alert");
    return { ...m, alerta };
  }

  it("CA-5: 400 venta_descuadrada muestra datosInvalidos, deja el formulario y no avisa", async () => {
    const { alerta, alAgregar } = await enviar({ status: 400, cuerpo: { codigo: "venta_descuadrada" } });
    expect(alerta.textContent).toContain(M.datosInvalidos);
    expect(alerta.textContent).not.toContain("venta_descuadrada");
    expect(alAgregar).not.toHaveBeenCalled();
    expect(valor(M.campos.numero)).toBe("291");
  });

  it("409 duplicado muestra ventaDuplicada", async () => {
    const { alerta, alAgregar } = await enviar({ status: 409, cuerpo: { codigo: "duplicado" } });
    expect(alerta.textContent).toContain(M.ventaDuplicada);
    expect(alAgregar).not.toHaveBeenCalled();
  });

  it("CA-6: 409 periodo_generado muestra el bloqueo del periodo", async () => {
    const { alerta } = await enviar({ status: 409, cuerpo: { codigo: "periodo_generado" } });
    expect(alerta.textContent).toContain(ML.errores.periodo_generado);
  });

  it("403 periodo_revisado muestra el bloqueo del periodo revisado", async () => {
    const { alerta } = await enviar({ status: 403, cuerpo: { codigo: "periodo_revisado" } });
    expect(alerta.textContent).toContain(ML.errores.periodo_revisado);
  });
});
