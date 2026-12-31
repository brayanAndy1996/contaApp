// Spec 046 · T7: «Abrir» un mensaje que SUNAT aún da por no leído responde 409 `no_leido` sin encolar (RF-126), solo con el portal real
// (`SOL_PORTAL=playwright`); con `mock` sigue el comportamiento de 023. BD y `Encolador` son dobles.
import "reflect-metadata";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ mensaje: null as unknown }));
vi.mock("@contapp/db", async (original) => ({
  ...(await original<typeof import("@contapp/db")>()),
  leerMensajeBuzon: vi.fn(async () => h.mensaje),
  auditarBuzon: vi.fn(async () => undefined),
  // 075: sin la casilla «Activar buzón».
  leerLecturaCompleta: vi.fn(async () => ({ activa: false, activadaPor: null, activadaEn: null })),
}));
vi.mock("./apoyo.js", async (original) => ({
  ...(await original<typeof import("./apoyo.js")>()),
  exigirCliente: vi.fn(async () => undefined),
  exigirCredencialSol: vi.fn(async () => undefined),
}));

import type { SesionResuelta } from "../auth/auth.service.js";
import { SolicitudBuzonService } from "./solicitud.service.js";

const T = "0190a000-0000-7000-8000-0000000000a1";
const U = "0190a000-0000-7000-8000-0000000000b1";
const C = "0190a000-0000-7000-8000-0000000000c1";
const M = "0190a000-0000-7000-8000-00000000aaa1";
const sesion = { tenantActivo: T, usuarioId: U } as SesionResuelta;
const alcance = { tipo: "global" } as const;

function armar() {
  const trabajo = { id: "j-1" };
  const encolarCon = vi.fn(async (_ctx: unknown, _spec: unknown, previo: (tx: unknown) => Promise<void>) => {
    await previo({});
    return { trabajo, nuevo: true };
  });
  return { servicio: new SolicitudBuzonService({ encolarCon } as never), encolarCon };
}
const mensaje = (leidoEnSunat: boolean) => ({ leidoEnSunat, contenidoRuta: null, adjuntos: [] });

beforeEach(() => {
  h.mensaje = mensaje(false);
});
afterEach(() => vi.unstubAllEnvs());

describe("046 · abrir un no leído con el portal real", () => {
  beforeEach(() => vi.stubEnv("SOL_PORTAL", "playwright"));

  it("no leído en SUNAT: 409 `no_leido` y no encola", async () => {
    const { servicio } = armar();
    const e = await servicio.abrir(sesion, alcance, C, M).then(
      () => undefined,
      (x: unknown) => x as { getStatus(): number; getResponse(): unknown },
    );
    expect(e?.getStatus()).toBe(409);
    expect(e?.getResponse()).toEqual({ codigo: "no_leido" });
  });

  it("leído en SUNAT: se encola como siempre", async () => {
    h.mensaje = mensaje(true);
    const { servicio, encolarCon } = armar();
    await expect(servicio.abrir(sesion, alcance, C, M)).resolves.toMatchObject({ nuevo: true });
    expect(encolarCon).toHaveBeenCalledTimes(1);
  });
});

describe("046 · abrir un no leído con mock (por omisión)", () => {
  it.each([undefined, "mock"])("SOL_PORTAL=%s: sigue como 023, se encola", async (v) => {
    vi.stubEnv("SOL_PORTAL", v);
    const { servicio } = armar();
    await expect(servicio.abrir(sesion, alcance, C, M)).resolves.toMatchObject({ nuevo: true });
  });
});
