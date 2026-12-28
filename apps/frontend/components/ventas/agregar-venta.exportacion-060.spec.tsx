import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { COLUMNAS_VENTA_OPCIONALES, ventaAgregarSchema, type VentaAgregarInput, type VentaDto } from "@contapp/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MENSAJES_DATOS_SUNAT as D } from "../../lib/datos-sunat";
import { reiniciarSesion } from "../../lib/sesion";
import { CLIENTE_ID, PERIODO, RUTA_AGREGAR, VENTA_CREADA, instalarFetchCruce } from "../../pruebas/cruce-ventas";
import { MENSAJES_VENTAS as M, TEXTOS_060 as X, seVe, ventaDe } from "../../pruebas/ventas";
import { AgregarVenta } from "./agregar-venta";
import { EditarDatosSunatVenta } from "./editar-datos-sunat-venta";

// Spec 060a · T10 (R-5, R-6): las 5 columnas en el alta manual y el cliente opcional con exportación.
//
// CONTRATO que fija para T11:
//  - Grupo «Exportación, IVAP y descuentos» (`<details>` o botón), plegado si todo está en 0.00 y abierto si el prellenado
//    trae algún monto. Los 5 empiezan en «0.00».
//  - En el POST, un campo nuevo que queda en «0.00» no viaja (ausente = 0.00, como exige `agregar-venta.prellenado.spec`).
//  - Los descuentos admiten «-» en el celular.
//  - Con exportación mayor que 0 el nombre del cliente no es obligatorio (alta y «Editar datos para SUNAT»).

const BASE: VentaAgregarInput = {
  tipo: "01",
  serie: "F001",
  numero: "30",
  fechaEmision: "2026-10-12",
  moneda: "PEN",
  docContraparte: "-",
  baseGravada: "0.00",
  igv: "0.00",
  exonerada: "0.00",
  inafecta: "0.00",
  isc: "0.00",
  icbper: "0.00",
  otros: "0.00",
  total: "0.00",
};
const NUEVAS = COLUMNAS_VENTA_OPCIONALES;

beforeEach(() => reiniciarSesion());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function montar(prellenado?: VentaAgregarInput) {
  const f = instalarFetchCruce({ extra: { [RUTA_AGREGAR]: { status: 201, cuerpo: VENTA_CREADA } } });
  const alAgregar = vi.fn();
  render(<AgregarVenta clienteId={CLIENTE_ID} periodo={PERIODO} salto={null} prellenado={prellenado} alAgregar={alAgregar} alCancelar={vi.fn()} />);
  return { f, alAgregar, usuario: userEvent.setup() };
}
const form = () => screen.getByRole("form", { name: M.formularioAgregar });
const quiza = (c: keyof typeof M.campos) => within(form()).queryByLabelText<HTMLInputElement>(M.campos[c]);
const campo = (c: keyof typeof M.campos) => within(form()).getByLabelText<HTMLInputElement>(M.campos[c]);
const poner = (c: keyof typeof M.campos, valor: string) => fireEvent.change(campo(c), { target: { value: valor } });
const control = () => {
  const el = within(form()).getByText(X.grupo).closest<HTMLElement>("summary, button");
  expect(el, "control que despliega el grupo").not.toBeNull();
  return el!;
};
const enviar = (usuario: ReturnType<typeof userEvent.setup>) =>
  usuario.click(within(form()).getByRole("button", { name: M.agregar }));

describe("060a · AgregarVenta: grupo «Exportación, IVAP y descuentos»", () => {
  it("sin montos está plegado y no es de envío; al abrirlo salen los 5 en 0.00", async () => {
    const { f, usuario } = montar(BASE);
    const grupo = control();
    for (const c of NUEVAS) expect(seVe(quiza(c)), c).toBe(false);
    await usuario.click(grupo);
    for (const c of NUEVAS) {
      expect(seVe(quiza(c)), c).toBe(true);
      expect(campo(c).value).toBe("0.00");
    }
    // Abrir el grupo no envía el formulario.
    expect(f.de(RUTA_AGREGAR)).toHaveLength(0);
  });

  it.each([...NUEVAS])("un prellenado con «%s» lo trae abierto y con su monto", (columna) => {
    const monto = columna.startsWith("descuento") ? "-7.00" : "7.00";
    montar({ ...BASE, [columna]: monto, total: monto });
    expect(seVe(quiza(columna))).toBe(true);
    expect(campo(columna).value).toBe(monto);
  });

  it("CA-5: una exportación sin cliente se envía y lo que sigue en 0.00 no viaja", async () => {
    const { f, alAgregar, usuario } = montar(BASE);
    await usuario.click(control());
    poner("exportacion", "2000.00");
    poner("total", "2000.00");
    await enviar(usuario);
    await vi.waitFor(() => expect(alAgregar).toHaveBeenCalled());
    const cuerpo = f.de(RUTA_AGREGAR)[0]!.body as Record<string, unknown>;
    expect(ventaAgregarSchema.safeParse(cuerpo).success).toBe(true);
    expect(cuerpo).toMatchObject({ exportacion: "2000.00", total: "2000.00", docContraparte: "-" });
    expect(cuerpo).not.toHaveProperty("datosOficiales");
    for (const c of NUEVAS.filter((c) => c !== "exportacion")) expect(cuerpo, c).not.toHaveProperty(c);
  });

  it("cada monto viaja en su propia clave, también con el grupo vuelto a plegar", async () => {
    const { f, usuario } = montar(BASE);
    const grupo = control();
    await usuario.click(grupo);
    const escritos = { exportacion: "303.00", descuentoBase: "-2.00", descuentoIgv: "-0.36", baseIvap: "700.00", ivap: "28.00" };
    for (const c of NUEVAS) poner(c, escritos[c]);
    await usuario.click(grupo);
    await enviar(usuario);
    await vi.waitFor(() => expect(f.de(RUTA_AGREGAR)).toHaveLength(1));
    expect(f.de(RUTA_AGREGAR)[0]!.body).toMatchObject(escritos);
  });

  it.each([["vacío", ""], ["con coma", "12,50"], ["con letras", "abc"]])(
    "un monto nuevo %s no se envía y se avisa",
    async (_caso, valor) => {
      const { f, usuario } = montar(BASE);
      await usuario.click(control());
      poner("exportacion", valor);
      await enviar(usuario);
      expect((await screen.findByRole("alert")).textContent).toContain(M.datosInvalidos);
      expect(f.de(RUTA_AGREGAR)).toHaveLength(0);
    },
  );

  it("los descuentos admiten «-» en el celular, y el grupo y sus campos miden 44 px", async () => {
    const { usuario } = montar(BASE);
    const grupo = control();
    expect(grupo.className).toMatch(/(^|\s)(max-lg:)?(min-)?h-11(\s|$)/);
    await usuario.click(grupo);
    for (const c of ["descuentoBase", "descuentoIgv"] as const) expect(campo(c).inputMode, c).not.toBe("decimal");
    for (const c of NUEVAS) expect(campo(c).className, c).toContain("max-lg:h-11");
  });
});

describe("060a · R-5: con exportación el cliente es opcional", () => {
  const sinNombre = () => screen.queryByText(D.nombreClienteFaltante) === null;
  const nombre = () => screen.getByLabelText<HTMLInputElement>(new RegExp(D.campos.nombreContraparte));

  it.each([
    ["factura", {}],
    ["boleta desde 700.00", { tipo: "03", serie: "B001" }],
  ])("%s de exportación: el nombre no se pide", (_caso, extra) => {
    montar({ ...BASE, ...extra, exportacion: "2000.00", total: "2000.00" });
    expect(sinNombre()).toBe(true);
    expect(nombre().getAttribute("aria-required")).not.toBe("true");
  });

  it.each([["0.00"], ["-10.00"]])("con exportación %s una factura lo sigue pidiendo", (exportacion) => {
    montar({ ...BASE, exportacion, total: exportacion });
    expect(sinNombre()).toBe(false);
  });

  it("al escribir o borrar la exportación cambia en el momento", async () => {
    const { usuario } = montar(BASE);
    expect(sinNombre()).toBe(false);
    await usuario.click(control());
    poner("exportacion", "2000.00");
    expect(sinNombre()).toBe(true);
    poner("exportacion", "0.00");
    expect(sinNombre()).toBe(false);
  });

  it.each([
    ["2000.00", false],
    ["0.00", true],
  ])("«Editar datos para SUNAT» de una factura con exportación %s: nombre obligatorio = %s", (exportacion, obligatorio) => {
    const venta = { ...ventaDe({ tipo: "01", serie: "F001", numero: "2", exportacion }), exclusion: null } as VentaDto;
    render(<EditarDatosSunatVenta clienteId={CLIENTE_ID} periodo={PERIODO} venta={venta} alTerminar={vi.fn()} alCancelar={vi.fn()} />);
    expect(nombre().getAttribute("aria-required") === "true").toBe(obligatorio);
  });
});

// 060a · T22 (dudas de T11).
describe("060a · T22: ayuda del nombre del cliente y signo «-» en el alta", () => {
  const AYUDA = /^Obligatorio en facturas y en boletas de S\/ 700\.00 o más, salvo en exportaciones\.?$/;
  const FIJOS = ["baseGravada", "igv", "exonerada", "inafecta", "isc", "icbper", "otros", "total"] as const;
  const teclado = (c: keyof typeof M.campos) => campo(c).getAttribute("inputmode");

  it.each([
    ["una boleta menor de 700.00", { tipo: "03", serie: "B001" }],
    ["una factura de exportación", { exportacion: "2000.00", total: "2000.00" }],
  ])("la ayuda del nombre dice «salvo en exportaciones» (%s)", (_caso, extra) => {
    montar({ ...BASE, ...extra });
    expect(screen.queryByText(AYUDA)).not.toBeNull();
  });

  it.each(["07", "87"])("al escribir el tipo %s, todos los montos admiten «-» en el celular", async (tipo) => {
    const { usuario } = montar(BASE);
    await usuario.click(control());
    poner("tipo", tipo);
    // Ni `decimal` ni `numeric`: esos teclados no traen el signo en muchos celulares.
    for (const c of [...FIJOS, ...NUEVAS]) expect([null, "text"], c).toContain(teclado(c));
  });

  it("una factura sin montos negativos sigue con el teclado numérico en los de siempre", () => {
    montar(BASE);
    for (const c of FIJOS) expect(teclado(c), c).toBe("decimal");
  });
});

