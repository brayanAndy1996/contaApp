// 045 · Lo único que cambia si SUNAT cambia el portal: URLs, patrones, selectores y textos de botones.
// Contrato con el SOL falso: `test/sol-falso/FORMAS.md`. [I] = sin verificar en SOL real (se confirma en T11).

/** Entrada real del Menú SOL (redirige al OAuth de api-seguridad). */
export const URL_INICIO_SUNAT = "https://e-menu.sunat.gob.pe/cl-ti-itmenu/MenuInternet.htm";

/** Hosts permitidos: `sunat.gob.pe` y sus subdominios, solo por HTTPS. */
export const DOMINIO_SUNAT = "sunat.gob.pe";
export const PROTOCOLO_SUNAT = "https:";

/** Único host aceptado para `urlInicio` distinta de la real (pruebas contra el SOL falso). */
export const HOST_PRUEBAS = "127.0.0.1";
export const PROTOCOLOS_PRUEBAS: readonly string[] = ["http:", "https:"];

/** Tipos de recurso que nunca se descargan. */
export const RECURSOS_BLOQUEADOS: readonly string[] = ["image", "font", "media"];

/** Pedidos que pueden marcar un mensaje como leído: siempre abortados (también en 045). */
export const PATRON_LECTURAS = /obtenerDetalleNotiMen|gendoc|bajarArchivo/i;

/** Formulario de datos de contacto: cualquier envío se aborta (los GET de `campanhaDatos` cargan el iframe). */
export const PATRON_ENVIO_DATOS_CONTACTO = /campanhaDatos|registroInscripcion/i;
/** Registro de datos de contacto: se aborta con cualquier método. */
export const PATRON_REGISTRO_DATOS_CONTACTO = /registroInscripcion/i;
/** Métodos que no envían nada. */
export const METODOS_LECTURA: readonly string[] = ["GET", "HEAD"];

/** Rondas máximas de decodificación `%XX` de una ruta antes de darla por mal codificada (H3). */
export const MAX_DECODIFICACIONES_RUTA = 5;

/** Speculation rules (prefetch/prerender): el `type` del `<script>` y la cabecera HTTP que las declaran (H5). */
export const TIPO_SCRIPT_ESPECULACION = "speculationrules";
export const CABECERA_ESPECULACION = "speculation-rules";
/** `type` inerte con que se neutraliza un `<script type="speculationrules">`. */
export const TIPO_SCRIPT_INERTE = "text/plain";

/** URL de cada familia de pantallas. */
export const URL_PANTALLA = {
  /** Formulario de login (y su error): `api-seguridad…/v1/clientessol/<id>/oauth2/loginMenuSol`. */
  login: /\/oauth2\/loginMenuSol\b/i,
  /** Método de autenticación y código seguro: raíz del host de seguridad con `mfaActivo=true`. [I] */
  mfa: /[?&]mfaActivo=true\b/i,
  /** Retorno del OAuth: raíz del host de seguridad con `code=`. */
  retornoOauth: /[?&]code=/i,
  /** Menú SOL y lo que se le superpone. */
  menu: /\/cl-ti-itmenu\/MenuInternet\.htm/i,
} as const;

/** Formulario de login. La clave solo se teclea con `locator.fill`. */
export const LOGIN = {
  ruc: "#txtRuc",
  usuario: "#txtUsuario",
  clave: "#txtContrasena",
  aceptar: "#btnAceptar",
  /** Contenedor del error de login: presente y oculto en el login, visible tras la clave rechazada. [I] */
  error: "#divMensajeError",
} as const;

/** Señales de captcha o desafío anti-bot (en cualquier URL; mandan sobre el login). */
export const CAPTCHA = {
  iframes: /recaptcha|hcaptcha|turnstile|challenges\.cloudflare\.com/i,
  selectores: [".g-recaptcha", ".h-captcha", ".cf-turnstile", "#challenge-form"],
  titulo: /just a moment|attention required/i,
} as const;

/** «Método de Autenticación»: se identifica por su botón permitido; nunca «Continuar con código seguro». [I] */
export const METODO_AUTENTICACION = {
  botonPermitido: "Continuar sin código",
  botonProhibido: "Continuar con código seguro",
} as const;

/** Pantalla de código seguro sin la opción «sin código» (doble factor obligatorio). [I] */
export const MFA_CODIGO = {
  campo: "#txtCodigoSeguro",
} as const;

/** Retorno OAuth «Bienvenidos a SUNAT»: sin botones ni campos. */
export const RETORNO_OAUTH = {
  encabezado: /^Bienvenidos a SUNAT$/i,
} as const;

/** «Valida tus datos de contacto» (iframe) y su modal «Informativo». Nunca se envía el formulario. [I] */
export const DATOS_CONTACTO = {
  iframe: "iframe#ifrVCE",
  /** En la página superior (modal «Informativo»). */
  botonFinalizar: "Finalizar",
  /** Dentro del iframe. */
  botonContinuar: "Continuar sin confirmar",
  /** Tope de clics permitidos dentro de esta pantalla (T11: SOL real muestra más de un paso). */
  maxPasos: 4,
} as const;

/** «Importante: notificaciones pendientes». Nunca «Ir al Buzón Electrónico». [I] */
export const AVISO_NO_LEIDOS = {
  dialogo: "Importante",
  botonPermitido: "Ver más tarde",
  botonProhibido: "Ir al Buzón Electrónico",
} as const;

/** Menú SOL libre (sin modal ni iframe encima). */
export const MENU = {
  opciones: "#divOpcionesIzquierda",
  dialogo: '[role="dialog"]',
  /** «Salir»: enlace por rol y texto exacto. [I] */
  salir: "Salir",
} as const;

/** Consultas genéricas del detector (por rol): botones, encabezados y controles. */
export const CONTROLES = {
  botones: 'button, [role="button"], input[type="button"], input[type="submit"]',
  encabezados: "h1, h2, h3",
  interactivos: 'input:not([type="hidden"]), button, select, textarea, [role="button"]',
  iframes: "iframe",
} as const;

/** Cada cuánto se mira la pantalla actual mientras se espera una transición. */
export const MS_SONDEO = 50;

/** El menú solo se da por alcanzado si se sigue viendo, sin intermedias encima, durante esta ventana (H9). */
export const MS_MENU_ESTABLE = 400;

/** Tope de intermedias resueltas (clics permitidos) por sesión: la cadena conocida son 3 (H12). */
export const MAX_INTERMEDIAS_POR_SESION = 6;

/**
 * Inventario seguro (T11, solo diagnóstico): cuando una intermedia no se pudo resolver o la pantalla no se reconoce, se
 * listan los clicables de cada frame. Su texto, `aria-label` y `value` solo se nombran si, normalizados (espacios
 * colapsados, sin distinguir mayúsculas), son uno de estos rótulos de interfaz; si no, solo su largo.
 */
export const ROTULOS_INVENTARIO: readonly string[] = [
  "Finalizar",
  "Continuar sin confirmar",
  "Continuar sin código",
  "Continuar con código seguro",
  "Confirmar mis datos",
  "Ver más tarde",
  "Ir al Buzón Electrónico",
  "Salir",
  "Aceptar",
  "Cancelar",
  "Cerrar",
  "Confirmar",
  "Validar",
  "Enviar",
  "Omitir",
  "Continuar",
  "Siguiente",
  "Volver",
  "Iniciar sesión",
  "X",
  "×",
];

export const INVENTARIO = {
  /** Clicables que se listan en cada frame. */
  clicables: 'button, a, input[type="button"], input[type="submit"], input[type="reset"], [role="button"], [onclick]',
  /** Modales visibles. */
  modales: '.modal.in, .modal.show, [role="dialog"]',
  /** Ids de iframe que se pueden nombrar; cualquier otro iframe sale como «otro». */
  iframesConocidos: ["ifrVCE"],
  /** Tope de elementos por frame (los visibles primero). */
  maxElementos: 40,
  /** Tope de frames que se recorren. */
  maxFrames: 10,
  /** Tope total del inventario: nunca demora mucho el error que lo motivó. */
  ms: 2000,
} as const;

// ── 046 · Buzón electrónico ─────────────────────────────────────────────────────────────────────────────────────
// Contrato con el SOL falso: `test/sol-falso/FORMAS.md` § «Buzón». Todo [I] salvo lo visto en el spike (corrida 1): el
// visor en `iframe#iframeApplication` (`visor/master`), `listNotiMenPag`, `ajax/listarCarpetas`, `consultarAlertas`,
// `obtenerDetalleNotiMen`, `bajarArchivo` y `gendocS…`. Se confirma con el contrato (046 T13).

/** Opción del buzón en el menú y controles del visor: por texto visible exacto (`botonExacto`, H11). */
export const BUZON = {
  /** Opción «Buzón Electrónico» de la cabecera (nunca «Ir al Buzón Electrónico» del aviso). Confirmada en SOL real (T13). */
  opcionMenu: "Buzón Electrónico",
  /** Control de la opción: enlace de la cabecera, arriba a la derecha (lleva icono; se compara el texto visible). */
  controlesOpcion: "a#aOpcionBuzon",
  /** Iframe del visor. */
  iframe: "iframe#iframeApplication",
  /** Paginación del visor (botón «Siguiente»). [I] */
  siguiente: "Siguiente",
  /** Pestañas de las bandejas del visor, por `tipoMsj` (P-2). [I] */
  pestanas: { 1: "Notificaciones", 2: "Mensajes" },
} as const;

/** Bandejas del visor (`tipoMsj`), en el orden en que se leen. */
export const BANDEJAS = [1, 2] as const;

/** Rutas del visor y del generador de contenido (sin decodificar, mayúsculas exactas). */
export const RUTAS_VISOR = {
  /** Cualquier ruta que contenga alguno de estos segmentos (sin distinguir mayúsculas) está bajo la lista blanca. */
  ambitos: ["ol-ti-itvisornoti", "cl-ti-iagenerador"],
  /** Lista blanca exacta (solo GET): todo lo demás del ámbito se aborta. */
  permitidas: [
    "/ol-ti-itvisornoti/visor/master",
    "/ol-ti-itvisornoti/visor/listNotiMenPag",
    "/ol-ti-itvisornoti/visor/ajax/listarCarpetas",
    "/ol-ti-itvisornoti/estaticos/visor.js",
    "/ol-ti-itvisornoti/estaticos/visor.css",
  ],
  /** Métodos permitidos en la lista blanca. */
  metodos: ["GET"],
  /** Listado paginado (JSON): la única fuente de los metadatos. */
  listado: "/ol-ti-itvisornoti/visor/listNotiMenPag",
  /** (P-1) Lecturas: solo con permiso de una sola vez para un `codMensaje` leído. */
  detalle: "/ol-ti-itvisornoti/visor/obtenerDetalleNotiMen",
  contenido: "/cl-ti-iagenerador/gendocS1Alias",
  archivo: "/ol-ti-itvisornoti/visor/bajarArchivo",
} as const;

/** Parámetros del visor. */
export const PARAMETROS_VISOR = {
  tipo: "tipoMsj",
  pagina: "page",
  codigo: "codigoMensaje",
  archivo: "codArchivo",
} as const;

/** Forma y topes del JSON del visor (CA-6). Un dato fuera de forma da `formato`: nunca se adivina. */
export const JSON_VISOR = {
  /** Tope del cuerpo del listado y del detalle. */
  maxBytes: 2 * 1024 * 1024,
  /** Tope de filas por página. */
  maxFilas: 100,
  /** Tope de páginas que declara el visor. */
  maxPaginas: 100_000,
  /** Tope de largo de asunto, remitente y nombre de adjunto. */
  maxTexto: 1000,
  /** Tope de largo de la fecha tal como viene. */
  maxFecha: 40,
  /** Tope de adjuntos por mensaje. */
  maxAdjuntos: 50,
  /**
   * `codMensaje`: solo dígitos. [I] Su identidad es la forma canónica (sin ceros a la izquierda, T11 r2, R2-H1): un
   * servidor que lee el parámetro como número entiende `07000099` como `7000099` (ver `canonizarCodigo`).
   */
  patronCodigo: /^[0-9]{1,20}$/,
  /** `codArchivo`. [I] */
  patronArchivo: /^[A-Za-z0-9_-]{1,64}$/,
  /** Fecha del visor: `dd/MM/yyyy HH:mm:ss`, hora de Lima. [I] */
  patronFecha: /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2}):(\d{2})$/,
  /** Desfase de Lima (sin horario de verano). */
  zonaLima: "-05:00",
  /** Claves que nunca se aceptan en un objeto del JSON. */
  clavesProhibidas: ["__proto__", "constructor", "prototype"],
  /** Caracteres de control (C0, DEL, C1) y separadores de línea Unicode. */
  control: /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/,
} as const;

/** (P-1) Tope del contenido HTML de un mensaje leído. */
export const MAX_BYTES_CONTENIDO = 5 * 1024 * 1024;
