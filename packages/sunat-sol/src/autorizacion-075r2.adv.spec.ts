// 075 · T13 ronda 2 · ataques a `lecturaCompletaPropia` (T14-4) y a la puerta que la usa. Sin navegador.
import type { SolPortal } from "@contapp/sunat";
import { afterEach, describe, expect, it, vi } from "vitest";
import { lecturaCompletaPropia } from "./autorizacion.js";
import { SolPortalSoloAutorizados } from "./no-disponible.js";

afterEach(() => {
  delete (Object.prototype as Record<string, unknown>)["lecturaCompleta"];
});

const real = () => ({
  listarMensajes: vi.fn(async () => ({ mensajes: [], siguiente: null })),
  obtenerMensaje: vi.fn(async () => {
    throw new Error("no debe llegar");
  }),
  obtenerDeclaraciones621: vi.fn(),
  cerrarSesion: vi.fn(async () => undefined),
});

describe("075r2 ADV · lecturaCompletaPropia: solo el true PROPIO autoriza y nunca lanza", () => {
  it.each([
    ["heredado de Object.prototype", () => {
      Object.defineProperty(Object.prototype, "lecturaCompleta", { value: true, configurable: true, writable: true });
      return {};
    }],
    ["heredado de un prototipo propio", () => Object.create({ lecturaCompleta: true }) as object],
    ["clase con getter en el prototipo", () => new (class { get lecturaCompleta() { return true; } })()],
    ["texto 'true'", () => ({ lecturaCompleta: "true" })],
    ["Boolean(true) envuelto", () => ({ lecturaCompleta: Object(true) as unknown })],
    ["array", () => [true]],
    ["función con la propiedad", () => Object.assign(() => undefined, { lecturaCompleta: "x" })],
  ])("%s → false", (_n, f) => {
    expect(lecturaCompletaPropia(f())).toBe(false);
  });

  it("(control) objeto sin prototipo con true propio → true", () => {
    const o = Object.create(null) as Record<string, unknown>;
    o.lecturaCompleta = true;
    expect(lecturaCompletaPropia(o)).toBe(true);
  });

  // DEFECTO (baja): «Nunca lanza» (contrato de `lecturaCompletaPropia` y de la puerta) no se cumple con una propiedad propia de
  // acceso que lanza, ni con un Proxy cuyo `getOwnPropertyDescriptor` lanza: `Object.hasOwn`/la lectura propagan la excepción. En la
  // puerta, `obtenerMensaje` no es `async`: lanza en síncrono en vez de devolver una promesa rechazada `no_disponible`.
  it.each([
    ["getter propio que lanza", () => Object.defineProperty({}, "lecturaCompleta", { get: () => { throw new Error("x"); } })],
    ["Proxy con trampa que lanza", () => new Proxy({}, { getOwnPropertyDescriptor: () => { throw new Error("x"); } })],
  ])("%s: no lanza y da false", (_n, f) => {
    expect(() => lecturaCompletaPropia(f())).not.toThrow();
  });

  it("puerta: con opciones hostiles devuelve una promesa rechazada (no lanza en síncrono) y no llega al real", async () => {
    const r = real();
    const puerta = new SolPortalSoloAutorizados(r as unknown as SolPortal);
    const hostil = Object.defineProperty({ maxBytesAdjunto: 1, maxBytesMensaje: 1 }, "lecturaCompleta", {
      get: () => {
        throw new Error("x");
      },
    });
    let sincrono = false;
    let p: Promise<unknown> | undefined;
    try {
      p = puerta.obtenerMensaje({ ruc: "20100000001" } as never, "7000001", hostil as never);
    } catch {
      sincrono = true;
    }
    await p?.catch(() => undefined);
    expect(sincrono).toBe(false);
    expect(r.obtenerMensaje).not.toHaveBeenCalled();
  });

  it("(control) puerta: Object.prototype contaminado no abre el real (obtenerMensaje ni listarMensajes)", async () => {
    Object.defineProperty(Object.prototype, "lecturaCompleta", { value: true, configurable: true, writable: true });
    const r = real();
    const puerta = new SolPortalSoloAutorizados(r as unknown as SolPortal);
    await expect(puerta.obtenerMensaje({} as never, "7000001", { maxBytesAdjunto: 1, maxBytesMensaje: 1 })).rejects.toBeDefined();
    await expect(puerta.listarMensajes({} as never, { cursor: null, limite: 1 })).rejects.toBeDefined();
    expect(r.obtenerMensaje).not.toHaveBeenCalled();
    expect(r.listarMensajes).not.toHaveBeenCalled();
  });
});
