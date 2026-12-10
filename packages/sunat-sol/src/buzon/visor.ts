// 046 · Visor del buzón dentro de una sesión SOL: entra por la opción del menú (texto exacto, `botonExacto`), lee la respuesta
// JSON de `listNotiMenPag` que el propio visor pide (nunca el DOM de la bandeja) y pasa de bandeja o de página con los
// controles confirmados en SOL real (T13): bandejas por id y `name` exactos, «siguiente» por clase exacta (no tiene texto).
// Cada control debe ser único, visible y habilitado. Cada página pasa por `leerListado` (falla cerrado). Las únicas lecturas
// propias son las de P-1 (`leerAutorizado`), con un permiso de una sola vez en las guardas para la URL exacta.
// T13: el visor solo se pulsa en la opción del menú, las pestañas de bandeja y la flecha «siguiente»; NUNCA en una fila
// (en SOL una fila abre ESE mensaje). Lo que se ve en la ventana como «abrir mensaje por mensaje» es el propio visor, que
// tras cada listado intenta abrir el primero de la página: la guarda aborta ese detalle y su contenido (nada llega a SUNAT).
import { ErrorSunat } from "@contapp/sunat";
import { errors, type CDPSession, type Frame, type FrameLocator, type Locator, type Page, type Request, type Response } from "playwright";
import type { EventoDiagnosticoSol } from "../diagnostico.js";
import { ErrorPortalSol, ErrorTransitorioSol } from "../errores.js";
import { autorizarLectura, normalizarRuta, revocarLecturas } from "../guardas.js";
import { inventarioSeguro } from "../inventario.js";
import { botonExacto } from "../pantallas.js";
import { BANDEJA_INICIAL, BUZON, JSON_VISOR, MENU, MS_SONDEO, PARAMETROS_VISOR, RUTAS_VISOR } from "../selectores.js";
import { leerListado, type PaginaVisor, type TipoMsj } from "./json.js";

/** Plazo de la llamada en curso (`msTotalCaptura`). */
export interface Plazo {
  fin: number;
}

export interface EstadoVisor {
  tipoMsj: TipoMsj;
  pagina: PaginaVisor;
}

/** Resultado de una lectura propia autorizada (P-1). */
export type Leido =
  | { excedido: true }
  | { excedido: false; texto: string }
  | { excedido: false; bytes: Uint8Array };

const dormir = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const rutaDe = (url: string): string | null => {
  try {
    return new URL(url).pathname;
  } catch {
    return null;
  }
};

const esListado = (url: string): boolean => rutaDe(url) === RUTAS_VISOR.listado;

/** (T13) ¿Es (o nombra) una descarga de adjunto (`bajarArchivo`)? En 046 nunca se autoriza. Ruta ilegible = sí. */
function esDescargaArchivo(u: URL): boolean {
  const ruta = normalizarRuta(u);
  return ruta === null || /bajararchivo/i.test(ruta) || /bajararchivo/i.test(`${u.pathname}${u.search}`);
}

/** Parámetros `tipoMsj` y `page` de la URL de un listado. */
function parametrosListado(url: string): { tipo: string | null; pagina: string | null } {
  try {
    const q = new URL(url).searchParams;
    return { tipo: q.get(PARAMETROS_VISOR.tipo), pagina: q.get(PARAMETROS_VISOR.pagina) };
  } catch {
    return { tipo: null, pagina: null };
  }
}

/**
 * (T13) ¿La respuesta (por los parámetros de su URL) puede ser la de la acción esperada? Solo la descarta lo que la
 * CONTRADICE: un `tipoMsj` de bandeja conocida (1 o 2) distinto, o un `page` entero positivo distinto. Un parámetro
 * ausente, vacío u otro valor no cuenta (SOL real: sin confirmar qué manda). Es la primera que llega tras la acción.
 */
function noContradice(q: { tipo: string | null; pagina: string | null }, esperado: { tipoMsj: TipoMsj; pagina: number }): boolean {
  if ((q.tipo === "1" || q.tipo === "2") && q.tipo !== String(esperado.tipoMsj)) return false;
  if (q.pagina !== null && /^[1-9][0-9]{0,5}$/.test(q.pagina) && q.pagina !== String(esperado.pagina)) return false;
  return true;
}

/** Codificación del cuerpo según `content-type` (SUNAT suele servir ISO-8859-1). */
function codificacion(tipo: string | undefined): BufferEncoding {
  const cs = /charset\s*=\s*"?([^;"\s]+)/i.exec(tipo ?? "")?.[1]?.toLowerCase();
  return cs === "iso-8859-1" || cs === "latin1" || cs === "windows-1252" ? "latin1" : "utf8";
}

interface ArgsPedido {
  url: string;
  metodo: string;
  cuerpo: string | null;
  max: number;
  binario: boolean;
}

type RespuestaPedido = { error: true } | { error: false; estado: number; excedido: boolean; texto?: string; b64?: string };

/**
 * Corre en el MUNDO AISLADO del frame del visor (T13-H1, ver `pedirAislado`): un `fetch` con tope de bytes. Autocontenida
 * (solo globales del mundo aislado, que la página no ve ni puede reemplazar). Nunca lanza.
 */
async function pedirEnFrame(a: ArgsPedido): Promise<RespuestaPedido> {
  try {
    const init: RequestInit = { method: a.metodo, credentials: "same-origin", cache: "no-store", redirect: "error" };
    if (a.cuerpo !== null) {
      init.body = a.cuerpo;
      init.headers = { "content-type": "application/x-www-form-urlencoded" };
    }
    const r = await fetch(a.url, init);
    const largo = Number(r.headers.get("content-length") ?? "NaN");
    if (Number.isFinite(largo) && largo > a.max) {
      await r.body?.cancel().catch(() => undefined);
      return { error: false, estado: r.status, excedido: true };
    }
    const trozos: Uint8Array[] = [];
    let total = 0;
    const lector = r.body?.getReader();
    if (lector !== undefined) {
      for (;;) {
        const { done, value } = await lector.read();
        if (done) break;
        total += value.byteLength;
        if (total > a.max) {
          await lector.cancel().catch(() => undefined);
          return { error: false, estado: r.status, excedido: true };
        }
        trozos.push(value);
      }
    }
    const todo = new Uint8Array(total);
    let o = 0;
    for (const t of trozos) {
      todo.set(t, o);
      o += t.byteLength;
    }
    if (!a.binario) {
      const cs = /charset\s*=\s*"?([^;"\s]+)/i.exec(r.headers.get("content-type") ?? "")?.[1] ?? "utf-8";
      let dec: TextDecoder;
      try {
        dec = new TextDecoder(cs);
      } catch {
        dec = new TextDecoder("utf-8");
      }
      return { error: false, estado: r.status, excedido: false, texto: dec.decode(todo) };
    }
    let s = "";
    for (let i = 0; i < todo.length; i += 0x8000) s += String.fromCharCode(...todo.subarray(i, i + 0x8000));
    return { error: false, estado: r.status, excedido: false, b64: btoa(s) };
  } catch {
    return { error: true };
  }
}

/** Nombre del mundo aislado de las lecturas propias (P-1, T13-H1). */
const MUNDO_LECTURA = "contapp-lectura";

/** Fuente de `pedirEnFrame` para CDP (con `__name` neutro por si el transpilador lo inyecta). */
const FUENTE_PEDIR = `function (a) { var __name = function (f) { return f; }; return (${pedirEnFrame.toString()})(a); }`;

/** URL de un frame de CDP tal como la da Playwright (con fragmento). */
const urlCdp = (f: { url: string; urlFragment?: string }): string => `${f.url}${f.urlFragment ?? ""}`;

interface ArbolCdp {
  frame: { id: string; url: string; urlFragment?: string; name?: string };
  childFrames?: ArbolCdp[];
}

/**
 * (T13-H1) Hace la lectura autorizada en un mundo aislado del frame del visor (CDP `Page.createIsolatedWorld`): mismas
 * cookies, origen y frame (el pedido pasa por `route` con ese frame y luego por la barrera del navegador, con el permiso y
 * el boleto de siempre), pero con su propio `fetch`, `Response`, `TextDecoder`…: la página no puede reemplazarlos para
 * ocultar `updateLeido: true`, falsear el contenido ni cambiar `redirect`. El frame de CDP se identifica por URL y nombre y
 * debe ser único; si no lo es (o se elige otro), falla cerrado: la barrera del contexto exige el frame exacto del permiso.
 */
async function pedirAislado(page: Page, frame: Frame, a: ArgsPedido): Promise<RespuestaPedido> {
  const ctx = page.context();
  // Un iframe de otro proceso (OOPIF) tiene su propia sesión de CDP; uno del mismo proceso va en la de la página.
  const cdp: CDPSession = await ctx.newCDPSession(frame).catch(() => ctx.newCDPSession(page));
  try {
    const { frameTree } = (await cdp.send("Page.getFrameTree")) as { frameTree: ArbolCdp };
    const ids: string[] = [];
    const recorrer = (n: ArbolCdp): void => {
      if (urlCdp(n.frame) === frame.url() && (n.frame.name ?? "") === frame.name()) ids.push(n.frame.id);
      for (const h of n.childFrames ?? []) recorrer(h);
    };
    recorrer(frameTree);
    const frameId = ids.length === 1 ? ids[0] : undefined;
    if (frameId === undefined) throw new ErrorPortalSol("pantalla_desconocida");
    const { executionContextId } = await cdp.send("Page.createIsolatedWorld", { frameId, worldName: MUNDO_LECTURA, grantUniveralAccess: false });
    const r = await cdp.send("Runtime.callFunctionOn", {
      functionDeclaration: FUENTE_PEDIR,
      executionContextId,
      arguments: [{ value: a }],
      awaitPromise: true,
      returnByValue: true,
    });
    if (r.exceptionDetails !== undefined) return { error: true };
    return r.result.value as RespuestaPedido;
  } finally {
    await cdp.detach().catch(() => undefined);
  }
}

export class Visor {
  estado: EstadoVisor | null = null;
  private readonly respuestas: Response[] = [];
  private pedidosListado = 0;
  private readonly enCurso = new Set<Request>();
  private readonly marco: FrameLocator;

  constructor(
    private readonly page: Page,
    private readonly msPorPaso: number,
    private plazo: Plazo,
    /** Cada página validada (para recordar el leído de cada mensaje en la sesión, P-1). */
    private readonly alListar: (p: PaginaVisor) => void,
  ) {
    this.marco = page.frameLocator(BUZON.iframe);
    page.on("request", (r) => {
      this.enCurso.add(r);
      if (esListado(r.url())) this.pedidosListado++;
    });
    page.on("requestfinished", (r) => this.enCurso.delete(r));
    page.on("requestfailed", (r) => this.enCurso.delete(r));
    page.on("response", (r) => {
      if (esListado(r.url())) this.respuestas.push(r);
    });
  }

  /** Cada llamada del portal trae su propio plazo. */
  fijarPlazo(p: Plazo): void {
    this.plazo = p;
  }

  private restante(): number {
    return this.plazo.fin - Date.now();
  }

  /** Tope del próximo paso; si el presupuesto venció, `timeout`. */
  private paso(): number {
    const r = this.restante();
    if (r <= 0) throw new ErrorTransitorioSol("timeout");
    return Math.min(this.msPorPaso, r);
  }

  private vivo(): void {
    if (this.page.isClosed() || this.page.context().browser()?.isConnected() === false) throw new ErrorTransitorioSol("navegador");
  }

  /** Error de Playwright → error con `detalle` literal; nunca conserva el original. */
  private traducir(e: unknown): ErrorSunat {
    if (e instanceof ErrorSunat) return e;
    if (this.page.isClosed() || this.page.context().browser()?.isConnected() === false) return new ErrorTransitorioSol("navegador");
    if (e instanceof errors.TimeoutError && this.restante() <= 0) return new ErrorTransitorioSol("timeout");
    return new ErrorPortalSol("selector");
  }

  /** `p` con el tope del paso; si vence, `timeout`. */
  private async conTope<T>(p: Promise<T>, ms: number): Promise<T> {
    p.catch(() => undefined);
    let reloj: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        p,
        new Promise<never>((_r, rechazar) => {
          reloj = setTimeout(() => rechazar(new ErrorTransitorioSol("timeout")), ms);
        }),
      ]);
    } finally {
      clearTimeout(reloj);
    }
  }

  /** Pulsa un control y espera la respuesta del listado esperado; la valida y la deja como estado actual. */
  private async accion(control: Locator, esperado: { tipoMsj: TipoMsj; pagina: number }): Promise<PaginaVisor> {
    this.vivo();
    const n0 = this.respuestas.length;
    const q0 = this.pedidosListado;
    // Cualquier fallo a mitad deja el visor en un estado desconocido: el portal cierra la sesión.
    this.estado = null;
    try {
      await control.click({ timeout: this.paso() });
    } catch (e) {
      throw this.traducir(e);
    }
    const resp = await this.esperarRespuesta(n0, q0, esperado);
    const pagina = await this.leerRespuesta(resp, esperado);
    this.estado = { tipoMsj: esperado.tipoMsj, pagina };
    this.alListar(pagina);
    return pagina;
  }

  private async esperarRespuesta(n0: number, q0: number, esperado: { tipoMsj: TipoMsj; pagina: number }): Promise<Response> {
    const fin = Date.now() + this.paso();
    let i = n0;
    for (;;) {
      this.vivo();
      for (; i < this.respuestas.length; i++) {
        const r = this.respuestas[i]!;
        if (noContradice(parametrosListado(r.url()), esperado)) return r;
      }
      if (Date.now() >= fin) break;
      await dormir(Math.min(MS_SONDEO, Math.max(0, fin - Date.now())));
    }
    // El visor pidió el listado y no llegó: SUNAT lento (se reintenta). No lo pidió: no es el visor conocido.
    if (this.pedidosListado > q0 || this.restante() <= 0) throw new ErrorTransitorioSol("timeout");
    throw new ErrorPortalSol("pantalla_desconocida");
  }

  private async leerRespuesta(r: Response, esperado: { tipoMsj: TipoMsj; pagina: number }): Promise<PaginaVisor> {
    const estado = r.status();
    if (estado >= 500) throw new ErrorTransitorioSol("red");
    if (estado !== 200) throw new ErrorPortalSol("formato");
    const cabeceras = r.headers();
    const largo = Number(cabeceras["content-length"] ?? "NaN");
    if (Number.isFinite(largo) && largo > JSON_VISOR.maxBytes) throw new ErrorPortalSol("formato");
    let cuerpo: Buffer;
    try {
      cuerpo = await this.conTope(r.body(), this.paso());
    } catch (e) {
      if (e instanceof ErrorSunat) throw e;
      throw this.traducir(e);
    }
    if (cuerpo.length > JSON_VISOR.maxBytes) throw new ErrorPortalSol("formato");
    return leerListado(cuerpo.toString(codificacion(cabeceras["content-type"])), esperado);
  }

  /**
   * Entra al visor por la opción del menú (nunca «Ir al Buzón Electrónico»). Sin la opción → `perfil_insuficiente` (P-6),
   * sin pulsar nada. Las intermedias que aparezcan encima las resuelve el manejador de la sesión (O-5).
   */
  async abrir(): Promise<PaginaVisor> {
    this.vivo();
    const ms = this.paso();
    const contar = async (l: Locator): Promise<number> => {
      try {
        return await this.conTope(l.count(), ms);
      } catch (e) {
        throw this.traducir(e);
      }
    };
    const opciones = this.page.locator(MENU.opciones);
    if ((await contar(opciones)) !== 1) throw new ErrorPortalSol("pantalla_desconocida");
    // La opción está en la cabecera, fuera del menú izquierdo (T13): se busca en la página, por id y texto visible exacto.
    const opcion = botonExacto(this.page, BUZON.opcionMenu, BUZON.controlesOpcion);
    const n = await contar(opcion);
    if (n === 0) throw new ErrorPortalSol("perfil_insuficiente");
    if (n > 1) throw new ErrorPortalSol("pantalla_desconocida");
    // Al abrirse, el visor carga solo la bandeja de notificaciones (`tipoMsj=2`, página 1; confirmado T13).
    return this.accion(opcion, { tipoMsj: BANDEJA_INICIAL, pagina: 1 });
  }

  /**
   * (T13) El control `l` del frame del visor, si es EXACTAMENTE uno, visible y habilitado, con el atributo `name` exacto
   * (`nombre`) o el conjunto exacto de clases (`clases`). Espera a que aparezca con el tope del paso. Ninguno o más de uno,
   * u otro `name`/clases → `pantalla_desconocida` (no es el visor conocido); sin aparecer a tiempo → `selector`/`timeout`.
   */
  private async controlUnico(l: Locator, exigir: { nombre?: string; clases?: readonly string[] }): Promise<Locator> {
    this.vivo();
    try {
      await l.first().waitFor({ state: "attached", timeout: this.paso() });
      const n = await this.conTope(l.count(), this.paso());
      if (n !== 1) throw new ErrorPortalSol("pantalla_desconocida");
      if (exigir.nombre !== undefined && (await l.getAttribute("name", { timeout: this.paso() })) !== exigir.nombre) {
        throw new ErrorPortalSol("pantalla_desconocida");
      }
      if (exigir.clases !== undefined) {
        const clases = ((await l.getAttribute("class", { timeout: this.paso() })) ?? "").split(/\s+/).filter((c) => c !== "");
        const esperadas = new Set(exigir.clases);
        if (clases.length !== esperadas.size || new Set(clases).size !== clases.length || !clases.every((c) => esperadas.has(c))) {
          throw new ErrorPortalSol("pantalla_desconocida");
        }
      }
      if (!(await l.isVisible()) || !(await l.isEnabled({ timeout: this.paso() }))) throw new ErrorPortalSol("selector");
    } catch (e) {
      throw this.traducir(e);
    }
    return l;
  }

  /** Enlace de la bandeja `tipoMsj` (id y `name` exactos). */
  private bandeja(tipoMsj: TipoMsj): Promise<Locator> {
    const b = BUZON.bandejas[tipoMsj];
    return this.controlUnico(this.marco.locator(b.control), { nombre: b.nombre });
  }

  /** Botón «página siguiente» (sin texto: clase exacta). */
  private siguiente(): Promise<Locator> {
    return this.controlUnico(this.marco.locator(BUZON.siguiente.control), { clases: BUZON.siguiente.clases });
  }

  /**
   * Lleva el visor a `pagina` de la bandeja `tipoMsj` con sus controles. `null` si la bandeja no llega a esa página. Con
   * `fresca` (T11, H3), todas las páginas del camino se piden de nuevo (empieza por la pestaña) aunque el visor ya esté ahí.
   */
  async irA(tipoMsj: TipoMsj, pagina: number, fresca = false): Promise<PaginaVisor | null> {
    const recien = this.estado === null;
    if (recien) await this.abrir();
    let e = this.estado as EstadoVisor;
    if (e.tipoMsj !== tipoMsj || e.pagina.pagina > pagina || (fresca && !(recien && tipoMsj === BANDEJA_INICIAL))) {
      await this.accion(await this.bandeja(tipoMsj), { tipoMsj, pagina: 1 });
      e = this.estado as EstadoVisor;
    }
    while (e.pagina.pagina < pagina) {
      // Fin de bandeja: `page >= total` o página sin filas (`leerListado`); nunca se pulsa «siguiente» en la última.
      if (e.pagina.ultima) return null;
      await this.accion(await this.siguiente(), { tipoMsj, pagina: e.pagina.pagina + 1 });
      e = this.estado as EstadoVisor;
    }
    return e.pagina;
  }

  /** Espera (con tope) a que no quede ningún pedido en curso en la página: así el detalle automático ya se abortó. */
  async esperarQuietud(): Promise<void> {
    const fin = Date.now() + Math.min(this.msPorPaso, Math.max(0, this.restante()));
    let quietos = 0;
    while (Date.now() < fin && quietos < 3) {
      quietos = this.enCurso.size === 0 ? quietos + 1 : 0;
      await dormir(MS_SONDEO);
    }
  }

  private async frameVisor(): Promise<Frame> {
    this.vivo();
    let f: Frame | null = null;
    try {
      f = (await (await this.page.$(BUZON.iframe))?.contentFrame()) ?? null;
    } catch {
      f = null;
    }
    if (f === null) throw new ErrorPortalSol("pantalla_desconocida");
    return f;
  }

  /**
   * (T13, solo diagnóstico) Inventario seguro de los clicables del frame del visor (`inventario.ts`): rótulos conocidos
   * (también los de paginación) o solo largos. Para ver, al fallar, qué controles tiene el visor real. Nunca lanza.
   */
  async inventario(): Promise<Omit<EventoDiagnosticoSol, "fase" | "ms">[]> {
    try {
      return await inventarioSeguro(this.page, "visor", { soloIframe: BUZON.idIframe });
    } catch {
      return [];
    }
  }

  /** (P-1, T11) Revoca todo permiso de lectura vivo del contexto (fin de `obtenerMensaje`, con o sin error). Nunca lanza. */
  revocarLecturas(): void {
    try {
      revocarLecturas(this.page.context());
    } catch {
      // contexto ya cerrado: sus permisos se fueron con él
    }
  }

  /** (P-1, T13) Origen del frame del visor (para validar la `url` del detalle). */
  async origenVisor(): Promise<string> {
    const frame = await this.frameVisor();
    try {
      return new URL(frame.url()).origin;
    } catch {
      throw new ErrorPortalSol("pantalla_desconocida");
    }
  }

  /**
   * (P-1) Lectura propia desde el frame del visor (mismas cookies y origen; en un mundo aislado, T13-H1), con permiso de UNA sola vez para la URL,
   * método y cuerpo exactos; el permiso se revoca al terminar, pase lo que pase. Con `absoluta` (T13: la `url` del detalle,
   * ya clasificada `usable`), esa URL exacta, que debe ser del mismo origen que el visor. `bajarArchivo` nunca se autoriza en
   * 046 (T13: la forma real de ese pedido no se conoce): `no_disponible` sin pedir nada.
   */
  async leerAutorizado(l: {
    ruta: string;
    absoluta?: string;
    consulta?: Record<string, string>;
    cuerpo?: Record<string, string>;
    max: number;
    binario: boolean;
  }): Promise<Leido> {
    const frame = await this.frameVisor();
    let origen: string;
    try {
      origen = new URL(frame.url()).origin;
    } catch {
      throw new ErrorPortalSol("pantalla_desconocida");
    }
    let u: URL;
    try {
      u = new URL(l.absoluta ?? l.ruta, origen);
    } catch {
      throw new ErrorPortalSol("formato");
    }
    if (u.origin !== origen) throw new ErrorPortalSol("formato");
    for (const [k, v] of Object.entries(l.consulta ?? {})) u.searchParams.append(k, v);
    if (esDescargaArchivo(u)) throw new ErrorPortalSol("no_disponible");
    const cuerpo = l.cuerpo === undefined ? null : new URLSearchParams(l.cuerpo).toString();
    const metodo = cuerpo === null ? "GET" : "POST";
    const ms = this.paso();
    const revocar = autorizarLectura(this.page.context(), { url: u.href, metodo, cuerpo, frame });
    let r: RespuestaPedido;
    try {
      // T13-H1: nunca con el `fetch` de la página (`frame.evaluate` corre en su mundo): en un mundo aislado.
      r = await this.conTope(pedirAislado(this.page, frame, { url: u.href, metodo, cuerpo, max: l.max, binario: l.binario }), ms);
    } catch (e) {
      throw this.traducir(e);
    } finally {
      revocar();
    }
    if (r.error) throw new ErrorTransitorioSol("red");
    if (r.estado >= 500) throw new ErrorTransitorioSol("red");
    if (r.estado !== 200) throw new ErrorPortalSol("formato");
    if (r.excedido) return { excedido: true };
    if (l.binario) return { excedido: false, bytes: new Uint8Array(Buffer.from(r.b64 ?? "", "base64")) };
    return { excedido: false, texto: r.texto ?? "" };
  }
}
