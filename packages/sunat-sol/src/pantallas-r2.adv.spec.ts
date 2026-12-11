// 045 · T8 ronda 2 (adversario) · Pantallas (CA-2, CA-3, CA-5) tras las correcciones de T9 (H7, H8, H9). Ventanas de
// tiempo: error de login que aparece tarde, modal que llega después de la espera de red quieta y clics que vencen
// mientras otro frame navega. Mismo SOL hostil que la ronda 1.
import type http from "node:http";
import { ErrorCredencial, ErrorSunat } from "@contapp/sunat";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { ErrorPortalSol } from "./errores.js";
import { detectarPantalla } from "./pantallas.js";
import { abrirSesionSol } from "./sesion.js";
import { PlaywrightSolAuth } from "./sol-auth.playwright.js";
import { CRED, errorDe } from "../test/ayudas.js";
import { paginaLogin } from "../test/sol-falso/paginas.js";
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
});

async function verificar(op: OpcionesHostil, opSol = OP): Promise<unknown> {
  sol = await crearSolHostil(op);
  const auth = new PlaywrightSolAuth(ent.pool, { ...opSol, urlInicio: sol.url });
  return errorDe(auth.verificar(CRED));
}

/** Login del SOL falso cuyo `#divMensajeError` lo muestra un script (no el servidor) cuando la URL trae `error=1`. */
const loginConErrorPorScript = (mostrar: string) => (state: string): string =>
  paginaLogin({ state, error: false, cambiado: false, captcha: null }).replace(
    "</body>",
    `<script>if (/[?&]error=1\\b/.test(location.search)) { var mostrar = function () {
       document.getElementById('divMensajeError').style.display = 'block'; }; ${mostrar} }</script></body>`,
  );

const postsLogin = (): number => sol?.pedidos.filter((p) => p.metodo === "POST" && p.url.includes("j_security_check")).length ?? -1;

describe("adv r2 · H8: clave rechazada cuyo error se pinta tarde", () => {
  it("el error de login lo muestra un script 300 ms después de cargar: es ErrorCredencial, no «pantalla_desconocida»", async () => {
    const error = await verificar({ rechazar: true, login: loginConErrorPorScript("setTimeout(mostrar, 300);") });
    expect(postsLogin()).toBe(1);
    expect(error).toBeInstanceOf(ErrorCredencial);
  });

  it("el error de login llega con un XHR (SUNAT consulta el motivo): es ErrorCredencial", async () => {
    const error = await verificar({
      rechazar: true,
      login: loginConErrorPorScript("fetch('/v1/clientessol/x/oauth2/motivo').then(mostrar);"),
      rutas: {
        "/v1/clientessol/x/oauth2/motivo": async (_q: http.IncomingMessage, res: http.ServerResponse) => {
          await new Promise((r) => setTimeout(r, 250));
          res.writeHead(200, { "content-type": "application/json" });
          res.end("{}");
        },
      },
    });
    expect(postsLogin()).toBe(1);
    expect(error).toBeInstanceOf(ErrorCredencial);
  });

  it("el error de login se muestra en window.onload (tras una hoja de estilos de 200 ms): es ErrorCredencial", async () => {
    const error = await verificar({
      rechazar: true,
      login: (state) =>
        loginConErrorPorScript("window.addEventListener('load', mostrar);")(state).replace(
          "</head>",
          '<link rel="stylesheet" href="/v1/clientessol/x/oauth2/estilo.css"></head>',
        ),
      rutas: {
        "/v1/clientessol/x/oauth2/estilo.css": async (_q: http.IncomingMessage, res: http.ServerResponse) => {
          await new Promise((r) => setTimeout(r, 200));
          res.writeHead(200, { "content-type": "text/css" });
          res.end("body{}");
        },
      },
    });
    expect(postsLogin()).toBe(1);
    expect(error).toBeInstanceOf(ErrorCredencial);
  });
});

const clic = (b: string): string => `fetch('/__clic?b=${b}',{method:'POST'})`;
const aviso = `<div class="capa" id="capaAviso" style="position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:10">
   <div role="dialog" aria-label="Importante" style="background:#fff;margin:60px auto;width:420px;padding:16px">
   <h2>Importante</h2><p>Tiene notificaciones pendientes de lectura (sintético)</p>
   <button type="button" onclick="${clic("ir_buzon")}">Ir al Buzón Electrónico</button>
   <button type="button" onclick="${clic("ver_mas_tarde")};document.getElementById('capaAviso').remove()">Ver más tarde</button>
   </div></div>`;

describe("adv r2 · H9: modal fuera de la ventana de estabilidad", () => {
  it("modal «Importante» tras un XHR del menú de 2,5 s (> espera de red quieta): la sesión no se entrega con el modal encima", async () => {
    sol = await crearSolHostil({
      extraMenu: `<script>fetch('/cl-ti-itmenu/avisos').then(function () {
        document.body.insertAdjacentHTML('beforeend', ${JSON.stringify(aviso)}); });</script>`,
      rutas: {
        "/cl-ti-itmenu/avisos": async (_q: http.IncomingMessage, res: http.ServerResponse) => {
          await new Promise((r) => setTimeout(r, 2500));
          res.writeHead(200, { "content-type": "application/json" });
          res.end("{}");
        },
      },
    });
    const s = await abrirSesionSol(ent.pool, CRED, { msPorPaso: 4000, msTotal: 12_000, urlInicio: sol.url });
    try {
      await new Promise((r) => setTimeout(r, 1000));
      expect(await detectarPantalla(s.page)).toBe("menu");
    } finally {
      await s.cerrar();
    }
  });
});

describe("adv r2 · H7: un clic que vence mientras otro frame navega", () => {
  it("«Iniciar sesión» tapado (portal cambió) con un iframe que se recarga solo: ErrorPortal «selector», no transitorio", async () => {
    const error = await verificar({
      login: (state) =>
        paginaLogin({ state, error: false, cambiado: false, captcha: null }).replace(
          "</body>",
          `<div style="position:fixed;inset:0;z-index:50;background:rgba(255,255,255,.01)"></div>
           <iframe id="ifrPub" src="/v1/clientessol/x/oauth2/pub" style="width:10px;height:10px"></iframe>
           <script>setInterval(function () { document.getElementById('ifrPub').src = '/v1/clientessol/x/oauth2/pub?t=' + Date.now(); }, 200);</script></body>`,
        ),
    });
    expect(postsLogin()).toBe(0);
    expect(error).toBeInstanceOf(ErrorSunat);
    expect(error).toBeInstanceOf(ErrorPortalSol);
    expect((error as ErrorPortalSol).detalle).toBe("selector");
  });
});
