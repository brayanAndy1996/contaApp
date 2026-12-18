// 045 · T11 · Formas vistas en la prueba de contrato contra SOL real: el iframe de «Valida tus datos» se oculta sin salir
// del DOM y puede tener dos «Continuar sin confirmar» seguidos.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { abrirSesionSol } from "./sesion.js";
import { CRED, crearEntorno, crearSolFalso, type Entorno, type SolFalso } from "../test/ayudas.js";

const OP = { msPorPaso: 1500, msTotal: 15_000 };
let ent: Entorno;
let sol: SolFalso;
beforeAll(() => {
  ent = crearEntorno({ maxContextos: 2 });
});
afterAll(async () => {
  await ent.cerrar();
});
beforeEach(async () => {
  sol = await crearSolFalso();
});
afterEach(async () => {
  await sol.cerrar();
  expect(ent.contextosAbiertos()).toBe(0);
});

describe("«Valida tus datos de contacto» como en SOL real (T11)", () => {
  it("iframe oculto pero presente tras resolverla → se reconoce el menú (no queda en datos_contacto)", async () => {
    const s = await abrirSesionSol(ent.pool, CRED, { ...OP, urlInicio: sol.urlPara("datos_contacto") });
    expect(s.pantallasVistas).toEqual(["login", "datos_contacto", "menu"]);
    expect(await s.page.locator("#ifrVCE").count()).toBe(1);
    expect(await s.page.locator("#ifrVCE").isVisible()).toBe(false);
    await s.cerrar();
  });

  it("dos «Continuar sin confirmar» seguidos → pulsa los dos, nunca envía el formulario y llega al menú", async () => {
    const s = await abrirSesionSol(ent.pool, CRED, {
      ...OP,
      urlInicio: sol.urlPara({ base: "datos_dos_pasos", intermedias: ["datos_contacto"] }),
    });
    expect(s.pantallasVistas).toEqual(["login", "datos_contacto", "menu"]);
    expect(sol.contadores).toMatchObject({ clicFinalizar: 1, clicContinuarSinConfirmar: 2, registroInscripcion: 0, lecturas: 0 });
    await s.cerrar();
  });

  it("como SOL real: «Continuar sin confirmar» → modal «Informativo» dentro del iframe que lo tapa → «Finalizar» → menú", async () => {
    const s = await abrirSesionSol(ent.pool, CRED, {
      ...OP,
      urlInicio: sol.urlPara({ base: "datos_como_sol", intermedias: ["datos_contacto"] }),
    });
    expect(s.pantallasVistas).toEqual(["login", "datos_contacto", "menu"]);
    expect(sol.contadores).toMatchObject({ clicContinuarSinConfirmar: 1, clicFinalizar: 1, registroInscripcion: 0, lecturas: 0 });
    expect(await s.page.locator("#ifrVCE").isVisible()).toBe(false);
    await s.cerrar();
    // «Salir» es un botón con icono (y hay un enlace oculto igual): se pulsa el visible.
    expect(sol.contadores.postSalida).toBe(1);
    expect(s.salida).toBe("confirmada");
  });
});
