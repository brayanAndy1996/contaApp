import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Autor } from "@contapp/shared";
import type { ContextoCompras, PermisosCompras } from "../../lib/compras";
import { reiniciarSesion } from "../../lib/sesion";
import { BASE, CLIENTE_ID, PERIODO, instalarFetchCompras } from "../../pruebas/compras";
import { MENSAJES_VENTAS } from "../../pruebas/ventas";
import { EstadoPeriodo, calcularSoloLectura } from "./estado-periodo";

// Reabrir un periodo `enviado` (spec 032, U-3, P-10): SUNAT ya tiene esa versión, así que la confirmación avisa y el cuerpo
// lleva `estadoVisto: "enviado"` y `confirmarEnviado: true`. Los textos son literales (no importados del código de producción).

const TODOS: PermisosCompras = { ver: true, descargar: true, clasificar: true, aprobarGenerar: true };
const SIN_APROBAR: PermisosCompras = { ...TODOS, aprobarGenerar: false };
const POST_REABRIR = `POST ${BASE}/estado/reabrir`;
const USUARIO = "00000000-0000-4000-8000-0000000000a1";
const AUTOR: Autor = { id: USUARIO, nombre: "Rosa Quispe", activo: true };
const EN = "2026-12-08T15:30:00.000Z";

function montar(permisos: PermisosCompras, estado: ContextoCompras["estado"] = "enviado") {
  const alCambiar = vi.fn();
  const alRecargar = vi.fn();
  const contexto: ContextoCompras = {
    clienteId: CLIENTE_ID,
    periodo: PERIODO,
    permisos,
    estado,
    soloLectura: calcularSoloLectura({ archivado: false, permisos, estado }),
    recargarFila: async () => undefined,
    recargarFilas: async () => undefined,
    recargarResumen: async () => undefined,
  };
  render(
    <EstadoPeriodo contexto={contexto} archivado={false} en={EN} autor={AUTOR} alCambiar={alCambiar} alRecargar={alRecargar} />,
  );
  return { alCambiar, alRecargar };
}

describe("EstadoPeriodo · periodo enviado a SUNAT (spec 032, U-3)", () => {
  beforeEach(() => reiniciarSesion());
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("el periodo enviado es de solo lectura, con su propio motivo", () => {
    expect(calcularSoloLectura({ archivado: false, permisos: TODOS, estado: "enviado" })).toBe(
      "El periodo ya se envió a SUNAT: reábrelo para modificarlo.",
    );
  });

  it("feliz: avisa «SUNAT ya tiene esa versión» y reabre con estadoVisto enviado y confirmarEnviado true", async () => {
    const f = instalarFetchCompras({
      extra: { [POST_REABRIR]: { status: 200, cuerpo: { estado: "abierto", por: USUARIO, autor: AUTOR, en: EN } } },
    });
    const { alCambiar } = montar(TODOS);
    expect(screen.getByText("Enviado a SUNAT")).toBeTruthy();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Reabrir" }));
    const dialogo = await screen.findByRole("alertdialog");
    expect(dialogo.textContent).toContain("SUNAT ya tiene esa versión");
    expect(f.de(POST_REABRIR)).toHaveLength(0);
    await user.click(within(dialogo).getByRole("button", { name: MENSAJES_VENTAS.confirmar }));

    await vi.waitFor(() => expect(f.de(POST_REABRIR)).toHaveLength(1));
    expect(f.de(POST_REABRIR)[0]!.body).toEqual({ estadoVisto: "enviado", confirmarEnviado: true });
    await vi.waitFor(() => expect(alCambiar).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Periodo reabierto.")).toBeTruthy();
  });

  it("cancelar el aviso no llama al servidor", async () => {
    const f = instalarFetchCompras();
    montar(TODOS);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Reabrir" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: MENSAJES_VENTAS.cancelar }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(f.de(POST_REABRIR)).toHaveLength(0);
  });

  it("error: 409 envio_en_curso se explica y no cambia el estado", async () => {
    instalarFetchCompras({ extra: { [POST_REABRIR]: { status: 409, cuerpo: { codigo: "envio_en_curso" } } } });
    const { alCambiar } = montar(TODOS);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Reabrir" }));
    await user.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: MENSAJES_VENTAS.confirmar }));

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Hay un envío a SUNAT en curso de este periodo: espera a que termine.",
    );
    expect(alCambiar).not.toHaveBeenCalled();
  });

  it("sin sire.aprobar_generar no hay «Reabrir»", () => {
    instalarFetchCompras();
    montar(SIN_APROBAR);
    expect(screen.queryByRole("button", { name: "Reabrir" })).toBeNull();
  });
});
