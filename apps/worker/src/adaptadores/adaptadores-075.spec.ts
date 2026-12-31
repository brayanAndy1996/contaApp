// Spec 075 · T4 (rojo): la puerta del buzón (plan 075, D-2; P-2). En producción sin `SOL_PUERTA_BUZON`, `solPortal` es
// `SolPortalSoloAutorizados(real)`: delega solo con `lecturaCompleta: true`. Con la puerta o fuera de producción, el real directo.
// `PlaywrightSolPortal` se sustituye por un espía (como en `adaptadores-046.spec.ts`).
import type { CredencialSol, SolPortal } from "@contapp/sunat";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  portales: 0,
  listar: vi.fn<(c: unknown, o: unknown) => Promise<unknown>>(async () => ({
    mensajes: [],
    siguiente: null,
  })),
  obtener: vi.fn<(c: unknown, id: string, o: unknown) => Promise<unknown>>(
    async () => ({ idSunat: "7000001" }),
  ),
  declaraciones: vi.fn(async () => []),
  cerrar: vi.fn<(c: unknown) => Promise<void>>(async () => undefined),
  lanzar: vi.fn(async () => {
    throw new Error("la prueba no debe lanzar Chromium");
  }),
}));

vi.mock("@contapp/sunat-sol", async (original) => {
  const real = await original<Record<string, unknown>>();
  const Pool = real.PoolNavegador as new (
    op: Record<string, unknown>,
  ) => object;
  class PlaywrightSolPortalEspia {
    constructor() {
      h.portales += 1;
    }
    listarMensajes = h.listar;
    obtenerMensaje = h.obtener;
    obtenerDeclaraciones621 = h.declaraciones;
    cerrarSesion = h.cerrar;
  }
  class PoolEspia extends Pool {
    constructor(op: Record<string, unknown>) {
      super({ ...op, lanzar: h.lanzar });
    }
  }
  return {
    ...real,
    PlaywrightSolPortal: PlaywrightSolPortalEspia,
    PoolNavegador: PoolEspia,
  };
});

import * as sunatSol from "@contapp/sunat-sol";
import { SolPortalLimitado, crearAdaptadores } from "./adaptadores.module.js";

const clases = sunatSol as unknown as Record<
  string,
  new (...a: never[]) => object
>;
/** `undefined` mientras el paquete no la exporte (el mock de vitest lanza al leer una clave inexistente). */
const soloAutorizados = (): (new (...a: never[]) => object) | undefined =>
  Object.keys(sunatSol).includes("SolPortalSoloAutorizados")
    ? clases.SolPortalSoloAutorizados
    : undefined;
const cred: CredencialSol = {
  ruc: "20123456789",
  usuarioSol: "USUCANARIO",
  claveSol: "clave-canario-075",
};
const TOPES = { maxBytesAdjunto: 1, maxBytesMensaje: 1 };
const PROD = {
  NODE_ENV: "production",
  SOL_PORTAL: "playwright",
  PERMITIR_ADAPTADORES_MOCK: "1",
  APP_ORIGIN: "https://app.example.pe",
};

type Puerto = SolPortal & {
  listarMensajes(
    c: CredencialSol,
    o: Record<string, unknown>,
  ): Promise<unknown>;
  obtenerMensaje(
    c: CredencialSol,
    id: string,
    o: Record<string, unknown>,
  ): Promise<unknown>;
};

function crear(env: Record<string, string | undefined>) {
  const avisos: string[] = [];
  const a = crearAdaptadores(env, {
    warn: (m: string) => avisos.push(String(m)),
  });
  return { portal: a.solPortal as Puerto, avisos };
}

beforeEach(() => {
  vi.clearAllMocks();
  h.portales = 0;
});

describe("075 · P-2 · producción sin la puerta: solo clientes autorizados", () => {
  it("el portal es SolPortalSoloAutorizados sobre el real y el aviso de la puerta sigue", () => {
    const { portal, avisos } = crear(PROD);
    expect(typeof soloAutorizados()).toBe("function");
    expect(portal).toBeInstanceOf(soloAutorizados()!);
    expect(h.portales).toBe(1);
    expect(avisos.filter((m) => m.includes("SOL_PUERTA_BUZON"))).toHaveLength(
      1,
    );
    expect(h.lanzar).not.toHaveBeenCalled();
  });

  it("con lecturaCompleta: true delega listar y abrir con la misma credencial y opciones, y cierra la sesión del real", async () => {
    const { portal } = crear(PROD);
    const listado = { cursor: null, limite: 10, lecturaCompleta: true };
    const apertura = { ...TOPES, lecturaCompleta: true };
    await expect(portal.listarMensajes(cred, listado)).resolves.toMatchObject({
      mensajes: [],
    });
    await expect(
      portal.obtenerMensaje(cred, "7000001", apertura),
    ).resolves.toMatchObject({ idSunat: "7000001" });
    await portal.cerrarSesion?.(cred);
    expect(h.listar).toHaveBeenCalledWith(cred, listado);
    expect(h.obtener).toHaveBeenCalledWith(cred, "7000001", apertura);
    expect(h.cerrar).toHaveBeenCalledWith(cred);
  });

  it("sin la opción: no_disponible sin llegar al real", async () => {
    const { portal } = crear(PROD);
    expect(h.portales).toBe(1);
    await expect(
      portal.listarMensajes(cred, { cursor: null, limite: 10 }),
    ).rejects.toMatchObject({ detalle: "no_disponible" });
    await expect(
      portal.obtenerMensaje(cred, "7000001", TOPES),
    ).rejects.toMatchObject({ detalle: "no_disponible" });
    await expect(
      portal.obtenerDeclaraciones621(cred, { periodo: "202611" }),
    ).rejects.toMatchObject({ detalle: "no_disponible" });
    expect(h.listar).not.toHaveBeenCalled();
    expect(h.obtener).not.toHaveBeenCalled();
    expect(h.declaraciones).not.toHaveBeenCalled();
  });
});

describe("075 · P-2 · con la puerta o fuera de producción, el real directo", () => {
  it.each([
    ["producción con la puerta", { ...PROD, SOL_PUERTA_BUZON: "2026-12-31" }],
    ["fuera de producción", { SOL_PORTAL: "playwright" }],
  ])("%s: sin envoltorio", async (_n, env) => {
    const { portal } = crear(env);
    await portal.listarMensajes(cred, { cursor: null, limite: 10 });
    expect(h.listar).toHaveBeenCalledTimes(1);
    const Solo = soloAutorizados();
    if (Solo) expect(portal).not.toBeInstanceOf(Solo);
  });
});

describe("075 · D-2 · SolPortalLimitado reenvía la opción", () => {
  it("listarMensajes y obtenerMensaje llegan con lecturaCompleta", async () => {
    const interno = {
      listarMensajes: h.listar,
      obtenerMensaje: h.obtener,
    } as unknown as SolPortal;
    const portal = new SolPortalLimitado(
      interno,
      new Set([cred.ruc]),
    ) as Puerto;
    await portal.listarMensajes(cred, {
      cursor: null,
      limite: 10,
      lecturaCompleta: true,
    });
    await portal.obtenerMensaje(cred, "7000001", {
      ...TOPES,
      lecturaCompleta: true,
    });
    expect(h.listar.mock.calls[0]![1]).toMatchObject({ lecturaCompleta: true });
    expect(h.obtener.mock.calls[0]![2]).toMatchObject({
      lecturaCompleta: true,
    });
  });
});
