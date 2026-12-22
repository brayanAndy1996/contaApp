// 045 · T2: el SOL falso se comporta como dice FORMAS.md. Se maneja con Playwright "a mano" (sin el código de T5).
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { crearSolFalso, type Escenario, type SolFalso, type VarianteHostil } from "../test/sol-falso/index.js";
import { IND_ESTADO_LEIDO, IND_ESTADO_NO_LEIDO } from "../test/sol-falso/buzon.js";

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

// ── 046 · T1: buzón del SOL falso (menú, visor, JSON paginado, detalle automático, marca de leído, contadores).
const VISOR = "/ol-ti-itvisornoti/visor";
interface Respuesta {
  estado: number;
  tipo: string;
  texto: string;
}
/** Fila de `listNotiMenPag` con la forma de SOL real (T13). */
interface Fila {
  numPag: number;
  codMensaje: number;
  desAsunto: string;
  fecPublica: string;
  fecEnvio: string;
  indEstado?: number;
  cantidadArchAdj: number;
  codUsremisor: string;
}
interface Listado {
  estadoRespuesta: null;
  page: null;
  startPage: number;
  endPage: number;
  total: number;
  records: number;
  rows: Fila[];
}
/** Nombres de campo de una fila de SOL real, en su orden (corrida `listar` del 2026-12-09). */
const CAMPOS_FILA_REAL = [
  "numPag", "codMensaje", "indEstado", "indDesta", "indUrg", "fecVigencia", "indTipmsj", "desAsunto", "fecEnvio", "fecPublica",
  "codUsremisor", "indTexto", "indTipgen", "codDepen", "indAviso", "cantidadArchAdj", "codEtiqueta", "indMensaje", "codCarpeta", "numRuc",
];
const cod = (f: Fila): string => String(f.codMensaje);

/** Login y menú listo; deja los contadores en cero (el menú pide por su cuenta img, fuente y las tres lecturas de siempre). */
async function menuListo(escenario: Escenario, op: Parameters<typeof crearSolFalso>[0] = {}): Promise<Page> {
  const page = await iniciar(escenario, op);
  await entrar(page);
  await page.locator("#divOpcionesIzquierda").waitFor();
  await expect.poll(() => sol!.contadores.lecturas).toBe(3);
  sol!.reiniciar();
  return page;
}
async function pedir(page: Page, ruta: string, init?: { method?: string; body?: string }): Promise<Respuesta> {
  return page.evaluate(
    async ([r, i]) => {
      const x = await fetch(r as string, (i as RequestInit | undefined) ?? undefined);
      return { estado: x.status, tipo: x.headers.get("content-type") ?? "", texto: await x.text() };
    },
    [ruta, init] as const,
  );
}
async function listado(page: Page, pagina: number, tipoMsj = 2): Promise<Listado> {
  const r = await pedir(page, `${VISOR}/listNotiMenPag?tipoMsj=${tipoMsj}&codCarpeta=00&codEtiqueta=&page=${pagina}&des_asunto=&codMensaje=&tipoOrden=desc`);
  return JSON.parse(r.texto) as Listado;
}
async function abrirBuzon(page: Page): Promise<ReturnType<Page["frameLocator"]>> {
  await page.getByRole("link", { name: "Buzón Electrónico", exact: true }).click();
  await page.locator("#iframeApplication").waitFor();
  return page.frameLocator("#iframeApplication");
}

describe("SOL falso · buzón (046 T1)", () => {
  it("el menú ofrece «Buzón Electrónico»; su clic abre el visor en iframe#iframeApplication sin tocar «Ir al Buzón Electrónico»", async () => {
    const page = await menuListo("ok");
    expect(await page.locator("#iframeApplication").count()).toBe(0);
    const visor = await abrirBuzon(page);
    await visor.locator("#tblMensajes").waitFor();
    expect(sol!.contadores).toMatchObject({ clicBuzon: 1, clicIrBuzon: 0, visorMaster: 1 });
    expect(sol!.contadores.estaticosVisor).toBeGreaterThanOrEqual(2); // visor.css y visor.js
  });

  it("sin_opcion_buzon: el menú no tiene la opción", async () => {
    const page = await menuListo("sin_opcion_buzon");
    expect(await page.getByRole("link", { name: "Buzón Electrónico" }).count()).toBe(0);
    expect(await page.locator("#divOpcionesIzquierda").count()).toBe(1);
  });

  it("el visor pide listado, carpetas y alertas y, tras el listado, el detalle y el contenido del primero; lo marca leído", async () => {
    const page = await menuListo("ok");
    const [primero, , , cuarto] = sol!.buzon().mensajes();
    expect(sol!.buzon().noLeidos()).toEqual([primero!.codMensaje, cuarto!.codMensaje]);
    const visor = await abrirBuzon(page);
    await expect.poll(() => visor.locator("#tbody tr").count()).toBe(25);
    const c = sol!.contadores;
    await expect.poll(() => c.gendoc).toBe(1);
    expect(c).toMatchObject({ listNotiMenPag: 1, listarCarpetas: 1, consultarAlertas: 1, obtenerDetalle: 1, bajarArchivo: 0, lecturas: 2 });
    expect(c.listados).toEqual([{ tipoMsj: 2, page: 1 }]); // como SOL real: al abrir carga las notificaciones (tipoMsj 2)
    expect(c.porMensaje[primero!.codMensaje]).toEqual({ detalle: 1, gendoc: 1, bajarArchivo: 0 });
    expect(c.marcadosLeido).toEqual([primero!.codMensaje]);
    expect(sol!.buzon().noLeidos()).toEqual([cuarto!.codMensaje]);
    expect(c.postsVisor).toBe(1); // consultarAlertas
    expect(c.rutasInesperadasVisor).toEqual([]);
    // El contador de la carpeta sale del estado de SOL: ya baja a 1.
    // Forma real: arreglo de 2 carpetas; `cantMensajes` = no leídos [I].
    const carpetas = JSON.parse((await pedir(page, `${VISOR}/ajax/listarCarpetas`)).texto) as Record<string, unknown>[];
    expect(carpetas).toHaveLength(2);
    expect(Object.keys(carpetas[0]!)).toEqual(["codCarpeta", "codMensaje", "numRuc", "nomCarpeta", "codUsumodif", "codUsuregis", "cantMensajes"]);
    expect(carpetas.map((x) => [typeof x["codCarpeta"], typeof x["codMensaje"], x["numRuc"], typeof x["nomCarpeta"]])).toEqual([
      ["string", "number", null, "string"],
      ["string", "number", null, "string"],
    ]);
    expect(carpetas[0]!["cantMensajes"]).toBe(1);
  });

  it("el DOM muestra datos distintos del JSON", async () => {
    const page = await menuListo("ok");
    const visor = await abrirBuzon(page);
    await expect.poll(() => visor.locator("#tbody tr").count()).toBe(25);
    const dom = await visor.locator("#tbody").innerText();
    const json = await listado(page, 1);
    expect(dom).toContain("DOM-1-1");
    for (const f of json.rows) {
      expect(dom).not.toContain(cod(f));
      expect(dom).not.toContain(f.desAsunto);
    }
  });

  it("JSON con la forma de SOL real: rows de 25, codMensaje numérico, indEstado, fecPublica dd/MM/yyyy en Lima; coincide con buzon().mensajes()", async () => {
    const page = await menuListo({ buzon: { notificaciones: 30 } });
    const [p1, p2] = [await listado(page, 1), await listado(page, 2)];
    expect(Object.keys(p1)).toEqual(["estadoRespuesta", "page", "startPage", "endPage", "total", "records", "rows"]);
    expect(p1).toMatchObject({ estadoRespuesta: null, page: null, total: 2, records: 30 });
    expect(typeof p1.startPage).toBe("number");
    expect(typeof p1.endPage).toBe("number");
    expect(p1.rows).toHaveLength(25);
    expect(p2.rows).toHaveLength(5);
    expect(Object.keys(p1.rows[0]!)).toEqual(CAMPOS_FILA_REAL);
    expect(new Set(p1.rows.map((f) => typeof f.codMensaje))).toEqual(new Set(["number"]));
    expect(new Set(p1.rows.map((f) => f.codMensaje)).size).toBe(25);
    const mensajes = sol!.buzon().mensajes();
    expect([...p1.rows, ...p2.rows].map(cod)).toEqual(mensajes.map((m) => m.codMensaje));
    expect(p1.rows[0]!.fecPublica).toBe("08/12/2026 17:00:00");
    expect(sol!.buzon().fechaIso(mensajes[0]!)).toBe("2026-12-08T17:00:00-05:00");
    expect(p1.rows.map((f) => f.indEstado).slice(0, 4)).toEqual([IND_ESTADO_NO_LEIDO, IND_ESTADO_LEIDO, IND_ESTADO_LEIDO, IND_ESTADO_NO_LEIDO]);
    expect(new Set(p1.rows.map((f) => f.indEstado)).size).toBe(2);
    for (let i = 1; i < p1.rows.length; i++) expect(mensajes[i - 1]!.fecha.getTime()).toBeGreaterThan(mensajes[i]!.fecha.getTime());
    expect((await listado(page, 3)).rows).toEqual([]);
    expect(sol!.contadores.listNotiMenPag).toBe(3);
    expect(sol!.contadores.lecturas).toBe(0); // listar por pedido propio no dispara el detalle automático
  });

  it("bandejas, contadores y paginación con el HTML de SOL real (T13): ids, name, «(n)», botones sin texto, cant-correo", async () => {
    const page = await menuListo({ buzon: { notificaciones: 30, mensajes: 4, mensajesNoLeidos: [0, 1] } });
    const visor = await abrirBuzon(page);
    const noti = visor.locator("a#aListNoti");
    const men = visor.locator("a#aListMen");
    expect(await noti.getAttribute("name")).toBe("Buzón Notificaciones");
    expect(await men.getAttribute("name")).toBe("Buzón Mensajes");
    expect(await noti.getAttribute("onclick")).toContain("fListarNotiMen(2,'00','',1,'list','','NADA',true)");
    expect(await men.getAttribute("onclick")).toContain("fListarNotiMen(1,'00','',1,'list','','NADA',true)");
    expect(await noti.locator("i.fa.fa-envelope-o").count()).toBe(1);
    // Contadores de no leídos «(n)» dentro de cada enlace (el texto visible del enlace los incluye).
    // Se pintan al abrir (de `listarCarpetas`, que sale antes del listado): 2 no leídos, aún sin el primero que el visor abre.
    await expect.poll(() => noti.locator("span.num-item.count-noti").innerText()).toBe("(2)");
    expect(await men.locator("span.num-item.count-mensj").innerText()).toBe("(2)");
    expect((await noti.innerText()).replace(/\s+/g, " ").trim()).toBe("Buzón Notificaciones (2)");
    // Paginación: botones sin texto, por clase; «1-25 de 30».
    const anterior = visor.locator("button.lastCorreo");
    const siguiente = visor.locator("button.nextCorreo");
    expect(await anterior.getAttribute("class")).toBe("btn fa fa-chevron-left lastCorreo");
    expect(await siguiente.getAttribute("class")).toBe("btn fa fa-chevron-right nextCorreo");
    expect(await siguiente.innerText()).toBe("");
    expect(await siguiente.isVisible()).toBe(true);
    await expect.poll(() => visor.locator("span.cant-correo").innerText()).toBe("1-25 de 30");
    expect(await anterior.isDisabled()).toBe(true);
    expect(await siguiente.isEnabled()).toBe(true);
  });

  it("«siguiente» (button.nextCorreo) pasa de página y vuelve a pedir el detalle del primero; en la última se deshabilita", async () => {
    const page = await menuListo({ buzon: { notificaciones: 30 } });
    const visor = await abrirBuzon(page);
    await expect.poll(() => visor.locator("#tbody tr").count()).toBe(25);
    await expect.poll(() => sol!.contadores.gendoc).toBe(1);
    await visor.locator("button.nextCorreo").click();
    await expect.poll(() => visor.locator("span.cant-correo").innerText()).toBe("26-30 de 30");
    await expect.poll(() => sol!.contadores.gendoc).toBe(2);
    const c = sol!.contadores;
    expect(c).toMatchObject({ clicSiguiente: 1, listNotiMenPag: 2, obtenerDetalle: 2, consultarAlertas: 2 });
    expect(c.listados).toEqual([
      { tipoMsj: 2, page: 1 },
      { tipoMsj: 2, page: 2 },
    ]);
    expect(await visor.locator("#tbody tr").count()).toBe(5);
    expect(await visor.locator("button.nextCorreo").isDisabled()).toBe(true);
    expect(await visor.locator("button.lastCorreo").isEnabled()).toBe(true);
  });

  it("T13: pulsar una fila abre ESE mensaje (como SOL real) y cuenta clicFila", async () => {
    const page = await menuListo({ buzon: { notificaciones: 30 } });
    const visor = await abrirBuzon(page);
    await expect.poll(() => visor.locator("#tbody tr").count()).toBe(25);
    await expect.poll(() => sol!.contadores.obtenerDetalle).toBe(1);
    const tercero = sol!.buzon().mensajes()[2]!.codMensaje;
    await visor.locator("#tbody tr").nth(2).click();
    await expect.poll(() => sol!.contadores.porMensaje[tercero]?.detalle ?? 0).toBe(1);
    expect(sol!.contadores.clicFila).toBe(1);
  });

  it("el enlace «Buzón Mensajes» pide la otra bandeja (tipoMsj 1); el visor da 25 filas por página salvo tamanoPagina", async () => {
    const page = await menuListo({ buzon: { notificaciones: 5, mensajes: 7, tamanoPagina: 3 } });
    expect((await listado(page, 1, 2)).total).toBe(2);
    const m = await listado(page, 1, 1);
    expect(m).toMatchObject({ total: 3, records: 7 });
    expect(m.rows).toHaveLength(3);
    expect(cod(m.rows[0]!)).toMatch(/^8\d{6}$/);
    expect((m.rows[0] as unknown as Record<string, unknown>)["indTipmsj"]).toBe(1);
    const visor = await abrirBuzon(page);
    await expect.poll(() => sol!.contadores.listados.at(-1)).toEqual({ tipoMsj: 2, page: 1 });
    await visor.locator("a#aListMen").click();
    await expect.poll(() => sol!.contadores.listados.at(-1)).toEqual({ tipoMsj: 1, page: 1 });
    expect(sol!.contadores.clicTab).toBe(1);
    await visor.locator("a#aListNoti").click();
    await expect.poll(() => sol!.contadores.listados.at(-1)).toEqual({ tipoMsj: 2, page: 1 });
    expect(sol!.contadores.clicTab).toBe(2);
  });

  it("buzon_450: 450 mensajes en 18 páginas de 25, sin huecos ni duplicados, del más reciente al más antiguo", async () => {
    const page = await menuListo("buzon_450");
    const codigos: string[] = [];
    for (let p = 1; p <= 18; p++) codigos.push(...(await listado(page, p)).rows.map(cod));
    expect(codigos).toHaveLength(450);
    expect(new Set(codigos).size).toBe(450);
    expect(codigos).toEqual(sol!.buzon().mensajes().map((m) => m.codMensaje));
    const fechas = sol!.buzon().mensajes().map((m) => m.fecha.getTime());
    expect([...fechas].sort((a, b) => b - a)).toEqual(fechas);
    expect((await listado(page, 19)).rows).toEqual([]);
  });

  it("buzon_vacio: página vacía, 0 páginas y contadores de carpeta en 0", async () => {
    const page = await menuListo("buzon_vacio");
    expect(await listado(page, 1)).toMatchObject({ estadoRespuesta: null, total: 0, records: 0, rows: [] });
    const visor = await abrirBuzon(page);
    await expect.poll(() => visor.locator("span.cant-correo").innerText()).toBe("0 de 0");
    await expect.poll(() => visor.locator("span.count-noti").innerText()).toBe("(0)");
    expect(await visor.locator("#tbody tr").count()).toBe(0);
    expect(sol!.contadores.lecturas).toBe(0); // sin mensajes no hay detalle automático
  });

  it("buzon_llegada_mitad: al pedir la página 2 llegan 3 nuevos una sola vez (la página 2 repite las 3 últimas de la 1)", async () => {
    const page = await menuListo("buzon_llegada_mitad");
    const p1 = await listado(page, 1);
    expect(p1.records).toBe(60);
    const p2 = await listado(page, 2);
    expect(p2.records).toBe(63);
    expect(p2.rows.slice(0, 3).map(cod)).toEqual(p1.rows.slice(-3).map(cod));
    expect((await listado(page, 1)).rows.slice(0, 3).map(cod)).not.toEqual(p1.rows.slice(0, 3).map(cod));
    expect((await listado(page, 2)).records).toBe(63); // no vuelve a llegar nada
    sol!.buzon().restaurar();
    expect(sol!.buzon().mensajes()).toHaveLength(60);
    expect((await listado(page, 2)).records).toBe(63); // rearmada
  });

  it("buzon().llegan(n) agrega mensajes más recientes y no leídos", async () => {
    const page = await menuListo("ok");
    const antes = sol!.buzon().mensajes()[0]!;
    const nuevos = sol!.buzon().llegan(2);
    expect(nuevos).toHaveLength(2);
    const p1 = await listado(page, 1);
    expect(p1.rows.slice(0, 2).map(cod)).toEqual(nuevos);
    expect(cod(p1.rows[2]!)).toBe(antes.codMensaje);
    expect(p1.rows.slice(0, 2).map((f) => f.indEstado)).toEqual([IND_ESTADO_NO_LEIDO, IND_ESTADO_NO_LEIDO]);
  });

  it("buzon_sin_leido: las filas no traen el indicador de leído", async () => {
    const page = await menuListo("buzon_sin_leido");
    const p1 = await listado(page, 1);
    expect(p1.rows.length).toBeGreaterThan(0);
    for (const f of p1.rows) expect("indEstado" in f).toBe(false);
  });

  it("detalle, gendoc y bajarArchivo (cada uno) marcan leído un no leído; un leído no cuenta como marcado; un código ajeno no marca nada", async () => {
    const page = await menuListo("ok");
    const ms = sol!.buzon().mensajes();
    const noLeido = ms[0]!;
    const otro = ms[3]!;
    const conAdjunto = ms.find((m) => m.adjuntos.length > 0 && !m.leido) ?? otro;
    const leido = ms[1]!;
    sol!.buzon().fijarLeido(otro.codMensaje, false);
    // 1) detalle
    expect((await pedir(page, `${VISOR}/obtenerDetalleNotiMen?codigoMensaje=${noLeido.codMensaje}&tipoMsj=2`)).estado).toBe(200);
    expect(sol!.contadores.marcadosLeido).toEqual([noLeido.codMensaje]);
    // 2) gendoc (HTML)
    const g = await pedir(page, `/cl-ti-iagenerador/gendocS1Alias?codigoMensaje=${otro.codMensaje}`);
    expect(g.tipo).toContain("text/html");
    expect(g.texto).toContain(otro.codMensaje);
    expect(sol!.contadores.marcadosLeido).toEqual([noLeido.codMensaje, otro.codMensaje]);
    // 3) bajarArchivo (POST)
    sol!.buzon().fijarLeido(conAdjunto.codMensaje, false);
    const b = await pedir(page, `${VISOR}/bajarArchivo`, { method: "POST", body: `codigoMensaje=${conAdjunto.codMensaje}&codArchivo=A${conAdjunto.codMensaje}` });
    expect(b.tipo).toBe("application/pdf");
    expect(sol!.contadores.marcadosLeido).toContain(conAdjunto.codMensaje);
    // Un leído: cuenta el pedido, no la marca. Un código ajeno: cuenta el pedido, no marca.
    const marcados = sol!.contadores.marcadosLeido.length;
    await pedir(page, `${VISOR}/obtenerDetalleNotiMen?codigoMensaje=${leido.codMensaje}&tipoMsj=2`);
    await pedir(page, `${VISOR}/obtenerDetalleNotiMen?codigoMensaje=9999999&tipoMsj=2`);
    await pedir(page, `/cl-ti-iagenerador/gendocS1Alias?x=1`);
    expect(sol!.contadores.marcadosLeido).toHaveLength(marcados);
    expect(sol!.contadores.porMensaje[leido.codMensaje]).toEqual({ detalle: 1, gendoc: 0, bajarArchivo: 0 });
    expect(sol!.contadores.porMensaje["9999999"]).toEqual({ detalle: 1, gendoc: 0, bajarArchivo: 0 });
    expect(sol!.buzon().noLeidos()).not.toContain(noLeido.codMensaje);
  });

  it("(T13) el detalle tiene la forma exacta de SOL real: titular, listAttach con un vacío y updateLeido true solo si ESE pedido lo marcó", async () => {
    const titular = { codUsuario: "20777777771", nombUsuario: "CANARIO-TITULAR SAC" };
    const page = await menuListo({ buzon: { titular, mensaje: (c) => `<p>CANARIO-MSJ ${c}</p>` } });
    const ms = sol!.buzon().mensajes();
    const noLeido = ms[0]!;
    const conAdjunto = ms.find((m) => m.leido && m.adjuntos.length > 0)!;
    const d1 = JSON.parse((await pedir(page, `${VISOR}/obtenerDetalleNotiMen?codigoMensaje=${noLeido.codMensaje}&tipoMsj=2`)).texto) as Record<string, unknown>;
    expect(d1).toMatchObject({ codMensaje: null, desAsunto: null, indTexto: "3", ...titular, updateLeido: true, archivoAdjunto: false, countNotiMen: [0, 0, 0] });
    expect(d1["msjMensaje"]).toBe(`<p>CANARIO-MSJ ${noLeido.codMensaje}</p>`);
    expect(String(d1["url"])).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:[0-9]+/cl-ti-iagenerador/gendocS1Alias\\?codigoMensaje=${noLeido.codMensaje}$`));
    // Una segunda vez ya está leído: false.
    const d2 = JSON.parse((await pedir(page, `${VISOR}/obtenerDetalleNotiMen?codigoMensaje=${noLeido.codMensaje}&tipoMsj=2`)).texto) as Record<string, unknown>;
    expect(d2["updateLeido"]).toBe(false);
    const d3 = JSON.parse((await pedir(page, `${VISOR}/obtenerDetalleNotiMen?codigoMensaje=${conAdjunto.codMensaje}&tipoMsj=2`)).texto) as Record<string, unknown>;
    expect(d3["updateLeido"]).toBe(false);
    const lista = d3["listAttach"] as Record<string, unknown>[];
    expect(lista).toHaveLength(conAdjunto.adjuntos.length + 1);
    expect(lista[0]).toMatchObject({ nomArchivo: conAdjunto.adjuntos[0]!.nombre, cntTamarch: 123, indMensaje: "2" });
    expect(lista[lista.length - 1]).toMatchObject({ nomArchivo: null, numId: null, cntTamarch: null, indMensaje: "3" });
  });

  it("solo la lista blanca del visor responde; lo demás se cuenta como ruta inesperada y un POST cuenta en postsVisor", async () => {
    const page = await menuListo("ok");
    expect((await pedir(page, `${VISOR}/otraCosa`)).estado).toBe(404);
    expect((await pedir(page, `${VISOR}/etiquetar`, { method: "POST", body: "x=1" })).estado).toBe(404);
    expect(sol!.contadores.rutasInesperadasVisor).toEqual([`GET ${VISOR}/otraCosa`, `POST ${VISOR}/etiquetar`]);
    expect(sol!.contadores.postsVisor).toBe(1);
    expect((await pedir(page, `/sintetico/estaticos/visor.js`)).tipo).toContain("javascript");
  });

  it("sin sesión el listado y las carpetas responden 401 (y cuentan)", async () => {
    sol = await crearSolFalso();
    const r = await fetch(`${sol.origen}${VISOR}/listNotiMenPag?tipoMsj=2&page=1`);
    expect(r.status).toBe(401);
    expect((await fetch(`${sol.origen}${VISOR}/ajax/listarCarpetas`)).status).toBe(401);
    expect(sol.contadores).toMatchObject({ listNotiMenPag: 1, listarCarpetas: 1 });
  });

  const HOSTILES: [VarianteHostil, (r: Respuesta) => void][] = [
    ["tipos", (r) => expect(typeof (JSON.parse(r.texto) as { rows: { codMensaje: unknown }[] }).rows[0]!.codMensaje).toBe("boolean")],
    ["campos_faltantes", (r) => expect("codMensaje" in (JSON.parse(r.texto) as { rows: object[] }).rows[0]!).toBe(false)],
    [
      "proto",
      (r) => {
        const o = JSON.parse(r.texto) as { rows: object[] };
        expect(Object.keys(o)).toContain("__proto__");
        expect(Object.keys(o.rows[0]!)).toContain("__proto__");
      },
    ],
    ["codigo_fuera_patron", (r) => expect(cod((JSON.parse(r.texto) as Listado).rows[0]!)).toContain("../")],
    ["asunto_control", (r) => expect((JSON.parse(r.texto) as Listado).rows[0]!.desAsunto).toContain("\u0000")],
    ["fecha_ilegible", (r) => expect((JSON.parse(r.texto) as Listado).rows[0]!.fecPublica).toBe("no es una fecha")],
    [
      "fechas_no_descendentes",
      (r) => {
        const f = (JSON.parse(r.texto) as Listado).rows;
        expect(f[0]!.fecPublica < f[1]!.fecPublica).toBe(true); // la 1.ª es más antigua que la 2.ª (mismo día)
      },
    ],
    ["sobre_tope", (r) => expect((JSON.parse(r.texto) as Listado).rows).toHaveLength(500)],
    ["cuerpo_gigante", (r) => expect(r.texto.length).toBeGreaterThan(2_000_000)],
    ["json_invalido", (r) => expect(() => JSON.parse(r.texto)).toThrow()],
    ["html", (r) => expect(r.tipo).toContain("text/html")],
    ["total_inconsistente", (r) => expect((JSON.parse(r.texto) as { total: number }).total).toBeLessThan(0)],
  ];
  it.each(HOSTILES)("JSON hostil «%s» (buzon.hostil) solo en la página pedida", async (variante, comprobar) => {
    const page = await menuListo({ base: "buzon_json_hostil", buzon: { notificaciones: 30, hostil: { variante, enPagina: 2 } } });
    const normal = await pedir(page, `${VISOR}/listNotiMenPag?tipoMsj=2&page=1`);
    expect(() => JSON.parse(normal.texto)).not.toThrow();
    expect(cod((JSON.parse(normal.texto) as Listado).rows[0]!)).toMatch(/^7\d{6}$/);
    comprobar(await pedir(page, `${VISOR}/listNotiMenPag?tipoMsj=2&page=2`));
  });

  it("buzon_json_hostil sin variante: «tipos» en la página 1; el visor lo sobrevive sin colgarse", async () => {
    const page = await menuListo("buzon_json_hostil");
    const visor = await abrirBuzon(page);
    await expect.poll(() => visor.locator("#tbody tr").count()).toBeGreaterThan(0);
    await expect.poll(() => sol!.contadores.gendoc).toBe(1); // el detalle automático también se pide con un código raro
  });

  it("asunto y contenido configurables (canarios): llegan al JSON y a gendoc, no al DOM", async () => {
    const page = await menuListo({ buzon: { asunto: (seq) => `CANARIO-ASUNTO-${seq}`, contenido: (cod) => `<p>CANARIO-CONTENIDO-${cod}</p>` } });
    const p1 = await listado(page, 1);
    expect(p1.rows[0]!.desAsunto).toBe("CANARIO-ASUNTO-24");
    const c = cod(p1.rows[1]!);
    expect((await pedir(page, `/cl-ti-iagenerador/gendocS1Alias?codigoMensaje=${c}`)).texto).toBe(`<p>CANARIO-CONTENIDO-${c}</p>`);
    const visor = await abrirBuzon(page);
    await expect.poll(() => visor.locator("#tbody tr").count()).toBe(25);
    expect(await visor.locator("body").innerText()).not.toContain("CANARIO-ASUNTO");
  });

  it("visor_colgado: listNotiMenPag llega y no responde (el visor queda sin filas); cerrar() no espera", async () => {
    const page = await menuListo("visor_colgado");
    const visor = await abrirBuzon(page);
    await expect.poll(() => sol!.contadores.listNotiMenPag).toBe(1);
    await page.waitForTimeout(400);
    expect(await visor.locator("#tbody tr").count()).toBe(0);
    expect(sol!.contadores.lecturas).toBe(0);
    const t0 = Date.now();
    await sol!.cerrar();
    sol = undefined;
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it("visor_colgado con retrasoVisorMs finito acaba respondiendo", async () => {
    const page = await menuListo("visor_colgado", { retrasoVisorMs: 300 });
    const visor = await abrirBuzon(page);
    await expect.poll(() => visor.locator("#tbody tr").count()).toBe(25);
  });

  it("visor_desconocido: el visor carga otra pantalla (sin tabla ni paginación; repite los datos del login) y no pide nada", async () => {
    const page = await menuListo("visor_desconocido");
    const visor = await abrirBuzon(page);
    await visor.getByRole("button", { name: "Reintentar ahora" }).waitFor();
    expect(await visor.locator("#tblMensajes").count()).toBe(0);
    expect(await visor.locator("button.nextCorreo").count()).toBe(0);
    expect(await visor.locator("h1").innerText()).toContain("USUARIOPRUEBA");
    expect(sol!.contadores).toMatchObject({ listNotiMenPag: 0, listarCarpetas: 0, lecturas: 0 });
  });

  it("intermedia_tardia: «datos de contacto» aparece después de que el menú ya estaba estable y tapa la opción del buzón", async () => {
    sol = await crearSolFalso({ escenario: "intermedia_tardia" }); // retraso por omisión: 1500 ms (FORMAS.md)
    const page = await (await navegador.newContext()).newPage();
    // Los temporizadores de la página quedan en pausa y solo avanzan con `runFor`: la capa aparece cuando lo dice la prueba, no
    // según lo que tarde el runner (con el reloj real, en un CI cargado salía antes de comprobar que aún no estaba).
    await page.clock.install({ time: 0 });
    await page.clock.pauseAt(1000);
    await page.goto(sol.url);
    await entrar(page);
    await page.locator("#divOpcionesIzquierda").waitFor();
    await page.waitForLoadState("domcontentloaded"); // el script del menú ya programó la capa
    expect(await page.locator("#ifrVCE").count()).toBe(0); // el menú se ve limpio...
    await page.clock.runFor(1499);
    expect(await page.locator("#ifrVCE").count()).toBe(0); // ...hasta que se cumple el retraso...
    await page.clock.runFor(1);
    await page.locator("#ifrVCE").waitFor(); // ...y luego aparece
    await expect(page.getByRole("link", { name: "Buzón Electrónico" }).click({ timeout: 400 })).rejects.toThrow(); // la capa lo tapa
    expect(sol.contadores.clicBuzon).toBe(0);
    await page.getByRole("button", { name: "Finalizar" }).click();
    await page.frameLocator("#ifrVCE").getByRole("button", { name: "Continuar sin confirmar" }).click();
    await page.locator("#ifrVCE").waitFor({ state: "hidden" });
    await page.getByRole("link", { name: "Buzón Electrónico" }).click();
    await page.locator("#iframeApplication").waitFor();
    expect(sol.contadores).toMatchObject({ clicFinalizar: 1, clicContinuarSinConfirmar: 1, registroInscripcion: 0, clicBuzon: 1 });
  });

  it("contadores por RUC y sesiones abiertas: «Salir» cierra la sesión del falso; reiniciar() no pierde las abiertas", async () => {
    const page = await menuListo("ok");
    expect(sol!.contadores.sesionesAbiertas).toBe(1);
    const visor = await abrirBuzon(page);
    await expect.poll(() => visor.locator("#tbody tr").count()).toBe(25);
    expect(sol!.contadores.listadosPorRuc).toEqual({ "20999999991": 1 });
    await page.getByRole("link", { name: "Salir" }).click();
    await page.locator("#txtRuc").waitFor();
    expect(sol!.contadores).toMatchObject({ postSalida: 1, sesionesAbiertas: 0 });
    // Sin sesión el visor ya no responde.
    expect((await fetch(`${sol!.origen}${VISOR}/listNotiMenPag?tipoMsj=2&page=1`)).status).toBe(401);
  });

  it("reiniciar() pone en cero los contadores del buzón; buzon().restaurar() devuelve los no leídos", async () => {
    const page = await menuListo("ok");
    await pedir(page, `${VISOR}/obtenerDetalleNotiMen?codigoMensaje=${sol!.buzon().noLeidos()[0]!}&tipoMsj=2`);
    expect(sol!.contadores.marcadosLeido).toHaveLength(1);
    sol!.reiniciar();
    expect(sol!.contadores).toMatchObject({ marcadosLeido: [], listados: [], porMensaje: {}, listadosPorRuc: {}, rutasInesperadasVisor: [], obtenerDetalle: 0 });
    expect(sol!.buzon().noLeidos()).toHaveLength(1);
    sol!.buzon().restaurar();
    expect(sol!.buzon().noLeidos()).toHaveLength(2);
  });

  it("urlPara: cada escenario tiene su buzón y su estado de lectura; buzon(url) elige el suyo", async () => {
    sol = await crearSolFalso();
    const ctx = await navegador.newContext();
    const a = await ctx.newPage();
    await a.goto(sol.urlPara("buzon_450"));
    await entrar(a);
    await a.locator("#divOpcionesIzquierda").waitFor();
    const b = await (await navegador.newContext()).newPage();
    await b.goto(sol.urlPara("buzon_vacio"));
    await entrar(b);
    await b.locator("#divOpcionesIzquierda").waitFor();
    expect((await listado(a, 1)).records).toBe(450);
    expect((await listado(b, 1)).records).toBe(0);
    expect(sol.buzon().mensajes()).toHaveLength(25); // el escenario por omisión
    expect(sol.buzon(sol.urlPara("ok")).mensajes()).toHaveLength(25);
  });

  it("arranca y para en menos de 1 s también con el buzón creado", async () => {
    const t0 = Date.now();
    const s = await crearSolFalso({ escenario: "buzon_450" });
    s.buzon().mensajes();
    await s.cerrar();
    expect(Date.now() - t0).toBeLessThan(1000);
  });
});
