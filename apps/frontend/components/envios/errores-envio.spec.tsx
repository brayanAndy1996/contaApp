import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reiniciarSesion } from "../../lib/sesion";
import { rutaSesion } from "../../pruebas/acceso";
import {
  BASE,
  BASE_VENTAS,
  CLIENTE_ID,
  ENVIO_ID,
  MENSAJES_ENVIO as M,
  PERIODO,
  TEXTO_HOSTIL,
  errorSunat,
} from "../../pruebas/envios";
import { ErroresEnvio } from "./errores-envio";

// Errores de SUNAT de un envío (spec 032, T6; R-8, P-8, CA-6, CA-7, CA-11). Contrato:
// <ErroresEnvio clienteId periodo libro envioId errores omitidos hayReporte />
//  - `errores` = hasta MAX_ERRORES_ENVIO (200) de `errorSunatEnvioSchema` {cod, mensaje, linea|null}; `omitidos` = erroresOmitidos.
//  - Sin errores y sin reporte no dibuja nada. Todo texto de SUNAT va como texto (nunca HTML).
//  - «Descargar reporte de errores» (solo con `hayReporte`) pide `GET …/envios/:envioId/reporte` con las cabeceras de sesión,
//    guarda el adjunto con el nombre de `Content-Disposition` y nunca interpreta su contenido.

const RUTA_REPORTE = `${BASE}/${ENVIO_ID}/reporte`;

function montar(o: { errores?: unknown[]; omitidos?: number; hayReporte?: boolean; libro?: "compras" | "ventas" } = {}) {
  return render(
    <ErroresEnvio
      clienteId={CLIENTE_ID}
      periodo={PERIODO}
      libro={o.libro ?? "compras"}
      envioId={ENVIO_ID}
      errores={(o.errores ?? [errorSunat()]) as never}
      omitidos={o.omitidos ?? 0}
      hayReporte={o.hayReporte ?? false}
    />,
  );
}

/** `fetch` con sesión simulada; el reporte responde con bytes o con un error. */
function conReporte(respuesta: () => Response) {
  const sesion = rutaSesion()["GET /api/auth/sesion"] as { cuerpo: unknown };
  const pedidos: { url: string; headers: Headers }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (entrada: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof entrada === "string" ? entrada : String(entrada);
      if (url === "/api/auth/sesion") return Response.json(sesion.cuerpo);
      pedidos.push({ url, headers: new Headers(init?.headers) });
      return respuesta();
    }),
  );
  return pedidos;
}

describe("ErroresEnvio (spec 032 T6)", () => {
  const crearUrl = vi.fn(() => "blob:reporte-1");
  const revocarUrl = vi.fn();
  const clics: { descarga: string; href: string }[] = [];

  beforeEach(() => {
    reiniciarSesion();
    clics.length = 0;
    crearUrl.mockClear();
    revocarUrl.mockClear();
    Object.assign(URL, { createObjectURL: crearUrl, revokeObjectURL: revocarUrl });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clics.push({ descarga: this.download, href: this.href });
    });
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("sin errores y sin reporte no dibuja nada", () => {
    const { container } = montar({ errores: [], hayReporte: false });
    expect(container.textContent).toBe("");
  });

  it("lista cada error como «cod · mensaje» y la línea cuando la hay", () => {
    montar({
      errores: [
        errorSunat({ cod: "1026", mensaje: "Periodo inválido", linea: 3 }),
        errorSunat({ cod: "1044", mensaje: "Nombre de archivo inválido", linea: null }),
      ],
    });
    expect(screen.getByRole("heading", { name: M.tituloErrores })).toBeTruthy();
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]!.textContent).toContain(M.error("1026", "Periodo inválido"));
    expect(within(items[0]!).getByText(M.linea(3))).toBeTruthy();
    expect(items[1]!.textContent).toContain(M.error("1044", "Nombre de archivo inválido"));
    expect(within(items[1]!).queryByText(/Línea/)).toBeNull();
  });

  it.each([
    [1, "Y 1 error más que no se muestra."],
    [35, "Y 35 errores más que no se muestran."],
  ])("omitidos %i: avisa «%s»", (n, texto) => {
    montar({ omitidos: n });
    expect(screen.getByText(texto)).toBeTruthy();
    expect(M.erroresOmitidos(n)).toBe(texto);
  });

  it("sin omitidos no avisa de omitidos", () => {
    montar({ omitidos: 0 });
    expect(screen.queryByText(/más que no se muestra/)).toBeNull();
  });

  it("200 errores se muestran todos (tope de R-8)", () => {
    montar({ errores: Array.from({ length: 200 }, (_v, i) => errorSunat({ cod: "1026", linea: i + 1 })) });
    expect(screen.getAllByRole("listitem")).toHaveLength(200);
  });

  it("texto hostil (HTML, scripts, 500 caracteres) se muestra como texto y no rompe nada (R-8)", () => {
    const largo = "x".repeat(500);
    montar({ errores: [errorSunat({ mensaje: TEXTO_HOSTIL }), errorSunat({ cod: "1030", mensaje: largo })] });
    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByText(M.error("1024", TEXTO_HOSTIL))).toBeTruthy();
    expect(screen.getByText(M.error("1030", largo))).toBeTruthy();
  });

  it("sin reporte no ofrece descarga", () => {
    montar({ hayReporte: false });
    expect(screen.queryByRole("button", { name: M.descargarReporte })).toBeNull();
  });

  it("con reporte y sin errores legibles ofrece solo la descarga", () => {
    montar({ errores: [], hayReporte: true });
    expect(screen.getByRole("button", { name: M.descargarReporte })).toBeTruthy();
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
  });

  it("feliz: «Descargar reporte de errores» pide el adjunto con la sesión del estudio y lo guarda con su nombre", async () => {
    const pedidos = conReporte(
      () =>
        new Response("zip", {
          status: 200,
          headers: { "content-type": "application/zip", "content-disposition": 'attachment; filename="reporte-errores.zip"' },
        }),
    );
    montar({ hayReporte: true });
    await userEvent.setup().click(screen.getByRole("button", { name: M.descargarReporte }));

    await vi.waitFor(() => expect(clics).toHaveLength(1));
    expect(pedidos).toHaveLength(1);
    expect(pedidos[0]!.url).toBe(RUTA_REPORTE);
    expect(pedidos[0]!.headers.get("x-estudio")).toBeTruthy();
    expect(clics[0]!.descarga).toBe("reporte-errores.zip");
    expect(clics[0]!.href).toBe("blob:reporte-1");
    expect(revocarUrl).toHaveBeenCalledWith("blob:reporte-1");
  });

  it("ventas: pide el reporte a la ruta de ventas", async () => {
    const pedidos = conReporte(() => new Response("zip", { status: 200 }));
    montar({ hayReporte: true, libro: "ventas" });
    await userEvent.setup().click(screen.getByRole("button", { name: M.descargarReporte }));
    await vi.waitFor(() => expect(pedidos).toHaveLength(1));
    expect(pedidos[0]!.url).toBe(`${BASE_VENTAS}/${ENVIO_ID}/reporte`);
  });

  it.each([404, 500])("un %i al descargar da el aviso del reporte y no guarda nada", async (status) => {
    conReporte(() => Response.json({ codigo: "x", detalle: "canario-secreto" }, { status }));
    montar({ hayReporte: true });
    await userEvent.setup().click(screen.getByRole("button", { name: M.descargarReporte }));

    expect((await screen.findByRole("alert")).textContent).toBe(M.errorReporte);
    expect(clics).toHaveLength(0);
    expect(crearUrl).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toContain("canario-secreto");
  });
});
