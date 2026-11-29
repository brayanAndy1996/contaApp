import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reiniciarSesion } from "../../../../lib/sesion";
import { celdas, esperarFila } from "../../../../pruebas/acceso";
import { TEXTO_HOSTIL } from "../../../../pruebas/compras";
import { crearRouterFalso, instalarFetchFalso, sesionDe } from "../../../../pruebas/soporte";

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

import PaginaAuditoria from "./page";

// Spec 037 · T6 (rojo; CA-7 UI). Historial de auditoría con la eliminación de un cliente (respuesta real del backend, plan 037 y 035):
//   - Solicitada y cancelada: `cliente` con RUC y razón social mientras exista; `datos = {purgaEn}`.
//   - Tras la purga: la fila de `cliente.eliminado` llega con `cliente: null` (ya no existe), `entidad: "cliente"`, `datos: {"anonimizado": true}`
//     y el actor Dueño que lo solicitó. Se ve «Cliente eliminado», cliente «—» y SIN detalle: ni «anonimizado» ni «true».
//   - Las filas anonimizadas de otras acciones (datos `{"anonimizado": true}`) tampoco muestran la marca.
// Columnas: fecha, actor, acción, cliente, detalle.

const ESTUDIO = { id: "e-a", nombre: "Estudio Alfa" };
const U1 = "00000000-0000-4000-8000-0000000000a1";
const CLIENTE = "00000000-0000-4000-8000-0000000000c1";

const fila = (n: number, extra: Record<string, unknown>) => ({
  id: `00000000-0000-4000-8000-00000000010${n}`,
  ocurridaEn: `2026-11-2${n}T15:00:00.000Z`,
  accion: "cliente.creado",
  actor: { tipo: "usuario", autor: { id: U1, nombre: "Rosa Quispe", activo: true }, trabajoId: null },
  cliente: { id: CLIENTE, ruc: "20100000001", razonSocial: "Distribuidora Andina SAC" },
  entidad: "cliente",
  entidadId: CLIENTE,
  datos: {},
  objetivo: null,
  ...extra,
});

function montar(items: unknown[]) {
  instalarFetchFalso({
    "GET /api/auth/sesion": { status: 200, cuerpo: sesionDe(ESTUDIO) },
    "GET /api/auditoria": { status: 200, cuerpo: { items, siguiente: null } },
  });
  render(<PaginaAuditoria />);
}

describe("configuracion/auditoria · eliminación de clientes (spec 037)", () => {
  beforeEach(() => {
    Object.assign(router, crearRouterFalso());
    reiniciarSesion();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("solicitada y cancelada: acción en español, cliente y fecha de purga en el detalle", async () => {
    montar([
      fila(3, { accion: "cliente.eliminacion_cancelada", datos: { purgaEn: "2026-12-06T08:00:00.000Z" } }),
      fila(2, { accion: "cliente.eliminacion_solicitada", datos: { purgaEn: "2026-12-06T08:00:00.000Z" } }),
    ]);
    const solicitada = celdas(await esperarFila("Solicitó eliminar un cliente"));
    expect(solicitada[1]).toBe("Rosa Quispe");
    expect(solicitada[3]).toBe("Distribuidora Andina SAC");
    expect(solicitada[4]).toBe("Se eliminará el 6/12/2026");
    const cancelada = celdas(await esperarFila("Canceló la eliminación de un cliente"));
    expect(cancelada[4]).toBe("Estaba programada para el 6/12/2026");
    expect(document.body.textContent).not.toContain("cliente.eliminacion_");
    expect(document.body.textContent).not.toContain("Realizó una acción");
  });

  it("«Cliente eliminado»: sin cliente («—»), con el actor y sin la marca de anonimizado", async () => {
    montar([fila(4, { accion: "cliente.eliminado", cliente: null, datos: { anonimizado: true } })]);
    const f = await esperarFila("Cliente eliminado");
    const c = celdas(f);
    expect(c[1]).toBe("Rosa Quispe");
    expect(c[2]).toBe("Cliente eliminado");
    expect(c[3]).toBe("—");
    expect(c[4]).toBe("");
    expect(f.textContent).not.toMatch(/anonimizado|true/i);
  });

  it("una fila anonimizada de otra acción (datos {anonimizado:true}) no muestra la marca", async () => {
    montar([fila(5, { accion: "cliente.editado", cliente: null, datos: { anonimizado: true } })]);
    const f = await esperarFila("Editó un cliente");
    expect(f.textContent).not.toMatch(/anonimizado|true/i);
  });

  it("un purgaEn hostil no se ve ni inyecta HTML", async () => {
    montar([fila(6, { accion: "cliente.eliminacion_solicitada", datos: { purgaEn: TEXTO_HOSTIL } })]);
    const f = await esperarFila("Solicitó eliminar un cliente");
    expect(celdas(f)[4]).toBe("");
    expect(screen.getByRole("table").querySelector("img")).toBeNull();
  });
});
