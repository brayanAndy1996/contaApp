// 046 · Seguro de desarrollo SOL_RUCS_PERMITIDOS: con SOL_PORTAL=playwright y NODE_ENV=development, solo los RUC de la lista llegan a SOL.
import { describe, expect, it, vi } from "vitest";
import { ErrorPortal, type CredencialSol, type SolAuth, type SolPortal } from "@contapp/sunat";
import {
  ConfiguracionAdaptadoresError,
  SolAuthLimitada,
  SolPortalLimitado,
  rucsPermitidosSol,
  solAuthDesdeEntorno,
  solPortalDesdeEntorno,
} from "./adaptadores.module.js";

const DEV = { SOL_PORTAL: "playwright", NODE_ENV: "development" };
const cred = (ruc: string): CredencialSol => ({ ruc, usuarioSol: "USUARIO1", claveSol: "clave-canario-xyz" });

function errorDe(f: () => unknown): unknown {
  try {
    f();
  } catch (e) {
    return e;
  }
  return undefined;
}

describe("rucsPermitidosSol", () => {
  it("no aplica con mock, en producción ni fuera de development", () => {
    expect(rucsPermitidosSol({ SOL_PORTAL: "mock", NODE_ENV: "development" })).toBeNull();
    expect(rucsPermitidosSol({ SOL_PORTAL: "playwright", NODE_ENV: "production" })).toBeNull();
    expect(rucsPermitidosSol({ SOL_PORTAL: "playwright" })).toBeNull();
  });

  it("en development es obligatoria y estricta; nombra la variable sin imprimir el valor", () => {
    for (const v of [undefined, "", " ", "123", "20999999991,abc", "20999999991,,20999999992"]) {
      const e = errorDe(() => rucsPermitidosSol({ ...DEV, SOL_RUCS_PERMITIDOS: v }));
      expect(e).toBeInstanceOf(ConfiguracionAdaptadoresError);
      expect((e as ConfiguracionAdaptadoresError).variable).toBe("SOL_RUCS_PERMITIDOS");
      if (v !== undefined && v.trim() !== "") expect((e as Error).message).not.toContain(v);
    }
    expect([...(rucsPermitidosSol({ ...DEV, SOL_RUCS_PERMITIDOS: " 20999999991 , 20999999992" }) ?? [])]).toEqual([
      "20999999991",
      "20999999992",
    ]);
  });

  it("las fábricas envuelven el adaptador real en development y fallan al arrancar sin la lista", () => {
    const env = { ...DEV, SOL_RUCS_PERMITIDOS: "20999999991" };
    expect(solAuthDesdeEntorno(env)).toBeInstanceOf(SolAuthLimitada);
    expect(solPortalDesdeEntorno(env)).toBeInstanceOf(SolPortalLimitado);
    expect(errorDe(() => solAuthDesdeEntorno(DEV))).toBeInstanceOf(ConfiguracionAdaptadoresError);
    expect(errorDe(() => solPortalDesdeEntorno(DEV))).toBeInstanceOf(ConfiguracionAdaptadoresError);
  });
});

describe("adaptadores limitados", () => {
  const permitidos = new Set(["20999999991"]);

  it("SolAuth: un RUC fuera de la lista da no_disponible sin llamar al real", async () => {
    const real: SolAuth = { verificar: vi.fn().mockResolvedValue(undefined) };
    const a = new SolAuthLimitada(real, permitidos);
    await expect(a.verificar(cred("20100047218"))).rejects.toBeInstanceOf(ErrorPortal);
    expect(real.verificar).not.toHaveBeenCalled();
    await a.verificar(cred("20999999991"));
    expect(real.verificar).toHaveBeenCalledTimes(1);
  });

  it("SolPortal: listar, obtener y 621 bloqueados fuera de la lista; cerrarSesion pasa siempre", async () => {
    const real = {
      listarMensajes: vi.fn().mockResolvedValue({ mensajes: [], cursor: null }),
      obtenerMensaje: vi.fn().mockResolvedValue({}),
      obtenerDeclaraciones621: vi.fn().mockResolvedValue([]),
      cerrarSesion: vi.fn().mockResolvedValue(undefined),
    } as unknown as SolPortal;
    const p = new SolPortalLimitado(real, permitidos);
    const otro = cred("20100070970");
    await expect(p.listarMensajes(otro, { cursor: null, limite: 10 })).rejects.toBeInstanceOf(ErrorPortal);
    await expect(p.obtenerMensaje(otro, "1", { maxBytesAdjunto: 1, maxBytesMensaje: 1 })).rejects.toBeInstanceOf(ErrorPortal);
    await expect(p.obtenerDeclaraciones621(otro, { periodo: "202611" })).rejects.toBeInstanceOf(ErrorPortal);
    expect(real.listarMensajes).not.toHaveBeenCalled();
    expect(real.obtenerMensaje).not.toHaveBeenCalled();
    expect(real.obtenerDeclaraciones621).not.toHaveBeenCalled();
    const bueno = cred("20999999991");
    await p.listarMensajes(bueno, { cursor: null, limite: 10 });
    await p.obtenerMensaje(bueno, "1", { maxBytesAdjunto: 1, maxBytesMensaje: 1 });
    await p.obtenerDeclaraciones621(bueno, { periodo: "202611" });
    await p.cerrarSesion(otro);
    expect(real.cerrarSesion).toHaveBeenCalledTimes(1);
  });
});
