import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reiniciarSesion } from "../../../lib/sesion";
import { MENSAJES_ACCESO, asentar, esperarFila } from "../../../pruebas/acceso";
import { ESTUDIOS_036 } from "../../../pruebas/estudios-036";
import { PLANES } from "../../../pruebas/planes";
import {
  crearRouterFalso,
  instalarFetchFalso,
  sesionDe,
  type Manejador,
} from "../../../pruebas/soporte";

const router = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
  back: vi.fn(),
  forward: vi.fn(),
  prefetch: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/admin",
  useSearchParams: () => new URLSearchParams(),
}));

import AdminEstudios from "./page";

// Spec 032 (T22d, D-35): interruptor «Envío a SUNAT» por estudio en /admin. El estado sale de `escrituraSire` de
// `GET /plataforma/estudios`. Encender o apagar pide confirmación y llama a `PUT /plataforma/estudios/:id/escritura-sire`
// `{ habilitada }` con CSRF. Estudio Uno viene encendido; Estudio Dos, apagado. El servidor decide (403 sin segundo factor).

const PUT_DOS = "PUT /api/plataforma/estudios/t-dos/escritura-sire";
const PUT_UNO = "PUT /api/plataforma/estudios/t-uno/escritura-sire";

function rutas(extra: Record<string, Manejador> = {}): Record<string, Manejador> {
  return {
    "GET /api/auth/sesion": { status: 200, cuerpo: sesionDe(null, "csrf-admin") },
    "GET /api/plataforma/yo": { status: 200, cuerpo: { admin: true } },
    "GET /api/plataforma/estudios": { status: 200, cuerpo: ESTUDIOS_036 },
    "GET /api/plataforma/planes": { status: 200, cuerpo: PLANES },
    ...extra,
  };
}

describe("/admin · interruptor «Envío a SUNAT» (032 T22d)", () => {
  beforeEach(() => {
    Object.assign(router, crearRouterFalso());
    reiniciarSesion();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("muestra Encendido o Apagado por estudio y la nota de SIRE_ESCRITURA=http", async () => {
    instalarFetchFalso(rutas());
    render(<AdminEstudios />);
    const uno = await esperarFila("Estudio Uno");
    const dos = await esperarFila("Estudio Dos");
    expect(within(uno).getByText("Envío a SUNAT: Encendido")).toBeTruthy();
    expect(within(dos).getByText("Envío a SUNAT: Apagado")).toBeTruthy();
    expect(within(uno).getByRole("switch", { name: /Envío a SUNAT/ }).getAttribute("aria-checked")).toBe("true");
    expect(within(dos).getByRole("switch", { name: /Envío a SUNAT/ }).getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText(/SIRE_ESCRITURA=http/)).toBeTruthy();
  });

  it("caso feliz: encender pide confirmación, hace PUT { habilitada: true } con CSRF, avisa y recarga", async () => {
    const f = instalarFetchFalso(rutas({ [PUT_DOS]: { status: 200, cuerpo: { habilitada: true } } }));
    render(<AdminEstudios />);
    const user = userEvent.setup();
    const dos = await esperarFila("Estudio Dos");
    await user.click(within(dos).getByRole("switch", { name: /Envío a SUNAT/ }));

    const dialogo = await screen.findByRole("dialog");
    expect(within(dialogo).getByText("¿Encender el envío real a SUNAT para Estudio Dos?")).toBeTruthy();
    expect(f.de(PUT_DOS)).toHaveLength(0); // nada se envía sin confirmar

    await user.click(within(dialogo).getByRole("button", { name: "Encender" }));
    expect(await screen.findByText("Envío a SUNAT encendido para Estudio Dos.")).toBeTruthy();
    const [llamada] = f.de(PUT_DOS);
    expect(llamada?.body).toEqual({ habilitada: true });
    expect(llamada?.headers["x-csrf-token"]).toBe("csrf-admin");
    expect(llamada?.headers["x-estudio"]).toBeUndefined();
    await vi.waitFor(() => expect(f.de("GET /api/plataforma/estudios")).toHaveLength(2));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("apagar pregunta por el apagado y envía { habilitada: false }", async () => {
    const f = instalarFetchFalso(rutas({ [PUT_UNO]: { status: 200, cuerpo: { habilitada: false } } }));
    render(<AdminEstudios />);
    const user = userEvent.setup();
    await user.click(within(await esperarFila("Estudio Uno")).getByRole("switch", { name: /Envío a SUNAT/ }));
    const dialogo = await screen.findByRole("dialog");
    expect(within(dialogo).getByText("¿Apagar el envío real a SUNAT para Estudio Uno?")).toBeTruthy();
    await user.click(within(dialogo).getByRole("button", { name: "Apagar" }));
    expect(await screen.findByText("Envío a SUNAT apagado para Estudio Uno.")).toBeTruthy();
    expect(f.de(PUT_UNO)[0]?.body).toEqual({ habilitada: false });
  });

  it("cancelar no envía nada y cierra el diálogo", async () => {
    const f = instalarFetchFalso(rutas());
    render(<AdminEstudios />);
    const user = userEvent.setup();
    await user.click(within(await esperarFila("Estudio Dos")).getByRole("switch", { name: /Envío a SUNAT/ }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancelar" }));
    await asentar();
    expect(f.de(PUT_DOS)).toHaveLength(0);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each([
    [403, { codigo: "segundo_factor_requerido" }, "Verifica tu segundo factor para cambiar el envío a SUNAT."],
    [403, { codigo: "permiso_denegado" }, MENSAJES_ACCESO.sinPermiso],
    [404, { codigo: "no_encontrado" }, MENSAJES_ACCESO.noEncontrado],
    [500, { codigo: "fallo_interno" }, MENSAJES_ACCESO.errorGeneral],
  ])("error %i (%j) → mensaje claro sin eco del servidor; el estado no cambia", async (status, cuerpo, mensaje) => {
    const f = instalarFetchFalso(rutas({ [PUT_DOS]: { status, cuerpo } }));
    // El 403 de segundo factor lleva a /cuenta/seguridad desde api(): aquí solo se comprueba el aviso.
    vi.stubGlobal("location", { pathname: "/admin", assign: vi.fn() });
    render(<AdminEstudios />);
    const user = userEvent.setup();
    const dos = await esperarFila("Estudio Dos");
    await user.click(within(dos).getByRole("switch", { name: /Envío a SUNAT/ }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Encender" }));
    const alerta = await screen.findByRole("alert");
    expect(within(alerta).getByText(mensaje)).toBeTruthy();
    expect(alerta.textContent).not.toContain((cuerpo as { codigo: string }).codigo);
    expect(f.de(PUT_DOS)).toHaveLength(1);
    expect(within(await esperarFila("Estudio Dos")).getByText("Envío a SUNAT: Apagado")).toBeTruthy();
    expect(screen.queryByText(/encendido para/)).toBeNull();
  });
});
