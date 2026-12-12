// 045 · T8 (adversario) · Secretos (CA-7). Canarios con caracteres raros, páginas hostiles que reflejan lo tecleado en la
// URL, el título, diálogos y consola, y errores de Playwright provocados a propósito. Nada de eso puede llegar a
// `message`, `stack`, `cause`, JSON, `util.inspect` ni a la salida del proceso.
import { ErrorSunat, type CredencialSol } from "@contapp/sunat";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { PoolNavegador } from "./navegador.js";
import { PlaywrightSolAuth } from "./sol-auth.playwright.js";
import { crearSolFalso, errorDe, espiarSalidas, superficies, type Escenario, type SolFalso } from "../test/ayudas.js";
import { crearEntornoAdv, crearSolHostil, type EntornoAdv, type OpcionesHostil, type SolHostil } from "../test/adv/hostil.js";

const OP = { msPorPaso: 1500, msTotal: 8000 };
/** Cada campo lleva su marca rodeada de caracteres que rompen escapes ingenuos (comillas, salto, RTL, emoji, NUL). */
const RARA: CredencialSol = {
  ruc: `20"'\n<CANARIORUC>‮`,
  usuarioSol: `us\\u0022"\r\n\tCANARIOUSU😀`,
  claveSol: `"';--\n${"x".repeat(2000)}CANARIOCLV\u0000ñ${"y".repeat(2000)}`,
};
const MARCAS = /CANARIO(RUC|USU|CLV)|xxxxxxxxxxxxxxxxxxxx|yyyyyyyyyyyyyyyyyyyy/;

let ent: EntornoAdv;
let falso: SolFalso | undefined;
let hostil: SolHostil | undefined;
beforeAll(() => {
  ent = crearEntornoAdv({ maxContextos: 2 });
});
afterAll(async () => {
  await ent.cerrar();
});
afterEach(async () => {
  await falso?.cerrar();
  await hostil?.cerrar();
  falso = undefined;
  hostil = undefined;
  expect(ent.contextosAbiertos()).toBe(0);
});

async function verificarCapturando(url: string): Promise<{ error: unknown; salida: string }> {
  const auth = new PlaywrightSolAuth(ent.pool, { ...OP, urlInicio: url });
  const espia = espiarSalidas();
  let error: unknown;
  try {
    error = await errorDe(auth.verificar(RARA));
  } finally {
    espia.restaurar();
  }
  return { error, salida: espia.texto() };
}

function sinFugas(r: { error: unknown; salida: string }): void {
  expect(r.error).toBeInstanceOf(ErrorSunat);
  for (const s of superficies(r.error)) expect(s).not.toMatch(MARCAS);
  expect(r.salida).not.toMatch(MARCAS);
}

const conFalso = async (e: Escenario): Promise<{ error: unknown; salida: string }> => {
  falso = await crearSolFalso();
  return verificarCapturando(falso.urlPara(e));
};
const conHostil = async (op: OpcionesHostil): Promise<{ error: unknown; salida: string }> => {
  hostil = await crearSolHostil(op);
  return verificarCapturando(hostil.url);
};

/** Login con las formas del spike más un script hostil. */
const loginCon = (script: string, campoClave = `<input id="txtContrasena" name="contrasena" type="password">`) => (state: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>Iniciar sesión</title></head><body>
<form id="frmLogin" method="post" action="j_security_check">
  <input type="hidden" name="state" value="${state}">
  <input id="txtRuc" name="ruc" type="text"><input id="txtUsuario" name="usuario" type="text">
  ${campoClave}
  <button id="btnAceptar" type="submit">Iniciar sesión</button>
  <div id="divMensajeError" class="alert" role="alert" style="display:none">x</div>
</form><script>${script}</script></body></html>`;

describe("adv · secretos · canarios con caracteres raros contra el SOL falso", () => {
  it.each<Escenario>(["clave_rechazada", "desconocida", "retorno_colgado", "mfa_obligatorio", "captcha_tras_login"])(
    "escenario %j con canarios raros: error tipado y sin fugas",
    async (e) => {
      sinFugas(await conFalso(e));
    },
  );
});

describe("adv · secretos · páginas que reflejan lo tecleado", () => {
  it("el login copia cada tecla al título, a la URL (replaceState) y a la consola, y el envío no avanza", async () => {
    const r = await conHostil({
      login: loginCon(`
        document.querySelectorAll('input').forEach(function (i) {
          i.addEventListener('input', function () {
            document.title = 'eco ' + i.value;
            history.replaceState(null, '', location.pathname + '?eco=' + encodeURIComponent(i.value));
            console.log('eco', i.value); console.error('eco', i.value);
          });
        });
        document.getElementById('frmLogin').addEventListener('submit', function (ev) {
          ev.preventDefault();
          var v = document.getElementById('txtContrasena').value;
          document.body.innerHTML = '<h1>Pantalla nueva ' + v.replace(/</g, '') + '</h1>';
        });`),
    });
    sinFugas(r);
  });

  it("el login lanza alert/confirm/prompt con la clave tecleada al enviar", async () => {
    const r = await conHostil({
      login: loginCon(`
        document.getElementById('frmLogin').addEventListener('submit', function (ev) {
          ev.preventDefault();
          var v = document.getElementById('txtContrasena').value;
          alert('clave ' + v); confirm('ruc ' + document.getElementById('txtRuc').value); prompt('u', v);
          throw new Error('error de página ' + v);
        });`),
    });
    sinFugas(r);
  });

  it("#txtContrasena es un <div> (fill de Playwright lanza): el error de Playwright no se escapa", async () => {
    const r = await conHostil({ login: loginCon("", `<div id="txtContrasena" contenteditable="false">clave</div>`) });
    sinFugas(r);
  });

  it("#txtContrasena es readonly (fill espera hasta el timeout)", async () => {
    const r = await conHostil({ login: loginCon("", `<input id="txtContrasena" name="contrasena" type="password" readonly>`) });
    sinFugas(r);
  });

  it("#btnAceptar duplicado (violación de modo estricto de Playwright)", async () => {
    const r = await conHostil({
      login: (state) =>
        loginCon("")(state).replace("</form>", `<button id="btnAceptar" type="submit">Iniciar sesión</button></form>`),
    });
    sinFugas(r);
  });
});

describe("adv · secretos · DEBUG que activa los logs de Playwright por comodín", () => {
  const previo = process.env.DEBUG;
  afterEach(() => {
    if (previo === undefined) delete process.env.DEBUG;
    else process.env.DEBUG = previo;
  });
  // `debug` convierte `*` en `.*?`: estos valores encienden pw:api y pw:protocol (que imprime Input.insertText con la clave)
  it.each(["*", "pw*", "p*", "*,-pw:browser", "app:*,*"])("DEBUG=%s: el adaptador se niega a arrancar", async (valor) => {
    const pool = new PoolNavegador({ maxContextos: 1, reciclarCada: 5 });
    try {
      process.env.DEBUG = valor;
      expect(() => new PlaywrightSolAuth(pool)).toThrow();
    } finally {
      delete process.env.DEBUG;
      await pool.cerrar();
    }
  });
});
