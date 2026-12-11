// 045 · T2: el SOL falso se comporta como dice FORMAS.md. Se maneja con Playwright "a mano" (sin el código de T5).
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { crearSolFalso, type Escenario, type SolFalso } from "../test/sol-falso/index.js";

let navegador: Browser;
let sol: SolFalso | undefined;
beforeAll(async () => {
  navegador = await chromium.launch();
});
afterAll(async () => {
  await navegador.close();
});
afterEach(async () => {
  await sol?.cerrar();
  sol = undefined;
});

async function iniciar(escenario: Escenario, ...extra: Parameters<typeof crearSolFalso>): Promise<Page> {
  sol = await crearSolFalso({ escenario, ...(extra[0] ?? {}) });
  const ctx = await navegador.newContext();
  const page = await ctx.newPage();
  await page.goto(sol.url);
  return page;
}
async function entrar(page: Page): Promise<void> {
  await page.locator("#txtRuc").fill("20999999991");
  await page.locator("#txtUsuario").fill("USUARIOPRUEBA");
  await page.locator("#txtContrasena").fill("clave-falsa");
  await page.locator("#btnAceptar").click();
}

describe("SOL falso", () => {
  it("arranca y para en menos de 1 s, solo en 127.0.0.1", async () => {
    const t0 = Date.now();
    sol = await crearSolFalso();
    expect(sol.origen).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    await sol.cerrar();
    sol = undefined;
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it("ok: cadena OAuth, login, menú con #divOpcionesIzquierda; «Salir» cuenta una salida y vuelve al login", async () => {
    const page = await iniciar("ok");
    expect(page.url()).toContain("/v1/clientessol/x/oauth2/loginMenuSol?");
    expect(await page.locator("#divMensajeError").isVisible()).toBe(false);
    await entrar(page);
    await page.locator("#divOpcionesIzquierda").waitFor();
    expect(page.url()).toContain("/cl-ti-itmenu/MenuInternet.htm?pestana=*&agrupacion=*");
    expect(sol!.contadores).toMatchObject({ postLogin: 1, sesionesCreadas: 1, postSalida: 0, clicIrBuzon: 0 });
    expect(sol!.contadores.ultimoLogin).toEqual({ ruc: "20999999991", usuario: "USUARIOPRUEBA", clave: "clave-falsa" });
    await page.getByRole("link", { name: "Salir" }).click();
    await page.locator("#txtRuc").waitFor();
    expect(sol!.contadores.postSalida).toBe(1);
  });

  it("la página del menú pide img, fuente, host externo y las tres lecturas (el servidor las cuenta)", async () => {
    const page = await iniciar("ok");
    await entrar(page);
    await page.locator("#divOpcionesIzquierda").waitFor();
    const c = sol!.contadores;
    await expect.poll(() => c.lecturas).toBe(3);
    await expect.poll(() => c.hostExterno).toBeGreaterThan(0);
    expect(c.imagenes).toBeGreaterThan(0);
    expect(c.fuentes).toBeGreaterThan(0);
    expect(c.hostExterno).toBeGreaterThan(0);
    expect([c.obtenerDetalle, c.gendoc, c.bajarArchivo]).toEqual([1, 1, 1]);
    expect(c.lecturas).toBe(3);
  });

  it("clave_rechazada: vuelve a loginMenuSol con #divMensajeError visible y un solo POST", async () => {
    const page = await iniciar("clave_rechazada");
    await entrar(page);
    await page.locator("#divMensajeError").waitFor({ state: "visible" });
    expect(page.url()).toContain("/oauth2/loginMenuSol");
    expect(sol!.contadores.postLogin).toBe(1);
  });

  it("metodo_autenticacion: botones exactos; «sin código» llega al menú sin tocar «código seguro»", async () => {
    const page = await iniciar("metodo_autenticacion");
    await entrar(page);
    await page.getByRole("button", { name: "Continuar con código seguro" }).waitFor();
    expect(page.url()).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/\?state=.+&code=.+&lang=es&mfaActivo=true$/);
    await page.getByRole("button", { name: "Continuar sin código" }).click();
    await page.locator("#divOpcionesIzquierda").waitFor();
    expect(sol!.contadores).toMatchObject({ clicSinCodigo: 1, clicCodigoSeguro: 0 });
  });

  it("mfa_obligatorio: pantalla de código sin «Continuar sin código»", async () => {
    const page = await iniciar("mfa_obligatorio");
    await entrar(page);
    await page.locator("#txtCodigoSeguro").waitFor();
    expect(await page.getByRole("button", { name: "Continuar sin código" }).count()).toBe(0);
  });

  it("datos_contacto: iframe #ifrVCE con formulario; Finalizar y luego Continuar sin confirmar; nada se envía", async () => {
    const page = await iniciar("datos_contacto");
    await entrar(page);
    await page.locator("#ifrVCE").waitFor();
    const iframe = page.frameLocator("#ifrVCE");
    await iframe.locator("form[action$='registroInscripcion.htm']").waitFor({ state: "attached" });
    // El modal tapa el iframe hasta que se pulsa «Finalizar».
    await page.getByRole("dialog", { name: "Informativo" }).getByRole("button", { name: "Finalizar" }).click();
    await iframe.getByRole("button", { name: "Continuar sin confirmar" }).click();
    await page.locator("#ifrVCE").waitFor({ state: "hidden" }); // SOL real lo oculta y lo deja en el DOM (T11)
    expect(sol!.contadores).toMatchObject({ clicFinalizar: 1, clicContinuarSinConfirmar: 1, registroInscripcion: 0 });
  });

  it("aviso_no_leidos: «Ver más tarde» cierra el modal; «Ir al Buzón Electrónico» queda sin pulsar", async () => {
    const page = await iniciar("aviso_no_leidos");
    await entrar(page);
    const dialogo = page.getByRole("dialog", { name: "Importante" });
    await dialogo.getByRole("button", { name: "Ir al Buzón Electrónico" }).waitFor();
    await dialogo.getByRole("button", { name: "Ver más tarde" }).click();
    await dialogo.waitFor({ state: "detached" });
    expect(sol!.contadores).toMatchObject({ clicVerMasTarde: 1, clicIrBuzon: 0 });
  });

  it.each([
    [["metodo_autenticacion", "datos_contacto", "aviso_no_leidos"]],
    [["metodo_autenticacion", "aviso_no_leidos", "datos_contacto"]],
    [["aviso_no_leidos", "datos_contacto"]],
    [["datos_contacto", "aviso_no_leidos"]],
  ] as const)("combinación %j en ese orden", async (orden) => {
    const page = await iniciar({ intermedias: orden });
    await entrar(page);
    for (const paso of orden) {
      if (paso === "metodo_autenticacion") await page.getByRole("button", { name: "Continuar sin código" }).click();
      if (paso === "aviso_no_leidos") await page.getByRole("button", { name: "Ver más tarde" }).click();
      if (paso === "datos_contacto") {
        await page.getByRole("button", { name: "Finalizar" }).click();
        await page.frameLocator("#ifrVCE").getByRole("button", { name: "Continuar sin confirmar" }).click();
      }
    }
    await page.getByRole("link", { name: "Salir" }).click();
    await page.locator("#txtRuc").waitFor();
    expect(sol!.contadores).toMatchObject({ postSalida: 1, clicIrBuzon: 0, clicCodigoSeguro: 0, registroInscripcion: 0 });
  });

  it("«metodo_autenticacion» fuera del primer lugar es un error de configuración", async () => {
    await expect(crearSolFalso({ escenario: { intermedias: ["aviso_no_leidos", "metodo_autenticacion"] } })).rejects.toThrow();
  });

  it.each([
    ["captcha_iframe", "iframe[src*='recaptcha']"],
    ["captcha_clase", ".g-recaptcha"],
    ["captcha_hcaptcha", ".h-captcha"],
    ["captcha_turnstile", ".cf-turnstile"],
  ] as const)("%s: el elemento de captcha está junto al formulario", async (escenario, selector) => {
    const page = await iniciar(escenario);
    await page.locator(selector).waitFor({ state: "attached" });
    await page.locator("#txtRuc").waitFor();
  });

  it("captcha_titulo: «Just a moment…» sin formulario; captcha_tras_login: el desafío llega tras el POST", async () => {
    const page = await iniciar("captcha_titulo");
    expect(await page.title()).toBe("Just a moment…");
    expect(await page.locator("#txtRuc").count()).toBe(0);
    await page.close();
    const page2 = await iniciar("captcha_tras_login");
    await entrar(page2);
    await page2.locator(".g-recaptcha").waitFor({ state: "attached" });
    expect(sol!.contadores.postLogin).toBe(1);
  });

  it("desconocida: pantalla sin #divOpcionesIzquierda que repite los datos recibidos (hostil)", async () => {
    const page = await iniciar("desconocida");
    await entrar(page);
    await page.getByRole("button", { name: "Aceptar nuevo" }).waitFor();
    expect(await page.locator("#divOpcionesIzquierda").count()).toBe(0);
    expect(await page.title()).toContain("USUARIOPRUEBA");
  });

  it("login_cambiado: el formulario no tiene #txtContrasena", async () => {
    const page = await iniciar("login_cambiado");
    await page.locator("#txtUsuario").waitFor();
    expect(await page.locator("#txtContrasena").count()).toBe(0);
  });

  it("retorno_colgado: se queda en /?state&code sin menú", async () => {
    const page = await iniciar("retorno_colgado");
    await entrar(page);
    await page.getByRole("heading", { name: "Bienvenidos a SUNAT" }).waitFor();
    expect(page.url()).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/\?state=.+&code=.+&lang=es&ref=.+$/);
    await page.waitForTimeout(300);
    expect(page.url()).toContain("/?state=");
  });

  it("lento: cada respuesta del flujo tarda retrasoMs", async () => {
    sol = await crearSolFalso({ escenario: "lento", retrasoMs: 300 });
    const page = await (await navegador.newContext()).newPage();
    const t0 = Date.now();
    await page.goto(sol.url);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(850); // 3 saltos (MenuInternet, authen, loginMenuSol)
  });

  it("caido responde 503 y conexion_cortada corta el socket", async () => {
    sol = await crearSolFalso({ escenario: "caido" });
    const r = await fetch(sol.url);
    expect(r.status).toBe(503);
    sol.fijarEscenario("conexion_cortada");
    await expect(fetch(sol.url)).rejects.toThrow();
  });

  it("urlPara permite escenarios distintos en el mismo servidor y reiniciar() pone todo en cero", async () => {
    sol = await crearSolFalso();
    const ctx = await navegador.newContext();
    const a = await ctx.newPage();
    await a.goto(sol.urlPara("clave_rechazada"));
    await entrar(a);
    await a.locator("#divMensajeError").waitFor({ state: "visible" });
    const ctx2 = await navegador.newContext();
    const b = await ctx2.newPage();
    await b.goto(sol.urlPara("ok"));
    await entrar(b);
    await b.locator("#divOpcionesIzquierda").waitFor();
    expect(sol.contadores.postLogin).toBe(2);
    sol.reiniciar();
    expect(sol.contadores.postLogin).toBe(0);
    expect(sol.contadores.ultimoLogin).toBeNull();
  });
});
