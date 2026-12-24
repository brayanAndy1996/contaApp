import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MENSAJES_ALTA_SOLES as A } from "../../lib/alta-soles";
import { MENSAJES_LUPA as L } from "../../lib/lupa-compras";
import { reiniciarSesion } from "../../lib/sesion";
import { RUTA_VISTA_SOLES, VISTA_100_18, vistaSoles } from "../../pruebas/alta-soles";
import { BASE, MENSAJES_COMPRAS as M, accionDe, filaDe, instalarFetchCompras } from "../../pruebas/compras";
import { contextoDe } from "../../pruebas/contexto-compras";
import {
  RUTA_DESDE_XML,
  RUTA_VISTA_PREVIA,
  archivoXml,
  filaDesdeXml,
  vistaPreviaDe,
} from "../../pruebas/lupa-compras";
import { AgregarCompra } from "./agregar-compra";

// Spec 072 · T11 (R-2, P-3): alta en dólares. Se escriben dólares, se ven los soles que responde el servidor y sin esa vista
// al día no se puede guardar.

const AGREGAR = `POST ${BASE}`;

beforeEach(() => reiniciarSesion());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function montar() {
  const alAgregar = vi.fn();
  render(<AgregarCompra contexto={contextoDe()} alAgregar={alAgregar} alCancelar={vi.fn()} alUbicarExistente={vi.fn()} />);
  return { alAgregar, usuario: userEvent.setup() };
}

async function escribir(usuario: ReturnType<typeof userEvent.setup>, etiqueta: string, valor: string) {
  const campo = screen.getByLabelText(etiqueta);
  await usuario.clear(campo);
  await usuario.type(campo, valor);
}

async function llenarEnDolares(usuario: ReturnType<typeof userEvent.setup>) {
  await escribir(usuario, M.campos.serie, "f001");
  await escribir(usuario, M.campos.numero, "9001");
  await escribir(usuario, M.campos.documento, "20700000011");
  await escribir(usuario, M.campos.razonSocial, "PROVEEDOR DE PRUEBA S.A.C.");
  await usuario.type(screen.getByLabelText(M.campos.fecha), "2026-10-20");
  await usuario.selectOptions(screen.getByLabelText(M.campos.moneda), "USD");
  await escribir(usuario, M.casilleros.biDg, "100");
  await escribir(usuario, M.casilleros.igvDg, "18");
  await escribir(usuario, M.campos.tipoCambio, "3.750");
}

const boton = (nombre: string) => screen.getByRole("button", { name: nombre }) as HTMLButtonElement;
const enSoles = () => screen.getByRole("region", { name: A.titulo });

describe("Alta a mano en dólares (072)", () => {
  it("muestra los soles del servidor antes de guardar y envía los dólares con su tipo de cambio", async () => {
    const f = instalarFetchCompras({
      extra: {
        [RUTA_VISTA_SOLES]: VISTA_100_18,
        [AGREGAR]: { status: 201, cuerpo: accionDe(filaDe({ origen: "agregada", moneda: "USD", tipoCambio: "3.750" })) },
      },
    });
    const { alAgregar, usuario } = montar();
    await llenarEnDolares(usuario);
    expect(boton(M.agregar).disabled).toBe(true);

    await vi.waitFor(() => expect(within(enSoles()).getByText("S/ 375.00")).toBeTruthy());
    expect(within(enSoles()).getByText("S/ 67.50")).toBeTruthy();
    expect(screen.getByText(A.escribeEnDolares)).toBeTruthy();
    expect(f.de(RUTA_VISTA_SOLES).at(-1)!.body).toMatchObject({
      moneda: "USD",
      tipoCambio: "3.750",
      montos: { biDg: "100.00", igvDg: "18.00" },
    });

    await usuario.click(boton(M.agregar));
    await vi.waitFor(() => expect(alAgregar).toHaveBeenCalledTimes(1));
    expect(f.de(AGREGAR)[0]!.body).toMatchObject({
      moneda: "USD",
      tipoCambio: "3.750",
      montos: { biDg: "100.00", igvDg: "18.00" },
    });
  });

  it("al cambiar el tipo de cambio se quita la vista anterior y no se guarda hasta tener la nueva", async () => {
    const f = instalarFetchCompras({
      extra: {
        [RUTA_VISTA_SOLES]: (llamada) => {
          const { tipoCambio } = llamada.body as { tipoCambio: string };
          const r = tipoCambio === "3.750" ? VISTA_100_18 : vistaSoles({ biDg: "380.00", igvDg: "68.40" });
          return r as { status: number; cuerpo: unknown };
        },
      },
    });
    const { usuario } = montar();
    await llenarEnDolares(usuario);
    await vi.waitFor(() => expect(within(enSoles()).getByText("S/ 375.00")).toBeTruthy());

    await escribir(usuario, M.campos.tipoCambio, "3.800");
    expect(within(enSoles()).queryByText("S/ 375.00")).toBeNull();
    expect(boton(M.agregar).disabled).toBe(true);
    await vi.waitFor(() => expect(within(enSoles()).getByText("S/ 380.00")).toBeTruthy());
    expect(boton(M.agregar).disabled).toBe(false);
    expect(f.de(AGREGAR)).toHaveLength(0);
  });

  it("si el servidor no puede convertir, lo explica, no deja guardar y permite reintentar", async () => {
    const f = instalarFetchCompras({
      extra: {
        [RUTA_VISTA_SOLES]: (_l, vez) =>
          vez === 1 ? { status: 500 } : (VISTA_100_18 as { status: number; cuerpo: unknown }),
      },
    });
    const { usuario } = montar();
    await llenarEnDolares(usuario);

    expect((await screen.findByRole("alert")).textContent).toBe(A.error);
    expect(boton(M.agregar).disabled).toBe(true);
    await usuario.click(boton(A.reintentar));
    await vi.waitFor(() => expect(within(enSoles()).getByText("S/ 375.00")).toBeTruthy());
    expect(boton(M.agregar).disabled).toBe(false);
    expect(f.de(AGREGAR)).toHaveLength(0);
  });

  it("en soles no hay vista ni petición", async () => {
    const f = instalarFetchCompras();
    const { usuario } = montar();
    await escribir(usuario, M.casilleros.biDg, "100");
    expect(screen.queryByRole("region", { name: A.titulo })).toBeNull();
    expect(boton(M.agregar).disabled).toBe(false);
    expect(f.de(RUTA_VISTA_SOLES)).toHaveLength(0);
  });
});

describe("Alta desde XML en dólares (072)", () => {
  const USD = vistaPreviaDe({ moneda: "USD", montos: { biDg: "100.00", igvDg: "18.00" }, requiereTipoCambio: true });

  it("con el tipo de cambio muestra los soles y recién entonces deja agregar", async () => {
    const f = instalarFetchCompras({
      extra: {
        [RUTA_VISTA_PREVIA]: { status: 200, cuerpo: USD },
        [RUTA_VISTA_SOLES]: VISTA_100_18,
        [RUTA_DESDE_XML]: { status: 201, cuerpo: filaDesdeXml({ moneda: "USD", tipoCambio: "3.750" }) },
      },
    });
    const { alAgregar, usuario } = montar();
    await usuario.upload(screen.getByLabelText(M.subirXml), archivoXml());
    await usuario.selectOptions(await screen.findByLabelText(L.desdeXml.destino), "DG");
    expect(screen.getByText(A.xmlEnDolares)).toBeTruthy();
    expect(within(enSoles()).getByText(A.falta)).toBeTruthy();

    await usuario.type(screen.getByLabelText(L.desdeXml.tipoCambio), "3.750");
    await vi.waitFor(() => expect(within(enSoles()).getByText("S/ 67.50")).toBeTruthy());
    await usuario.click(boton(L.desdeXml.agregar));
    await vi.waitFor(() => expect(alAgregar).toHaveBeenCalledTimes(1));
    expect(f.de(RUTA_DESDE_XML)).toHaveLength(1);
  });

  it("si la conversión falla no deja agregar", async () => {
    const f = instalarFetchCompras({
      extra: { [RUTA_VISTA_PREVIA]: { status: 200, cuerpo: USD }, [RUTA_VISTA_SOLES]: { status: 500 } },
    });
    const { usuario } = montar();
    await usuario.upload(screen.getByLabelText(M.subirXml), archivoXml());
    await usuario.selectOptions(await screen.findByLabelText(L.desdeXml.destino), "DG");
    await usuario.type(screen.getByLabelText(L.desdeXml.tipoCambio), "3.750");
    expect((await screen.findByRole("alert")).textContent).toBe(A.error);
    expect(boton(L.desdeXml.agregar).disabled).toBe(true);
    expect(f.de(RUTA_DESDE_XML)).toHaveLength(0);
  });
});
