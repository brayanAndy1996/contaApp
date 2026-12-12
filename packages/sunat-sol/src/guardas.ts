// 045 · Guardas del navegador (CA-6): lista blanca de hosts, sin imágenes/fuentes/medios, sin lecturas que marquen un
// mensaje como leído y sin envío del formulario de datos de contacto. Tres barreras con la misma decisión (`decidirPedido`):
//  1. `route` del contexto (cubre iframes, popups y workers dedicados);
//  2. `Fetch` de CDP a nivel de navegador (T9: ve cada salto de una redirección, los SharedWorker y todo lo que `route` no ve);
//  3. un script de arranque en cada documento que neutraliza las speculation rules (prefetch/prerender), que ningún
//     interceptor de red ve (T9, H5);
//  4. (046 T13-H2) cada documento se entrega con una CSP `sandbox` sin `allow-downloads`: Chromium bloquea en el renderer
//     las descargas (`<a download>`), que salen por el gestor de descargas sin pasar por `route` ni por `Fetch`; y un
//     script de arranque que cancela la activación de las anclas `download` como respaldo.
import { randomBytes } from "node:crypto";
import type { Browser, BrowserContext, CDPSession, Frame, Request, Route } from "playwright";
import type { MotivoGuarda } from "./diagnostico.js";
import {
  CABECERA_ESPECULACION,
  CSP_SIN_DESCARGAS,
  DOMINIO_SUNAT,
  HOST_PRUEBAS,
  MAX_DECODIFICACIONES_RUTA,
  METODOS_LECTURA,
  PATRON_ENVIO_DATOS_CONTACTO,
  PATRON_LECTURAS,
  PATRON_REGISTRO_DATOS_CONTACTO,
  PROTOCOLO_SUNAT,
  PROTOCOLOS_PRUEBAS,
  RECURSOS_BLOQUEADOS,
  RUTAS_VISOR,
  TIPO_SCRIPT_ESPECULACION,
  TIPO_SCRIPT_INERTE,
} from "./selectores.js";

export interface OpcionesGuardas {
  /** Permite además `127.0.0.1` (solo cuando `urlInicio` es de 127.0.0.1). */
  permitirPruebas: boolean;
  /**
   * Diagnóstico (T11): cada aborto de una guarda y cada falla de la barrera del navegador. Recibe la URL cruda: quien lo
   * use debe enmascararla (`describirUrl`). La barrera es del navegador: con varios contextos, ve los pedidos de todos.
   */
  alEvento?: (ev: EventoGuarda) => void;
  /**
   * 046 (P-1): ¿este pedido es una lectura autorizada? Solo lo usan las barreras (con los permisos del contexto o del
   * navegador); se consulta solo para pedidos de SUNAT bien codificados, antes de la regla de lecturas y la lista blanca
   * del visor.
   */
  autorizado?: (p: PedidoGuarda) => boolean;
}

/** Evento interno de las guardas (con la URL cruda; nunca sale del paquete así). */
export type EventoGuarda =
  | {
      tipo: "abortado";
      barrera: "contexto" | "navegador";
      url: string;
      metodo: string;
      tipoRecurso: string;
      motivo: MotivoGuarda;
      /** Solo la barrera del contexto: frame del pedido (null si no tiene, p. ej. un worker). */
      frame?: Frame | null;
    }
  | { tipo: "fallo_barrera"; url: string; metodo: string; tipoRecurso: string; etapa: "pedido" | "respuesta" };

export interface PedidoGuarda {
  url: string;
  metodo: string;
  tipoRecurso: string;
  /** Cuerpo del pedido, si se conoce (solo lo miran los permisos de lectura, P-1). */
  cuerpo?: string | null;
}

const abortadas = new WeakSet<Request>();

/** ¿La guarda abortó este pedido? (para no confundirlo con una falla de red). */
export function fueAbortadaPorGuarda(r: Request): boolean {
  return abortadas.has(r);
}

/** Host de SUNAT por HTTPS, o 127.0.0.1 si se permiten las pruebas. Sin usuario ni clave en la URL. */
export function urlPermitida(url: string, permitirPruebas: boolean): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.username !== "" || u.password !== "") return false;
  const host = u.hostname.toLowerCase();
  if (u.protocol === PROTOCOLO_SUNAT && (host === DOMINIO_SUNAT || host.endsWith(`.${DOMINIO_SUNAT}`))) return true;
  return permitirPruebas && host === HOST_PRUEBAS && PROTOCOLOS_PRUEBAS.includes(u.protocol);
}

/** Decodifica `%XX` hasta que no cambie. `null` si está mal codificada o no se estabiliza (falla cerrado). */
function decodificarHastaEstable(texto: string): string | null {
  let actual = texto;
  for (let i = 0; i < MAX_DECODIFICACIONES_RUTA; i++) {
    let siguiente: string;
    try {
      siguiente = decodeURIComponent(actual);
    } catch {
      return null;
    }
    if (siguiente === actual) return actual;
    actual = siguiente;
  }
  return null;
}

/**
 * Parámetros de la consulta como los lee un servidor Java (R2-6): cada `nombre=valor` por separado (`&` o `;`), con `+`
 * como espacio y `%XX` decodificado hasta estable. `null` si alguno está mal codificado: se aborta (falla cerrado), porque
 * el servidor saltaría solo ese y procesaría los demás.
 */
export function parametrosConsulta(u: URL): string[] | null {
  const consulta = u.search.replace(/^\?/, "");
  if (consulta === "") return [];
  const r: string[] = [];
  for (const par of consulta.split(/[&;]/)) {
    const decodificado = decodificarHastaEstable(par.replace(/\+/g, " "));
    if (decodificado === null) return null;
    r.push(decodificado.toLowerCase());
  }
  return r;
}

/**
 * Ruta como la ve un servidor Java (H3): `%XX` decodificado hasta estable, sin parámetros de ruta (`;jsessionid=…`) y en
 * minúsculas, seguida de la consulta decodificada. `null` = ruta o consulta mal codificada: se aborta (R2-6).
 */
export function normalizarRuta(u: URL): string | null {
  const ruta = decodificarHastaEstable(u.pathname);
  if (ruta === null) return null;
  const consulta = decodificarHastaEstable(u.search);
  if (consulta === null) return null;
  return `${ruta.replace(/;[^/]*/g, "")}${consulta}`.toLowerCase();
}

/**
 * Motivo por el que la guarda aborta un pedido, o `null` si sale (T11: lo usa el diagnóstico). Falla cerrado: lo que no
 * se puede leer se aborta (`mal_codificada`).
 */
export function motivoAborto(p: PedidoGuarda, op: OpcionesGuardas): MotivoGuarda | null {
  // El permiso se consulta (y se consume) a lo sumo una vez por decisión.
  let decision: boolean | undefined;
  const autorizado = (): boolean => (decision ??= op.autorizado?.(p) === true);
  if (RECURSOS_BLOQUEADOS.includes(p.tipoRecurso.toLowerCase())) return "recurso";
  if (!urlPermitida(p.url, op.permitirPruebas)) return "host";
  let ruta: string | null;
  let parametros: string[] | null;
  try {
    const u = new URL(p.url);
    ruta = normalizarRuta(u);
    parametros = parametrosConsulta(u);
    if (ruta === null || parametros === null) return "mal_codificada";
    // También la forma cruda: un patrón que solo aparezca sin decodificar sigue contando.
    if (PATRON_LECTURAS.test(`${u.pathname}${u.search}`) && !autorizado()) return "lectura";
  } catch {
    return "mal_codificada";
  }
  // 046 (P-1): una lectura autorizada (URL, método y cuerpo exactos, una sola vez) pasa; nada más.
  if (autorizado()) return null;
  if (PATRON_LECTURAS.test(ruta) || parametros.some((x) => PATRON_LECTURAS.test(x))) return "lectura";
  if (fueraDeListaVisor(p)) return "visor";
  if (PATRON_REGISTRO_DATOS_CONTACTO.test(ruta) || parametros.some((x) => PATRON_REGISTRO_DATOS_CONTACTO.test(x))) {
    return "datos_contacto";
  }
  const envio = PATRON_ENVIO_DATOS_CONTACTO.test(ruta) || parametros.some((x) => PATRON_ENVIO_DATOS_CONTACTO.test(x));
  if (envio && !METODOS_LECTURA.includes(p.metodo.toUpperCase())) return "datos_contacto";
  return null;
}

/**
 * 046 · Lista blanca del visor del buzón: toda ruta cuyo texto decodificado (sin distinguir mayúsculas) toque el ámbito
 * del visor o del generador debe ser, decodificada, exactamente una de `RUTAS_VISOR.permitidas` (mayúsculas incluidas,
 * sin `;`, `\\` ni `..`) y con un método permitido. Falla cerrado: ruta ilegible = fuera de la lista.
 */
export function fueraDeListaVisor(p: PedidoGuarda): boolean {
  let u: URL;
  try {
    u = new URL(p.url);
  } catch {
    return true;
  }
  const ruta = decodificarHastaEstable(u.pathname);
  if (ruta === null) return true;
  const minusculas = ruta.toLowerCase();
  if (!RUTAS_VISOR.ambitos.some((a) => minusculas.includes(a))) return false;
  if (!(RUTAS_VISOR.metodos as readonly string[]).includes(p.metodo.toUpperCase())) return true;
  return !(RUTAS_VISOR.permitidas as readonly string[]).includes(ruta);
}

// ── 046 (P-1) · Permisos de una sola lectura ───────────────────────────────────────────────────────────────────
//
// T11 (H1): el permiso es del CONTEXTO y del FRAME que lo pidió, no del navegador. Cadena de dos llaves:
//  1. la barrera del contexto (`route`, que solo ve los pedidos de su contexto) consume el permiso una sola vez si el
//     pedido viene del frame autorizado con URL, método y cuerpo exactos, y lo deja seguir con un boleto aleatorio de un
//     solo uso en la cabecera `CABECERA_BOLETO` (lo pone Node al continuar: ningún script de ninguna página lo ve);
//  2. la barrera del navegador (CDP) solo deja pasar una lectura que trae un boleto vivo cuyo permiso coincide otra vez
//     en URL, método y cuerpo (`request.postData`); consume el boleto y quita la cabecera antes de que salga.
// Un pedido que `route` no ve (SharedWorker, ServiceWorker, otro contexto, cualquier destino sin página) nunca tiene
// boleto, así que ninguna lectura suya sale. Chromium pasa cada pedido de página primero por `route` y luego por CDP; si
// eso cambiara, la lectura propia se aborta (falla cerrado), nunca se abre de más.

/** (046 T13) Descarga de adjuntos: nunca autorizable en 046. */
const PATRON_ARCHIVO = /bajararchivo/i;

/** Cabecera del boleto de paso entre las dos barreras (nunca sale a SUNAT: la barrera del navegador la quita). */
export const CABECERA_BOLETO = "x-contapp-boleto-lectura";

/** Una lectura que el adaptador va a hacer él mismo: URL absoluta, método y cuerpo exactos, desde `frame`. */
export interface LecturaAutorizada {
  url: string;
  metodo: "GET" | "POST";
  /** Cuerpo exacto (POST) o `null` (GET). */
  cuerpo: string | null;
  /** Único frame desde el que vale (el del visor). */
  frame: Frame;
}

interface PermisoLectura {
  url: string;
  metodo: string;
  cuerpo: string | null;
  frame: Frame;
  /** Ya lo consumió la barrera del contexto (o se revocó). */
  usado: boolean;
  /** Boleto emitido al consumirlo (vivo hasta que lo use la barrera del navegador o se revoque). */
  boleto: string | null;
}

/** Permisos vivos de cada contexto (los consume la barrera del contexto). */
const permisosContexto = new WeakMap<BrowserContext, Set<PermisoLectura>>();

const hrefDe = (url: string): string | null => {
  try {
    return new URL(url).href;
  } catch {
    return null;
  }
};

/** Quita el permiso de las dos barreras (su boleto incluido). */
function retirar(permisos: Set<PermisoLectura>, barrera: BarreraNavegador, p: PermisoLectura): void {
  permisos.delete(p);
  if (p.boleto !== null) barrera.boletos.delete(p.boleto);
  p.usado = true;
  p.boleto = null;
}

/**
 * Autoriza UNA vez el pedido exacto `l` desde el frame `l.frame` del contexto `ctx` (P-1): la barrera del contexto lo deja
 * pasar una sola vez (frame, URL, método y cuerpo idénticos) con un boleto, y la del navegador solo con ese boleto (URL,
 * método y cuerpo idénticos otra vez). Nada más cambia: cualquier otra lectura sigue abortada. Devuelve la revocación
 * (idempotente); revocar al terminar es obligatorio (también `revocarLecturas`).
 */
export function autorizarLectura(ctx: BrowserContext, l: LecturaAutorizada): () => void {
  const permisos = permisosContexto.get(ctx);
  const browser = ctx.browser();
  const barrera = browser === null ? undefined : barreras.get(browser);
  const url = hrefDe(l.url);
  if (permisos === undefined || barrera === undefined || url === null) throw new Error("guardas ausentes");
  // 046 T13: la descarga de adjuntos (`bajarArchivo`) no se autoriza nunca en 046 (forma real del pedido desconocida).
  const u = new URL(url);
  const ruta = normalizarRuta(u);
  if (ruta === null || PATRON_ARCHIVO.test(ruta) || PATRON_ARCHIVO.test(`${u.pathname}${u.search}`) || PATRON_ARCHIVO.test(l.cuerpo ?? "")) {
    throw new Error("lectura no autorizable");
  }
  const p: PermisoLectura = { url, metodo: l.metodo, cuerpo: l.cuerpo, frame: l.frame, usado: false, boleto: null };
  permisos.add(p);
  return () => retirar(permisos, barrera, p);
}

/** Revoca TODOS los permisos de lectura vivos del contexto (fin de `obtenerMensaje`, error o cierre). Nunca lanza. */
export function revocarLecturas(ctx: BrowserContext): void {
  const permisos = permisosContexto.get(ctx);
  if (permisos === undefined) return;
  const browser = ctx.browser();
  const barrera = browser === null ? undefined : barreras.get(browser);
  for (const p of [...permisos]) {
    if (barrera !== undefined) retirar(permisos, barrera, p);
    else permisos.delete(p);
  }
}

/** ¿Coincide con el permiso? URL, método y cuerpo exactos (sin cuerpo conocido, solo vale un permiso sin cuerpo). */
function coincide(x: PermisoLectura, p: PedidoGuarda): boolean {
  if (x.metodo !== p.metodo.toUpperCase() || x.url !== hrefDe(p.url)) return false;
  return x.cuerpo === (p.cuerpo ?? null);
}

/** Barrera del contexto: consume el permiso del frame (una sola vez) y emite su boleto; `null` si no hay permiso. */
function consumirPermiso(permisos: Set<PermisoLectura>, barrera: BarreraNavegador, p: PedidoGuarda, frame: Frame | null): string | null {
  if (frame === null) return null;
  for (const x of permisos) {
    if (!x.usado && x.frame === frame && coincide(x, p)) {
      x.usado = true;
      x.boleto = randomBytes(24).toString("base64url");
      barrera.boletos.set(x.boleto, x);
      return x.boleto;
    }
  }
  return null;
}

/** Barrera del navegador: consume el boleto (un solo uso, coincida o no) y exige que su permiso coincida otra vez. */
function consumirBoleto(barrera: BarreraNavegador, boleto: string, p: PedidoGuarda): boolean {
  const x = barrera.boletos.get(boleto);
  if (x === undefined) return false;
  barrera.boletos.delete(boleto);
  x.boleto = null;
  return coincide(x, p);
}

/** Decide si un pedido sale. Falla cerrado: lo que no se puede leer se aborta. */
export function decidirPedido(p: PedidoGuarda, op: OpcionesGuardas): "continuar" | "abortar" {
  return motivoAborto(p, op) === null ? "continuar" : "abortar";
}

// ── Barrera 2: Fetch de CDP en el navegador ──────────────────────────────────────────────────────────────────────

interface BarreraNavegador {
  /** Contextos vivos que permiten 127.0.0.1 (solo pruebas). La barrera lo permite si hay alguno. */
  pruebas: number;
  /** 046 (P-1, T11): boletos vivos que emitió la barrera de cada contexto (un solo uso cada uno). */
  boletos: Map<string, PermisoLectura>;
  /** Oyentes de diagnóstico de los contextos vivos (T11). */
  oyentes: Set<(ev: EventoGuarda) => void>;
}

function avisar(oyentes: Iterable<(ev: EventoGuarda) => void>, ev: EventoGuarda): void {
  for (const o of oyentes) {
    try {
      o(ev);
    } catch {
      // el diagnóstico nunca cambia la decisión
    }
  }
}

const barreras = new WeakMap<Browser, BarreraNavegador>();

type CabeceraCdp = { name: string; value: string };

/** ¿Respuesta de redirección que el navegador va a seguir (3xx con `Location`)? No se renderiza. */
function esRedireccion(codigo: number, cabeceras: readonly CabeceraCdp[]): boolean {
  return codigo >= 300 && codigo < 400 && cabeceras.some((c) => c.name.toLowerCase() === "location");
}

/** Cabeceras que dejan de valer al reentregar el cuerpo ya decodificado (`Fetch.getResponseBody`). */
const CABECERAS_DEL_CUERPO = new Set(["content-encoding", "content-length", "transfer-encoding"]);

/**
 * 046 T13-H2 · Entrega un documento con `CSP_SIN_DESCARGAS`, para que Chromium bloquee en el renderer toda descarga que
 * inicie (un `<a download>` sale por el gestor de descargas, que no pasa por `route` ni por `Fetch`). Debe ser
 * `Fetch.fulfillRequest`: con `Fetch.continueResponse` Chromium ignora la CSP agregada (las cabeceras ya se analizaron en
 * el servicio de red; comprobado en Chromium 1243). Si el cuerpo no se puede leer, lanza (y el documento no carga).
 */
async function entregarSinDescargas(
  cdp: CDPSession,
  requestId: string,
  codigo: number,
  cabeceras: readonly CabeceraCdp[],
): Promise<void> {
  const cuerpo = await cdp.send("Fetch.getResponseBody", { requestId });
  await cdp.send("Fetch.fulfillRequest", {
    requestId,
    responseCode: codigo,
    responseHeaders: [
      ...cabeceras.filter((c) => !CABECERAS_DEL_CUERPO.has(c.name.toLowerCase())),
      { name: "Content-Security-Policy", value: CSP_SIN_DESCARGAS },
    ],
    body: cuerpo.base64Encoded ? cuerpo.body : Buffer.from(cuerpo.body, "utf8").toString("base64"),
  });
}

/**
 * Intercepta en CDP (sesión del navegador) cada pedido de cada destino: páginas, iframes, workers dedicados y
 * compartidos, y cada salto de una redirección (H1, H2, H4). Aplica `decidirPedido` igual que `route`. A los documentos
 * les quita la cabecera `Speculation-Rules` (H5). Lo llama el pool al lanzar; si falla, el navegador no se usa.
 */
export async function instalarBarreraNavegador(browser: Browser): Promise<void> {
  const cdp = await browser.newBrowserCDPSession();
  const barrera: BarreraNavegador = { pruebas: 0, oyentes: new Set(), boletos: new Map() };
  const continuar = (requestId: string, headers?: { name: string; value: string }[]): Promise<unknown> =>
    cdp.send("Fetch.continueRequest", headers === undefined ? { requestId } : { requestId, headers });
  cdp.on("Fetch.requestPaused", (ev) => {
    const etapa = ev.responseStatusCode !== undefined || ev.responseErrorReason !== undefined ? "respuesta" : "pedido";
    void (async () => {
      try {
        if (etapa === "respuesta") {
          const cabeceras = ev.responseHeaders ?? [];
          const sinEspeculacion = cabeceras.filter((c) => c.name.toLowerCase() !== CABECERA_ESPECULACION);
          const codigo = ev.responseStatusCode;
          if (codigo === undefined) {
            await continuar(ev.requestId);
          } else if (esRedireccion(codigo, cabeceras)) {
            // No se renderiza: basta con quitar la cabecera de especulación.
            await cdp.send("Fetch.continueResponse", { requestId: ev.requestId, responseCode: codigo, responseHeaders: sinEspeculacion });
          } else {
            await entregarSinDescargas(cdp, ev.requestId, codigo, sinEspeculacion);
          }
          return;
        }
        const pedido = { url: ev.request.url, metodo: ev.request.method, tipoRecurso: ev.resourceType };
        // 046 (T11, H1): el boleto (si lo hay) siempre se quita: nunca sale del navegador, venga de donde venga.
        const cabeceras = Object.entries(ev.request.headers ?? {});
        const conBoleto = cabeceras.filter(([k]) => k.toLowerCase() === CABECERA_BOLETO);
        const boleto = conBoleto.length === 1 ? String(conBoleto[0]?.[1] ?? "") : null;
        // Cuerpo exacto que ve el navegador; si hay cuerpo pero no se puede leer (partes, archivo, grande), no hay permiso.
        const cuerpo = ev.request.hasPostData === true ? ev.request.postData : null;
        const motivo = motivoAborto(pedido, {
          permitirPruebas: barrera.pruebas > 0,
          ...(boleto === null || cuerpo === undefined
            ? {}
            : { autorizado: (p: PedidoGuarda): boolean => consumirBoleto(barrera, boleto, { ...p, cuerpo }) }),
        });
        if (motivo !== null) {
          if (barrera.oyentes.size > 0) avisar(barrera.oyentes, { tipo: "abortado", barrera: "navegador", ...pedido, motivo });
          await cdp.send("Fetch.failRequest", { requestId: ev.requestId, errorReason: "BlockedByClient" });
        } else if (conBoleto.length > 0) {
          const sinBoleto = cabeceras.filter(([k]) => k.toLowerCase() !== CABECERA_BOLETO);
          await continuar(
            ev.requestId,
            sinBoleto.map(([name, value]) => ({ name, value: String(value) })),
          );
        } else await continuar(ev.requestId);
      } catch {
        // El pedido ya terminó o el navegador se cerró. Si sigue pausado, no sale (falla cerrado: p. ej. un documento
        // cuyo cuerpo no se pudo leer para entregarlo sin permiso de descarga).
        await cdp.send("Fetch.failRequest", { requestId: ev.requestId, errorReason: "BlockedByClient" }).catch(() => undefined);
        if (barrera.oyentes.size > 0) {
          avisar(barrera.oyentes, {
            tipo: "fallo_barrera",
            url: ev.request.url,
            metodo: ev.request.method,
            tipoRecurso: ev.resourceType,
            etapa,
          });
        }
      }
    })();
  });
  await cdp.send("Fetch.enable", {
    patterns: [
      { urlPattern: "*", requestStage: "Request" },
      { urlPattern: "*", resourceType: "Document", requestStage: "Response" },
    ],
  });
  barreras.set(browser, barrera);
}

// ── Barrera 3: speculation rules ────────────────────────────────────────────────────────────────────────────────

/**
 * Corre en cada documento antes que sus scripts (debe ser autocontenida). Ningún interceptor de red ve los prefetch de
 * las speculation rules (T9 ronda 2: tampoco `Network.setBlockedURLs`, `Page.setPrerenderingAllowed`, CSP ni
 * `--disable-features`/`--disable-blink-features` en Chromium 1243), así que se impide que se declaren:
 *  - todo `<script>` cuyo `type` sea `speculationrules` pasa a un tipo inerte, por cualquier vía conocida (propiedad,
 *    atributo, `Attr`, `setAttributeNode`, fragmento o `document.write`, aun en trozos);
 *  - respaldo genérico (R2-1): un `MutationObserver` saca del documento todo `<script>` de especulación que aparezca,
 *    venga de donde venga (otro realm, `cloneNode`, el parser). Blink registra las reglas al insertar el script pero
 *    actualiza los candidatos en una microtarea posterior al aviso del observador, así que al quitarlo antes no sale
 *    ningún prefetch.
 * Las comprobaciones de tipo no usan `instanceof` (falla entre realms): leen los getters nativos capturados al inicio.
 */
function neutralizarEspeculacion(d: { tipo: string; inerte: string }): void {
  try {
    const prohibido = (v: unknown): boolean => String(v).replace(/\s+/g, "").toLowerCase() === d.tipo;
    const esType = (n: unknown): boolean => String(n).toLowerCase().split(":").pop() === "type";
    const getter = (proto: object, prop: string): ((this: unknown) => unknown) | undefined =>
      Object.getOwnPropertyDescriptor(proto, prop)?.get as ((this: unknown) => unknown) | undefined;
    const leer = (g: ((this: unknown) => unknown) | undefined, o: unknown): unknown => {
      try {
        return g === undefined ? undefined : g.call(o);
      } catch {
        return undefined;
      }
    };
    const Ep = Element.prototype;
    const gNombreLocal = getter(Ep, "localName");
    const gNombreAttr = getter(Attr.prototype, "name");
    const gTipoNodo = getter(Node.prototype, "nodeType");
    const gConectado = getter(Node.prototype, "isConnected");
    const setAttr = Ep.setAttribute;
    const getAttr = Ep.getAttribute;
    const quitar = Ep.remove;
    const qsaElemento = Ep.querySelectorAll;
    const qsaDocumento = Document.prototype.querySelectorAll;
    const qsaFragmento = DocumentFragment.prototype.querySelectorAll;
    /** `<script>` de cualquier realm (sin `instanceof`). */
    const esScript = (el: unknown): boolean => leer(gNombreLocal, el) === "script";
    /** Nombre de un `Attr` de cualquier realm, o null si no es un `Attr`. */
    const nombreAttr = (a: unknown): string | null => {
      const n = leer(gNombreAttr, a);
      return typeof n === "string" ? n : null;
    };
    const anular = (s: Element): void => {
      try {
        if (!prohibido(getAttr.call(s, "type") ?? "")) return;
        setAttr.call(s, "type", d.inerte);
        if (leer(gConectado, s) === true) quitar.call(s);
      } catch {
        // sigue con el resto
      }
    };
    const neutralizar = (raiz: unknown): void => {
      const tipo = leer(gTipoNodo, raiz);
      if (esScript(raiz)) anular(raiz as Element);
      const qsa = tipo === 1 ? qsaElemento : tipo === 9 ? qsaDocumento : tipo === 11 ? qsaFragmento : undefined;
      if (qsa === undefined) return;
      try {
        for (const s of Array.from(qsa.call(raiz as Element, "script"))) anular(s);
      } catch {
        // nodo de otro tipo
      }
    };
    const envolverSetter = <T extends object>(proto: T, prop: string, filtro: (el: unknown, v: unknown) => unknown): void => {
      const desc = Object.getOwnPropertyDescriptor(proto, prop);
      const set = desc?.set;
      if (!desc || !set) return;
      Object.defineProperty(proto, prop, {
        ...desc,
        set(this: unknown, v: unknown) {
          set.call(this, filtro(this, v));
        },
      });
    };
    envolverSetter(HTMLScriptElement.prototype, "type", (_el, v) => (prohibido(v) ? d.inerte : v));
    const deAttr = (el: unknown, v: unknown): unknown => {
      const n = nombreAttr(el);
      return n !== null && esType(n) && prohibido(v) ? d.inerte : v;
    };
    envolverSetter(Attr.prototype, "value", deAttr);
    envolverSetter(Node.prototype, "nodeValue", deAttr);
    envolverSetter(Node.prototype, "textContent", deAttr);
    const filtrarValor = (el: unknown, n: unknown, v: unknown): unknown => (esScript(el) && esType(n) && prohibido(v) ? d.inerte : v);
    Ep.setAttribute = function (this: Element, n: string, v: string): void {
      setAttr.call(this, n, filtrarValor(this, n, v) as string);
    };
    const setAttrNS = Ep.setAttributeNS;
    Ep.setAttributeNS = function (this: Element, ns: string | null, n: string, v: string): void {
      setAttrNS.call(this, ns, n, filtrarValor(this, n, v) as string);
    };
    // R2-1: un `Attr` de otro elemento (o clonado) trae su valor sin pasar por ningún setter.
    const gValorAttr = getter(Attr.prototype, "value");
    const sValorAttr = Object.getOwnPropertyDescriptor(Attr.prototype, "value")?.set;
    for (const metodo of ["setAttributeNode", "setAttributeNodeNS"] as const) {
      const original = Ep[metodo];
      Ep[metodo] = function (this: Element, a: Attr): Attr | null {
        const n = nombreAttr(a);
        if (n !== null && esScript(this) && esType(n) && prohibido(leer(gValorAttr, a))) sValorAttr?.call(a, d.inerte);
        return original.call(this, a);
      };
    }
    const soporta = HTMLScriptElement.supports.bind(HTMLScriptElement);
    HTMLScriptElement.supports = (t: string): boolean => !prohibido(t) && soporta(t);
    const fragmento = Range.prototype.createContextualFragment;
    Range.prototype.createContextualFragment = function (this: Range, html: string): DocumentFragment {
      const f = fragmento.call(this, html);
      neutralizar(f);
      return f;
    };
    const declara = (html: string): boolean => {
      const t = document.createElement("textarea");
      t.innerHTML = html;
      return [html, t.value].some((x) => x.toLowerCase().replace(/\s+/g, "").includes(d.tipo));
    };
    // R2-1: `document.write` en trozos. Se mira lo escrito desde el último `open` (con tope), no cada llamada sola.
    const MAX_ESCRITO = 65_536;
    const escritos = new WeakMap<Document, string>();
    const abrir = Document.prototype.open;
    Document.prototype.open = function (this: Document, ...a: unknown[]): Document {
      escritos.delete(this);
      return (abrir as (...x: unknown[]) => Document).apply(this, a);
    } as typeof Document.prototype.open;
    for (const metodo of ["write", "writeln"] as const) {
      const original = Document.prototype[metodo];
      Document.prototype[metodo] = function (this: Document, ...partes: string[]): void {
        const acumulado = `${escritos.get(this) ?? ""}${partes.join("")}`.slice(-MAX_ESCRITO);
        escritos.set(this, acumulado);
        if (declara(acumulado)) return;
        original.apply(this, partes);
      };
    }
    // Respaldo genérico: cualquier `<script>` de especulación que llegue al documento (o se re-tipe) sale de él.
    new MutationObserver((registros) => {
      for (const r of registros) {
        if (r.type === "attributes") neutralizar(r.target);
        for (const n of Array.from(r.addedNodes)) neutralizar(n);
      }
    }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["type"] });
  } catch {
    // Nunca rompe la página: las barreras de red siguen.
  }
}

/**
 * 046 T13-H2 · Respaldo en el documento (la barrera principal es `CSP_SIN_DESCARGAS`, que Chromium aplica en el renderer).
 * Corre en cada documento antes que sus scripts (autocontenida): un oyente de `click` en la fase de captura de `window`,
 * registrado antes que cualquiera de la página (que no tiene cómo quitarlo), cancela (`preventDefault`) la activación de
 * todo `<a>`/`<area>` con atributo `download` del camino del evento (`click()`, `dispatchEvent`, teclado). No se quita el
 * atributo: sin él, el ancla navegaría el frame del visor (lo destruiría). Un script de la página puede esquivar este
 * respaldo (p. ej. desde un documento donde no corrió): por eso no es la barrera principal.
 */
function neutralizarDescargas(): void {
  try {
    const gNombreLocal = Object.getOwnPropertyDescriptor(Element.prototype, "localName")?.get;
    const tieneAttr = Element.prototype.hasAttribute;
    const camino = Event.prototype.composedPath;
    const cancelar = Event.prototype.preventDefault;
    const esDescarga = (n: unknown): boolean => {
      try {
        const nombre = gNombreLocal?.call(n);
        return (nombre === "a" || nombre === "area") && tieneAttr.call(n as Element, "download");
      } catch {
        return false;
      }
    };
    window.addEventListener(
      "click",
      (ev) => {
        try {
          if (camino.call(ev).some(esDescarga)) cancelar.call(ev);
        } catch {
          cancelar.call(ev);
        }
      },
      true,
    );
  } catch {
    // Nunca rompe la página: la CSP sin descargas y las barreras de red siguen.
  }
}

/**
 * 046 T14-6 · Respaldo en el documento: `window.open` no abre nada (devuelve `null`). El flujo nunca usa ventanas nuevas, y
 * un `window.open` en bucle puede tumbar el renderer. No es una barrera (un documento donde no corrió lo esquiva): los
 * popups que aparezcan igual se cierran al nacer (`entrar`) y sus pedidos pasan por las mismas guardas.
 */
function neutralizarVentanas(): void {
  try {
    Object.defineProperty(window, "open", { value: () => null, writable: false, configurable: false });
  } catch {
    // Nunca rompe la página.
  }
}

/** Cuerpo de un pedido como texto, o null (sin cuerpo o ilegible). */
function cuerpoDe(r: Request): string | null {
  try {
    return r.postData();
  } catch {
    return null;
  }
}

/** Frame de un pedido, o null (los de un worker no tienen). */
function frameDe(r: Request): Frame | null {
  try {
    return r.frame();
  } catch {
    return null;
  }
}

/** Instala las guardas en el contexto antes de abrir cualquier página. Exige la barrera del navegador (falla cerrado). */
export async function instalarGuardas(ctx: BrowserContext, op: OpcionesGuardas): Promise<void> {
  const browser = ctx.browser();
  const barrera = browser === null ? undefined : barreras.get(browser);
  if (barrera === undefined) throw new Error("barrera del navegador ausente");
  if (op.permitirPruebas) {
    barrera.pruebas++;
    ctx.once("close", () => {
      barrera.pruebas--;
    });
  }
  const permisos = new Set<PermisoLectura>();
  permisosContexto.set(ctx, permisos);
  ctx.once("close", () => {
    for (const p of [...permisos]) retirar(permisos, barrera, p);
  });
  const alEvento = op.alEvento;
  if (alEvento !== undefined) {
    barrera.oyentes.add(alEvento);
    ctx.once("close", () => {
      barrera.oyentes.delete(alEvento);
    });
  }
  await ctx.addInitScript(neutralizarEspeculacion, { tipo: TIPO_SCRIPT_ESPECULACION, inerte: TIPO_SCRIPT_INERTE });
  await ctx.addInitScript(neutralizarDescargas);
  await ctx.addInitScript(neutralizarVentanas);
  await ctx.route(
    () => true,
    async (route: Route) => {
      const r = route.request();
      const pedido: PedidoGuarda = { url: r.url(), metodo: r.method(), tipoRecurso: r.resourceType(), cuerpo: cuerpoDe(r) };
      // 046 (T11, H1): una lectura autorizada sale de aquí con su boleto para la barrera del navegador.
      let boleto = null as string | null;
      const autorizado = (p: PedidoGuarda): boolean => {
        boleto = consumirPermiso(permisos, barrera, p, frameDe(r));
        return boleto !== null;
      };
      const motivo = motivoAborto(pedido, { ...op, ...(permisos.size === 0 ? {} : { autorizado }) });
      if (motivo !== null) {
        abortadas.add(r);
        if (alEvento !== undefined) {
          const forma = { url: pedido.url, metodo: pedido.metodo, tipoRecurso: pedido.tipoRecurso };
          avisar([alEvento], { tipo: "abortado", barrera: "contexto", ...forma, motivo, frame: frameDe(r) });
        }
        await route.abort("blockedbyclient").catch(() => undefined);
      } else if (boleto !== null) {
        const cabeceras = Object.entries(r.headers()).filter(([k]) => k.toLowerCase() !== CABECERA_BOLETO);
        await route.continue({ headers: { ...Object.fromEntries(cabeceras), [CABECERA_BOLETO]: boleto } }).catch(() => undefined);
      } else {
        await route.continue().catch(() => undefined);
      }
    },
  );
  // WebSockets: ninguno sale (no se conecta al servidor).
  await ctx.routeWebSocket(
    () => true,
    (ws) => {
      void ws.close().catch(() => undefined);
    },
  );
}
