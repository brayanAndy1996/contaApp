import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reiniciarSesion } from "../../lib/sesion";
import { rutaSesion, yoDe } from "../../pruebas/acceso";
import { CLIENTE_BUZON, MENSAJE_ID, detalleBuzon, rutaDetalle } from "../../pruebas/buzon";
import { instalarFetchFalso } from "../../pruebas/soporte";
import { DetalleMensaje } from "./detalle-mensaje";

// Spec 075 (T11; B-8, CA-7, CA-8). Constancias legibles en el detalle del mensaje. Valores sintéticos.

const AVISO = "Este mensaje llegó con un formato que ContApp aún no muestra. Ábrelo en SOL para verlo.";

function montar(contenido: string) {
  instalarFetchFalso({
    ...rutaSesion(),
    "GET /api/acceso/yo": { status: 200, cuerpo: yoDe("admin", ["clientes.ver", "buzon.ver"]) },
    [rutaDetalle()]: { status: 200, cuerpo: detalleBuzon({ contenido }) },
  });
  render(<DetalleMensaje clienteId={CLIENTE_BUZON} mensajeId={MENSAJE_ID} />);
}

describe("<DetalleMensaje /> · constancias (spec 075)", () => {
  beforeEach(() => reiniciarSesion());
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("una constancia en JSON se lee como texto, sin llaves ni datos internos", async () => {
    montar(
      JSON.stringify({
        numero: "RESOLUCION COACTIVA N° 0000000000001",
        fecha_deposito: "01/12/2026",
        nombre: "EMPRESA DE PRUEBA SAC",
        numruc: "20100000001",
        interno: "dato-interno-canario",
      }),
    );
    const constancia = await screen.findByRole("region", { name: "Constancia de Notificación" });
    expect(constancia.textContent).toContain("RESOLUCION COACTIVA N° 0000000000001");
    expect(constancia.textContent).toContain("Fecha de depósito: 01/12/2026");
    expect(constancia.textContent).toContain("Destinatario: EMPRESA DE PRUEBA SAC (RUC 20100000001)");
    expect(document.body.textContent).not.toMatch(/[{}]|fecha_deposito|dato-interno-canario/);
  });

  it("otro JSON muestra el aviso, nunca el crudo", async () => {
    montar('{"otro":"dato-interno-canario"}');
    expect(await screen.findByText(AVISO)).toBeTruthy();
    expect(document.body.textContent).not.toContain("dato-interno-canario");
  });

  it("HTML dentro de la constancia queda como texto", async () => {
    montar(JSON.stringify({ numero: "<img src=x onerror=alert(1)>", fecha_deposito: "<script>alert(2)</script>" }));
    const constancia = await screen.findByRole("region", { name: "Constancia de Notificación" });
    expect(constancia.textContent).toContain("<img src=x onerror=alert(1)>");
    expect(constancia.textContent).toContain("<script>alert(2)</script>");
    expect(constancia.querySelector("img, script")).toBeNull();
  });
});
