import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MENSAJES_LUPA as LC } from "../../lib/lupa-compras";
import { reiniciarSesion } from "../../lib/sesion";
import { comoVentaDto, detalleVentaConXml, detalleVentaSinXml, rutaDetalleVenta } from "../../pruebas/lupa-ventas";
import {
  CLIENTE_ID,
  MENSAJES_VENTAS as M,
  PERIODO,
  TEXTOS_060 as X,
  instalarFetchVentas,
  ventaDe,
} from "../../pruebas/ventas";
import { LupaVenta } from "./lupa-venta";

// Spec 060a · T10 (R-8; alcance: FOB y gratuitas «solo se ven en lupa y Excel»).
// CONTRATO que fija para T11: las filas `sinComparar` dicen «No se compara» (texto de la lupa de compras); FOB y gratuitas
// se muestran con su etiqueta (`TEXTOS_060`) junto a su monto o a «Sin dato», nunca un 0.00 inventado.

beforeEach(() => reiniciarSesion());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const V = ventaDe({
  tipo: "01",
  serie: "F001",
  numero: "2",
  baseGravada: "0.00",
  igv: "0.00",
  exportacion: "2000.00",
  baseIvap: "500.00",
  ivap: "20.00",
  total: "2520.00",
});

async function abrir(cuerpo: unknown): Promise<HTMLElement> {
  instalarFetchVentas({ extra: { [rutaDetalleVenta(V.id)]: { status: 200, cuerpo } } });
  render(
    <LupaVenta
      clienteId={CLIENTE_ID}
      periodo={PERIODO}
      filas={[comoVentaDto(V)]}
      orden={[V.id]}
      ventaId={V.id}
      puedeSubir
      alCambiar={vi.fn()}
      alCerrar={vi.fn()}
    />,
  );
  const dialogo = await screen.findByRole("dialog");
  await within(dialogo).findByRole("table", { name: LC.comparacion.tabla });
  return dialogo;
}

describe("060a · lupa: exportación e IVAP sin comparar (R-8)", () => {
  it.each([
    [M.campos.exportacion, /2,000\.00/],
    [M.campos.baseIvap, /500\.00/],
    [M.campos.ivap, /20\.00/],
  ])("con XML, «%s» muestra el monto y «No se compara», sin marcar diferencia", async (titulo, monto) => {
    const dialogo = await abrir(detalleVentaConXml(V));
    const fila = within(dialogo).getByRole("rowheader", { name: titulo }).closest("tr")!;
    expect(fila.textContent).toMatch(monto);
    expect(within(fila).getByText(LC.comparacion.sinComparar)).toBeTruthy();
    expect(within(fila).queryByText(LC.comparacion.sinXml)).toBeNull();
    expect(fila.dataset.difiere).toBe("false");
  });

  it("las demás columnas se siguen comparando", async () => {
    const dialogo = await abrir(detalleVentaConXml(V));
    const igv = within(dialogo).getByRole("rowheader", { name: M.campos.igv }).closest("tr")!;
    expect(within(igv).getByText(LC.comparacion.difiere)).toBeTruthy();
  });
});

describe("060a · lupa: valor FOB y operaciones gratuitas", () => {
  /** El par etiqueta y valor comparten contenedor (como los datos de la cabecera). */
  const junto = (dialogo: HTMLElement, titulo: string) => within(dialogo).getByText(titulo).parentElement!.textContent!;

  it("con dato, cada uno muestra su monto", async () => {
    const dialogo = await abrir(detalleVentaSinXml(V, { informativos: { valorFob: "1500.00", opGratuitas: "250.00" } }));
    expect(junto(dialogo, X.valorFob)).toMatch(/1,?500\.00/);
    expect(junto(dialogo, X.valorFob)).not.toContain("250.00");
    expect(junto(dialogo, X.opGratuitas)).toContain("250.00");
  });

  it("sin dato se dice «Sin dato», nunca 0.00; el que llega en 0.00 sí se muestra", async () => {
    const dialogo = await abrir(detalleVentaSinXml(V, { informativos: { valorFob: null, opGratuitas: "0.00" } }));
    expect(junto(dialogo, X.valorFob)).toContain(X.sinDato);
    expect(junto(dialogo, X.valorFob)).not.toContain("0.00");
    expect(junto(dialogo, X.opGratuitas)).toContain("0.00");
    expect(junto(dialogo, X.opGratuitas)).not.toContain(X.sinDato);
  });
});
