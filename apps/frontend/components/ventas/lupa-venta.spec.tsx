import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fechaHoraLima } from "../../lib/fechas";
import { MENSAJES_LUPA as LC } from "../../lib/lupa-compras";
import { MENSAJES_LUPA_VENTA as L } from "../../lib/lupa-ventas";
import { reiniciarSesion } from "../../lib/sesion";
import {
  GLOSA_HOSTIL_VENTA,
  comoVentaDto,
  detalleVentaConXml,
  detalleVentaSinXml,
  rutaDetalleVenta,
  rutaSubirXmlVenta,
} from "../../pruebas/lupa-ventas";
import { CLIENTE_ID, PERIODO, V290, V292, V_NC, instalarFetchVentas } from "../../pruebas/ventas";
import { archivoXml } from "../../pruebas/lupa-compras";
import { LupaVenta } from "./lupa-venta";

// Spec 034 · T5 (nivel C; CA-1, CA-2 UI, CA-6, CA-7, CA-8): la lupa de ventas. Un caso feliz y uno de error por
// comportamiento público. El backend (T3, T4) lo implementa otro agente: `fetch` simula el contrato de `DetalleVentaDto`.

beforeEach(() => reiniciarSesion());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const seccionXml = (dialogo: HTMLElement) => within(dialogo).getByRole("region", { name: L.xml.seccion });

function Montaje({
  ventaId,
  orden,
  puedeSubir = true,
  alCerrar = vi.fn(),
}: {
  ventaId: string;
  orden: string[];
  puedeSubir?: boolean;
  alCerrar?: () => void;
}) {
  const [id, setId] = useState(ventaId);
  return (
    <LupaVenta
      clienteId={CLIENTE_ID}
      periodo={PERIODO}
      filas={[V290, V292, V_NC].map(comoVentaDto)}
      orden={orden}
      ventaId={id}
      puedeSubir={puedeSubir}
      alCambiar={setId}
      alCerrar={alCerrar}
    />
  );
}

describe("Lupa de ventas · CA-1 (cabecera y «Sin XML»)", () => {
  it("B001-290 sin XML: Consumidor final, origen, marcas y «Subir XML»", async () => {
    instalarFetchVentas({
      extra: { [rutaDetalleVenta(V290.id)]: { status: 200, cuerpo: detalleVentaSinXml({ ...V290, cuadra: false }) } },
    });
    render(<Montaje ventaId={V290.id} orden={[V290.id]} />);

    const dialogo = await screen.findByRole("dialog", { name: L.tituloModal("B001-290") });
    expect(await within(dialogo).findByText(L.cabecera.consumidorFinal)).toBeTruthy();
    const cabecera = within(dialogo).getByRole("region", { name: L.cabecera.seccion });
    expect(within(cabecera).getByText(L.cabecera.origenes.sire)).toBeTruthy();
    expect(within(cabecera).getByText(L.cabecera.noCuadra)).toBeTruthy();
    expect(within(seccionXml(dialogo)).getByText(L.xml.sinXml)).toBeTruthy();
    expect(within(dialogo).getByLabelText(LC.subir.boton)).toBeTruthy();
    expect(within(dialogo).getByText(LC.items.sinXml)).toBeTruthy();
  });

  it("error: un 404 del detalle muestra un mensaje y «Reintentar», sin datos", async () => {
    instalarFetchVentas({
      extra: { [rutaDetalleVenta(V290.id)]: { status: 404, cuerpo: { codigo: "no_encontrado" } } },
    });
    render(<Montaje ventaId={V290.id} orden={[V290.id]} />);

    expect(await screen.findByRole("button", { name: L.reintentar })).toBeTruthy();
    expect(screen.queryByText(L.cabecera.seccion)).toBeNull();
  });
});

describe("Lupa de ventas · CA-2 (subir y completar sin recargar)", () => {
  it("al subir el XML se vuelve a pedir el detalle y salen ítems, 10 columnas (060a) y la diferencia con texto", async () => {
    let hecho = false;
    const f = instalarFetchVentas({
      extra: {
        [rutaDetalleVenta(V290.id)]: () => ({
          status: 200,
          cuerpo: hecho ? detalleVentaConXml(V290, GLOSA_HOSTIL_VENTA) : detalleVentaSinXml(V290),
        }),
        [rutaSubirXmlVenta(V290.id)]: () => {
          hecho = true;
          return { status: 200, cuerpo: {} };
        },
      },
    });
    const usuario = userEvent.setup();
    render(<Montaje ventaId={V290.id} orden={[V290.id]} />);

    await usuario.upload(await screen.findByLabelText(LC.subir.boton), archivoXml("b001-290.xml", "<Invoice>1</Invoice>"));

    const subido = await screen.findByText(L.xml.subidoEn(fechaHoraLima("2026-10-20T15:00:00.000Z")));
    expect(subido).toBeTruthy();
    expect(f.de(rutaSubirXmlVenta(V290.id))).toHaveLength(1);
    expect(f.de(rutaSubirXmlVenta(V290.id))[0]!.bytes).toBe("<Invoice>1</Invoice>".length);
    expect(f.de(rutaDetalleVenta(V290.id))).toHaveLength(2);
    // CA-7: la glosa con `<script>` sale como texto, sin crear elementos.
    expect(screen.getByText(GLOSA_HOSTIL_VENTA)).toBeTruthy();
    expect(document.querySelector("script")).toBeNull();
    // Las 10 columnas con sus etiquetas de venta; la que difiere lo dice con texto.
    const tabla = screen.getByRole("table", { name: LC.comparacion.tabla });
    for (const etiqueta of Object.values(L.columnas)) expect(within(tabla).getByText(etiqueta)).toBeTruthy();
    expect(within(tabla).getAllByText(LC.comparacion.difiere)).toHaveLength(1);
    expect(screen.getByRole("button", { name: L.xml.descargar })).toBeTruthy();
  });

  it("error: 422 xml_ajeno dice qué campo no coincide y el modal queda como estaba", async () => {
    instalarFetchVentas({
      extra: {
        [rutaDetalleVenta(V290.id)]: { status: 200, cuerpo: detalleVentaSinXml(V290) },
        [rutaSubirXmlVenta(V290.id)]: { status: 422, cuerpo: { codigo: "xml_ajeno", campos: ["numero"] } },
      },
    });
    const usuario = userEvent.setup();
    render(<Montaje ventaId={V290.id} orden={[V290.id]} />);

    await usuario.upload(await screen.findByLabelText(LC.subir.boton), archivoXml());

    expect(await screen.findByText(/no coincide el número/)).toBeTruthy();
    expect(within(seccionXml(screen.getByRole("dialog"))).getByText(L.xml.sinXml)).toBeTruthy();
  });
});

describe("Lupa de ventas · CA-6 (teclado y foco)", () => {
  it("← → recorren el orden de la grilla sin cerrar, Enter no hace nada y Esc cierra y devuelve el foco", async () => {
    instalarFetchVentas({
      extra: {
        [rutaDetalleVenta(V290.id)]: { status: 200, cuerpo: detalleVentaSinXml(V290) },
        [rutaDetalleVenta(V292.id)]: { status: 200, cuerpo: detalleVentaSinXml(V292) },
      },
    });
    const usuario = userEvent.setup();
    const origen = document.createElement("button");
    document.body.appendChild(origen);
    origen.focus();
    const alCerrar = vi.fn();
    const { unmount } = render(<Montaje ventaId={V290.id} orden={[V290.id, V292.id]} alCerrar={alCerrar} />);

    expect(await screen.findByRole("dialog", { name: L.tituloModal("B001-290") })).toBeTruthy();
    await usuario.keyboard("{Enter}");
    expect(alCerrar).not.toHaveBeenCalled();
    await usuario.keyboard("{ArrowRight}");
    expect(await screen.findByRole("dialog", { name: L.tituloModal("B001-292") })).toBeTruthy();
    expect(screen.getByText(L.posicion(2, 2))).toBeTruthy();
    await usuario.keyboard("{ArrowLeft}");
    expect(await screen.findByRole("dialog", { name: L.tituloModal("B001-290") })).toBeTruthy();
    expect(alCerrar).not.toHaveBeenCalled();

    await usuario.keyboard("{Escape}");
    expect(alCerrar).toHaveBeenCalledTimes(1);
    unmount();
    expect(document.activeElement).toBe(origen);
    origen.remove();
  });

  it("error: en la primera venta ← no cambia nada y el botón «anterior» está deshabilitado", async () => {
    instalarFetchVentas({
      extra: { [rutaDetalleVenta(V290.id)]: { status: 200, cuerpo: detalleVentaSinXml(V290) } },
    });
    const usuario = userEvent.setup();
    render(<Montaje ventaId={V290.id} orden={[V290.id]} />);

    await screen.findByRole("dialog", { name: L.tituloModal("B001-290") });
    await usuario.keyboard("{ArrowLeft}");
    expect(screen.getByRole("dialog", { name: L.tituloModal("B001-290") })).toBeTruthy();
    expect((screen.getByRole("button", { name: L.anterior }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("Lupa de ventas · CA-7 (permisos) y CA-8 (tipo sin XML)", () => {
  it("sin permiso de clasificar no se ofrece «Subir XML»", async () => {
    instalarFetchVentas({
      extra: { [rutaDetalleVenta(V290.id)]: { status: 200, cuerpo: detalleVentaSinXml(V290) } },
    });
    render(<Montaje ventaId={V290.id} orden={[V290.id]} puedeSubir={false} />);

    expect(await screen.findByText(L.xml.sinXmlAyuda)).toBeTruthy();
    expect(screen.queryByLabelText(LC.subir.boton)).toBeNull();
  });

  it("un tipo fuera de 01/03/07/08 no ofrece «Subir XML» y dice por qué", async () => {
    instalarFetchVentas({
      extra: {
        [rutaDetalleVenta(V290.id)]: {
          status: 200,
          cuerpo: detalleVentaSinXml(V290, { xml: { estado: "no_aplica" } }),
        },
      },
    });
    render(<Montaje ventaId={V290.id} orden={[V290.id]} />);

    expect(await screen.findByText(L.xml.noAplica)).toBeTruthy();
    expect(screen.queryByLabelText(LC.subir.boton)).toBeNull();
  });
});
