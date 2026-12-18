// SOL falso (045 · T2): escenarios y contadores. Todo sintético: ningún texto ni dato es de SUNAT.

/** Pantallas intermedias que SUNAT puede interponer tras el login. «metodo_autenticacion» solo puede ir primero. */
export type Intermedia = "metodo_autenticacion" | "datos_contacto" | "aviso_no_leidos";

export type Base =
  | "ok"
  | "clave_rechazada"
  | "mfa_obligatorio"
  | "captcha_iframe" // reCAPTCHA (iframe) junto al formulario, antes de enviarlo
  | "captcha_clase" // `.g-recaptcha` junto al formulario
  | "captcha_hcaptcha" // `.h-captcha`
  | "captcha_turnstile" // `.cf-turnstile`
  | "captcha_titulo" // «Just a moment…» (403, sin formulario)
  | "captcha_tras_login" // el desafío aparece después de enviar el formulario
  | "desconocida" // tras el login, una pantalla que no está en el catálogo (con eco de datos)
  | "login_cambiado" // el formulario perdió `#txtContrasena`
  | "boton_cambiado" // el iframe de datos de contacto perdió «Continuar sin confirmar» (y repite datos del login)
  | "datos_como_sol" // con datos de contacto: «Continuar sin confirmar» → modal «Informativo» DENTRO del iframe → «Finalizar» (SOL real, T11)
  | "datos_dos_pasos" // con la intermedia de datos de contacto: dos «Continuar sin confirmar» seguidos (SOL real, T11)
  | "retorno_colgado" // se queda en `/?state&code` sin avanzar
  | "lento" // cada respuesta del flujo tarda `retrasoMs`
  | "caido" // 503 en todo
  | "conexion_cortada" // el servidor corta el socket
  // ── 046 · buzón (el menú siempre ofrece «Buzón Electrónico» salvo `sin_opcion_buzon`)
  | "buzon_vacio" // 0 notificaciones y 0 mensajes
  | "buzon_450" // 450 notificaciones (3 llamadas de 200)
  | "buzon_llegada_mitad" // 60 notificaciones; al pedir la página 2 llegan 3 nuevas antes de responder
  | "buzon_json_hostil" // el JSON del listado es hostil (variante en `buzon.hostil`, por omisión «tipos»)
  | "buzon_sin_leido" // las filas no traen el indicador de leído
  | "sin_opcion_buzon" // el menú no tiene la opción del buzón
  | "visor_colgado" // `listNotiMenPag` nunca responde (hasta `retrasoVisorMs`)
  | "visor_desconocido" // el visor carga una pantalla que no es la bandeja
  | "intermedia_tardia"; // «datos de contacto» aparece `retrasoIntermediaMs` después de que el menú ya estaba estable

/** Bandejas del visor (`tipoMsj`), como SOL real (confirmado T13): 2 = «Buzón Notificaciones», 1 = «Buzón Mensajes». */
export type TipoMsj = 1 | 2;

/** Formas hostiles del JSON de `listNotiMenPag` (046 · CA-6). Solo se aplican a la página `enPagina` (1 por omisión). */
export type VarianteHostil =
  | "tipos" // `codMensaje` numérico, `indLeido` arreglo, asunto objeto
  | "campos_faltantes" // filas sin `codMensaje` o sin `desAsunto`
  | "proto" // clave `__proto__` en el cuerpo y en una fila
  | "codigo_fuera_patron" // `codMensaje` con barras, comillas y etiquetas
  | "asunto_control" // asunto con NUL, ESC y saltos de línea
  | "fecha_ilegible" // `fecMensaje` que no es fecha
  | "fechas_no_descendentes" // el orden de fechas no es descendente
  | "sobre_tope" // 500 filas en una página
  | "cuerpo_gigante" // más de 2 MB
  | "json_invalido" // texto que no es JSON
  | "html" // 200 con HTML (p. ej. sesión vencida)
  | "total_inconsistente"; // `total` negativo o `records` no numérico

export interface OpcionesBuzon {
  /** Notificaciones (`tipoMsj` 2). Por omisión 25 (45 en `buzon_450`: 450; 60 en `buzon_llegada_mitad`; 0 en `buzon_vacio`). */
  notificaciones?: number;
  /** Mensajes (`tipoMsj` 1). Por omisión 0. */
  mensajes?: number;
  /** Posiciones (0 = la más reciente) que empiezan NO leídas en las notificaciones. Por omisión `[0, 3]`. */
  noLeidos?: readonly number[];
  /** Ídem para los mensajes. Por omisión `[]`. */
  mensajesNoLeidos?: readonly number[];
  /** Filas por página del visor. Por omisión 25 (SOL real). */
  tamanoPagina?: number;
  /** Una sola vez: al recibir por primera vez el pedido de `alPedirPagina` (de `tipoMsj` 2, notificaciones) llegan `nuevos` mensajes más recientes. */
  llegada?: { alPedirPagina: number; nuevos: number };
  /** JSON hostil del listado. */
  hostil?: { variante: VarianteHostil; enPagina?: number };
  /** Asunto del mensaje (para canarios). `seq` crece con la recencia. */
  asunto?: (seq: number, tipoMsj: TipoMsj) => string;
  /** HTML que devuelve `gendoc` para un mensaje (para canarios). */
  contenido?: (codMensaje: string) => string;
  /** (T13) JSON que devuelve `obtenerDetalleNotiMen` en lugar del sintético (otra forma: diagnóstico del parseo). */
  detalle?: (codMensaje: string) => string;
  /** (T13) `msjMensaje` del detalle (para canarios). Por omisión, un párrafo sintético. */
  mensaje?: (codMensaje: string) => string;
  /** (T13) `codUsuario` (RUC) y `nombUsuario` del detalle (canarios: nunca deben salir). Por omisión, sintéticos. */
  titular?: { codUsuario: string; nombUsuario: string };
  /** (T13) Fuerza `updateLeido` del detalle (por omisión: `true` solo si ESE pedido acaba de marcarlo leído). */
  updateLeido?: boolean;
  /** (T13) `url` del detalle (por omisión: `gendocS1Alias?codigoMensaje=<cod>` en el origen del pedido). */
  urlContenido?: (codMensaje: string, origen: string) => string | null;
}

export type Escenario =
  | Base
  | Intermedia
  | { base?: Base; intermedias?: readonly Intermedia[]; buzon?: OpcionesBuzon };

export interface EscenarioNormal {
  base: Base;
  intermedias: Intermedia[];
  buzon: OpcionesBuzon;
}

const BASES: readonly Base[] = [
  "ok",
  "clave_rechazada",
  "mfa_obligatorio",
  "captcha_iframe",
  "captcha_clase",
  "captcha_hcaptcha",
  "captcha_turnstile",
  "captcha_titulo",
  "captcha_tras_login",
  "desconocida",
  "login_cambiado",
  "boton_cambiado",
  "datos_dos_pasos",
  "datos_como_sol",
  "retorno_colgado",
  "lento",
  "caido",
  "conexion_cortada",
  "buzon_vacio",
  "buzon_450",
  "buzon_llegada_mitad",
  "buzon_json_hostil",
  "buzon_sin_leido",
  "sin_opcion_buzon",
  "visor_colgado",
  "visor_desconocido",
  "intermedia_tardia",
];
const INTERMEDIAS: readonly Intermedia[] = ["metodo_autenticacion", "datos_contacto", "aviso_no_leidos"];

export function normalizar(e: Escenario): EscenarioNormal {
  let n: EscenarioNormal;
  if (typeof e === "string") {
    n = (INTERMEDIAS as readonly string[]).includes(e)
      ? { base: "ok", intermedias: [e as Intermedia], buzon: {} }
      : { base: e as Base, intermedias: [], buzon: {} };
  } else {
    n = { base: e.base ?? "ok", intermedias: [...(e.intermedias ?? [])], buzon: { ...(e.buzon ?? {}) } };
  }
  if (!BASES.includes(n.base)) throw new Error(`escenario desconocido: ${n.base}`);
  if (new Set(n.intermedias).size !== n.intermedias.length) throw new Error("intermedia repetida");
  const iMetodo = n.intermedias.indexOf("metodo_autenticacion");
  if (iMetodo > 0) throw new Error("«metodo_autenticacion» solo puede ir primero (ocurre antes del menú)");
  return n;
}

/** Contadores en vivo (el mismo objeto se actualiza). Cuentan lo que LLEGA al servidor: lo abortado en el navegador no suma. */
export interface Contadores {
  /** POST a `j_security_check`. */
  postLogin: number;
  /** POST a `/cl-ti-itmenu/MenuInternet.htm` (el «Salir»). */
  postSalida: number;
  /** POST al formulario de datos de contacto (`registroInscripcion`). */
  registroInscripcion: number;
  /** `obtenerDetalleNotiMen`. */
  obtenerDetalle: number;
  /** `gendoc…`. */
  gendoc: number;
  /** `bajarArchivo`. */
  bajarArchivo: number;
  /** Las tres lecturas que pueden marcar un mensaje como leído. */
  lecturas: number;
  /** Pedidos a `/img/…`. */
  imagenes: number;
  /** Pedidos a `/fuentes/…`. */
  fuentes: number;
  /** Pedidos con `Host` distinto de `127.0.0.1` (p. ej. `localhost:<puerto>`): el «host externo». */
  hostExterno: number;
  /** Clic en «Ir al Buzón Electrónico» (nunca debe pulsarse). */
  clicIrBuzon: number;
  /** Clic en «Continuar con código seguro» (nunca debe pulsarse). */
  clicCodigoSeguro: number;
  /** Clics permitidos: «Continuar sin código», «Finalizar», «Continuar sin confirmar», «Ver más tarde». */
  clicSinCodigo: number;
  clicFinalizar: number;
  clicContinuarSinConfirmar: number;
  clicVerMasTarde: number;
  /** Clic en cualquier botón de la pantalla desconocida (nunca debe pulsarse). */
  clicDesconocida: number;
  // ── 046 · buzón. Cuentan lo que LLEGA al servidor; lo que la guarda aborta en el navegador no suma.
  /** `visor/master` servido (el iframe `#iframeApplication` o la navegación de «Ir al Buzón Electrónico»). */
  visorMaster: number;
  /** `visor/listNotiMenPag`. */
  listNotiMenPag: number;
  /** `visor/ajax/listarCarpetas`. */
  listarCarpetas: number;
  /** `visor/consultarAlertas` (POST). */
  consultarAlertas: number;
  /** Estáticos del visor sintético (`/sintetico/estaticos/…`, fuera del ámbito del visor: T14-4). */
  estaticosVisor: number;
  /** Cualquier POST a `ol-ti-itvisornoti` o `cl-ti-iagenerador` (incluye `bajarArchivo` y `consultarAlertas`). */
  postsVisor: number;
  /** Rutas bajo `ol-ti-itvisornoti` que la lista blanca no conoce (método + ruta), en orden de llegada. */
  rutasInesperadasVisor: string[];
  /** Clic en la opción «Buzón Electrónico» del menú, y en los controles del visor. */
  clicBuzon: number;
  clicSiguiente: number;
  clicAnterior: number;
  clicTab: number;
  /** (T13) Clic en una fila de la bandeja (el visor abre ESE mensaje). El adaptador nunca debe pulsar una. */
  clicFila: number;
  /** Listados servidos, en orden: `tipoMsj` y `page` pedidos. */
  listados: { tipoMsj: number; page: number }[];
  /** Por `codMensaje` (clave sin prototipo): pedidos de detalle, `gendoc` y `bajarArchivo` que llegaron. */
  porMensaje: Record<string, { detalle: number; gendoc: number; bajarArchivo: number }>;
  /** `codMensaje` que pasaron de no leído a leído por culpa de un pedido de lectura, en orden. */
  marcadosLeido: string[];
  /** Listados servidos por RUC tecleado en el login (separa sesiones de clientes distintos). */
  listadosPorRuc: Record<string, number>;
  /** Sesiones SOL abiertas ahora (creadas menos «Salir»). */
  sesionesAbiertas: number;
  /** GET de la página de login servida (formulario o desafío). */
  paginasLogin: number;
  /** Sesiones SOL creadas (menú alcanzado) y salidas. */
  sesionesCreadas: number;
  /** Último formulario de login recibido (sintético; permite verificar qué se tecleó). */
  ultimoLogin: { ruc: string; usuario: string; clave: string } | null;
}

export function contadoresIniciales(): Contadores {
  return {
    postLogin: 0,
    postSalida: 0,
    registroInscripcion: 0,
    obtenerDetalle: 0,
    gendoc: 0,
    bajarArchivo: 0,
    lecturas: 0,
    imagenes: 0,
    fuentes: 0,
    hostExterno: 0,
    clicIrBuzon: 0,
    clicCodigoSeguro: 0,
    clicSinCodigo: 0,
    clicFinalizar: 0,
    clicContinuarSinConfirmar: 0,
    clicVerMasTarde: 0,
    clicDesconocida: 0,
    visorMaster: 0,
    listNotiMenPag: 0,
    listarCarpetas: 0,
    consultarAlertas: 0,
    estaticosVisor: 0,
    postsVisor: 0,
    rutasInesperadasVisor: [],
    clicBuzon: 0,
    clicSiguiente: 0,
    clicAnterior: 0,
    clicTab: 0,
    clicFila: 0,
    listados: [],
    porMensaje: Object.create(null) as Contadores["porMensaje"],
    marcadosLeido: [],
    listadosPorRuc: Object.create(null) as Contadores["listadosPorRuc"],
    sesionesAbiertas: 0,
    paginasLogin: 0,
    sesionesCreadas: 0,
    ultimoLogin: null,
  };
}
