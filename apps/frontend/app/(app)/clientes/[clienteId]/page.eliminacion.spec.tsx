import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mensajeDeError } from "../../../../lib/acceso";
import { reiniciarSesion } from "../../../../lib/sesion";
import { MENSAJES_ACCESO, asentar, rutaSesion, yoDe } from "../../../../pruebas/acceso";
import { TEXTO_HOSTIL } from "../../../../pruebas/compras";
import {
  crearRouterFalso,
  instalarFetchFalso,
  type Manejador,
} from "../../../../pruebas/soporte";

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
  usePathname: () => "/clientes/c-1",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ clienteId: "c-1" }),
}));

import Cliente from "./page";

// Spec 037 · T6 (rojo; CA-7 UI, CA-12, D-1, D-3). Eliminación definitiva en la ficha del cliente.
// Contrato (T12), `page.tsx` con `components/clientes/{eliminar-cliente,banner-eliminacion}.tsx`:
//   - API (plan 037, Contratos: API): `GET /clientes/:id` → `ClienteDto` con `eliminacion?: {solicitadaEn, purgaEn}` solo si hay una pendiente (no hay
//     GET nuevo: la página no pide otra ruta). `POST /clientes/:id/eliminacion {ruc}` → 200 `{solicitadaEn, purgaEn}`;
//     `DELETE /clientes/:id/eliminacion` → 200 `ClienteDto` (sin `eliminacion`).
//   - «Eliminar definitivamente» lo ve SOLO quien tiene `GET /acceso/yo` con `rol === "dueno"` Y el permiso `clientes.archivar`, con el cliente
//     archivado y sin eliminación pendiente. No lo ven Administrador, Contador, Asistente, un rol propio (aunque tenga todos los permisos),
//     un Dueño sin `clientes.archivar` ni nadie con el cliente activo.
//   - Con `eliminacion` pendiente (viene en el GET o se acaba de solicitar): banner «Eliminación programada» con la fecha de purga para todo
//     el que ve la ficha; «Cancelar eliminación» solo para el Dueño con `clientes.archivar`; sin «Eliminar definitivamente» ni «Reactivar».
//   - Solicitar con éxito pone el banner sin recargar la ficha; cancelar con éxito quita el banner y vuelven «Reactivar» y «Eliminar definitivamente».
//   - `mensajeDeError(409, {codigo: "cliente_en_eliminacion"})` = «El cliente está en proceso de eliminación.»
//   - Un 403 al cargar la ficha: solo el mensaje de sin permiso (ni banner ni acciones).

const CLIENTE = { id: "c-1", ruc: "20100000001", razonSocial: "Alfa SAC" };
const ARCHIVADO = { ...CLIENTE, archivado: true };
const ELIMINACION = { solicitadaEn: "2026-11-29T08:00:00.000Z", purgaEn: "2026-12-06T08:00:00.000Z" };
const PERMISOS_DUENO = ["clientes.ver", "clientes.archivar", "clientes.asignar"];
const RUTA_SOLICITAR = "POST /api/clientes/c-1/eliminacion";
const RUTA_CANCELAR = "DELETE /api/clientes/c-1/eliminacion";

const ELIMINAR = { name: "Eliminar definitivamente" };
const REACTIVAR = { name: "Reactivar" };
const CANCELAR = { name: "Cancelar eliminación" };

type Yo = { rol: string; rolPropio?: { id: string; nombre: string }; permisos: string[]; alcance: string };

function rutas(
  cliente: unknown,
  yo: Yo = yoDe("dueno", PERMISOS_DUENO),
  extra: Record<string, Manejador> = {},
): Record<string, Manejador> {
  return {
    ...rutaSesion(),
    "GET /api/acceso/yo": { status: 200, cuerpo: yo },
    "GET /api/clientes/c-1": { status: 200, cuerpo: cliente },
    "GET /api/clientes/c-1/asignaciones": { status: 200, cuerpo: [] },
    "GET /api/usuarios": { status: 200, cuerpo: [] },
    ...extra,
  };
}

/** Espera a que cargue la ficha y a que `GET /acceso/yo` ya se haya aplicado (la señal es «Reactivar»/«Archivar»). */
async function cargada(conAccionesDeArchivo = true) {
  await screen.findByText(CLIENTE.razonSocial);
  if (conAccionesDeArchivo) await screen.findByRole("button", { name: /^(Reactivar|Archivar)$/ });
  else await asentar(80);
}

describe("/clientes/[clienteId] · eliminación (spec 037)", () => {
  beforeEach(() => {
    Object.assign(router, crearRouterFalso());
    reiniciarSesion();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe("quién ve «Eliminar definitivamente»", () => {
    it("el Dueño con `clientes.archivar` y el cliente archivado, sin banner", async () => {
      instalarFetchFalso(rutas(ARCHIVADO));
      render(<Cliente />);
      await cargada();
      expect(screen.getByRole("button", ELIMINAR)).toBeTruthy();
      expect(document.body.textContent).not.toContain("Eliminación programada");
    });

    it("no con el cliente activo (solo se elimina uno archivado)", async () => {
      instalarFetchFalso(rutas(CLIENTE));
      render(<Cliente />);
      await cargada();
      expect(screen.queryByRole("button", ELIMINAR)).toBeNull();
    });

    it.each<[string, Yo]>([
      ["Administrador con `clientes.archivar`", yoDe("admin", PERMISOS_DUENO)],
      ["Contador con `clientes.archivar`", yoDe("contador", ["clientes.ver", "clientes.archivar"])],
      ["Asistente con `clientes.archivar`", yoDe("asistente", ["clientes.ver", "clientes.archivar"])],
      [
        "rol propio con todos los permisos",
        {
          rol: "propio",
          rolPropio: { id: "r-1", nombre: "Todo el estudio" },
          permisos: PERMISOS_DUENO,
          alcance: "global",
        },
      ],
    ])("%s: ve «Reactivar» pero no «Eliminar definitivamente»", async (_n, yo) => {
      instalarFetchFalso(rutas(ARCHIVADO, yo));
      render(<Cliente />);
      await cargada();
      expect(screen.getByRole("button", REACTIVAR)).toBeTruthy();
      expect(screen.queryByRole("button", ELIMINAR)).toBeNull();
    });

    it("un Dueño sin `clientes.archivar` tampoco lo ve", async () => {
      instalarFetchFalso(rutas(ARCHIVADO, yoDe("dueno", ["clientes.ver"])));
      render(<Cliente />);
      await cargada(false);
      expect(screen.queryByRole("button", ELIMINAR)).toBeNull();
      expect(screen.queryByRole("button", REACTIVAR)).toBeNull();
    });
  });

  describe("solicitar", () => {
    it("RUC exacto → POST {ruc}; aparece el banner con la fecha y «Cancelar eliminación»; ya no hay «Eliminar definitivamente» ni «Reactivar»", async () => {
      const f = instalarFetchFalso(rutas(ARCHIVADO, undefined, { [RUTA_SOLICITAR]: { status: 200, cuerpo: ELIMINACION } }));
      render(<Cliente />);
      await cargada();
      const usuario = userEvent.setup();
      await usuario.click(screen.getByRole("button", ELIMINAR));
      const dialogo = await screen.findByRole("alertdialog");
      expect((within(dialogo).getByRole("button", { name: "Confirmar eliminación" }) as HTMLButtonElement).disabled).toBe(true);
      await usuario.type(within(dialogo).getByLabelText(/RUC/), "20100000001");
      await usuario.click(within(dialogo).getByRole("button", { name: "Confirmar eliminación" }));

      await vi.waitFor(() => expect(document.body.textContent).toContain("Eliminación programada"));
      expect(document.body.textContent).toContain("6/12/2026");
      expect(f.de(RUTA_SOLICITAR)).toHaveLength(1);
      expect(f.de(RUTA_SOLICITAR)[0]!.body).toEqual({ ruc: "20100000001" });
      expect(screen.queryByRole("alertdialog")).toBeNull();
      expect(screen.getByRole("button", CANCELAR)).toBeTruthy();
      expect(screen.queryByRole("button", ELIMINAR)).toBeNull();
      expect(screen.queryByRole("button", REACTIVAR)).toBeNull();
      // Sin ruta nueva: ni un GET extra de la eliminación.
      expect(f.llamadas.filter((l) => l.ruta.includes("eliminacion") && l.method === "GET")).toHaveLength(0);
    });

    it("403 al solicitar: mensaje de sin permiso en el modal y no aparece el banner", async () => {
      instalarFetchFalso(rutas(ARCHIVADO, undefined, { [RUTA_SOLICITAR]: { status: 403, cuerpo: { codigo: "permiso" } } }));
      render(<Cliente />);
      await cargada();
      const usuario = userEvent.setup();
      await usuario.click(screen.getByRole("button", ELIMINAR));
      const dialogo = await screen.findByRole("alertdialog");
      await usuario.type(within(dialogo).getByLabelText(/RUC/), "20100000001");
      await usuario.click(within(dialogo).getByRole("button", { name: "Confirmar eliminación" }));

      expect((await within(dialogo).findByRole("alert")).textContent).toBe(MENSAJES_ACCESO.sinPermiso);
      expect(document.body.textContent).not.toContain("Eliminación programada");
    });
  });

  describe("con una eliminación pendiente (viene en el GET de la ficha)", () => {
    const PENDIENTE = { ...ARCHIVADO, eliminacion: ELIMINACION };

    it("el Dueño ve el banner con la fecha y «Cancelar eliminación»; no «Eliminar definitivamente» ni «Reactivar»", async () => {
      instalarFetchFalso(rutas(PENDIENTE));
      render(<Cliente />);
      await screen.findByRole("button", CANCELAR);
      expect(document.body.textContent).toContain("Eliminación programada");
      expect(document.body.textContent).toContain("6/12/2026");
      expect(screen.queryByRole("button", ELIMINAR)).toBeNull();
      expect(screen.queryByRole("button", REACTIVAR)).toBeNull();
    });

    it.each<[string, Yo]>([
      ["Administrador", yoDe("admin", PERMISOS_DUENO)],
      ["Contador", yoDe("contador", ["clientes.ver", "clientes.archivar"])],
      ["rol propio con todos los permisos", { rol: "propio", rolPropio: { id: "r-1", nombre: "Todo" }, permisos: PERMISOS_DUENO, alcance: "global" }],
      ["Dueño sin `clientes.archivar`", yoDe("dueno", ["clientes.ver"])],
    ])("%s ve el banner pero no puede cancelar", async (_n, yo) => {
      const f = instalarFetchFalso(rutas(PENDIENTE, yo));
      render(<Cliente />);
      await screen.findByText("Eliminación programada", { exact: false });
      await asentar(80);
      expect(document.body.textContent).toContain("6/12/2026");
      expect(screen.queryByRole("button", CANCELAR)).toBeNull();
      expect(screen.queryByRole("button", ELIMINAR)).toBeNull();
      expect(f.de(RUTA_CANCELAR)).toHaveLength(0);
    });

    it("cancelar → DELETE; el banner desaparece y vuelven «Reactivar» y «Eliminar definitivamente»", async () => {
      const f = instalarFetchFalso(rutas(PENDIENTE, undefined, { [RUTA_CANCELAR]: { status: 200, cuerpo: ARCHIVADO } }));
      render(<Cliente />);
      await userEvent.setup().click(await screen.findByRole("button", CANCELAR));

      await vi.waitFor(() => expect(document.body.textContent).not.toContain("Eliminación programada"));
      expect(f.de(RUTA_CANCELAR)).toHaveLength(1);
      expect(screen.getByRole("button", REACTIVAR)).toBeTruthy();
      expect(screen.getByRole("button", ELIMINAR)).toBeTruthy();
      expect(document.body.textContent).toContain("El cliente está archivado y es de solo lectura.");
    });

    it("409 eliminacion_vencida al cancelar: mensaje propio y el banner se queda", async () => {
      instalarFetchFalso(rutas(PENDIENTE, undefined, { [RUTA_CANCELAR]: { status: 409, cuerpo: { codigo: "eliminacion_vencida" } } }));
      render(<Cliente />);
      await userEvent.setup().click(await screen.findByRole("button", CANCELAR));

      const alerta = await screen.findByRole("alert");
      expect(alerta.textContent).toBe("El plazo de 7 días ya venció: la eliminación ya no se puede cancelar.");
      expect(document.body.textContent).toContain("Eliminación programada");
    });

    it("una razón social hostil se ve como texto en la ficha, el banner y el modal", async () => {
      instalarFetchFalso(rutas({ ...PENDIENTE, razonSocial: TEXTO_HOSTIL }));
      render(<Cliente />);
      await screen.findByRole("button", CANCELAR);
      expect(document.body.textContent).toContain(TEXTO_HOSTIL);
      expect(document.querySelector("img")).toBeNull();
    });
  });

  it("un 403 al cargar la ficha: solo el mensaje de sin permiso; ni banner ni acciones", async () => {
    instalarFetchFalso(
      rutas(null, undefined, { "GET /api/clientes/c-1": { status: 403, cuerpo: { codigo: "permiso" } } }),
    );
    render(<Cliente />);
    expect((await screen.findByRole("alert")).textContent).toBe(MENSAJES_ACCESO.sinPermiso);
    await asentar(80);
    expect(screen.queryByRole("button", ELIMINAR)).toBeNull();
    expect(screen.queryByRole("button", CANCELAR)).toBeNull();
    expect(screen.queryByRole("button", REACTIVAR)).toBeNull();
    expect(document.body.textContent).not.toContain("Eliminación programada");
  });

  it("409 cliente_en_eliminacion de cualquier otra acción se lee «El cliente está en proceso de eliminación.»", () => {
    expect(mensajeDeError(409, { codigo: "cliente_en_eliminacion" })).toBe("El cliente está en proceso de eliminación.");
  });
});
