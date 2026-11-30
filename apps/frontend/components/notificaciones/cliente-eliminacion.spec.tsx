import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { destinoDe, notificacionDeFila, type NotificacionVista } from "../../lib/notificaciones";
import { reiniciarSesion } from "../../lib/sesion";
import { TEXTO_HOSTIL } from "../../pruebas/compras";
import {
  crearRouterFalso,
  instalarFetchFalso,
  sesionDe,
  type Manejador,
} from "../../pruebas/soporte";
import { Campana } from "./campana";
import { textoNotificacion } from "./texto-notificacion";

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
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

// Spec 037 · T6 (rojo; CA-12, D-7). Campana de `cliente_eliminacion`: las tres fases que reciben los Dueños.
// Contrato (T12), `components/notificaciones/texto-notificacion.tsx` (forma de la notificación = plan 037, Contratos: Shared):
//   {tipo: "cliente_eliminacion", cliente: {id, razonSocial} | null, trabajoId: null, params: {fase, purgaEn?}}; la de `completada` va SIN cliente.
//   - solicitada → «Se solicitó eliminar definitivamente a <razón social>. Se borrará el 6/12/2026 salvo que se cancele.»
//     (la fecha es el día de Lima de `purgaEn`, formato `fechaCorta`; sin `purgaEn`: «Se solicitó eliminar definitivamente a <razón social>.»)
//   - cancelada  → «Se canceló la eliminación de <razón social>. El cliente sigue archivado.»
//   - completada → «Se eliminó definitivamente un cliente del estudio.» (sin nombre ni RUC: el cliente ya no existe)
//   - Nunca el código de la fase ni el RUC. Una fase que este cliente no conoce da el texto genérico. Todo sale como texto de React.
//   - `destinoDe`: solicitada y cancelada → la ficha `/clientes/<id>`; completada → `null` (no hay a dónde ir).

const CLIENTE = "00000000-0000-4000-8000-0000000000c1";
const NOTIF = "00000000-0000-4000-8000-0000000000a9";
const ESTUDIO = { id: "e-a", nombre: "Estudio Alfa" };
const PURGA = "2026-12-06T08:00:00.000Z";

const crudo = (
  params: Record<string, unknown>,
  cliente: { id: string; razonSocial: string } | null = { id: CLIENTE, razonSocial: "SAN JUAN SAC" },
  id = NOTIF,
) => ({
  id,
  tipo: "cliente_eliminacion",
  creadaEn: "2026-11-29T08:00:00.000Z",
  leidaEn: null,
  cliente,
  trabajoId: null,
  params,
});
const vista = (...args: Parameters<typeof crudo>) => crudo(...args) as unknown as NotificacionVista;

describe("texto de cliente_eliminacion (CA-12)", () => {
  it("solicitada: razón social y fecha de purga (día de Lima)", () => {
    expect(textoNotificacion(vista({ fase: "solicitada", purgaEn: PURGA }))).toBe(
      "Se solicitó eliminar definitivamente a SAN JUAN SAC. Se borrará el 6/12/2026 salvo que se cancele.",
    );
  });

  it("solicitada: 02:00 UTC del 6 es el 5 en Lima", () => {
    expect(textoNotificacion(vista({ fase: "solicitada", purgaEn: "2026-12-06T02:00:00.000Z" }))).toContain("5/12/2026");
  });

  it("solicitada sin purgaEn: sin fecha", () => {
    expect(textoNotificacion(vista({ fase: "solicitada" }))).toBe("Se solicitó eliminar definitivamente a SAN JUAN SAC.");
  });

  it("cancelada: el cliente sigue archivado", () => {
    expect(textoNotificacion(vista({ fase: "cancelada", purgaEn: PURGA }))).toBe(
      "Se canceló la eliminación de SAN JUAN SAC. El cliente sigue archivado.",
    );
  });

  it("completada: sin cliente, sin nombre ni RUC", () => {
    const texto = textoNotificacion(vista({ fase: "completada" }, null));
    expect(texto).toBe("Se eliminó definitivamente un cliente del estudio.");
    expect(texto).not.toMatch(/\d{11}/);
  });

  it.each(["solicitada", "cancelada", "completada"])("la fase %s no muestra el código crudo", (fase) => {
    const texto = textoNotificacion(vista({ fase, purgaEn: PURGA }, fase === "completada" ? null : undefined));
    expect(texto).not.toContain(fase);
    expect(texto).not.toContain("cliente_eliminacion");
  });

  it("una fase que este cliente no conoce da el texto genérico, no el código", () => {
    const texto = textoNotificacion(vista({ fase: "fase_del_futuro" }));
    expect(texto).toBe("Tienes una notificación nueva.");
    expect(texto).not.toContain("fase_del_futuro");
  });

  it("una razón social hostil queda literal en el texto", () => {
    const texto = textoNotificacion(vista({ fase: "cancelada" }, { id: CLIENTE, razonSocial: TEXTO_HOSTIL }));
    expect(texto).toBe(`Se canceló la eliminación de ${TEXTO_HOSTIL}. El cliente sigue archivado.`);
  });
});

describe("destino de cliente_eliminacion", () => {
  it.each(["solicitada", "cancelada"])("%s lleva a la ficha del cliente", (fase) => {
    expect(destinoDe(vista({ fase, purgaEn: PURGA }))).toBe(`/clientes/${CLIENTE}`);
  });

  it("completada no lleva a ningún lado", () => {
    expect(destinoDe(vista({ fase: "completada" }, null))).toBeNull();
  });
});

describe("campana con cliente_eliminacion", () => {
  const ID2 = "00000000-0000-4000-8000-0000000000b2";
  const ID3 = "00000000-0000-4000-8000-0000000000b3";

  function rutas(items: unknown[], extra: Record<string, Manejador> = {}): Record<string, Manejador> {
    return {
      "GET /api/auth/sesion": { status: 200, cuerpo: sesionDe(ESTUDIO) },
      "GET /api/notificaciones/no-leidas": { status: 200, cuerpo: { noLeidas: items.length } },
      "GET /api/notificaciones": { status: 200, cuerpo: { items, siguiente: null } },
      ...extra,
    };
  }

  beforeEach(() => {
    Object.assign(router, crearRouterFalso());
    reiniciarSesion();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("el esquema de shared las trae como cliente_eliminacion, no como genéricas (las tres fases)", () => {
    expect(notificacionDeFila(crudo({ fase: "solicitada", purgaEn: PURGA }))?.tipo).toBe("cliente_eliminacion");
    expect(notificacionDeFila(crudo({ fase: "cancelada", purgaEn: PURGA }))?.tipo).toBe("cliente_eliminacion");
    expect(notificacionDeFila(crudo({ fase: "completada" }, null))?.tipo).toBe("cliente_eliminacion");
  });

  it("el panel muestra las tres fases en español y ninguna como genérica", async () => {
    instalarFetchFalso(
      rutas([
        crudo({ fase: "solicitada", purgaEn: PURGA }),
        crudo({ fase: "cancelada", purgaEn: PURGA }, undefined, ID2),
        crudo({ fase: "completada" }, null, ID3),
      ]),
    );
    render(<Campana />);
    await userEvent.setup().click(await screen.findByRole("button", { name: /Notificaciones/ }));
    const panel = await screen.findByRole("dialog", { name: "Panel de notificaciones" });
    await within(panel).findByText(
      "Se solicitó eliminar definitivamente a SAN JUAN SAC. Se borrará el 6/12/2026 salvo que se cancele.",
    );
    within(panel).getByText("Se canceló la eliminación de SAN JUAN SAC. El cliente sigue archivado.");
    within(panel).getByText("Se eliminó definitivamente un cliente del estudio.");
    expect(panel.textContent).not.toContain("Tienes una notificación nueva.");
  });

  it("abrir la solicitada marca leída y lleva a la ficha; la completada solo se marca leída", async () => {
    const f = instalarFetchFalso(
      rutas([crudo({ fase: "solicitada", purgaEn: PURGA }), crudo({ fase: "completada" }, null, ID3)], {
        [`POST /api/notificaciones/${NOTIF}/leida`]: { status: 204 },
        [`POST /api/notificaciones/${ID3}/leida`]: { status: 204 },
      }),
    );
    render(<Campana />);
    const usuario = userEvent.setup();
    await usuario.click(await screen.findByRole("button", { name: /Notificaciones/ }));
    const panel = await screen.findByRole("dialog", { name: "Panel de notificaciones" });
    await usuario.click(await within(panel).findByText(/Se solicitó eliminar definitivamente/));
    await vi.waitFor(() => expect(router.push).toHaveBeenCalledWith(`/clientes/${CLIENTE}`));
    expect(f.de(`POST /api/notificaciones/${NOTIF}/leida`)).toHaveLength(1);
  });

  it("una razón social hostil se muestra como texto en el panel", async () => {
    instalarFetchFalso(rutas([crudo({ fase: "solicitada", purgaEn: PURGA }, { id: CLIENTE, razonSocial: TEXTO_HOSTIL })]));
    render(<Campana />);
    await userEvent.setup().click(await screen.findByRole("button", { name: /Notificaciones/ }));
    const panel = await screen.findByRole("dialog", { name: "Panel de notificaciones" });
    await within(panel).findByText(/Se solicitó eliminar definitivamente a/);
    expect(panel.textContent).toContain(TEXTO_HOSTIL);
    expect(panel.querySelector("img")).toBeNull();
  });
});
