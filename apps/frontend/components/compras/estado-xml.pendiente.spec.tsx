import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MENSAJES_LUPA as L } from "../../lib/lupa-compras";
import { reiniciarSesion } from "../../lib/sesion";
import { C_2056_MIXTA, instalarFetchCompras } from "../../pruebas/compras";
import { contextoDe } from "../../pruebas/contexto-compras";
import { AUTOR_XML, AUTOR_XML_DTO, archivoXml, detalleLupaDe, detalleSinXml, rutaDetalle, rutaSubirXml } from "../../pruebas/lupa-compras";
import { LupaCompra } from "./lupa-compra";

// Spec 034 · T6 (nivel C; CA-9 UI, D-7): una compra en «Pendiente» ofrece «Subir XML» y, tras subir, la lupa muestra el
// XML subido y deja de seguir el trabajo. Caso feliz + error (sin `sire.clasificar` no se ofrece). `fetch` simula el contrato.

// El seguimiento de trabajos no es lo que se prueba: queda inerte y se observa si se aborta.
const seguimientos: AbortSignal[] = [];
vi.mock("../../lib/trabajos", () => ({
  seguirTrabajos: vi.fn(async (o: { senal: AbortSignal }) => {
    seguimientos.push(o.senal);
  }),
}));

beforeEach(() => {
  reiniciarSesion();
  seguimientos.length = 0;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const A = C_2056_MIXTA;
const PENDIENTE = detalleSinXml(A, { estado: "pendiente" });

function montar(contexto = contextoDe()) {
  render(
    <LupaCompra
      contexto={contexto}
      filas={[A]}
      orden={[A.id]}
      compraId={A.id}
      alCambiar={vi.fn()}
      alCerrar={vi.fn()}
    />,
  );
  return userEvent.setup();
}

describe("«Pendiente» ofrece «Subir XML» (CA-9, D-7)", () => {
  it("caso feliz: sube en «Pendiente», recarga el detalle, muestra el XML y deja de seguir el trabajo", async () => {
    const subido = detalleLupaDe(A, {
      xml: { estado: "disponible", origen: "subido", subidoPor: AUTOR_XML, autor: AUTOR_XML_DTO, subidoEn: "2026-10-20T15:00:00.000Z" },
    });
    let hecho = false;
    const f = instalarFetchCompras({
      extra: {
        [rutaDetalle(A.id)]: () => ({ status: 200, cuerpo: hecho ? subido : PENDIENTE }),
        [rutaSubirXml(A.id)]: () => {
          hecho = true;
          return { status: 200, cuerpo: subido };
        },
      },
    });
    const usuario = montar();

    expect(await screen.findByText(L.xml.pendiente)).toBeTruthy();
    await usuario.upload(screen.getByLabelText(L.subir.boton), archivoXml());

    expect(await screen.findByText(/^XML subido por Rosa Quispe el /)).toBeTruthy();
    expect(f.de(rutaSubirXml(A.id))).toHaveLength(1);
    expect(f.de(rutaDetalle(A.id))).toHaveLength(2);
    expect(screen.queryByText(L.xml.pendiente)).toBeNull();
    expect(seguimientos.length).toBeGreaterThan(0);
    expect(seguimientos.every((s) => s.aborted)).toBe(true);
  });

  it("error: sin `sire.clasificar` «Pendiente» no ofrece «Subir XML»", async () => {
    instalarFetchCompras({ extra: { [rutaDetalle(A.id)]: { status: 200, cuerpo: PENDIENTE } } });
    montar(contextoDe({ permisos: { clasificar: false } }));
    expect(await screen.findByText(L.xml.pendiente)).toBeTruthy();
    expect(screen.queryByLabelText(L.subir.boton)).toBeNull();
  });
});
