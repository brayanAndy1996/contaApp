import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MENSAJES_ARCHIVO as M } from "../../lib/archivos";
import { MENSAJES_PRORRATA as P } from "../../lib/prorrata";
import { MENSAJES_VENTAS as V, type ResumenVentasConEstado } from "../../lib/ventas";
import { FILA_ID, previoDe, versionDe } from "../../pruebas/archivos";
import { igvDe, mesDe } from "../../pruebas/prorrata";
import { resumenDe } from "../../pruebas/ventas";
import { IgvEstimado } from "../prorrata/igv-estimado";
import { TablaMeses } from "../prorrata/tabla-meses";
import { ResumenVentas } from "../ventas/resumen-ventas";
import { PrevioArchivo } from "./previo-archivo";
import { VersionesArchivo } from "./versiones-archivo";

// Spec 072 · T11: avisos fuera de la grilla de compras (versiones, previo, ventas y prorrata).

afterEach(() => cleanup());

const porConfirmar = {
  filaId: FILA_ID,
  comprobante: "F001-1",
  codigo: "MONTOS_POR_CONFIRMAR",
  campo: null,
  destino: null,
  explicacion: "Explicación del servidor.",
  diferencia: null,
  excluible: false,
};

const versiones = (
  avisosMoneda?: { agregadasEnDolares: boolean; impactoInexacto: boolean },
  libro: "compras" | "ventas" = "compras",
) =>
  render(
    <VersionesArchivo
      clienteId="c-1"
      periodo="202610"
      libro={libro}
      versiones={[{ ...versionDe(1), ...(avisosMoneda ? { avisosMoneda } : {}) }]}
      reabiertoTrasUltima={false}
    />,
  );

describe("Versiones de archivo (072)", () => {
  it("escribe cada aviso que marca el servidor", () => {
    versiones({ agregadasEnDolares: true, impactoInexacto: true });
    expect(screen.getByText(M.avisosMoneda.version.agregadasEnDolares)).toBeTruthy();
    expect(screen.getByText(M.avisosMoneda.version.impactoInexacto)).toBeTruthy();
  });

  it("en ventas los avisos hablan de ventas", () => {
    versiones({ agregadasEnDolares: true, impactoInexacto: true }, "ventas");
    expect(screen.getByText(M.avisosMonedaVentas.version.agregadasEnDolares)).toBeTruthy();
    expect(screen.getByText(M.avisosMonedaVentas.version.impactoInexacto)).toBeTruthy();
    expect(screen.queryByText(M.avisosMoneda.version.agregadasEnDolares)).toBeNull();
    expect(screen.queryByText(M.avisosMoneda.version.impactoInexacto)).toBeNull();
  });

  it.each([
    ["sin el campo", undefined],
    ["todo en falso", { agregadasEnDolares: false, impactoInexacto: false }],
  ])("sin avisos (%s) no muestra nada", (_n, avisos) => {
    versiones(avisos);
    expect(screen.queryByRole("note")).toBeNull();
  });
});

describe("Previo del archivo (072)", () => {
  it("compras por confirmar: nombra el error y dice qué hacer", () => {
    render(<PrevioArchivo previo={previoDe({ generable: false, errores: [porConfirmar] })} />);
    expect(screen.getByText(M.codigosPrevio.MONTOS_POR_CONFIRMAR!)).toBeTruthy();
    expect(screen.getByText(M.ayudaMontosPorConfirmar)).toBeTruthy();
    expect(screen.queryByText("MONTOS_POR_CONFIRMAR")).toBeNull();
    // La ayuda de errores de ventas no sale en compras.
    expect(screen.queryByText(M.erroresVentasAyuda)).toBeNull();
  });

  it("ventas por confirmar: la ayuda habla de Ventas y la de errores ya no dice «solo ventas en soles»", () => {
    render(<PrevioArchivo libro="ventas" previo={previoDe({ generable: false, errores: [porConfirmar] })} />);
    expect(screen.getByText(M.ayudaMontosPorConfirmarVentas)).toBeTruthy();
    expect(screen.queryByText(M.ayudaMontosPorConfirmar)).toBeNull();
    expect(screen.getByText(M.erroresVentasAyuda)).toBeTruthy();
    expect(M.erroresVentasAyuda).not.toContain("solo ventas en soles");
  });
});

// 072, corte 2 (B8): el contrato cambió «sin comprobar» por «por confirmar» (`usd_por_confirmar`, `ventas_usd_por_confirmar`).
describe("Ventas y prorrata por confirmar (072)", () => {
  it("resumen de ventas", () => {
    const resumen = resumenDe([], {}, { avisos: ["usd_por_confirmar"] });
    render(<ResumenVentas resumen={{ ...resumen, porConfirmar: 2 } as unknown as ResumenVentasConEstado} />);
    expect(screen.getByText(V.avisoUsdPorConfirmar(2))).toBeTruthy();
  });

  it("mes de la prorrata", () => {
    const mes = mesDe("202610", { avisos: ["usd_por_confirmar" as "usd_sin_tipo_cambio"] });
    render(<TablaMeses meses={[mes]} puedeGestionar={false} alIngresar={vi.fn()} alHistorial={vi.fn()} />);
    expect(within(screen.getByRole("table")).getByText(P.avisosMes.usd_por_confirmar)).toBeTruthy();
  });

  it("IGV estimado", () => {
    render(<IgvEstimado igv={igvDe({ avisos: ["ventas_usd_por_confirmar"] })} />);
    expect(screen.getByText(P.avisosIgv.ventas_usd_por_confirmar)).toBeTruthy();
  });
});
