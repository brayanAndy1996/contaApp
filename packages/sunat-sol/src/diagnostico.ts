// 045 · T11 · Diagnóstico seguro del login SOL (opcional, `OpcionesSol.diagnostico`). Solo formas: fase, tipo de evento,
// host de SUNAT (o «externo»), ruta enmascarada, nombres de parámetros (sin valores), método, tipo de recurso, código
// HTTP, el token `net::ERR_*`, el motivo de la guarda y la rama de traducción. Nunca mensajes de error, URLs completas,
// valores de consulta ni texto de página.
import { DOMINIO_SUNAT, HOST_PRUEBAS } from "./selectores.js";
import type { NombrePantalla } from "./pantallas.js";

/** Por qué una guarda abortó un pedido. */
/** `visor` (046): pedido del visor del buzón fuera de su lista blanca. */
export type MotivoGuarda = "recurso" | "host" | "mal_codificada" | "lectura" | "datos_contacto" | "visor";

/** Rama que produjo el error entregado (`traducir` y los demás puntos que fallan con un `detalle` propio). */
export type RamaTraduccion =
  | "error_sunat"
  | "navegador_cerrado"
  | "bloqueado_por_cliente"
  | "net_err"
  | "destino_cerrado"
  | "timeout"
  | "generico"
  | "documento_fallo_red"
  | "documento_5xx"
  | "instalar_guardas"
  | "nueva_pagina"
  | "no_clasificado";

/** Pista del error genérico (solo una clasificación fija del mensaje; el mensaje nunca sale). */
export type PistaError = "navegacion_interrumpida" | "frame_desprendido" | "otra";

export type TipoEventoDiagnosticoSol =
  | "navegacion"
  | "respuesta"
  | "fallo_pedido"
  | "abortado_guarda"
  | "error_traducido"
  /** La barrera CDP del navegador no pudo continuar o abortar un pedido pausado (queda colgado o lo pierde). */
  | "fallo_barrera"
  /** Clicables de un frame (uno por frame) al fallar una intermedia o no reconocer la pantalla. Ver `ElementoInventario`. */
  | "inventario"
  /** (046 T13) `obtenerMensaje` falló: en qué paso (`paso`) y la clase del error. Nunca el código ni datos del mensaje. */
  | "fallo_lectura";

/**
 * (046 T13) Paso de `obtenerMensaje` en el que se lanzó el error: `sesion` (login y entrada al visor), `validar` (lo ya
 * sabido en la sesión), `buscar` (recorrido de las dos bandejas, R2-H2), `confirmar` (página fresca, H3), `autorizar`
 * (quietud y permiso), `detalle` (pedido de `obtenerDetalleNotiMen`), `parseo_detalle` (validación de su JSON),
 * `contenido` (`gendoc`) y `archivo` (`bajarArchivo`; sin uso desde T13: 046 no descarga adjuntos). `updateLeido: true`
 * (`ErrorMarcadoSol`, `marcado_por_sunat`) se lanza en `parseo_detalle`.
 */
export type PasoLectura = "sesion" | "validar" | "buscar" | "confirmar" | "autorizar" | "detalle" | "parseo_detalle" | "contenido" | "archivo";

/** Por qué se tomó el inventario. */
export type CausaInventario =
  /** El botón permitido de una intermedia no se encontró o no se pudo pulsar. */
  | "intermedia"
  /** Ninguna pantalla del catálogo coincidió dentro del paso. */
  | "pantalla_no_reconocida"
  /** La pantalla (ya resuelta) siguió igual dentro del paso. */
  | "sin_avance"
  /** (046 T13) Falló la navegación del visor del buzón (control, pestaña o respuesta que no llegó): solo su frame. */
  | "visor";

/** Texto de un clicable: el rótulo de `ROTULOS_INVENTARIO` que coincide, o solo su largo. Nunca el texto libre. */
export type TextoSeguro = { rotulo: string } | { largo: number };

/** «si» / «no»; «fuera» = su centro está fuera de la ventana; «-» = no visible (no se mide). */
export type Cubierto = "si" | "no" | "fuera" | "-";

export interface ElementoInventario {
  /** Nombre de etiqueta de una lista cerrada (o «otro»). */
  etiqueta: string;
  /** `role` explícito o implícito simple, de una lista cerrada (o «otro»; «-» sin rol). */
  rol: string;
  /** `type` de un `<input>`, de una lista cerrada (o «otro»). */
  tipo?: string;
  visible: boolean;
  habilitado: boolean;
  /** ¿Otro elemento ocupa el centro (`elementFromPoint` ≠ el elemento o un descendiente)? */
  cubierto: Cubierto;
  /** Texto visible (en `<input>` de botón, su `value`). */
  texto?: TextoSeguro;
  /** `aria-label`, si lo tiene. */
  aria?: TextoSeguro;
  /** Atributo `value` de un `<button>` o de un `<input>` de botón (nunca de otros `<input>`). */
  valor?: TextoSeguro;
}

export type FaseDiagnosticoSol = "inicio" | NombrePantalla | "salir";

export interface EventoDiagnosticoSol {
  /** Última pantalla reconocida («inicio» antes de la primera; «salir» durante el cierre). */
  fase: FaseDiagnosticoSol;
  tipo: TipoEventoDiagnosticoSol;
  /** Milisegundos desde que empezó `abrirSesionSol`. */
  ms: number;
  frame?: "principal" | "otro";
  /** Qué guarda abortó o falló: la `route` del contexto o el `Fetch` de CDP del navegador. */
  barrera?: "contexto" | "navegador";
  /** Host de SUNAT o 127.0.0.1; cualquier otro, «externo». */
  host?: string;
  /** Ruta sin consulta, con segmentos sospechosos como `*` (ver `enmascararRuta`). Solo hosts de SUNAT o 127.0.0.1. */
  ruta?: string;
  /** Nombres de los parámetros de la consulta (enmascarados igual que la ruta), nunca sus valores. */
  parametros?: readonly string[];
  metodo?: string;
  recurso?: string;
  estado?: number;
  /** Solo el token `net::ERR_*`. */
  codigoRed?: string;
  motivo?: MotivoGuarda;
  /** Nombre de la clase del error original. */
  claseError?: string;
  rama?: RamaTraduccion;
  pista?: PistaError;
  /** `fallo_barrera`: etapa del pedido pausado. */
  etapa?: "pedido" | "respuesta";
  /** `inventario`: por qué se tomó. */
  causa?: CausaInventario;
  /** `inventario` de un iframe: su `id` si es uno conocido (`INVENTARIO.iframesConocidos`); si no, «otro». */
  iframe?: string;
  /** `inventario` de un iframe: ¿algo tapa el centro del iframe en la página que lo contiene? */
  iframeCubierto?: Cubierto;
  /** `inventario`: ¿hay un modal visible (`.modal.in`, `.modal.show`, `[role=dialog]`) en el frame? */
  modal?: boolean;
  /** `inventario`: clicables del frame antes del tope. */
  clicables?: number;
  /** `inventario`: hasta `INVENTARIO.maxElementos`, los visibles primero. */
  elementos?: readonly ElementoInventario[];
  /** `inventario`: «fallo» si el frame no se pudo leer (cargando, desprendido o lento). */
  lectura?: "ok" | "fallo";
  /** `fallo_lectura`: paso de `obtenerMensaje` donde se lanzó el error. */
  paso?: PasoLectura;
}

const SEGMENTO_SEGURO = /^[A-Za-z0-9._~-]*$/;

/** Un segmento o nombre: se decodifica; si tiene 3+ dígitos seguidos, más de 16 caracteres u otros signos, `*`. */
export function enmascararSegmento(crudo: string): string {
  let s: string;
  try {
    s = decodeURIComponent(crudo);
  } catch {
    return "*";
  }
  if (s.length > 16 || /\d{3,}/.test(s) || !SEGMENTO_SEGURO.test(s)) return "*";
  return s;
}

/** Ruta de la URL sin consulta ni fragmento, segmento por segmento enmascarado. */
export function enmascararRuta(u: URL): string {
  return u.pathname
    .split("/")
    .map((seg) => (seg === "" ? "" : enmascararSegmento(seg)))
    .join("/");
}

/** Nombres de los parámetros de la consulta (sin valores), enmascarados. */
export function nombresParametros(u: URL): string[] {
  const consulta = u.search.replace(/^\?/, "");
  if (consulta === "") return [];
  return consulta
    .split(/[&;]/)
    .filter((par) => par !== "")
    .map((par) => enmascararSegmento((par.split("=")[0] ?? "").replace(/\+/g, " ")));
}

/** ¿Host que se puede nombrar? (`sunat.gob.pe`, sus subdominios o 127.0.0.1). */
function hostNombrable(host: string): boolean {
  return host === DOMINIO_SUNAT || host.endsWith(`.${DOMINIO_SUNAT}`) || host === HOST_PRUEBAS;
}

/** Host, ruta y nombres de parámetros de una URL, en su forma segura. URL ilegible o ajena → solo `host: "externo"`. */
export function describirUrl(url: string): Pick<EventoDiagnosticoSol, "host" | "ruta" | "parametros"> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { host: "externo" };
  }
  const host = u.hostname.toLowerCase();
  if ((u.protocol !== "https:" && u.protocol !== "http:") || !hostNombrable(host)) return { host: "externo" };
  const parametros = nombresParametros(u);
  return { host, ruta: enmascararRuta(u), ...(parametros.length > 0 ? { parametros } : {}) };
}

/** Solo el token `net::ERR_*` de un texto (nunca el resto). */
export function codigoRed(texto: string | undefined): string | undefined {
  return texto?.match(/net::ERR_[A-Z0-9_]{1,60}/)?.[0];
}

/** Método HTTP si tiene forma de método; si no, «otro». */
export function metodoSeguro(m: string): string {
  return /^[A-Z]{1,10}$/.test(m) ? m : "otro";
}

/** Tipo de recurso en minúsculas si es un identificador corto; si no, «otro». */
export function recursoSeguro(r: string): string {
  const x = r.toLowerCase();
  return /^[a-z]{1,24}$/.test(x) ? x : "otro";
}

/** Nombre de la clase de un error (un identificador de código); si no lo es, «-». */
export function nombreClase(e: unknown): string {
  const n = (e as { constructor?: { name?: unknown } } | null | undefined)?.constructor?.name;
  return typeof n === "string" && /^[A-Za-z_$][\w$]{0,40}$/.test(n) ? n : "-";
}

/** Clasifica el mensaje de un error genérico en una pista fija. */
export function pistaDe(texto: string): PistaError {
  if (/interrupted by another navigation/i.test(texto)) return "navegacion_interrumpida";
  if (/frame was detached|detached frame/i.test(texto)) return "frame_desprendido";
  return "otra";
}

/** Emisor de una sesión: agrega fase y tiempo; nunca deja que el oyente rompa el login. */
export interface Diagnostico {
  readonly activo: boolean;
  fase: FaseDiagnosticoSol;
  emitir(ev: Omit<EventoDiagnosticoSol, "fase" | "ms">): void;
}

export function crearDiagnostico(oyente: ((ev: EventoDiagnosticoSol) => void) | undefined): Diagnostico {
  const t0 = Date.now();
  const d: Diagnostico = {
    activo: oyente !== undefined,
    fase: "inicio",
    emitir(ev) {
      if (oyente === undefined) return;
      try {
        oyente({ fase: d.fase, ms: Date.now() - t0, ...ev });
      } catch {
        // el diagnóstico nunca cambia el resultado del login
      }
    },
  };
  return d;
}
