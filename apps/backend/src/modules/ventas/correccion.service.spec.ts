// Spec 059b · `CorreccionVentasService` sin BD: lo que la integración no puede provocar. El advisory del libro serializa las
// escrituras, así que el 23505 de la única de `venta_version` (0115) solo llegaría si otro camino insertara la versión entre la
// relectura y la escritura; y el CHECK de `cliente` no deja sembrar un cliente sin razón social. El contrato HTTP completo lo
// cubre `corregir.int.spec.ts`. Datos inventados; RUC de `fixtures/rucs-prueba.json`.
import "reflect-metadata";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@contapp/db", async (original) => ({
  ...(await original<typeof import("@contapp/db")>()),
  corregirVenta: vi.fn(),
  ponerVentaEnCero: vi.fn(),
  volverVentaAlOriginal: vi.fn(),
  leerClienteDto: vi.fn(),
  leerFilaVenta: vi.fn(),
}));
vi.mock("@contapp/domain", async (original) => {
  const real = await original<typeof import("@contapp/domain")>();
  return { ...real, erroresDeFilaVenta: vi.fn(real.erroresDeFilaVenta) };
});
vi.mock("./apoyo.js", async (original) => ({
  ...(await original<typeof import("./apoyo.js")>()),
  exigirEscrituraVentas: vi.fn().mockResolvedValue(undefined),
}));

import {
  corregirVenta as guardarCorreccion,
  leerClienteDto,
  leerFilaVenta,
  ponerVentaEnCero,
  VentasRepoError,
  volverVentaAlOriginal,
  type Alcance,
} from "@contapp/db";
import { erroresDeFilaVenta } from "@contapp/domain";
import type { SesionResuelta } from "../auth/auth.service.js";
import { CorreccionVentasService } from "./correccion.service.js";

const TENANT = "0190a000-0000-7000-8000-0000000000a1";
const ACTOR = "0190a000-0000-7000-8000-0000000000b1";
const CLIENTE = "0190a000-0000-7000-8000-0000000000c1";
const VENTA = "0190a000-0000-7000-8000-0000000000d1";
const RUC = "20700000002";
const sesion = { tenantActivo: TENANT, usuarioId: ACTOR } as SesionResuelta;
const alcance: Alcance = { tipo: "global" };
const PERMISOS: ReadonlySet<string> = new Set(["sire.clasificar"]);

const CEROS = {
  exonerada: "0.00",
  inafecta: "0.00",
  isc: "0.00",
  icbper: "0.00",
  otros: "0.00",
  exportacion: "0.00",
  descuentoBase: "0.00",
  descuentoIgv: "0.00",
  baseIvap: "0.00",
  ivap: "0.00",
};
/** Boleta corregida (versión 2) de 500.00 + 90.00: sirve para las tres escrituras. */
const FILA = {
  id: VENTA,
  origen: "sire",
  exclusion: null,
  version: 2,
  corregida: true,
  tipo: "03",
  serie: "B001",
  numero: "20",
  fecha: "2026-10-05",
  tipoDocContraparte: "0",
  docContraparte: "-",
  moneda: "PEN",
  tipoCambio: null,
  baseGravada: "500.00",
  igv: "90.00",
  ...CEROS,
  total: "590.00",
};
const MONTOS = { baseGravada: "550.00", igv: "99.00", ...CEROS };
/** Cabe cada componente en NUMERIC(14,2), pero no la suma. */
const DESBORDE = {
  ...MONTOS,
  baseGravada: "999999999999.99",
  igv: "999999999999.99",
};

const withTenant = vi.fn((_c: unknown, fn: (tx: unknown) => unknown) =>
  Promise.resolve(fn({ tx: true })),
);
const servicio = new CorreccionVentasService({ withTenant } as never);

type Ruta = "corregir" | "cero" | "original" | "vista";
const llamar = (ruta: Ruta, cuerpo: unknown) =>
  servicio[ruta](sesion, alcance, PERMISOS, CLIENTE, "202610", VENTA, cuerpo);

const ESCRITURAS = [
  ["corregir", { versionBase: 2, montos: MONTOS }, guardarCorreccion],
  ["cero", { versionBase: 2 }, ponerVentaEnCero],
  ["original", { versionBase: 2 }, volverVentaAlOriginal],
] as const;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(leerFilaVenta).mockResolvedValue(FILA as never);
});

describe.each(ESCRITURAS)(
  "%s · fallos del repositorio al guardar",
  (ruta, cuerpo, repositorio) => {
    it("el choque de la única de versiones (23505) es 409 version_obsoleta, sin más campos", async () => {
      vi.mocked(repositorio).mockRejectedValue(new VentasRepoError("23505"));
      const e = await llamar(ruta, cuerpo).catch((x: unknown) => x);
      expect(e).toMatchObject({ codigo: "version_obsoleta" });
      expect(
        JSON.stringify((e as { getResponse(): unknown }).getResponse()),
      ).toBe('{"codigo":"version_obsoleta"}');
    });

    it("otro error de la BD (23514) se propaga sin disfrazarse de version_obsoleta", async () => {
      const falla = new VentasRepoError("23514");
      vi.mocked(repositorio).mockRejectedValue(falla);
      await expect(llamar(ruta, cuerpo)).rejects.toBe(falla);
    });

    it("un error que no es del repositorio de ventas tampoco se traduce, aunque diga 23505", async () => {
      const falla = Object.assign(new Error("conexión perdida"), {
        codigo: "23505",
      });
      vi.mocked(repositorio).mockRejectedValue(falla);
      await expect(llamar(ruta, cuerpo)).rejects.toBe(falla);
    });
  },
);

describe("acciones que no cambiarían nada: 400 sin_cambios, sin escribir", () => {
  it("0.00 sobre una venta que ya está en 0.00", async () => {
    vi.mocked(leerFilaVenta).mockResolvedValue({
      ...FILA,
      baseGravada: "0.00",
      igv: "0.00",
      total: "0.00",
    } as never);
    await expect(llamar("cero", { versionBase: 2 })).rejects.toMatchObject({
      codigo: "sin_cambios",
    });
    expect(ponerVentaEnCero).not.toHaveBeenCalled();
  });

  it("volver al original sin estar corregida", async () => {
    vi.mocked(leerFilaVenta).mockResolvedValue({
      ...FILA,
      corregida: false,
    } as never);
    await expect(llamar("original", { versionBase: 2 })).rejects.toMatchObject({
      codigo: "sin_cambios",
    });
    expect(volverVentaAlOriginal).not.toHaveBeenCalled();
  });
});

describe("cuerpos inválidos: 400 antes de abrir la transacción", () => {
  it.each([
    ["corregir", { versionBase: 2, montos: { ...MONTOS, total: "649.00" } }],
    ["cero", { versionBase: 0 }],
    ["original", {}],
    ["vista", { versionBase: 2, montos: MONTOS }],
  ] as const)("%s", async (ruta, cuerpo) => {
    await expect(llamar(ruta, cuerpo)).rejects.toMatchObject({
      codigo: "solicitud_invalida",
    });
    expect(withTenant).not.toHaveBeenCalled();
  });
});

describe("una suma que no cabe en NUMERIC(14,2)", () => {
  it.each([
    ["corregir", { versionBase: 2, montos: DESBORDE }],
    ["vista", { montos: DESBORDE }],
  ] as const)(
    "%s: 400 solicitud_invalida, sin escribir",
    async (ruta, cuerpo) => {
      await expect(llamar(ruta, cuerpo)).rejects.toMatchObject({
        codigo: "solicitud_invalida",
      });
      expect(guardarCorreccion).not.toHaveBeenCalled();
    },
  );
});

describe("vista · el cliente de la cabecera", () => {
  const vista = () => llamar("vista", { montos: MONTOS });
  const cabecera = () => vi.mocked(erroresDeFilaVenta).mock.calls[0]![0];

  it("si el cliente ya no se lee, 404 no_encontrado", async () => {
    vi.mocked(leerClienteDto).mockResolvedValue(null);
    await expect(vista()).rejects.toMatchObject({ codigo: "no_encontrado" });
    expect(erroresDeFilaVenta).not.toHaveBeenCalled();
  });

  it("con razón social, la cabecera la declara", async () => {
    vi.mocked(leerClienteDto).mockResolvedValue({
      ruc: RUC,
      razonSocial: "PRUEBA CONTRIBUYENTE S.A.C.",
    } as never);
    await vista();
    expect(cabecera()).toEqual({
      rucDeclarante: RUC,
      periodo: "202610",
      libro: "ventas",
      razonSocialDeclarante: "PRUEBA CONTRIBUYENTE S.A.C.",
    });
  });

  it("sin razón social, la cabecera no lleva el campo (no una cadena vacía) y la vista responde igual", async () => {
    vi.mocked(leerClienteDto).mockResolvedValue({
      ruc: RUC,
      razonSocial: "",
    } as never);
    await expect(vista()).resolves.toMatchObject({
      antes: { total: "590.00" },
      despues: { total: "649.00" },
    });
    expect(cabecera()).toStrictEqual({
      rucDeclarante: RUC,
      periodo: "202610",
      libro: "ventas",
    });
  });
});
