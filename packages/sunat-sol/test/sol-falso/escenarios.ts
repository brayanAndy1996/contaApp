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
  | "conexion_cortada"; // el servidor corta el socket

export type Escenario = Base | Intermedia | { base?: Base; intermedias?: readonly Intermedia[] };

export interface EscenarioNormal {
  base: Base;
  intermedias: Intermedia[];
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
];
const INTERMEDIAS: readonly Intermedia[] = ["metodo_autenticacion", "datos_contacto", "aviso_no_leidos"];

export function normalizar(e: Escenario): EscenarioNormal {
  let n: EscenarioNormal;
  if (typeof e === "string") {
    n = (INTERMEDIAS as readonly string[]).includes(e)
      ? { base: "ok", intermedias: [e as Intermedia] }
      : { base: e as Base, intermedias: [] };
  } else {
    n = { base: e.base ?? "ok", intermedias: [...(e.intermedias ?? [])] };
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
    paginasLogin: 0,
    sesionesCreadas: 0,
    ultimoLogin: null,
  };
}
