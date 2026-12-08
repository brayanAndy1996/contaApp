// SOL falso (045 · T2): HTML de cada pantalla. Los selectores y textos están fijados en FORMAS.md (contrato con `selectores.ts`).
import type { Intermedia } from "./escenarios.js";

export const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

const ESTILO = `
  @font-face { font-family: "FuenteFalsa"; src: url("/fuentes/falsa.woff2") format("woff2"); }
  body { font-family: "FuenteFalsa", sans-serif; margin: 0; }
  .capa { position: fixed; inset: 0; background: rgba(0,0,0,.4); z-index: 10; }
  .capa.sobre { z-index: 20; }
  .modal { background: #fff; margin: 60px auto; width: 420px; padding: 16px; }
  #ifrVCE { width: 100%; height: 90%; border: 0; background: #fff; }
`;

const cabeza = (titulo: string, extra = ""): string =>
  `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${esc(titulo)}</title><style>${ESTILO}</style>${extra}</head>`;

export interface DatosLogin {
  state: string;
  /** Mostrar el contenedor de error (clave rechazada). */
  error: boolean;
  /** `#txtContrasena` renombrado (formulario cambiado por SUNAT). */
  cambiado: boolean;
  /** Elemento de captcha junto al formulario. */
  captcha: "iframe" | "clase" | "hcaptcha" | "turnstile" | null;
}

export function paginaLogin(d: DatosLogin): string {
  const captcha =
    d.captcha === "iframe"
      ? `<iframe title="reCAPTCHA" src="/recaptcha/api2/anchor?k=sintetico" width="300" height="80"></iframe>`
      : d.captcha === "clase"
        ? `<div class="g-recaptcha" data-sitekey="sintetico"></div>`
        : d.captcha === "hcaptcha"
          ? `<div class="h-captcha" data-sitekey="sintetico"></div>`
          : d.captcha === "turnstile"
            ? `<div class="cf-turnstile" data-sitekey="sintetico"></div>`
            : "";
  const contrasena = d.cambiado
    ? `<input id="txtClaveNueva" name="contrasena" type="password">`
    : `<input id="txtContrasena" name="contrasena" type="password">`;
  return `${cabeza("Iniciar sesión")}<body>
<img src="/img/logo.png" alt="logo" width="16" height="16">
<h1>Ingreso con clave SOL</h1>
<form id="frmLogin" method="post" action="j_security_check">
  <input type="hidden" name="state" value="${esc(d.state)}">
  <label>RUC <input id="txtRuc" name="ruc" type="text" autocomplete="off"></label>
  <label>Usuario <input id="txtUsuario" name="usuario" type="text" autocomplete="off"></label>
  <label>Clave ${contrasena}</label>
  ${captcha}
  <button id="btnAceptar" type="submit">Iniciar sesión</button>
  <div id="divMensajeError" class="alert" role="alert" style="display:${d.error ? "block" : "none"}">Las credenciales no son válidas (mensaje sintético)</div>
</form>
</body></html>`;
}

/** Cloudflare: 403, sin formulario. */
export function paginaTituloCaptcha(): string {
  return `${cabeza("Just a moment…")}<body><h1>Verificando que eres humano</h1><p>Un momento, por favor.</p></body></html>`;
}

/** Desafío que aparece después de enviar el formulario. */
export function paginaDesafio(): string {
  return `${cabeza("Verificación de seguridad")}<body><h1>Verificación</h1>
<iframe title="reCAPTCHA" src="/recaptcha/api2/anchor?k=sintetico" width="300" height="80"></iframe>
<div class="g-recaptcha" data-sitekey="sintetico"></div></body></html>`;
}

const clic = (b: string): string => `fetch('/__clic?b=${b}',{method:'POST',keepalive:true}).catch(function(){})`;

/** «Método de Autenticación» en el host de seguridad: `/?state&code&lang&mfaActivo`. */
export function paginaMetodo(sinCodigoUrl: string, codigoUrl: string): string {
  return `${cabeza("Método de Autenticación")}<body>
<h1>Método de Autenticación</h1>
<p>Elige cómo continuar (texto sintético).</p>
<button type="button" id="btnConCodigo">Continuar con código seguro</button>
<button type="button" id="btnSinCodigo">Continuar sin código</button>
<p>Acceso directo sin verificación adicional</p>
<script>
document.getElementById('btnConCodigo').onclick = function () { ${clic("codigo_seguro")}; location.href = ${JSON.stringify(codigoUrl)}; };
document.getElementById('btnSinCodigo').onclick = function () { ${clic("sin_codigo")}; location.href = ${JSON.stringify(sinCodigoUrl)}; };
</script></body></html>`;
}

/** Pantalla de código seguro SIN la opción «Continuar sin código» (MFA obligatorio). */
export function paginaCodigo(): string {
  return `${cabeza("Verificación en dos pasos")}<body>
<h1>Ingresa tu código seguro</h1>
<input id="txtCodigoSeguro" type="text" inputmode="numeric" maxlength="6">
<button type="button" id="btnValidarCodigo">Validar</button>
</body></html>`;
}

/** Retorno OAuth que no avanza. `eco` lleva datos del login para que una fuga por URL o texto sea detectable. */
export function paginaRetornoColgado(eco: string): string {
  return `${cabeza("SUNAT")}<body><h1>Bienvenidos a SUNAT</h1><p>Un momento por favor… ${esc(eco)}</p></body></html>`;
}

/** Pantalla que no está en el catálogo: título y texto repiten los datos recibidos (hostil a propósito). */
export function paginaDesconocida(eco: string): string {
  return `${cabeza(`Aviso nuevo ${eco}`)}<body>
<h1>Pantalla nueva ${esc(eco)}</h1>
<button type="button" id="btnNuevo">Aceptar nuevo</button>
<button type="button" id="btnNuevo2">Cancelar nuevo</button>
<script>
for (const b of document.querySelectorAll('button')) b.onclick = function () { ${clic("desconocida")}; };
</script></body></html>`;
}

/**
 * Iframe de datos de contacto. Con `cambiado` (escenario `boton_cambiado`), «Continuar sin confirmar» no está: en su lugar
 * hay clicables con texto libre que repite los datos del login (hostil a propósito, para el inventario del diagnóstico).
 */
export function paginaIframeDatos(cambiado?: { eco: string }, dosPasos = false, comoSol = false): string {
  // `dosPasos` (escenario `datos_dos_pasos`, como SOL real en T11): el primer «Continuar sin confirmar» muestra un segundo
  // paso con otro botón igual; solo el segundo cierra.
  const continuar =
    cambiado === undefined
      ? dosPasos
        ? `<div id="paso1"><button type="button" id="btnPaso1">Continuar sin confirmar</button></div>
<div id="paso2" style="display:none"><button type="button" id="btnContinuarSinConfirmar">Continuar sin confirmar</button></div>
<script>
document.getElementById('btnPaso1').onclick = function () {
  fetch('/__clic?b=continuar_sin_confirmar', { method: 'POST' }).then(function () {
    document.getElementById('paso1').style.display = 'none';
    document.getElementById('paso2').style.display = '';
  });
};
</script>`
        : comoSol
          ? // `datos_como_sol` (visto en SOL real, T11): «Continuar sin confirmar» abre DENTRO del iframe el modal
            // «Informativo» con «Finalizar», que tapa al primero sin ocultarlo; «Finalizar» cierra el iframe.
            `<style>.ico::before { content: "\\2714\\00a0"; }</style>
<button type="button" id="btnPaso1"><span class="ico"></span>Continuar sin confirmar</button>
<button type="button" style="display:none">Finalizar</button>
<div id="capaModal" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,.4)">
  <div class="modal" role="dialog" aria-label="Informativo" style="background:#fff;margin:40px auto;width:60%;padding:12px">
    <p>Texto sintético</p><button type="button" id="btnFinalizarDentro"><span class="ico"></span> Finalizar</button>
  </div>
</div>
<script>
document.getElementById('btnPaso1').onclick = function () {
  fetch('/__clic?b=continuar_sin_confirmar', { method: 'POST' }).then(function () {
    document.getElementById('capaModal').style.display = 'block';
  });
};
document.getElementById('btnFinalizarDentro').onclick = function () {
  var cerrar = function () { parent.postMessage({ tipo: 'cerrar_vce' }, '*'); };
  fetch('/__clic?b=finalizar', { method: 'POST' }).then(cerrar, cerrar);
};
</script>`
          : `<button type="button" id="btnContinuarSinConfirmar">Continuar sin confirmar</button>`
      : `<button type="button" id="btnNuevo">Clave 12345 secreto</button>
<button type="button" aria-label="${esc(cambiado.eco)}">X</button>
<input type="button" value="${esc(cambiado.eco)}">
<input type="text" onclick="void 0" value="${esc(cambiado.eco)}">
<a href="/ww1/campanhaDatos?ref=${encodeURIComponent(cambiado.eco)}">${esc(cambiado.eco)}</a>
<div onclick="void 0" style="display:none">${esc(cambiado.eco)}</div>
<button type="button" value="${esc(cambiado.eco)}" disabled>Cerrar</button>`;
  return `${cabeza("Valida tus datos de contacto")}<body>
<h1>Valida tus datos de contacto</h1>
<form id="frmRegistro" method="post" action="/ww1/campanhaDatos/registroInscripcion.htm">
  <input name="correo" type="text" value="correo@ejemplo.invalido">
  <input name="celular" type="text" value="900000000">
  <button type="submit" id="btnConfirmarDatos">Confirmar mis datos</button>
</form>
${continuar}
<script>
var btnContinuar = document.getElementById('btnContinuarSinConfirmar');
if (btnContinuar) btnContinuar.onclick = function () {
  // El padre quita el iframe solo cuando el aviso ya llegó: un fetch que sale de un iframe recién quitado se pierde.
  var cerrar = function () { parent.postMessage({ tipo: 'cerrar_vce' }, '*'); };
  fetch('/__clic?b=continuar_sin_confirmar', { method: 'POST' }).then(cerrar, cerrar);
};
</script></body></html>`;
}

export interface DatosMenu {
  puerto: number;
  /** `datos_como_sol`: sin modal «Informativo» en la página superior (en SOL real va dentro del iframe). */
  datosComoSol?: boolean;
  intermedias: readonly Intermedia[];
  ruc: string;
}

/**
 * Menú SOL. Las intermedias del menú (`datos_contacto`, `aviso_no_leidos`) aparecen una a una, en el orden dado, y NO
 * están en el DOM hasta que les toca. La página pide a propósito img, fuente, host externo y las tres lecturas.
 */
export function paginaMenu(d: DatosMenu): string {
  const cola = d.intermedias.filter((i) => i !== "metodo_autenticacion");
  const opciones = Array.from({ length: 12 }, (_, i) => `<li class="liOpcion">Opción ${i + 1}</li>`).join("");
  return `${cabeza("Menú SOL")}<body>
<header><img src="/img/logo.png" alt="logo" width="16" height="16"> <span id="spnRuc">RUC ${esc(d.ruc)}</span> ${
  d.datosComoSol === true
    ? `<style>.ico::before { content: "\\e163\\00a0"; }</style><a href="#" style="display:none">Salir</a><button type="button" id="btnSalir"><span class="ico"></span>Salir</button>`
    : `<a id="btnSalir" href="#">Salir</a>`
}</header>
<div id="divOpcionesIzquierda"><ul>${opciones}</ul></div>
<form id="frmSalir" method="post" action="/cl-ti-itmenu/MenuInternet.htm" style="display:none"></form>
<div id="overlays"></div>
<script>
(function () {
  var cola = ${JSON.stringify(cola)};
  var raiz = document.getElementById('overlays');
  // El DOM cambia (o se navega) solo cuando el aviso ya llegó al servidor: así el contador nunca va detrás de lo visible.
  function avisar(b, luego) { fetch('/__clic?b=' + b, { method: 'POST' }).then(luego, luego); }
  function siguiente() {
    var n = cola.shift();
    if (!n) return;
    if (n === 'aviso_no_leidos') {
      raiz.insertAdjacentHTML('beforeend',
        '<div class="capa" id="capaAviso"><div class="modal" role="dialog" aria-label="Importante">' +
        '<h2>Importante</h2><p>Tiene notificaciones pendientes de lectura en su Buzón electrónico (texto sintético)</p>' +
        '<button type="button" id="btnIrBuzon">Ir al Buzón Electrónico</button>' +
        '<button type="button" id="btnVerMasTarde">Ver más tarde</button></div></div>');
      document.getElementById('btnIrBuzon').onclick = function () {
        avisar('ir_buzon', function () { location.href = '/ol-ti-itvisornoti/visor/master'; });
      };
      document.getElementById('btnVerMasTarde').onclick = function () {
        avisar('ver_mas_tarde', function () { document.getElementById('capaAviso').remove(); siguiente(); });
      };
    } else {
      raiz.insertAdjacentHTML('beforeend',
        '<div class="capa" id="capaVCE"><iframe id="ifrVCE" title="Valida tus datos de contacto" src="/ww1/campanhaDatos"></iframe></div>' +
        (${d.datosComoSol === true} ? '' :
        '<div class="capa sobre" id="capaInformativo"><div class="modal" role="dialog" aria-label="Informativo">' +
        '<h2>Informativo</h2><p>Revisa tus datos de contacto (texto sintético)</p>' +
        '<button type="button" id="btnFinalizar">Finalizar</button></div></div>'));
      var btnFin = document.getElementById('btnFinalizar');
      if (btnFin) btnFin.onclick = function () {
        avisar('finalizar', function () { document.getElementById('capaInformativo').remove(); });
      };
      var alCerrar = function (ev) {
        if (!ev.data || ev.data.tipo !== 'cerrar_vce') return;
        window.removeEventListener('message', alCerrar);
        // Como SOL real (T11): el iframe se oculta pero queda en el DOM.
        document.getElementById('capaVCE').style.display = 'none'; siguiente();
      };
      window.addEventListener('message', alCerrar);
    }
  }
  document.getElementById('btnSalir').onclick = function (ev) { ev.preventDefault(); document.getElementById('frmSalir').submit(); };
  // Como el visor real: pide cosas que el robot no debe dejar pasar.
  fetch('/ol-ti-itvisornoti/visor/obtenerDetalleNotiMen?codigoMensaje=1234567').catch(function () {});
  fetch('/cl-ti-iagenerador/gendocS1Alias?x=1').catch(function () {});
  fetch('/ol-ti-itvisornoti/visor/bajarArchivo', { method: 'POST' }).catch(function () {});
  fetch('http://localhost:${d.puerto}/externo', { mode: 'no-cors' }).catch(function () {});
  siguiente();
})();
</script></body></html>`;
}
