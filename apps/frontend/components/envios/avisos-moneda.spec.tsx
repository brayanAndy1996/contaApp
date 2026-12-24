import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MENSAJES_ARCHIVO as M } from "../../lib/archivos";
import { reiniciarSesion } from "../../lib/sesion";
import { BASE, ENVIO_ID, detalleDe, instalarFetchEnvios, preparacionDe } from "../../pruebas/envios";
import { ConfirmarEnvio } from "./confirmar-envio";
import { EstadoEnvio } from "./estado-envio";

// Spec 072 · T11: avisos de moneda al confirmar el envío y en el envío ya hecho.

const AVISOS = { agregadasEnDolares: true, impactoInexacto: false };

beforeEach(() => reiniciarSesion());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Envíos (072)", () => {
  it("la confirmación avisa antes de enviar", () => {
    const confirmacion = preparacionDe();
    render(
      <ConfirmarEnvio
        clienteId="c-1"
        periodo="202610"
        libro="compras"
        operacion="reemplazar"
        confirmacion={{ ...confirmacion, resumen: { ...confirmacion.resumen, avisosMoneda: AVISOS } }}
        sha256Zip={"d".repeat(64)}
        alConfirmado={vi.fn()}
        alCancelar={vi.fn()}
      />,
    );
    expect(screen.getByText(M.avisosMoneda.confirmarEnvio.agregadasEnDolares)).toBeTruthy();
    expect(screen.queryByText(M.avisosMoneda.confirmarEnvio.impactoInexacto)).toBeNull();
  });

  it("el envío hecho conserva el aviso", async () => {
    instalarFetchEnvios({
      [`GET ${BASE}/${ENVIO_ID}`]: { status: 200, cuerpo: detalleDe({ estado: "sin_errores", avisosMoneda: AVISOS }) },
    });
    render(<EstadoEnvio clienteId="00000000-0000-4000-8000-0000000000c1" periodo="202610" libro="compras" envioId={ENVIO_ID} puedeEnviar={false} />);
    expect(await screen.findByText(M.avisosMoneda.envio.agregadasEnDolares)).toBeTruthy();
  });
});
