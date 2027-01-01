import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LecturaBuzonDto } from "../../lib/clientes";
import { reiniciarSesion } from "../../lib/sesion";
import { MENSAJES_ACCESO, asentar, rutaSesion, yoDe } from "../../pruebas/acceso";
import { instalarFetchFalso, type Manejador } from "../../pruebas/soporte";
import { ActivarBuzon } from "./activar-buzon";

// Spec 075 (T11; A-2, A-3). Casilla «Activar buzón» de la ficha del cliente.

const RUTA = "PUT /api/clientes/c-1/buzon/lectura-completa";
const AVISO =
  "ContApp abrirá en SUNAT todos los mensajes de este cliente, también los no leídos. SUNAT los marcará como leídos y eso no se deshace. Confirmo que el titular autoriza esta lectura.";
const INACTIVA: LecturaBuzonDto = { activa: false, activadaPor: null, activadaEn: null };
const ACTIVA: LecturaBuzonDto = { activa: true, activadaPor: "Ana Prueba", activadaEn: "2026-11-11T17:28:00.000Z" };

function instalar(permisos: string[], guardar?: Manejador) {
  return instalarFetchFalso({
    ...rutaSesion(),
    "GET /api/acceso/yo": { status: 200, cuerpo: yoDe("admin", permisos) },
    ...(guardar ? { [RUTA]: guardar } : {}),
  });
}

function Anfitrion({ inicial, archivado }: { inicial: LecturaBuzonDto; archivado: boolean }) {
  const [lectura, setLectura] = useState(inicial);
  return <ActivarBuzon clienteId="c-1" archivado={archivado} lectura={lectura} onCambio={setLectura} />;
}

function montar(inicial = INACTIVA, archivado = false) {
  const usuario = userEvent.setup();
  render(<Anfitrion inicial={inicial} archivado={archivado} />);
  const casilla = screen.getByRole("checkbox", { name: "Activar buzón" }) as HTMLInputElement;
  return { usuario, casilla };
}

const habilitada = (casilla: HTMLInputElement) => vi.waitFor(() => expect(casilla.disabled).toBe(false));
const PERMISOS = ["clientes.ver", "buzon.ver", "buzon.autorizar_lectura"];

describe("<ActivarBuzon />", () => {
  beforeEach(() => reiniciarSesion());
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("marcar pide confirmación; al confirmar envía la autorización y muestra quién y cuándo", async () => {
    const f = instalar(PERMISOS, { status: 200, cuerpo: ACTIVA });
    const { usuario, casilla } = montar();
    await habilitada(casilla);

    await usuario.click(casilla);
    const dialogo = await screen.findByRole("dialog");
    expect(dialogo.textContent).toContain(AVISO);
    expect(f.de(RUTA)).toHaveLength(0);
    await usuario.click(within(dialogo).getByRole("button", { name: "Confirmar" }));

    expect(await screen.findByText("Activado por Ana Prueba el 11/11/26, 12:28 p. m.")).toBeTruthy();
    expect(casilla.checked).toBe(true);
    expect(f.de(RUTA)).toHaveLength(1);
    expect(f.de(RUTA)[0]!.body).toEqual({ activa: true, confirmo: true });
  });

  it("«Cancelar» no envía nada y la casilla sigue desmarcada", async () => {
    const f = instalar(PERMISOS);
    const { usuario, casilla } = montar();
    await habilitada(casilla);
    await usuario.click(casilla);
    await usuario.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancelar" }));

    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(casilla.checked).toBe(false);
    expect(f.de(RUTA)).toHaveLength(0);
  });

  it("desmarcar desactiva sin diálogo", async () => {
    const f = instalar(PERMISOS, { status: 200, cuerpo: INACTIVA });
    const { usuario, casilla } = montar(ACTIVA);
    await habilitada(casilla);
    await usuario.click(casilla);

    await vi.waitFor(() => expect(casilla.checked).toBe(false));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(f.de(RUTA)[0]!.body).toEqual({ activa: false });
  });

  it("un error del servidor se avisa y la casilla no cambia", async () => {
    instalar(PERMISOS, { status: 403, cuerpo: { codigo: "sin_permiso" } });
    const { usuario, casilla } = montar();
    await habilitada(casilla);
    await usuario.click(casilla);
    await usuario.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Confirmar" }));

    expect((await screen.findByRole("alert")).textContent).toBe(MENSAJES_ACCESO.sinPermiso);
    expect(casilla.checked).toBe(false);
  });

  it.each([
    ["sin el permiso", ["clientes.ver", "buzon.ver"], false, ACTIVA],
    ["con el cliente archivado y la casilla desmarcada", PERMISOS, true, INACTIVA],
  ])("%s la casilla se ve deshabilitada", async (_caso, permisos, archivado, inicial) => {
    const f = instalar(permisos);
    const { casilla } = montar(inicial, archivado);
    await asentar();
    expect(casilla.disabled).toBe(true);
    expect(casilla.checked).toBe(inicial.activa);
    expect(f.de(RUTA)).toHaveLength(0);
  });

  // T14-2: revocar la autorización siempre es posible, también con el cliente archivado.
  it("con el cliente archivado y la casilla activa se puede desactivar", async () => {
    const f = instalar(PERMISOS, { status: 200, cuerpo: INACTIVA });
    const { usuario, casilla } = montar(ACTIVA, true);
    await habilitada(casilla);
    await usuario.click(casilla);

    await vi.waitFor(() => expect(casilla.checked).toBe(false));
    expect(f.de(RUTA)[0]!.body).toEqual({ activa: false });
    expect(casilla.disabled).toBe(true);
  });
});
