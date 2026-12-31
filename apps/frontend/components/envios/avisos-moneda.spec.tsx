import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MENSAJES_ARCHIVO as M } from "../../lib/archivos";
import { reiniciarSesion } from "../../lib/sesion";
import { BASE, ENVIO_ID, detalleDe, instalarFetchEnvios, preparacionDe } from "../../pruebas/envios";
import { ConfirmarEnvio } from "./confirmar-envio";
import { EstadoEnvio } from "./estado-envio";

// Spec 072 · T11: avisos de moneda al confirmar el envío y en el envío ya hecho. B8: en ventas hablan de ventas.

const AVISOS = { agregadasEnDolares: true, impactoInexacto: false };

beforeEach(() => reiniciarSesion());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe.each([
  ["compras", M.avisosMoneda, M.avisosMonedaVentas],
  ["ventas", M.avisosMonedaVentas, M.avisosMoneda],
] as const)("Envíos de %s (072)", (libro, textos, ajenos) => {
  it("la confirmación avisa antes de enviar", () => {
    const confirmacion = preparacionDe();
    render(
      <ConfirmarEnvio
        clienteId="c-1"
        periodo="202610"
        libro={libro}
        operacion="reemplazar"
        confirmacion={{ ...confirmacion, resumen: { ...confirmacion.resumen, avisosMoneda: AVISOS } }}
        sha256Zip={"d".repeat(64)}
        alConfirmado={vi.fn()}
        alCancelar={vi.fn()}
      />,
    );
    expect(screen.getByText(textos.confirmarEnvio.agregadasEnDolares)).toBeTruthy();
    expect(screen.queryByText(ajenos.confirmarEnvio.agregadasEnDolares)).toBeNull();
    expect(screen.queryByText(textos.confirmarEnvio.impactoInexacto)).toBeNull();
  });

  it("el envío hecho conserva el aviso", async () => {
    const ruta = BASE.replace("/compras/", `/${libro}/`);
    instalarFetchEnvios({
      [`GET ${ruta}/${ENVIO_ID}`]: { status: 200, cuerpo: detalleDe({ estado: "sin_errores", avisosMoneda: AVISOS }) },
    });
    render(<EstadoEnvio clienteId="00000000-0000-4000-8000-0000000000c1" periodo="202610" libro={libro} envioId={ENVIO_ID} puedeEnviar={false} />);
    expect(await screen.findByText(textos.envio.agregadasEnDolares)).toBeTruthy();
    expect(screen.queryByText(ajenos.envio.agregadasEnDolares)).toBeNull();
  });
});
