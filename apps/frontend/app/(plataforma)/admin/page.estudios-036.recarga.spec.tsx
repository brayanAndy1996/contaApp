import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reiniciarSesion } from "../../../lib/sesion";
import { celdas, esperarFila } from "../../../pruebas/acceso";
import { ESTUDIO_SIN_PLAN_036 } from "../../../pruebas/estudios-036";
import { MENSAJES_PLANES, PLANES } from "../../../pruebas/planes";
import {
  crearRouterFalso,
  instalarFetchFalso,
  sesionDe,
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

// Spec 036 (T6, CA-7): tras asignar un plan la tabla recarga y la fila muestra lo vigente que devuelve el servidor
// (plan, estado, RUCs «usados / límite» y «RUCs adicionales» precargado con lo contratado).

describe("/admin · recarga tras asignar (036, CA-7)", () => {
  beforeEach(() => {
    Object.assign(router, crearRouterFalso());
    reiniciarSesion();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("al asignar un plan a un estudio sin plan, la fila recargada muestra plan, estado, límite y RUCs adicionales vigentes", async () => {
    const asignado = {
      ...ESTUDIO_SIN_PLAN_036,
      plan: { codigo: "estudio", nombre: "Estudio" },
      estado: "activa" as const,
      rucs: { usados: 4, limite: 12, extraContratados: 8 },
      usuarios: { activos: 2, maximo: 5 },
    };
    const f = instalarFetchFalso({
      "GET /api/auth/sesion": { status: 200, cuerpo: sesionDe(null, "csrf-admin") },
      "GET /api/plataforma/yo": { status: 200, cuerpo: { admin: true } },
      "GET /api/plataforma/estudios": (_l, vez) => ({
        status: 200,
        cuerpo: [vez === 1 ? ESTUDIO_SIN_PLAN_036 : asignado],
      }),
      "GET /api/plataforma/planes": { status: 200, cuerpo: PLANES },
      "PUT /api/plataforma/estudios/t-cuatro/suscripcion": {
        status: 200,
        cuerpo: {
          estudioId: "t-cuatro",
          plan: { codigo: "estudio", nombre: "Estudio" },
          estado: "activa",
          rucsExtraContratados: 8,
        },
      },
    });
    render(<AdminEstudios />);
    const user = userEvent.setup();

    const antes = await esperarFila("Estudio Cuatro");
    expect(celdas(antes)).toContain("Sin plan");
    expect((within(antes).getByLabelText("RUCs adicionales") as HTMLInputElement).value).toBe("0");

    await user.selectOptions(within(antes).getByLabelText("Plan"), "p-estudio");
    const extra = within(antes).getByLabelText("RUCs adicionales");
    await user.clear(extra);
    await user.type(extra, "8");
    await user.click(within(antes).getByRole("button", { name: "Asignar plan" }));
    expect(await screen.findByText(MENSAJES_PLANES.suscripcionGuardada)).toBeTruthy();

    await vi.waitFor(() => expect(f.de("GET /api/plataforma/estudios")).toHaveLength(2));
    await vi.waitFor(async () => {
      const despues = await esperarFila("Estudio Cuatro");
      const c = celdas(despues);
      expect(c).toContain("activa");
      expect(c).toContain("4 / 12");
      expect(c).toContain("2 / 5");
      expect(c).not.toContain("Sin plan");
      expect((within(despues).getByLabelText("RUCs adicionales") as HTMLInputElement).value).toBe("8");
    });
  });
});
