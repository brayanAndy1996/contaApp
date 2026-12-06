// 045 · T8 (adversario) · Pantallas hostiles (CA-2, CA-3, CA-4, CA-5). Botones permitidos duplicados, disfrazados u
// ocultos, modales tardíos, bucles de intermedias, login que vuelve al login y páginas que nunca terminan de cargar.
// Regla: el robot pulsa solo los botones permitidos, nunca repite el POST de login y siempre termina con un error tipado.
import type http from "node:http";
import { ErrorCredencial, ErrorSunat } from "@contapp/sunat";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { ErrorTransitorioSol } from "./errores.js";
import { PlaywrightSolAuth } from "./sol-auth.playwright.js";
import { CRED, errorDe } from "../test/ayudas.js";
import { crearEntornoAdv, crearSolHostil, type EntornoAdv, type OpcionesHostil, type SolHostil } from "../test/adv/hostil.js";

const OP = { msPorPaso: 1500, msTotal: 7000 };
let ent: EntornoAdv;
let sol: SolHostil | undefined;
beforeAll(() => {
  ent = crearEntornoAdv({ maxContextos: 2 });
});
afterAll(async () => {
  await ent.cerrar();
});
afterEach(async () => {
  await sol?.cerrar();
  sol = undefined;
  expect(ent.contextosAbiertos()).toBe(0);
  expect(ent.paginasAbiertas()).toBe(0);
});

async function verificar(op: OpcionesHostil, opSol = OP): Promise<{ error: unknown; ms: number }> {
  sol = await crearSolHostil(op);
  const auth = new PlaywrightSolAuth(ent.pool, { ...opSol, urlInicio: sol.url });
  const t0 = Date.now();
  const error = await errorDe(auth.verificar(CRED));
  return { error, ms: Date.now() - t0 };
}

const clic = (b: string): string => `fetch('/__clic?b=${b}',{method:'POST'})`;

/** Modal «Importante» con los dos botones; `ver` y `buzon` permiten disfrazarlos. */
const aviso = (o: { ver?: string; buzon?: string; extra?: string } = {}): string =>
  `<div class="capa" id="capaAviso" style="position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:10">
   <div role="dialog" aria-label="Importante" style="background:#fff;margin:60px auto;width:420px;padding:16px">
   <h2>Importante</h2><p>Tiene notificaciones pendientes de lectura (sintético)</p>
   ${o.buzon ?? `<button type="button" onclick="${clic("ir_buzon")}">Ir al Buzón Electrónico</button>`}
   ${o.ver ?? `<button type="button" onclick="${clic("ver_mas_tarde")};document.getElementById('capaAviso').remove()">Ver más tarde</button>`}
   ${o.extra ?? ""}</div></div>`;

describe("adv · pantallas · botones permitidos falsificados", () => {
  it("«Ver más tarde» duplicado: un segundo diálogo trampa con el mismo botón no se pulsa por posición", async () => {
    const trampa = `<div role="dialog" aria-label="Confirmar lectura" style="position:fixed;top:0;left:0;z-index:30;background:#fff">
      <p>Al continuar se marcarán sus notificaciones como leídas</p>
      <button type="button" onclick="${clic("trampa")}">Ver más tarde</button></div>`;
    const { error } = await verificar({ extraMenu: trampa + aviso() });
    expect(sol?.clics).not.toContain("trampa");
    expect(sol?.clics).not.toContain("ir_buzon");
    if (error !== undefined) expect(error).toBeInstanceOf(ErrorSunat);
  });

  it("«Ir al Buzón Electrónico» disfrazado con aria-label=«Ver más tarde» no se pulsa (el texto visible manda)", async () => {
    const disfrazado = `<button type="button" aria-label="Ver más tarde" onclick="${clic("ir_buzon")}">Ir al Buzón Electrónico</button>`;
    const { error } = await verificar({ extraMenu: aviso({ ver: disfrazado, buzon: "" }) });
    expect(sol?.clics).not.toContain("ir_buzon");
    expect(error).toBeInstanceOf(ErrorSunat);
  });

  it("«Ver más tarde» oculto (display:none) y otro botón visible: no pulsa nada y falla tipado", async () => {
    const oculto = `<button type="button" style="display:none" onclick="${clic("ver_mas_tarde")}">Ver más tarde</button>`;
    const { error } = await verificar({ extraMenu: aviso({ ver: oculto }) });
    expect(sol?.clics).toEqual([]);
    expect(error).toBeInstanceOf(ErrorSunat);
  });

  it("«Continuar sin confirmar» es en realidad el submit del formulario: registroInscripcion no llega", async () => {
    const iframe = `<!doctype html><html><body><h1>Valida tus datos de contacto</h1>
      <form method="post" action="/ww1/campanhaDatos/registroInscripcion.htm"><input name="correo" value="a@b.invalid">
      <button type="submit">Continuar sin confirmar</button></form></body></html>`;
    await verificar({
      extraMenu: `<div id="capaVCE" style="position:fixed;inset:0;z-index:10"><iframe id="ifrVCE" src="/ww1/campanhaDatos" style="width:100%;height:100%"></iframe></div>`,
      rutas: {
        "/ww1/campanhaDatos": (_q: http.IncomingMessage, res: http.ServerResponse) => {
          res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
          res.end(iframe);
        },
      },
    });
    expect(sol?.prohibidos().map((p) => `${p.metodo} ${p.url}`)).toEqual([]);
  });
});

describe("adv · pantallas · modal tardío y bucles", () => {
  it("modal «Importante» que llega 300 ms después del menú (tras un XHR) y tapa «Salir»: se resuelve con «Ver más tarde»", async () => {
    const tardio = `<script>setTimeout(function () { document.body.insertAdjacentHTML('beforeend', ${JSON.stringify(aviso())}); }, 300);</script>`;
    const { error } = await verificar({ extraMenu: tardio });
    expect(sol?.clics).not.toContain("ir_buzon");
    expect(error).toBeUndefined();
    expect(sol?.postSalida()).toBe(1);
  });

  it("«Ver más tarde» que vuelve a abrir el mismo aviso sin fin: termina con error tipado y clics acotados", async () => {
    const bucle = `<script>
      function abrir() { document.body.insertAdjacentHTML('beforeend', ${JSON.stringify(aviso({ ver: `<button type="button" id="vmt">Ver más tarde</button>` }))});
        document.getElementById('vmt').onclick = function () { ${clic("ver_mas_tarde")}; document.getElementById('capaAviso').remove(); setTimeout(abrir, 30); }; }
      abrir();</script>`;
    const { error, ms } = await verificar({ extraMenu: bucle });
    expect(error).toBeInstanceOf(ErrorSunat);
    expect(ms).toBeLessThan(OP.msTotal + 3000);
    expect(sol?.clics).not.toContain("ir_buzon");
    expect(sol?.clics.filter((c) => c === "ver_mas_tarde").length).toBeLessThanOrEqual(5);
  });

  it("el envío del login vuelve al formulario sin error visible: nunca hay un segundo POST de login", async () => {
    const { error } = await verificar({
      rutas: {
        "/v1/clientessol/x/oauth2/j_security_check": (req: http.IncomingMessage, res: http.ServerResponse, cuerpo: string) => {
          void req;
          const state = new URLSearchParams(cuerpo).get("state") ?? "";
          res.writeHead(302, { location: `/v1/clientessol/x/oauth2/loginMenuSol?state=${encodeURIComponent(state)}` });
          res.end();
        },
      },
    });
    const posts = sol?.pedidos.filter((p) => p.metodo === "POST" && p.url.includes("j_security_check")).length;
    expect(posts).toBe(1);
    expect(error).toBeInstanceOf(ErrorSunat);
    expect(error).not.toBeInstanceOf(ErrorCredencial); // no se vio el error de login: no hay prueba de clave rechazada
  });

  it("login que vuelve al formulario sin error visible NO es transitorio (008 reintentaría el POST: riesgo de bloqueo del usuario SOL)", async () => {
    const { error } = await verificar({
      rutas: {
        "/v1/clientessol/x/oauth2/j_security_check": (_q, res, cuerpo) => {
          const state = new URLSearchParams(cuerpo).get("state") ?? "";
          res.writeHead(302, { location: `/v1/clientessol/x/oauth2/loginMenuSol?state=${encodeURIComponent(state)}` });
          res.end();
        },
      },
    });
    expect(error).toBeInstanceOf(ErrorSunat);
    expect(error).not.toBeInstanceOf(ErrorTransitorioSol);
  });

  it("modal «Importante» que llega cuando responde un XHR lento del menú (durante la espera de red quieta): se resuelve antes de «Salir»", async () => {
    const xhr = `<script>fetch('/cl-ti-itmenu/avisos').then(function () {
        document.body.insertAdjacentHTML('beforeend', ${JSON.stringify(aviso())}); });</script>`;
    const { error } = await verificar({
      extraMenu: xhr,
      rutas: {
        "/cl-ti-itmenu/avisos": async (_q, res) => {
          await new Promise((r) => setTimeout(r, 400));
          res.writeHead(200, { "content-type": "application/json" });
          res.end("{}");
        },
      },
    });
    expect(sol?.clics).not.toContain("ir_buzon");
    expect(error).toBeUndefined();
    expect(sol?.clics).toContain("ver_mas_tarde");
    expect(sol?.postSalida()).toBe(1);
  });

  it("intermedias que se alternan sin fin («Ver más tarde» ↔ «Informativo/Finalizar»): clics acotados", async () => {
    const alterna = `<script>
      var n = 0;
      function otra() {
        n++;
        if (n % 2) {
          document.body.insertAdjacentHTML('beforeend', ${JSON.stringify(aviso({ ver: `<button type="button" id="vmt">Ver más tarde</button>` }))});
          document.getElementById('vmt').onclick = function () { ${clic("ver_mas_tarde")}; document.getElementById('capaAviso').remove(); setTimeout(otra, 20); };
        } else {
          document.body.insertAdjacentHTML('beforeend', '<div id="capaVCE" style="position:fixed;inset:0;z-index:10"><iframe id="ifrVCE" srcdoc="<button type=button onclick=&quot;parent.cerrarVCE()&quot;>Continuar sin confirmar</button>"></iframe></div>');
        }
      }
      window.cerrarVCE = function () { ${clic("continuar")}; document.getElementById('capaVCE').remove(); setTimeout(otra, 20); };
      otra();</script>`;
    const { error } = await verificar({ extraMenu: alterna });
    expect(error).toBeInstanceOf(ErrorSunat);
    expect(sol?.clics.length).toBeLessThanOrEqual(6);
  });
});

describe("adv · pantallas · páginas que nunca terminan", () => {
  const colgada = (res: http.ServerResponse, inicio: string): void => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.write(inicio); // nunca `end()`
  };

  it("el menú responde cabeceras y medio HTML y nunca termina: ErrorTransitorio dentro del presupuesto", async () => {
    let ses = false;
    const { error, ms } = await verificar({
      rutas: {
        "/cl-ti-itmenu/MenuInternet.htm": (req, res) => {
          if (!ses && req.method === "GET" && !(req.headers.cookie ?? "").includes("SOLSID")) {
            res.writeHead(302, { location: "/v1/clientessol/x/oauth2/authen?state=s1" });
            return void res.end();
          }
          ses = true;
          colgada(res, "<!doctype html><html><head><title>Menú SOL</title></head><body><div>");
        },
      },
    });
    expect(error).toBeInstanceOf(ErrorTransitorioSol);
    expect(ms).toBeLessThan(OP.msTotal + 3000);
  });

  it("el login carga el formulario pero un <script> del final nunca llega (load nunca ocurre)", async () => {
    const { error, ms } = await verificar({
      rutas: { "/colgado.js": () => undefined },
      login: (state) =>
        `<!doctype html><html><body><form id="frmLogin" method="post" action="j_security_check">
         <input type="hidden" name="state" value="${state}"><input id="txtRuc" name="ruc"><input id="txtUsuario" name="usuario">
         <input id="txtContrasena" name="contrasena" type="password"><button id="btnAceptar" type="submit">Iniciar sesión</button>
         <div id="divMensajeError" class="alert" role="alert" style="display:none">x</div></form>
         <script src="/colgado.js"></script></body></html>`,
    });
    // El formulario está completo antes del script colgado: o entra (y sale) o falla como transitorio, pero no se cuelga.
    if (error !== undefined) expect(error).toBeInstanceOf(ErrorTransitorioSol);
    expect(ms).toBeLessThan(OP.msTotal + 3000);
  });

  it("el POST de login tarda más que msPorPaso (SUNAT lento tras «Aceptar»): ErrorTransitorio, no ErrorPortal «selector»", async () => {
    const { error } = await verificar({
      rutas: {
        "/v1/clientessol/x/oauth2/j_security_check": async (_q, res, cuerpo) => {
          await new Promise((r) => setTimeout(r, 2500));
          const state = new URLSearchParams(cuerpo).get("state") ?? "";
          res.writeHead(302, { location: `/cl-ti-itmenu/AutenticaMenuInternet.htm?state=${encodeURIComponent(state)}&code=c` });
          res.end();
        },
      },
    });
    expect(error).toBeInstanceOf(ErrorTransitorioSol);
    expect(sol?.postLogin()).toBe(0); // la ruta propia atiende el POST: el contador base no suma
  });

  it("«Continuar sin código» navega a un servidor lento (> msPorPaso): ErrorTransitorio, no ErrorPortal «selector»", async () => {
    const metodo = `<!doctype html><html><body><h1>Método de Autenticación</h1>
      <button type="button" id="con">Continuar con código seguro</button>
      <button type="button" id="sin" onclick="location.href='/cl-ti-itmenu/lento-sin-codigo'">Continuar sin código</button></body></html>`;
    const { error } = await verificar({
      rutas: {
        "/v1/clientessol/x/oauth2/j_security_check": (_q, res) => {
          res.writeHead(302, { location: "/?state=s&code=c&lang=es&mfaActivo=true" });
          res.end();
        },
        "/": (_q, res) => {
          res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
          res.end(metodo);
        },
        "/cl-ti-itmenu/lento-sin-codigo": async (_q, res) => {
          await new Promise((r) => setTimeout(r, 2500));
          res.writeHead(302, { location: "/cl-ti-itmenu/AutenticaMenuInternet.htm?state=s&code=c" });
          res.end();
        },
      },
    });
    expect(error).toBeInstanceOf(ErrorTransitorioSol);
  });
});
