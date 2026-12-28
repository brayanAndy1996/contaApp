import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fechaHoraLima } from "../../lib/fechas";
import { reiniciarSesion } from "../../lib/sesion";
import {
  BASE,
  C_1040_ISC,
  C_2056_MIXTA,
  MENSAJES_COMPRAS as M,
  TEXTOS_058,
  TEXTOS_058B as T58,
  TEXTO_HOSTIL,
  detalleDe,
  filaDe,
  instalarFetchCompras,
  montosDe,
  uuidDe,
  versionOriginalDe,
} from "../../pruebas/compras";
import { contextoDe } from "../../pruebas/contexto-compras";
import { HistorialCompra } from "./historial-compra";

// Spec 015 · T9 (P-6): panel «Historial» de solo lectura.

beforeEach(() => reiniciarSesion());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("HistorialCompra", () => {
  it("muestra el original del SIRE frente al vigente, las versiones con autor y fecha y los hallazgos", async () => {
    // F001-1040 después de aceptar R-ISC: la versión 2 mueve 770.00 de la base DG al ISC.
    const original = versionOriginalDe(C_1040_ISC);
    const vigente = filaDe({ ...C_1040_ISC, version: 2, hallazgos: [], montos: montosDe({ isc: "770.00" }) });
    const autor = uuidDe(5, 1);
    instalarFetchCompras({
      extra: {
        [`GET ${BASE}/${C_1040_ISC.id}`]: {
          status: 200,
          cuerpo: {
            original,
            vigente,
            versiones: [
              original,
              {
                n: 2,
                accion: "sugerencia",
                operacionId: uuidDe(9, 1),
                usuarioId: autor,
                autor: { id: autor, nombre: "Rosa Quispe", activo: true },
                creadaEn: "2026-10-21T10:30:00.000Z",
                excluida: false,
                motivo: null,
                clasificada: true,
                montos: vigente.montos,
              },
            ],
            hallazgos: C_1040_ISC.hallazgos,
          },
        },
      },
    });
    render(<HistorialCompra contexto={contextoDe()} compraId={C_1040_ISC.id} alCerrar={vi.fn()} />);

    const tabla = await screen.findByRole("table");
    const filaDg = within(tabla).getByText(M.casilleros.biDg).closest("tr")!;
    expect(filaDg.textContent).toContain("770.00");
    expect(filaDg.textContent).toContain("0.00");
    expect(filaDg.textContent).toContain("(cambió)");
    const filaIsc = within(tabla).getByText(M.casilleros.isc).closest("tr")!;
    expect(filaIsc.textContent).toBe(`${M.casilleros.isc}0.00770.00(cambió)`);

    const versiones = screen.getByRole("region", { name: M.versiones });
    // Hora de Lima, no UTC (CA-7): 15:00 UTC es 10:00 a. m.; 10:30 UTC, 5:30 a. m.
    expect(versiones.textContent).toContain(M.versionPor(1, "SIRE", fechaHoraLima("2026-10-20T15:00:00.000Z")));
    expect(versiones.textContent).toContain(M.versionPor(2, "Rosa Quispe", fechaHoraLima("2026-10-21T10:30:00.000Z")));
    expect(versiones.textContent).toMatch(/20\/10\/26,? 10:00\s?a\.\s?m\./);
    expect(versiones.textContent).toMatch(/21\/10\/26,? 5:30\s?a\.\s?m\./);
    expect(versiones.textContent).not.toContain("UTC");
    expect(versiones.textContent).toContain(M.accionesVersion.sugerencia);
    // El detalle trae los hallazgos de la compra tal como llegaron.
    expect(screen.getByText(C_1040_ISC.hallazgos[0]!.explicacion)).toBeTruthy();
  });

  it("rotula «Según historial» la versión que crea R-HIS (sin usuario) y deja «SIRE» solo para la original (T23a-2)", async () => {
    const original = versionOriginalDe(C_1040_ISC);
    const vigente = filaDe({ ...C_1040_ISC, version: 2 });
    instalarFetchCompras({
      extra: {
        [`GET ${BASE}/${C_1040_ISC.id}`]: {
          status: 200,
          cuerpo: {
            original,
            vigente,
            versiones: [
              original,
              {
                n: 2,
                accion: "historial",
                operacionId: uuidDe(9, 2),
                usuarioId: null,
                autor: null,
                creadaEn: "2026-10-21T10:30:00.000Z",
                excluida: false,
                motivo: null,
                clasificada: true,
                montos: vigente.montos,
              },
            ],
            hallazgos: [],
          },
        },
      },
    });
    render(<HistorialCompra contexto={contextoDe()} compraId={C_1040_ISC.id} alCerrar={vi.fn()} />);
    await screen.findByRole("table");
    const versiones = screen.getByRole("region", { name: M.versiones });
    const items = within(versiones).getAllByRole("listitem");
    expect(items[0]!.textContent).toContain(M.versionPor(1, "SIRE", fechaHoraLima("2026-10-20T15:00:00.000Z")));
    expect(items[1]!.textContent).toContain(
      M.versionPor(2, "Según historial", fechaHoraLima("2026-10-21T10:30:00.000Z")),
    );
    expect(items[1]!.textContent).not.toContain("· SIRE ·");
  });

  it("escapa la razón social hostil del SIRE y muestra el error del servidor si no hay detalle", async () => {
    const hostil = filaDe({
      id: uuidDe(4, 1),
      proveedor: { tipo: "6", numero: "20701000260", razonSocial: TEXTO_HOSTIL },
    });
    instalarFetchCompras({ estado: { filas: [hostil, C_2056_MIXTA] } });
    const { container, unmount } = render(
      <HistorialCompra contexto={contextoDe()} compraId={hostil.id} alCerrar={vi.fn()} />,
    );
    expect((await screen.findByText(TEXTO_HOSTIL)).tagName).toBe("P");
    expect(container.querySelector("img")).toBeNull();
    expect(detalleDe(hostil).vigente.proveedor.razonSocial).toBe(TEXTO_HOSTIL);
    unmount();

    render(<HistorialCompra contexto={contextoDe()} compraId={uuidDe(4, 99)} alCerrar={vi.fn()} />);
    expect((await screen.findByRole("alert")).textContent).toBe(M.errores.no_encontrada);
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("058 CA-5 · cada versión excluida sin motivo dice «Sin motivo registrado»; las demás no", async () => {
    const original = versionOriginalDe(C_1040_ISC);
    const version = (n: number, excluida: boolean, motivo: string | null) => ({
      ...original,
      n,
      accion: excluida ? ("excluir" as const) : ("restaurar" as const),
      operacionId: uuidDe(9, n),
      excluida,
      motivo,
    });
    instalarFetchCompras({
      extra: {
        [`GET ${BASE}/${C_1040_ISC.id}`]: {
          status: 200,
          cuerpo: {
            original,
            vigente: filaDe({ ...C_1040_ISC, version: 5, excluida: true, motivo: null }),
            versiones: [
              original,
              version(2, true, null),
              version(3, false, null),
              version(4, true, "Gasto personal (R-GP): zapatillas"),
              version(5, true, null),
            ],
            hallazgos: [],
          },
        },
      },
    });
    render(<HistorialCompra contexto={contextoDe()} compraId={C_1040_ISC.id} alCerrar={vi.fn()} />);
    await screen.findByRole("table");

    const items = within(screen.getByRole("region", { name: M.versiones })).getAllByRole("listitem");
    expect(items.map((i) => i.textContent!.includes(TEXTOS_058.sinMotivo))).toEqual([false, true, false, false, true]);
    expect(items[3]!.textContent).toContain("Gasto personal (R-GP): zapatillas");
  });

  it("Cerrar llama a alCerrar", async () => {
    instalarFetchCompras();
    const alCerrar = vi.fn();
    render(<HistorialCompra contexto={contextoDe()} compraId={C_1040_ISC.id} alCerrar={alCerrar} />);
    await screen.findByRole("table");
    await userEvent.setup().click(screen.getByRole("button", { name: M.cerrar }));
    expect(alCerrar).toHaveBeenCalledTimes(1);
  });
});

// Spec 058b · B6 (R-11): cada versión muestra antes → después de la fecha y del TC que cambió.
describe("HistorialCompra · corregir fecha y tipo de cambio (058b)", () => {
  const usd = filaDe({ id: uuidDe(58, 2), numero: "59", fecha: "2026-10-05", moneda: "USD", tipoCambio: "3.700" });
  const uno = { ...versionOriginalDe(usd), fecha: "2026-10-05", tipoCambio: "3.700" };
  const version = (n: number, fecha: string, tipoCambio: string | null, accion: "corregir" | "clasificar" = "corregir") => ({
    ...uno,
    n,
    accion,
    operacionId: uuidDe(9, n),
    fecha,
    tipoCambio,
  });

  async function items(versiones: unknown[], original: unknown = uno) {
    instalarFetchCompras({
      extra: {
        [`GET ${BASE}/${usd.id}`]: {
          status: 200,
          cuerpo: { original, vigente: { ...usd, version: versiones.length }, versiones, hallazgos: [] },
        },
      },
    });
    render(<HistorialCompra contexto={contextoDe()} compraId={usd.id} alCerrar={vi.fn()} />);
    await screen.findByRole("table");
    return within(screen.getByRole("region", { name: M.versiones }))
      .getAllByRole("listitem")
      .map((i) => i.textContent!);
  }
  const dia = (d: number) => `0?${d}/10/2026`;
  const fecha = (de: number, a: number) => new RegExp(`${T58.historialFecha}: ${dia(de)} → ${dia(a)}`);
  const tc = (de: string, a: string) => `${T58.historialTc}: ${de} → ${a}`;

  it("rotula «Corregida» y muestra solo lo que cambió respecto de la versión anterior", async () => {
    const [v1, v2, v3, v4] = await items([
      uno,
      version(2, "2026-10-06", "3.750"),
      version(3, "2026-10-06", "3.750", "clasificar"),
      version(4, "2026-10-06", "3.800"),
    ]);
    expect(v1).not.toContain("→");
    expect(v2).toContain(T58.accionVersion);
    expect(v2).toMatch(fecha(5, 6));
    expect(v2).toContain(tc("3.700", "3.750"));
    expect(v3).not.toContain("→");
    expect(v4).toContain(tc("3.750", "3.800"));
    expect(v4).not.toMatch(new RegExp(`${T58.historialFecha}: `));
  });

  it("sin tipo de cambio original se ve «— → 3.750»", async () => {
    const original = { ...uno, tipoCambio: null };
    const [, v2] = await items([original, version(2, "2026-10-05", "3.750")], original);
    expect(v2).toContain(tc("—", "3.750"));
  });

  it("con un servidor que no envía fecha ni TC por versión, no inventa cambios", async () => {
    const original = versionOriginalDe(usd);
    const [, v2] = await items([original, { ...original, n: 2, accion: "corregir", operacionId: uuidDe(9, 2) }], original);
    expect(v2).toContain(T58.accionVersion);
    expect(v2).not.toContain("→");
    expect(v2).not.toContain("undefined");
  });
});
