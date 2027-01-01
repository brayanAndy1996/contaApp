// 075 · T3 (rojo) · `SolPortalSoloAutorizados` (D-2, P-2): en producción sin puerta, `listarMensajes` y `obtenerMensaje`
// delegan en el adaptador real solo con `lecturaCompleta: true`; si no, `no_disponible` sin tocar la credencial.
import type { CredencialSol, MensajeSol, PaginaMensajesSol, SolPortal } from "@contapp/sunat";
import { describe, expect, it, vi } from "vitest";
import { ErrorPortalSol } from "./errores.js";
import * as paquete from "./index.js";
import { credencial, topes } from "../test/portal-buzon.js";
import { errorDe } from "../test/ayudas.js";

type Envoltorio = SolPortal & { cerrarSesion(c: CredencialSol): Promise<void> };

const PAGINA: PaginaMensajesSol = { mensajes: [], siguiente: null };
const MENSAJE: MensajeSol = { idSunat: "7000001", contenido: { formato: "html", cuerpo: "<p>x</p>" }, adjuntos: [], marcaLeido: true };

function preparar() {
  const real = {
    listarMensajes: vi.fn(async () => PAGINA),
    obtenerMensaje: vi.fn(async () => MENSAJE),
    obtenerDeclaraciones621: vi.fn(async () => []),
    cerrarSesion: vi.fn(async () => undefined),
  };
  const Clase = (paquete as unknown as Record<string, unknown>)["SolPortalSoloAutorizados"];
  if (typeof Clase !== "function") throw new Error("SolPortalSoloAutorizados no está exportado por src/index.ts (075 T8)");
  return { real, portal: new (Clase as new (real: SolPortal) => Envoltorio)(real) };
}

/** Una credencial que anota cualquier lectura de sus campos. */
function vigilada(): { c: CredencialSol; tocados: string[] } {
  const tocados: string[] = [];
  const c = new Proxy(credencial(), {
    get(t, p, r) {
      tocados.push(String(p));
      return Reflect.get(t, p, r) as unknown;
    },
  });
  return { c, tocados };
}

const NO_AUTORIZADOS = [
  ["sin la clave", {}],
  ["lecturaCompleta undefined", { lecturaCompleta: undefined }],
  ["lecturaCompleta false", { lecturaCompleta: false }],
  ["lecturaCompleta \"true\" (texto)", { lecturaCompleta: "true" }],
  ["lecturaCompleta 1", { lecturaCompleta: 1 }],
] as const;

describe("SolPortalSoloAutorizados", () => {
  it.each(NO_AUTORIZADOS)("listarMensajes y obtenerMensaje, %s: no_disponible sin llamar al real ni tocar la credencial", async (_n, extra) => {
    const { real, portal } = preparar();
    const { c, tocados } = vigilada();
    const listado = { cursor: null, limite: 10, ...extra } as { cursor: null; limite: number };
    const apertura = { ...topes, ...extra } as typeof topes;
    for (const p of [portal.listarMensajes(c, listado), portal.obtenerMensaje(c, "7000001", apertura)]) {
      const e = await errorDe(p);
      expect(e).toBeInstanceOf(ErrorPortalSol);
      expect((e as ErrorPortalSol).detalle).toBe("no_disponible");
    }
    expect(real.listarMensajes).not.toHaveBeenCalled();
    expect(real.obtenerMensaje).not.toHaveBeenCalled();
    expect(tocados).toEqual([]);
  });

  it("con lecturaCompleta: true delega las dos con la misma credencial y las mismas opciones", async () => {
    const { real, portal } = preparar();
    const c = credencial();
    const listado = { cursor: null, limite: 10, lecturaCompleta: true as const };
    const apertura = { ...topes, lecturaCompleta: true as const };
    await expect(portal.listarMensajes(c, listado)).resolves.toBe(PAGINA);
    await expect(portal.obtenerMensaje(c, "7000001", apertura)).resolves.toBe(MENSAJE);
    expect(real.listarMensajes.mock.calls).toEqual([[c, listado]]);
    expect(real.obtenerMensaje.mock.calls).toEqual([[c, "7000001", apertura]]);
    // Mismo objeto: el adaptador ata la sesión al objeto credencial.
    expect((real.listarMensajes.mock.calls[0] as unknown[])[0]).toBe(c);
    expect((real.obtenerMensaje.mock.calls[0] as unknown[])[0]).toBe(c);
  });

  it("obtenerDeclaraciones621 sigue en no_disponible sin llamar al real, aun con la opción", async () => {
    const { real, portal } = preparar();
    const { c, tocados } = vigilada();
    const op = { periodo: "202611", lecturaCompleta: true as const };
    const e = await errorDe(portal.obtenerDeclaraciones621(c, op));
    expect((e as ErrorPortalSol).detalle).toBe("no_disponible");
    expect(real.obtenerDeclaraciones621).not.toHaveBeenCalled();
    expect(tocados).toEqual([]);
  });

  it("cerrarSesion llega al real (una revisión autorizada termina con su «Salir»)", async () => {
    const { real, portal } = preparar();
    const c = credencial();
    await portal.cerrarSesion(c);
    expect(real.cerrarSesion.mock.calls).toEqual([[c]]);
  });
});
