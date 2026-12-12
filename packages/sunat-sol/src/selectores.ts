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
/**
 * (046 T13-H2) CSP que la barrera del navegador agrega a cada documento: `sandbox` con todos los permisos salvo
 * `allow-downloads` (y sin `allow-popups-to-escape-sandbox`, para que las ventanas nuevas lo hereden). Chromium bloquea en el
 * renderer, ANTES de pedir nada, toda descarga iniciada desde un documento así (`<a download>`), que no pasa por `route`
 * ni por `Fetch` de CDP. Los frames hijos (también `about:blank`, `srcdoc`, `data:`) heredan el sandbox del padre.
 */
export const CSP_SIN_DESCARGAS =
  "sandbox allow-forms allow-modals allow-orientation-lock allow-pointer-lock allow-popups allow-presentation " +
  "allow-same-origin allow-scripts allow-storage-access-by-user-activation allow-top-navigation " +
  "allow-top-navigation-by-user-activation";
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
  // 046 T13 · Visor del buzón (sin confirmar en SOL real): pestañas de las bandejas y paginación posible (flechas,
  // extremos y números de página cortos).
  "Notificaciones",
  "Mensajes",
  "Buzón Notificaciones",
  "Buzón Mensajes",
  "Anterior",
  "»",
  "«",
  ">",
  "<",
  "Primero",
  "Último",
  ...Array.from({ length: 999 }, (_, i) => String(i + 1)),
];

export const INVENTARIO = {
  /** Clicables que se listan en cada frame. */
  clicables: 'button, a, input[type="button"], input[type="submit"], input[type="reset"], [role="button"], [onclick]',
  /** Modales visibles. */
  modales: '.modal.in, .modal.show, [role="dialog"]',
  /** Ids de iframe que se pueden nombrar; cualquier otro iframe sale como «otro». */
  iframesConocidos: ["ifrVCE", "iframeApplication"],
  /** Tope de elementos por frame (los visibles primero). */
  maxElementos: 40,
  /** Tope de frames que se recorren. */
  maxFrames: 10,
  /** Tope total del inventario: nunca demora mucho el error que lo motivó. */
  ms: 2000,
} as const;

// ── 046 · Buzón electrónico ─────────────────────────────────────────────────────────────────────────────────────
// Contrato con el SOL falso: `test/sol-falso/FORMAS.md` § «Buzón». Visto en el spike (corrida 1): el visor en
// `iframe#iframeApplication` (`visor/master`), `listNotiMenPag`, `ajax/listarCarpetas`, `consultarAlertas`,
// `obtenerDetalleNotiMen`, `bajarArchivo` y `gendocS…`. Opción, bandejas, paginación, contadores e indicador de leído:
// confirmado T13 (SOL real, 2026-12-09).

/** Bandeja del visor (`tipoMsj`): 2 = «Buzón Notificaciones», 1 = «Buzón Mensajes». Confirmado T13. */
export type BandejaVisor = 1 | 2;

/** Control de una bandeja en el visor: por id EXACTO y su atributo `name` EXACTO (el texto visible trae el contador «(n)»). */
export interface ControlBandeja {
  /** Selector del enlace (por id). */
  control: string;
  /** Valor exacto del atributo `name` del enlace. */
  nombre: string;
  /** Contador de no leídos dentro del enlace: «(n)» (solo se lee el número). */
  contador: string;
}

/** Opción del buzón en la cabecera y controles del visor (confirmado T13). */
export const BUZON = {
  /** Opción «Buzón Electrónico» de la cabecera (nunca «Ir al Buzón Electrónico» del aviso). Confirmado T13. */
  opcionMenu: "Buzón Electrónico",
  /** Control de la opción: enlace de la cabecera, arriba a la derecha (lleva icono; se compara el texto visible). Confirmado T13. */
  controlesOpcion: "a#aOpcionBuzon",
  /** Iframe del visor. Confirmado T13. */
  iframe: "iframe#iframeApplication",
  /** Id de ese iframe (inventario del diagnóstico). Confirmado T13. */
  idIframe: "iframeApplication",
  /**
   * Bandejas del visor por `tipoMsj` (P-2): `<a id="aListNoti" name="Buzón Notificaciones" onclick="fListarNotiMen(2,'00',…)">`
   * y `<a id="aListMen" name="Buzón Mensajes" onclick="fListarNotiMen(1,'00',…)">`, cada uno con `<span class="num-item
   * count-noti|count-mensj">(n)</span>`. Carpetas propias y etiquetas quedan fuera. Confirmado T13.
   */
  bandejas: {
    2: { control: "a#aListNoti", nombre: "Buzón Notificaciones", contador: "span.count-noti" },
    1: { control: "a#aListMen", nombre: "Buzón Mensajes", contador: "span.count-mensj" },
  } satisfies Record<BandejaVisor, ControlBandeja>,
  /**
   * «Página siguiente»: `<button type="button" class="btn fa fa-chevron-right nextCorreo">` SIN texto (excepción documentada a
   * «botón por texto visible»). Se exige exactamente uno en el frame del visor, visible, habilitado y con estas clases
   * exactas (ni una más ni una menos). Confirmado T13.
   */
  siguiente: { control: "button.nextCorreo", clases: ["btn", "fa", "fa-chevron-right", "nextCorreo"] },
  /** Rango visible de la página: «1-25 de 58» (solo números; informativo). Confirmado T13. */
  rango: "span.cant-correo",
} as const;

/** Contador de una bandeja: «(n)», con espacios alrededor; cualquier otra forma no se lee. */
export const PATRON_CONTADOR_BANDEJA = /^\s*\((\d{1,6})\)\s*$/;

/** Bandejas del visor (`tipoMsj`) en el orden en que se leen: primero la que el visor carga solo al abrirse. Confirmado T13. */
export const BANDEJAS = [2, 1] as const;

/** Bandeja que el visor carga solo al abrirse (`tipoMsj=2`, `codCarpeta=00`, `page=1`). Confirmado T13. */
export const BANDEJA_INICIAL = BANDEJAS[0];

/** Rutas del visor y del generador de contenido (sin decodificar, mayúsculas exactas). */
export const RUTAS_VISOR = {
  /** Cualquier ruta que contenga alguno de estos segmentos (sin distinguir mayúsculas) está bajo la lista blanca. */
  ambitos: ["ol-ti-itvisornoti", "cl-ti-iagenerador"],
  /**
   * Lista blanca exacta (solo GET): todo lo demás del ámbito se aborta. Solo rutas de SOL real (T14-4): los estáticos del
   * SOL falso viven fuera del ámbito (`/sintetico/…`); `listar` y `leer` fueron favorables en SOL real sin ellos.
   */
  permitidas: ["/ol-ti-itvisornoti/visor/master", "/ol-ti-itvisornoti/visor/listNotiMenPag", "/ol-ti-itvisornoti/visor/ajax/listarCarpetas"],
  /** Métodos permitidos en la lista blanca. */
  metodos: ["GET"],
  /** Listado paginado (JSON): la única fuente de los metadatos. */
  listado: "/ol-ti-itvisornoti/visor/listNotiMenPag",
  /** (P-1) Lecturas: solo con permiso de una sola vez para un `codMensaje` leído. */
  detalle: "/ol-ti-itvisornoti/visor/obtenerDetalleNotiMen",
  contenido: "/cl-ti-iagenerador/gendocS1Alias",
  archivo: "/ol-ti-itvisornoti/visor/bajarArchivo",
} as const;

/**
 * Parámetros del visor. En `listNotiMenPag`, `tipoMsj` y `page` de la URL (confirmado T13: al abrir, `tipoMsj=2`,
 * `codCarpeta=00`, `page=1`): la respuesta se asocia a la acción si NO los contradice (un `tipoMsj` 1/2 distinto o un `page`
 * entero positivo distinto); valores vacíos u otros no cuentan.
 */
export const PARAMETROS_VISOR = {
  tipo: "tipoMsj",
  pagina: "page",
  codigo: "codigoMensaje",
  archivo: "codArchivo",
} as const;

/**
 * Forma y topes del JSON del visor (CA-6). Un dato fuera de forma da `formato`: nunca se adivina. Nombres y tipos
 * confirmados en SOL real (046 T13, corrida `listar` del 2026-12-09); lo marcado [I] sigue sin confirmar.
 */
export const JSON_VISOR = {
  /** Tope del cuerpo del listado y del detalle. */
  maxBytes: 2 * 1024 * 1024,
  /** Tope de filas por página (SOL real: 25, confirmado T13). */
  maxFilas: 100,
  /** Tope de páginas (y de los contadores `total`, `startPage`, `endPage`) que declara el visor. */
  maxPaginas: 100_000,
  /** Tope de largo de asunto, remitente y nombre de adjunto. */
  maxTexto: 1000,
  /** Tope de largo de la fecha tal como viene. */
  maxFecha: 40,
  /** Tope de adjuntos por mensaje (detalle). */
  maxAdjuntos: 50,
  /** Tope de `cantidadArchAdj` en una fila del listado. */
  maxCantidadAdjuntos: 999,
  /**
   * Campos del listado (`listNotiMenPag`). Raíz: `{ estadoRespuesta: null, page: null, startPage, endPage, total, records,
   * rows }`. Fila: `codMensaje` (número), `desAsunto`, `codUsremisor`, `fecPublica`, `fecEnvio`, `indEstado`,
   * `cantidadArchAdj`, … (ver `test/sol-falso/FORMAS.md`).
   */
  campos: {
    filas: "rows",
    /** `null` en SOL real; si viene, debe ser vacío (otro valor = el visor informa un error). [I] */
    estado: "estadoRespuesta",
    /** `null` en SOL real; si viene un número, debe ser la página pedida. */
    pagina: "page",
    /** Total de PÁGINAS de la bandeja (`total` = páginas, `records` = registros). Confirmado T13 (3 páginas, 58 mensajes). */
    totalPaginas: "total",
    /** Total de registros (mensajes de la bandeja). Confirmado T13. Solo se valida su forma. */
    totalRegistros: "records",
    /** Rango de páginas del paginador. [I] Solo se valida su forma (opcionales). */
    paginaInicio: "startPage",
    paginaFin: "endPage",
    codigo: "codMensaje",
    asunto: "desAsunto",
    /** Código del usuario remitente: lo único del remitente que trae el listado. [I] */
    remitente: "codUsremisor",
    /**
     * Fecha del mensaje: `fecPublica` (publicación en el buzón: el depósito, que es lo que cuenta para la notificación).
     * `fecEnvio` no se usa. Formato [I]: se espera `dd/MM/yyyy HH:mm:ss` (Lima); si no, la fecha sale tal como vino.
     */
    fecha: "fecPublica",
    /** Indicador de estado (leído / no leído): ver `INDICADOR_LEIDO`. Confirmado T13. */
    leido: "indEstado",
    /** Cantidad de adjuntos (los nombres y códigos solo vienen con el detalle, P-1). */
    adjuntos: "cantidadArchAdj",
  },
  /**
   * Campos del detalle (`obtenerDetalleNotiMen`, GET `tipoMsj`+`codigoMensaje`). Forma confirmada T13 (corrida `leer` del
   * 2026-12-10, ver `test/sol-falso/FORMAS.md`): `msjMensaje` (contenido), `url` (gendoc), `updateLeido` (booleano),
   * `listAttach[]` (`nomArchivo`, `cntTamarch`, `numId`…; uno casi vacío), `codMensaje: null`. `codUsuario`/`nombUsuario`
   * son el RUC y el nombre del titular: nunca se leen.
   */
  detalle: {
    codigo: "codMensaje",
    mensaje: "msjMensaje",
    url: "url",
    actualizaLeido: "updateLeido",
    adjuntos: "listAttach",
    nombreAdjunto: "nomArchivo",
    tamanoAdjunto: "cntTamarch",
    idAdjunto: "numId",
  },
  /** Campos del detalle con datos del titular (RUC, nombre): nunca se leen, guardan, devuelven ni imprimen. */
  camposSensiblesDetalle: ["codUsuario", "nombUsuario"],
  /**
   * `codMensaje`: entero positivo (SOL real lo manda como NÚMERO) o texto de solo dígitos. [I] Su identidad es la forma
   * canónica (texto sin ceros a la izquierda, T11 r2, R2-H1): `7000099`, `"7000099"` y `"07000099"` son el mismo mensaje
   * (ver `canonizarCodigo`).
   */
  patronCodigo: /^[0-9]{1,20}$/,
  /** Fecha del visor: `dd/MM/yyyy HH:mm:ss`, hora de Lima. [I] */
  patronFecha: /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2}):(\d{2})$/,
  /** Desfase de Lima (sin horario de verano). */
  zonaLima: "-05:00",
  /** Claves que nunca se aceptan en un objeto del JSON. */
  clavesProhibidas: ["__proto__", "constructor", "prototype"],
  /** Caracteres de control (C0, DEL, C1) y separadores de línea Unicode. */
  control: /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/,
} as const;

/**
 * Valor de `indEstado` que significa LEÍDO en SUNAT. Confirmado T13 (SOL real, 2026-12-09: página 1 con `indEstado` 0:1 y
 * 1:24, y el visor dice «Buzón Notificaciones (1)»). Sigue fallando cerrado: SOLO este número exacto cuenta como leído;
 * cualquier otro valor o tipo (texto, `null`, arreglo…) es no leído, así un dato raro nunca abre un no leído.
 */
export const INDICADOR_LEIDO = 1;

/**
 * ¿`INDICADOR_LEIDO` está confirmado contra SOL real? Confirmado T13. Si alguna vez vuelve a `false`, `obtenerMensaje`
 * responde `ErrorPortalSol("no_disponible")` sin tocar SUNAT (P-1 cerrado) y el listado sigue funcionando.
 */
export const INDICADOR_LEIDO_CONFIRMADO: boolean = true;

/** (P-1) Tope del contenido HTML de un mensaje leído. */
export const MAX_BYTES_CONTENIDO = 5 * 1024 * 1024;
