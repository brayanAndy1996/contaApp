import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reiniciarSesion } from "../../lib/sesion";
import { yoDe } from "../../pruebas/acceso";
import {
  ADJUNTO_ID,
  CLIENTE_BUZON,
  MENSAJES_BUZON as M,
  MENSAJE_ID,
  adjuntoBuzon,
  detalleBuzon,
  filaBuzon,
  hrefAdjunto,
  rutaDetalle,
} from "../../pruebas/buzon";
import { uuidDe } from "../../pruebas/compras";
import { instalarFetchFalso, sesionDe } from "../../pruebas/soporte";
import { DetalleMensaje } from "./detalle-mensaje";
import { ListaMensajes } from "./lista-mensajes";

// Spec 046 · T14-2 (decisión del usuario 2026-12-10, opción a). SOL real solo da nombre y tamaño de los adjuntos:
//  - Bandeja: el asunto lleva el conteo declarado («1 adjunto», «2 adjuntos»); sin adjuntos, nada.
//  - Detalle: un adjunto `descargable: false` con `omitido: "no_descargable"` muestra nombre, tamaño (si lo hay) y
//    «No descargable desde ContApp: ábrelo en SOL», sin enlace ni botón de descarga; el descargable sigue como en 023.

beforeEach(() => reiniciarSesion());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function instalar(detalle: unknown) {
  return instalarFetchFalso({
    "GET /api/auth/sesion": { status: 200, cuerpo: sesionDe({ id: "e-a", nombre: "Estudio Alfa" }) },
    "GET /api/acceso/yo": { status: 200, cuerpo: yoDe("contador", ["clientes.ver", "buzon.ver"]) },
    [rutaDetalle()]: { status: 200, cuerpo: detalle },
  });
}

const enlacesDescarga = () => screen.queryAllByRole("link").filter((a) => a.getAttribute("href")?.includes("/adjuntos/"));

describe("046 T14-2 · bandeja: conteo de adjuntos", () => {
  it("cada fila dice cuántos adjuntos declara SUNAT; sin adjuntos no dice nada", () => {
    const dos = filaBuzon({ id: uuidDe(46, 1), asunto: "Notificación con anexos", adjuntosDeclarados: 2 });
    const uno = filaBuzon({ id: uuidDe(46, 2), asunto: "Notificación con un anexo", adjuntosDeclarados: 1 });
    const cero = filaBuzon({ id: uuidDe(46, 3), asunto: "Comunicado sin anexos", adjuntosDeclarados: 0 });
    render(<ListaMensajes mensajes={[dos, uno, cero]} />);
    const fila = (t: string) => screen.getAllByRole("row").find((r) => r.textContent?.includes(t))!;
    expect(within(fila("Notificación con anexos")).getByText(M.conteoAdjuntos(2))).toBeTruthy();
    expect(within(fila("Notificación con un anexo")).getByText(M.conteoAdjuntos(1))).toBeTruthy();
    expect(fila("Comunicado sin anexos").textContent).not.toMatch(/adjunto/);
    expect(M.conteoAdjuntos(1)).toBe("1 adjunto");
    expect(M.conteoAdjuntos(2)).toBe("2 adjuntos");
  });
});

describe("046 T14-2 · detalle: adjuntos no descargables", () => {
  it("nombre, tamaño y el aviso «ábrelo en SOL», sin enlace de descarga; el descargable sigue siendo enlace", async () => {
    const nd = adjuntoBuzon({ id: uuidDe(46, 11), nombre: "anexo-sintetico.pdf", mime: null, tamano: 87_040, omitido: "no_descargable" });
    const ndSinTamano = adjuntoBuzon({ id: uuidDe(46, 12), nombre: "otro-sintetico.zip", mime: null, tamano: 0, omitido: "no_descargable" });
    instalar(detalleBuzon({ contenido: "Ver anexos.", adjuntos: [nd, ndSinTamano, adjuntoBuzon()] }));
    render(<DetalleMensaje clienteId={CLIENTE_BUZON} mensajeId={MENSAJE_ID} />);

    const enlace = await screen.findByRole("link", { name: /resolucion\.pdf/ });
    expect(enlace.getAttribute("href")).toBe(hrefAdjunto(ADJUNTO_ID));
    expect(enlacesDescarga()).toHaveLength(1);

    const item = screen.getByText("anexo-sintetico.pdf").closest("li")!;
    expect(item.textContent).toContain("85 KB");
    expect(item.textContent).toContain("No descargable desde ContApp: ábrelo en SOL");
    expect(within(item).queryByRole("link")).toBeNull();
    expect(within(item).queryByRole("button")).toBeNull();

    const otro = screen.getByText("otro-sintetico.zip").closest("li")!;
    expect(otro.textContent).toContain(M.omitido.no_descargable);
    expect(otro.textContent).not.toMatch(/\d+ (B|KB|MB)\b/); // sin tamaño declarado no se inventa uno
    expect(within(otro).queryByRole("link")).toBeNull();
  });
});
