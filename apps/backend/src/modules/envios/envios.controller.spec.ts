// Spec 032 (T20c): el controlador de envíos reenvía al servicio SOLO lo que sale de la sesión, de la ruta y del cuerpo crudo (el libro sale
// del controlador que atiende la ruta, nunca del cuerpo) y no atiende una petición sin acceso resuelto (no debería ocurrir: `PermisoGuard`
// lo fija antes). El reporte sale como adjunto `application/zip`. Sin BD ni red.
import "reflect-metadata";
import { StreamableFile } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { AccesoError } from "../acceso/errores.js";
import type { PeticionAcceso } from "../acceso/guards/decoradores.js";
import { EnviosComprasController, EnviosVentasController } from "./envios.controller.js";
import type { EnviosService } from "./envios.service.js";

const SESION = { usuarioId: "u1", tenantActivo: "t1" } as never;
const PERMISOS = new Set(["clientes.ver", "sire.enviar"]);
const REQ = { acceso: { usuarioId: "u1", rol: "contador", permisos: PERMISOS, alcance: "asignado" } } as unknown as PeticionAcceso;
const SIN_ACCESO: PeticionAcceso = {};
const ALCANCE = { tipo: "asignado", usuarioId: "u1" };

function servicio() {
  return {
    preparar: vi.fn(async () => "preparado"),
    confirmar: vi.fn(async () => "confirmado"),
    listar: vi.fn(async () => "lista"),
    detalle: vi.fn(async () => "detalle"),
    verificar: vi.fn(async () => "verificado"),
    reporte: vi.fn(async () => ({ nombre: "reporte-envio-e1.zip", bytes: Uint8Array.from([80, 75, 3, 4]) })),
  };
}

const CASOS = [
  ["compras", EnviosComprasController],
  ["ventas", EnviosVentasController],
] as const;

describe.each(CASOS)("controlador de envíos de %s", (libro, Controlador) => {
  const montar = () => {
    const s = servicio();
    return { s, c: new Controlador(s as unknown as EnviosService) };
  };

  it("preparar y confirmar pasan sesión, alcance, permisos, ruta y el cuerpo crudo, con el libro de la ruta", async () => {
    const { s, c } = montar();
    const cuerpo = { versionId: "v1", libro: "ventas-ajeno" }; // un `libro` en el cuerpo no cambia el de la ruta
    expect(await c.preparar(SESION, REQ, "c1", "202610", cuerpo)).toBe("preparado");
    expect(await c.confirmar(SESION, REQ, "c1", "202610", cuerpo)).toBe("confirmado");
    expect(s.preparar).toHaveBeenCalledWith(SESION, ALCANCE, PERMISOS, "c1", "202610", libro, cuerpo);
    expect(s.confirmar).toHaveBeenCalledWith(SESION, ALCANCE, PERMISOS, "c1", "202610", libro, cuerpo);
  });

  it("listar y detalle no pasan permisos (piden solo `clientes.ver` por el guard)", async () => {
    const { s, c } = montar();
    expect(await c.listar(SESION, REQ, "c1", "202610")).toBe("lista");
    expect(await c.detalle(SESION, REQ, "c1", "202610", "e1")).toBe("detalle");
    expect(s.listar).toHaveBeenCalledWith(SESION, ALCANCE, "c1", "202610", libro);
    expect(s.detalle).toHaveBeenCalledWith(SESION, ALCANCE, "c1", "202610", libro, "e1");
  });

  it("verificar pasa los permisos (`sire.enviar` lo exige el servicio)", async () => {
    const { s, c } = montar();
    expect(await c.verificar(SESION, REQ, "c1", "202610", "e1")).toBe("verificado");
    expect(s.verificar).toHaveBeenCalledWith(SESION, ALCANCE, PERMISOS, "c1", "202610", libro, "e1");
  });

  it("el reporte sale como adjunto `application/zip` con su largo y el nombre que decide el servicio", async () => {
    const { s, c } = montar();
    const r = await c.reporte(SESION, REQ, "c1", "202610", "e1");
    expect(s.reporte).toHaveBeenCalledWith(SESION, ALCANCE, "c1", "202610", libro, "e1");
    expect(r).toBeInstanceOf(StreamableFile);
    expect(r.getHeaders()).toEqual({
      type: "application/zip",
      disposition: 'attachment; filename="reporte-envio-e1.zip"',
      length: 4,
    });
  });

  it("sin acceso resuelto ninguna ruta llega al servicio", async () => {
    const { s, c } = montar();
    const llamadas: Array<() => Promise<unknown>> = [
      () => c.preparar(SESION, SIN_ACCESO, "c1", "202610", {}),
      () => c.confirmar(SESION, SIN_ACCESO, "c1", "202610", {}),
      () => c.listar(SESION, SIN_ACCESO, "c1", "202610"),
      () => c.detalle(SESION, SIN_ACCESO, "c1", "202610", "e1"),
      () => c.verificar(SESION, SIN_ACCESO, "c1", "202610", "e1"),
      () => c.reporte(SESION, SIN_ACCESO, "c1", "202610", "e1"),
    ];
    for (const llamar of llamadas) {
      const e = await Promise.resolve()
        .then(llamar)
        .catch((x: unknown) => x);
      expect(e).toBeInstanceOf(AccesoError);
      expect((e as AccesoError).codigo).toBe("permiso_denegado");
    }
    for (const f of Object.values(s)) expect(f).not.toHaveBeenCalled();
  });
});
