import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MENSAJES_LUPA as LC } from "../../lib/lupa-compras";
import { MENSAJES_LUPA_VENTA as L } from "../../lib/lupa-ventas";
import { reiniciarSesion } from "../../lib/sesion";
import { comoVentaDto, detalleVentaSinXml, rutaDetalleVenta } from "../../pruebas/lupa-ventas";
import { CLIENTE_ID, PERIODO, TEXTOS_059B as T, V290, instalarFetchVentas, type VentaVista } from "../../pruebas/ventas";
import { LupaVenta } from "./lupa-venta";

// Spec 059b · C7 (plan, «Pantalla»): en una venta corregida, la columna «SIRE» de la comparación de la lupa se titula
// «Corregida» (sale de `cabecera.corregida` del detalle). La lupa de compras no cambia.

beforeEach(() => reiniciarSesion());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function cabecerasDe(v: VentaVista) {
  instalarFetchVentas({ extra: { [rutaDetalleVenta(v.id)]: { status: 200, cuerpo: detalleVentaSinXml(v) } } });
  render(
    <LupaVenta
      clienteId={CLIENTE_ID}
      periodo={PERIODO}
      filas={[comoVentaDto(v)]}
      orden={[v.id]}
      ventaId={v.id}
      puedeSubir={false}
      alCambiar={vi.fn()}
      alCerrar={vi.fn()}
    />,
  );
  const tabla = await screen.findByRole("table", { name: LC.comparacion.tabla });
  return within(tabla)
    .getAllByRole("columnheader")
    .map((c) => c.textContent);
}

describe("Lupa de ventas · venta corregida (059b)", () => {
  it("corregida: la columna de los montos vigentes se titula «Corregida», no «SIRE»", async () => {
    const cabeceras = await cabecerasDe({ ...V290, version: 2, corregida: true });
    expect(cabeceras).toContain(T.insigniaCorregida);
    expect(cabeceras).not.toContain(LC.comparacion.sire);
    expect(screen.getByRole("dialog", { name: L.tituloModal("B001-290") })).toBeTruthy();
  });

  it("sin corregir (o devuelta al original) sigue diciendo «SIRE»", async () => {
    const cabeceras = await cabecerasDe({ ...V290, version: 3, corregida: false });
    expect(cabeceras).toContain(LC.comparacion.sire);
    expect(cabeceras).not.toContain(T.insigniaCorregida);
  });
});
