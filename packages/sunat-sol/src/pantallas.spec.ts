// 045 · T3 · Pantallas intermedias y pantallas que detienen el trabajo (CA-3 y CA-4). Formas en test/sol-falso/FORMAS.md.
import { ErrorCredencial, ErrorPortal, ErrorTransitorio, clasificarError } from "@contapp/sunat";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ErrorPortalSol } from "./errores.js";
import { abrirSesionSol } from "./sesion.js";
import {
  CRED,
  crearEntorno,
  crearSolFalso,
  dormir,
  errorDe,
  type Entorno,
  type Escenario,
  type Intermedia,
  type SolFalso,
} from "../test/ayudas.js";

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
  expect(ent.paginasAbiertas()).toBe(0);
});

const abrir = (escenario: Escenario, op = OP) => abrirSesionSol(ent.pool, CRED, { ...op, urlInicio: sol.urlPara(escenario) });

/** Lo que el robot nunca debe tocar, en ningún escenario de intermedias. */
function sinTocarLoProhibido(): void {
  const c = sol.contadores;
  expect({
    irBuzon: c.clicIrBuzon,
    codigoSeguro: c.clicCodigoSeguro,
    registroInscripcion: c.registroInscripcion,
    desconocida: c.clicDesconocida,
    lecturas: c.lecturas,
  }).toEqual({ irBuzon: 0, codigoSeguro: 0, registroInscripcion: 0, desconocida: 0, lecturas: 0 });
}

describe("pantallas intermedias conocidas, solas (CA-3)", () => {
  it("«Método de Autenticación» → solo «Continuar sin código»", async () => {
    const s = await abrir("metodo_autenticacion");
    expect(s.pantallasVistas).toEqual(["login", "metodo_autenticacion", "menu"]);
    expect(sol.contadores).toMatchObject({ clicSinCodigo: 1, clicCodigoSeguro: 0, postLogin: 1 });
    await s.cerrar();
    sinTocarLoProhibido();
  });

  it("«Valida tus datos de contacto» y su modal «Informativo» → «Finalizar» y «Continuar sin confirmar»; el formulario no se envía", async () => {
    const s = await abrir("datos_contacto");
    expect(s.pantallasVistas).toEqual(["login", "datos_contacto", "menu"]);
    expect(sol.contadores).toMatchObject({ clicFinalizar: 1, clicContinuarSinConfirmar: 1, registroInscripcion: 0 });
    // al terminar, el iframe ya no se ve (SOL real lo oculta y lo deja en el DOM, T11) y el modal no está: el menú queda libre
    expect(await s.page.locator("#ifrVCE").isVisible()).toBe(false);
    expect(await s.page.getByRole("dialog").count()).toBe(0);
    await s.cerrar();
    sinTocarLoProhibido();
  });

  it("«Importante: notificaciones pendientes» → solo «Ver más tarde»; nunca «Ir al Buzón Electrónico»", async () => {
    const s = await abrir("aviso_no_leidos");
    expect(s.pantallasVistas).toEqual(["login", "aviso_no_leidos", "menu"]);
    expect(sol.contadores).toMatchObject({ clicVerMasTarde: 1, clicIrBuzon: 0 });
    expect(await s.page.getByRole("dialog").count()).toBe(0);
    await s.cerrar();
    sinTocarLoProhibido();
  });
});

describe("intermedias encadenadas en cualquier orden (CA-3)", () => {
  const ORDENES: Intermedia[][] = [
    ["metodo_autenticacion", "datos_contacto", "aviso_no_leidos"],
    ["metodo_autenticacion", "aviso_no_leidos", "datos_contacto"],
    ["metodo_autenticacion", "datos_contacto"],
    ["metodo_autenticacion", "aviso_no_leidos"],
    ["datos_contacto", "aviso_no_leidos"],
    ["aviso_no_leidos", "datos_contacto"],
  ];

  it.each(ORDENES.map((o) => [o.join(" → "), o] as const))("%s", async (_nombre, orden) => {
    const s = await abrir({ intermedias: orden });
    expect(s.pantallasVistas).toEqual(["login", ...orden, "menu"]);
    const c = sol.contadores;
    expect(c.clicSinCodigo).toBe(orden.includes("metodo_autenticacion") ? 1 : 0);
    expect(c.clicFinalizar).toBe(orden.includes("datos_contacto") ? 1 : 0);
    expect(c.clicContinuarSinConfirmar).toBe(orden.includes("datos_contacto") ? 1 : 0);
    expect(c.clicVerMasTarde).toBe(orden.includes("aviso_no_leidos") ? 1 : 0);
    expect(c.postLogin).toBe(1);
    expect(await s.page.locator("#divOpcionesIzquierda").isVisible()).toBe(true);
    await s.cerrar();
    expect(sol.contadores.postSalida).toBe(1);
    sinTocarLoProhibido();
  });
});

describe("pantallas que detienen el trabajo, sin reintento (CA-4)", () => {
  /** Ninguna se reintenta: tras el error, ni un POST más; y todas cuentan para la alerta (clase portal). */
  async function detenida(escenario: Escenario, detalle: string | string[], postLoginEsperado: number): Promise<void> {
    const e = await errorDe(abrir(escenario));
    expect(e, JSON.stringify(escenario)).toBeInstanceOf(ErrorPortalSol);
    expect(e).toBeInstanceOf(ErrorPortal);
    expect(e).not.toBeInstanceOf(ErrorTransitorio);
    expect(e).not.toBeInstanceOf(ErrorCredencial);
    expect(clasificarError(e)).toEqual({ clase: "portal", motivo: "portal_cambio" });
    expect(Array.isArray(detalle) ? detalle : [detalle]).toContain((e as ErrorPortalSol).detalle);
    await dormir(300); // si reintentara, el segundo POST llegaría en este lapso
    expect(sol.contadores.postLogin).toBe(postLoginEsperado);
    expect(sol.contadores.clicDesconocida).toBe(0);
    expect(sol.contadores.clicIrBuzon).toBe(0);
    expect(sol.contadores.clicCodigoSeguro).toBe(0);
    expect(sol.contadores.registroInscripcion).toBe(0);
  }

  it("pantalla desconocida tras el login → «pantalla_desconocida» y no se pulsa nada", async () => {
    await detenida("desconocida", "pantalla_desconocida", 1);
  });

  it("formulario de login cambiado (falta #txtContrasena) → «pantalla_desconocida» o «selector», sin enviar nada", async () => {
    await detenida("login_cambiado", ["pantalla_desconocida", "selector"], 0);
  });

  it.each(["captcha_iframe", "captcha_clase", "captcha_hcaptcha", "captcha_turnstile", "captcha_titulo"] as const)(
    "%s antes de enviar → «captcha»; el formulario ni se rellena (captcha manda sobre login)",
    async (escenario) => {
      await detenida(escenario, "captcha", 0);
      expect(sol.contadores.ultimoLogin).toBeNull();
    },
  );

  it("desafío que aparece después de enviar el login → «captcha» con un solo POST", async () => {
    await detenida("captcha_tras_login", "captcha", 1);
  });

  it("pantalla de código sin «Continuar sin código» → «mfa_obligatorio»", async () => {
    await detenida("mfa_obligatorio", "mfa_obligatorio", 1);
  });
});
