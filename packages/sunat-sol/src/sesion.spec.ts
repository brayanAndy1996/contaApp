// 045 · T3 · Sesión SOL (CA-2 y CA-5): login, «Salir», clave rechazada, transitorios y `urlInicio`.
// Chromium real contra el SOL falso de `test/sol-falso` (formas en FORMAS.md).
import { ErrorCredencial, ErrorTransitorio, clasificarError } from "@contapp/sunat";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ErrorTransitorioSol } from "./errores.js";
import { abrirSesionSol } from "./sesion.js";
import { CRED, OP, crearEntorno, crearSolFalso, dormir, errorDe, type Entorno, type Escenario, type SolFalso } from "../test/ayudas.js";

let ent: Entorno;
let sol: SolFalso;
beforeAll(() => {
  ent = crearEntorno({ maxContextos: 2 });
});
afterAll(async () => {
  await ent.cerrar();
});
beforeEach(async () => {
  sol = await crearSolFalso({ retrasoMs: 2500 });
});
afterEach(async () => {
  await sol.cerrar();
  // CA-8: pase lo que pase, el trabajo no deja contextos ni páginas
  expect(ent.contextosAbiertos()).toBe(0);
  expect(ent.paginasAbiertas()).toBe(0);
});

const abrir = (escenario: Escenario, op: Partial<typeof OP> & { urlInicio?: string } = {}) =>
  abrirSesionSol(ent.pool, CRED, { ...OP, urlInicio: sol.urlPara(escenario), ...op });

describe("login correcto (CA-2)", () => {
  it("resuelve en el menú con pantallasVistas [login, menu] y un solo POST de login", async () => {
    const sesion = await abrir("ok");
    try {
      expect(sesion.pantallasVistas).toEqual(["login", "menu"]);
      expect(await sesion.page.locator("#divOpcionesIzquierda").isVisible()).toBe(true);
      expect(sol.contadores).toMatchObject({ postLogin: 1, postSalida: 0, sesionesCreadas: 1 });
      // tecleó exactamente lo que se le dio
      expect(sol.contadores.ultimoLogin).toEqual({ ruc: CRED.ruc, usuario: CRED.usuarioSol, clave: CRED.claveSol });
      expect(ent.contextosAbiertos()).toBe(1);
      expect(sesion.page.video()).toBeNull(); // sin video (CA-7)
    } finally {
      await sesion.cerrar();
    }
  });

  it("cerrar() hace UN POST de salida y cierra el contexto y la página", async () => {
    const sesion = await abrir("ok");
    await sesion.cerrar();
    expect(sol.contadores.postSalida).toBe(1);
    expect(sesion.page.isClosed()).toBe(true);
    expect(ent.contextosAbiertos()).toBe(0);
  });

  it("cerrar() es idempotente: la segunda llamada no repite la salida ni lanza", async () => {
    const sesion = await abrir("ok");
    await sesion.cerrar();
    await expect(sesion.cerrar()).resolves.toBeUndefined();
    expect(sol.contadores.postSalida).toBe(1);
  });

  it("si «Salir» no se puede hacer (el portal cae), cerrar() igual cierra el contexto", async () => {
    const sesion = await abrir("ok");
    await sol.cerrar(); // el portal cae con la sesión abierta
    await errorDe(sesion.cerrar());
    expect(sesion.page.isClosed()).toBe(true);
    expect(ent.contextosAbiertos()).toBe(0);
  });

  it("un contexto abierto cuenta contra el tope: con maxContextos 1 la segunda sesión espera a la primera", async () => {
    const e1 = crearEntorno({ maxContextos: 1 });
    try {
      const s1 = await abrirSesionSol(e1.pool, CRED, { ...OP, urlInicio: sol.url });
      let abierta = false;
      const p2 = abrirSesionSol(e1.pool, CRED, { ...OP, urlInicio: sol.url }).then((s) => ((abierta = true), s));
      await dormir(900);
      expect(abierta).toBe(false);
      expect(e1.contextosAbiertos()).toBe(1);
      await s1.cerrar();
      const s2 = await p2;
      expect(e1.contextosAbiertos()).toBe(1);
      await s2.cerrar();
      expect(e1.contextosAbiertos()).toBe(0);
    } finally {
      await e1.cerrar();
    }
  });
});

describe("clave rechazada (CA-2)", () => {
  it("lanza ErrorCredencial con exactamente 1 POST de login, sin «Salir», y deja todo cerrado", async () => {
    const e = await errorDe(abrir("clave_rechazada"));
    expect(e).toBeInstanceOf(ErrorCredencial);
    expect(clasificarError(e)).toEqual({ clase: "credencial", motivo: "credencial_invalida" });
    await dormir(400); // si reintentara, el segundo POST llegaría en este lapso
    expect(sol.contadores.postLogin).toBe(1);
    expect(sol.contadores.postSalida).toBe(0);
    expect(sol.contadores.sesionesCreadas).toBe(0);
  });

});

describe("errores transitorios (CA-5)", () => {
  const msPorPaso = 500;

  it("un paso que no responde en msPorPaso → ErrorTransitorioSol «timeout», sin esperar al servidor", async () => {
    const t0 = Date.now();
    const e = await errorDe(abrir("lento", { msPorPaso }));
    expect(e).toBeInstanceOf(ErrorTransitorioSol);
    expect(e).toBeInstanceOf(ErrorTransitorio);
    expect((e as ErrorTransitorioSol).detalle).toBe("timeout");
    expect(Date.now() - t0).toBeLessThan(2300); // cada respuesta tarda 2500 ms
    expect(sol.contadores.postLogin).toBe(0);
  });

  it("presupuesto total vencido (cada paso cabe, la suma no) → «timeout»", async () => {
    await sol.cerrar();
    sol = await crearSolFalso({ retrasoMs: 400 });
    const t0 = Date.now();
    const e = await errorDe(abrir("lento", { msPorPaso: 3000, msTotal: 700 }));
    expect(e).toBeInstanceOf(ErrorTransitorioSol);
    expect((e as ErrorTransitorioSol).detalle).toBe("timeout");
    // Llegar al formulario cuesta 3 saltos de 400 ms; el presupuesto corta antes de terminar el login.
    expect(Date.now() - t0).toBeLessThan(2500);
    expect(sol.contadores.postLogin).toBe(0);
  });

  it("retorno OAuth que no llega al menú → «retorno_oauth»; el login se envió una sola vez", async () => {
    const e = await errorDe(abrir("retorno_colgado", { msPorPaso: 800 }));
    expect(e).toBeInstanceOf(ErrorTransitorioSol);
    expect((e as ErrorTransitorioSol).detalle).toBe("retorno_oauth");
    await dormir(300);
    expect(sol.contadores.postLogin).toBe(1);
  });

  it("portal caído (503) → ErrorTransitorio (red o timeout), sin enviar el login", async () => {
    const e = await errorDe(abrir("caido"));
    expect(e).toBeInstanceOf(ErrorTransitorioSol);
    expect(["red", "timeout"]).toContain((e as ErrorTransitorioSol).detalle);
    expect(sol.contadores.postLogin).toBe(0);
  });

  it("conexión cortada por el servidor → «red»", async () => {
    const e = await errorDe(abrir("conexion_cortada"));
    expect(e).toBeInstanceOf(ErrorTransitorioSol);
    expect((e as ErrorTransitorioSol).detalle).toBe("red");
  });

  it("nada escucha en el puerto (portal apagado) → «red»", async () => {
    const url = sol.url;
    await sol.cerrar();
    const e = await errorDe(abrirSesionSol(ent.pool, CRED, { ...OP, urlInicio: url }));
    expect(e).toBeInstanceOf(ErrorTransitorioSol);
    expect((e as ErrorTransitorioSol).detalle).toBe("red");
    sol = await crearSolFalso(); // para el afterEach
  });
});

describe("urlInicio solo acepta SUNAT o 127.0.0.1 (plan «Contratos»)", () => {
  it.each([
    ["localhost", (s: SolFalso) => s.url.replace("127.0.0.1", "localhost")],
    ["otro host", () => "http://example.com/cl-ti-itmenu/MenuInternet.htm"],
    ["dominio con prefijo de SUNAT", () => "https://e-menu.sunat.gob.pe.evil.test/cl-ti-itmenu/MenuInternet.htm"],
    ["127.0.0.1 como usuario de otro host", () => "http://127.0.0.1@evil.test/cl-ti-itmenu/MenuInternet.htm"],
    ["archivo local", () => "file:///etc/hostname"],
    ["no es una URL", () => "esto no es una url"],
  ])("rechaza %s sin pedir nada al servidor ni abrir contextos", async (_n, url) => {
    const e = await errorDe(abrirSesionSol(ent.pool, CRED, { ...OP, urlInicio: url(sol) }));
    expect(e).toBeInstanceOf(Error);
    expect(e).not.toBeInstanceOf(ErrorTransitorio); // no se intentó navegar
    expect(e).not.toBeInstanceOf(ErrorCredencial);
    expect(sol.contadores.paginasLogin).toBe(0);
    expect(sol.contadores.hostExterno).toBe(0);
    expect(sol.contadores.postLogin).toBe(0);
  });
});
