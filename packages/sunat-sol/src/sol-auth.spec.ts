// 045 · T3 · PlaywrightSolAuth (puerto SolAuth, CA-2/CA-4/CA-5/CA-8): `verificar` resuelve sin valor, hace «Salir» y mapea errores.
import { ErrorCredencial, ErrorPortal, ErrorTransitorio, type SolAuth } from "@contapp/sunat";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ErrorPortalSol, ErrorTransitorioSol } from "./errores.js";
import { PlaywrightSolAuth } from "./sol-auth.playwright.js";
import { CRED, crearEntorno, crearSolFalso, dormir, errorDe, type Entorno, type Escenario, type SolFalso } from "../test/ayudas.js";

const OP = { msPorPaso: 1200, msTotal: 12_000 };
let ent: Entorno;
let sol: SolFalso;
beforeAll(() => {
  ent = crearEntorno({ maxContextos: 2 });
});
afterAll(async () => {
  await ent.cerrar();
});
beforeEach(async () => {
  sol = await crearSolFalso({ retrasoMs: 3000 });
});
afterEach(async () => {
  await sol.cerrar();
  expect(ent.contextosAbiertos()).toBe(0);
  expect(ent.paginasAbiertas()).toBe(0);
});

const auth = (escenario: Escenario = "ok", op = OP): SolAuth => new PlaywrightSolAuth(ent.pool, { ...op, urlInicio: sol.urlPara(escenario) });

describe("PlaywrightSolAuth.verificar", () => {
  it("implementa el puerto SolAuth y se construye con solo el pool (tiempos por omisión) sin abrir el navegador", () => {
    const e = crearEntorno();
    try {
      const a: SolAuth = new PlaywrightSolAuth(e.pool);
      expect(typeof a.verificar).toBe("function");
      expect(e.lanzados()).toBe(0);
    } finally {
      void e.cerrar();
    }
  });

  it("clave correcta: resuelve sin valor, un POST de login y un «Salir», y nada queda abierto", async () => {
    await expect(auth().verificar(CRED)).resolves.toBeUndefined();
    expect(sol.contadores).toMatchObject({ postLogin: 1, postSalida: 1, sesionesCreadas: 1 });
    expect(sol.contadores.ultimoLogin).toEqual({ ruc: CRED.ruc, usuario: CRED.usuarioSol, clave: CRED.claveSol });
    expect(ent.contextosAbiertos()).toBe(0);
  });

  it("con pantallas intermedias en medio también resuelve y sale, sin pulsar lo prohibido", async () => {
    await expect(
      auth({ intermedias: ["metodo_autenticacion", "aviso_no_leidos", "datos_contacto"] }).verificar(CRED),
    ).resolves.toBeUndefined();
    const c = sol.contadores;
    expect([c.postSalida, c.clicIrBuzon, c.clicCodigoSeguro, c.registroInscripcion]).toEqual([1, 0, 0, 0]);
  });

  it("clave rechazada: ErrorCredencial, un solo POST de login (el reintento es cosa de 008, no del adaptador)", async () => {
    const e = await errorDe(auth("clave_rechazada").verificar(CRED));
    expect(e).toBeInstanceOf(ErrorCredencial);
    await dormir(300);
    expect(sol.contadores).toMatchObject({ postLogin: 1, postSalida: 0 });
  });

  it("dos llamadas = dos logins: no guarda sesión ni reutiliza cookies entre verificaciones", async () => {
    const a = auth();
    await a.verificar(CRED);
    await a.verificar(CRED);
    expect(sol.contadores).toMatchObject({ postLogin: 2, postSalida: 2, sesionesCreadas: 2 });
  });

  it("captcha, MFA obligatorio y pantalla desconocida: ErrorPortalSol (clase portal), sin reintento", async () => {
    for (const [escenario, detalle] of [
      ["captcha_clase", "captcha"],
      ["mfa_obligatorio", "mfa_obligatorio"],
      ["desconocida", "pantalla_desconocida"],
    ] as const) {
      sol.reiniciar();
      const e = await errorDe(auth(escenario).verificar(CRED));
      expect(e, escenario).toBeInstanceOf(ErrorPortalSol);
      expect(e).toBeInstanceOf(ErrorPortal);
      expect((e as ErrorPortalSol).detalle).toBe(detalle);
      await dormir(200);
      expect(sol.contadores.postLogin).toBeLessThanOrEqual(1);
    }
  });

  it("portal lento o retorno OAuth colgado: ErrorTransitorioSol (se reintenta por 008)", async () => {
    const e1 = await errorDe(auth("lento", { msPorPaso: 500, msTotal: 12_000 }).verificar(CRED));
    expect(e1).toBeInstanceOf(ErrorTransitorioSol);
    expect(e1).toBeInstanceOf(ErrorTransitorio);
    expect((e1 as ErrorTransitorioSol).detalle).toBe("timeout");
    const e2 = await errorDe(auth("retorno_colgado", { msPorPaso: 600, msTotal: 12_000 }).verificar(CRED));
    expect(e2).toBeInstanceOf(ErrorTransitorioSol);
    expect((e2 as ErrorTransitorioSol).detalle).toBe("retorno_oauth");
  });

  it("dos verificaciones a la vez con maxContextos 1 se turnan: nunca hay más de un contexto abierto", async () => {
    const e1 = crearEntorno({ maxContextos: 1 });
    let pico = 0;
    const reloj = setInterval(() => (pico = Math.max(pico, e1.contextosAbiertos())), 10);
    try {
      const a = new PlaywrightSolAuth(e1.pool, { ...OP, urlInicio: sol.url });
      await Promise.all([a.verificar(CRED), a.verificar(CRED)]);
    } finally {
      clearInterval(reloj);
      await e1.cerrar();
    }
    expect(pico).toBe(1);
    expect(sol.contadores.postSalida).toBe(2);
  });

  it("urlInicio fuera de SUNAT y de 127.0.0.1 se rechaza al construir o al usar, sin tocar el servidor", async () => {
    const e = await errorDe(
      (async () => {
        const a = new PlaywrightSolAuth(ent.pool, { ...OP, urlInicio: sol.url.replace("127.0.0.1", "localhost") });
        await a.verificar(CRED);
      })(),
    );
    expect(e).toBeInstanceOf(Error);
    expect(e).not.toBeInstanceOf(ErrorTransitorio);
    expect(sol.contadores.paginasLogin).toBe(0);
    expect(sol.contadores.hostExterno).toBe(0);
  });
});
