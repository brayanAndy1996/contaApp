// Configuración del spike SOL. Todo lo marcado [I] es una suposición sin verificar: el spike existe para confirmarlo.
// Si un selector no aparece, el script NO adivina: pasa a modo guiado y te pide hacer ese paso a mano.

/** Entrada del Menú SOL. [I] Redirige al login de api-seguridad. */
export const URL_INICIO = "https://e-menu.sunat.gob.pe/cl-ti-itmenu/MenuInternet.htm";

/** El login solo cuenta como «ok» al llegar al Menú SOL (e-menu). En la prueba local, la ruta /cl-ti-itmenu/. */
export const PATRON_URL_MENU = /e-menu\.sunat\.gob\.pe|\/cl-ti-itmenu\//i;

/** Retorno de OAuth que se quedó en api-seguridad («Bienvenidos a SUNAT») sin pasar al menú (spike, corrida 3). */
export const PATRON_URL_RETORNO_OAUTH = /api-seguridad\.sunat\.gob\.pe\/?\?.*\bcode=/i;

/** Si la URL actual coincide, seguimos en la pantalla de login. [I] */
export const PATRON_URL_LOGIN = /oauth2|loginMenuSol|login/i;

/** Candidatos del formulario de login (el primero que exista gana). [I] Ninguno verificado. */
export const SELECTORES_LOGIN = {
  pestanaRuc: ["#btnPorRuc", "button:has-text('RUC')"],
  ruc: ["#txtRuc", "input[name='ruc']"],
  usuario: ["#txtUsuario", "input[name='usuario']"],
  clave: ["#txtContrasena", "input[type='password']"],
  aceptar: ["#btnAceptar", "button[type='submit']"],
  error: ["#spanMensajeError", ".alert-danger", ".mensajeError"],
};

/** Señales de captcha o desafío anti-bot. Si aparece una, el spike se detiene: no se intenta resolver (P-3). */
export const PATRONES_CAPTCHA = {
  urlFrame: /recaptcha|hcaptcha|turnstile|challenges\.cloudflare\.com|captcha/i,
  clases: [".g-recaptcha", ".h-captcha", ".cf-turnstile", "#challenge-form", "[class*='captcha' i]", "[id*='captcha' i]"],
  titulo: /just a moment|un momento|attention required|verify you are human/i,
};

/** Tiempos (ms). */
export const ESPERAS = {
  navegacion: 60_000,
  selector: 15_000,
  resultadoLogin: 45_000,
  redQuieta: 20_000,
  /** Pausa entre logins del mismo RUC, para no parecer un ataque ni bloquear la clave. */
  entreLogins: 30_000,
};

/** Tipos de petición que se registran (nunca cuerpos ni parámetros). */
export const TIPOS_RED = new Set(["document", "xhr", "fetch"]);

/** Máximo de nodos por frame en el esqueleto. */
export const MAX_NODOS = 8000;

// ---------- Visor de notificaciones (hallado en la corrida 1, 2026-12-06) ----------

/** Frame del buzón: la bandeja vive aquí, no en el menú de la izquierda. */
export const PATRON_FRAME_BUZON = /ol-ti-itvisornoti/i;

/** Respuestas JSON del visor de las que se guarda solo la FORMA (claves, tipos y conteo de códigos cortos). */
export const PATRON_JSON_FORMA = /ol-ti-itvisornoti\/visor\/(listNotiMenPag|listarCarpetas|consultarAlertas|obtenerDetalleNotiMen)/i;

/** Listado de mensajes del visor (una llamada por página). */
export const PATRON_LISTADO = /ol-ti-itvisornoti\/visor\/listNotiMenPag/i;

/**
 * Peticiones que pueden marcar un mensaje como leído: el detalle y su contenido. El visor pide el detalle del primer
 * mensaje SOLO, sin clic. Mientras el spike lista, se bloquean; solo se permiten en el paso de abrir un mensaje leído.
 */
export const PATRON_BLOQUEO_LECTURA = /ol-ti-itvisornoti\/visor\/obtenerDetalleNotiMen|cl-ti-iagenerador\/gendoc|ol-ti-itvisornoti\/visor\/bajarArchivo/i;
