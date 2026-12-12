// 045 · Pool de navegador (P-6, CA-8): un `Browser` perezoso por proceso, contextos con tope (cola FIFO), contexto cerrado
// siempre, reciclado tras `reciclarCada` trabajos y relanzamiento si el navegador murió.
import { chromium, type Browser, type BrowserContext, type BrowserContextOptions, type Page } from "playwright";
import { ErrorConfiguracionSol, ErrorTransitorioSol } from "./errores.js";
import { instalarBarreraNavegador } from "./guardas.js";

export interface OpcionesPool {
  /** Contextos simultáneos como máximo (= concurrencia de la cola `sol`). */
  maxContextos: number;
  /** Trabajos por navegador antes de reciclarlo. */
  reciclarCada: number;
  /** Lanza el navegador (por omisión `chromium.launch()`, con o sin ventana según `conVentana`). */
  lanzar?: () => Promise<Browser>;
  /**
   * P-7: abre el navegador con ventana (en el servidor, con pantalla virtual Xvfb). SOL real corta la conexión al modo
   * headless. Por omisión `false` (pruebas contra el SOL falso). Se ignora si se pasa `lanzar`.
   */
  conVentana?: boolean;
  /**
   * Navegador instalado a usar en vez del Chromium de Playwright (`msedge` o `chrome`), p. ej. en una PC donde no se puede
   * descargar Chromium. Se ignora si se pasa `lanzar`. Las guardas y la barrera CDP son las mismas (ambos son Chromium).
   */
  canal?: "msedge" | "chrome";
}

/** Sin capturas, trazas ni videos; sin service workers ni descargas. */
export const OPCIONES_CONTEXTO: BrowserContextOptions = {
  acceptDownloads: false,
  serviceWorkers: "block",
  locale: "es-PE",
};

/** Prefijo de los namespaces de `debug` que usa Playwright (`pw:api`, `pw:protocol`…). */
const PREFIJO_DEBUG_PLAYWRIGHT = "pw:";

/**
 * ¿Algún patrón de `DEBUG` puede encender un namespace `pw:*`? Sigue la semántica de la librería `debug` (lista separada
 * por comas o espacios, `*` = cualquier cosa) pero conservadora (H6): las exclusiones `-…` no cuentan (ante duda, se
 * rechaza) y no distingue mayúsculas. Un patrón enciende `pw:*` si su parte literal antes del primer `*` es compatible
 * con el prefijo `pw:` (`*`, `p*`, `pw*`, `pw:*`, `*,-pw:browser`…) o, sin comodín, si empieza por `pw:`.
 */
export function debugEnciendePlaywright(debug: string): boolean {
  return debug
    .split(/[\s,]+/)
    .map((p) => p.trim().toLowerCase())
    .filter((p) => p !== "" && !p.startsWith("-"))
    .some((p) => {
      const comodin = p.indexOf("*");
      if (comodin === -1) return p.startsWith(PREFIJO_DEBUG_PLAYWRIGHT);
      const literal = p.slice(0, comodin);
      return PREFIJO_DEBUG_PLAYWRIGHT.startsWith(literal) || literal.startsWith(PREFIJO_DEBUG_PLAYWRIGHT);
    });
}

/** Variables que Playwright lee como `PWDEBUG` (su `getFromENV` también mira las que exportan npm/pnpm). */
const VARIABLES_PWDEBUG = ["PWDEBUG", "npm_config_pwdebug", "npm_package_config_pwdebug"] as const;

/** Falla si `DEBUG` activa los registros de Playwright o algún `PWDEBUG` su modo depuración (pueden exponer valores). */
export function exigirSinDebugPlaywright(): void {
  const debug = process.env.DEBUG ?? "";
  const pwdebug = VARIABLES_PWDEBUG.some((v) => (process.env[v] ?? "") !== "");
  if (debugEnciendePlaywright(debug) || pwdebug) throw new ErrorConfiguracionSol("debug_playwright");
}

/** Tope de cada operación de CDP del pool y de la sesión (barrera, contexto, cierres) (R2-2, R2-3). */
export const MS_OPERACION_NAVEGADOR = 5000;
/** Tope del lanzamiento del navegador. */
export const MS_LANZAR_NAVEGADOR = 30_000;

/** PID del proceso principal de cada navegador lanzado por el pool (`Browser` de Playwright 1.63 no expone `process()`). */
const pids = new WeakMap<Browser, number>();

/** Anota el PID del proceso principal (CDP `SystemInfo.getProcessInfo`, mientras responde). Sin PID, solo se desconecta. */
async function anotarPid(browser: Browser): Promise<void> {
  const cdp = await browser.newBrowserCDPSession();
  try {
    const { processInfo } = await cdp.send("SystemInfo.getProcessInfo");
    const principal = processInfo.find((p) => p.type === "browser");
    if (principal !== undefined && Number.isInteger(principal.id) && principal.id > 0) pids.set(browser, principal.id);
  } finally {
    await cdp.detach().catch(() => undefined);
  }
}

/**
 * Mata el navegador sin esperar a CDP: `SIGKILL` al proceso principal si se conoce su PID y sigue conectado (funciona
 * aunque esté congelado; conectado = el proceso existe, así no se mata un PID reutilizado) y suelta la conexión. Las
 * llamadas de CDP pendientes se rechazan al caer la conexión. Nunca lanza.
 */
export function matarNavegador(browser: Browser | null): void {
  if (browser === null) return;
  const pid = pids.get(browser);
  if (pid !== undefined && browser.isConnected()) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // ya no existe
    }
  }
  void browser.close().catch(() => undefined);
}

export interface Tope {
  /** Navegador que se mata si vence el tope y cuya desconexión adelanta el rechazo (salvo `vigilarDesconexion: false`). */
  browser: Browser | null;
  /** Por omisión `MS_OPERACION_NAVEGADOR`. */
  ms?: number;
  /** Por omisión `ErrorTransitorioSol("navegador")`. */
  error?: () => Error;
  /** `false` para operaciones que desconectan a propósito (`browser.close()`). */
  vigilarDesconexion?: boolean;
}

/**
 * `p` con tope (R2-2, R2-3): si vence, mata el navegador y rechaza con el error del tope; si el navegador se desconecta
 * antes, rechaza en ese momento (una llamada de CDP en curso puede no resolverse nunca). Lo que `p` resuelva o rechace
 * después se descarta.
 */
export function conTopeNavegador<T>(p: Promise<T>, t: Tope): Promise<T> {
  const { browser } = t;
  const error = t.error ?? (() => new ErrorTransitorioSol("navegador"));
  const vigilar = browser !== null && t.vigilarDesconexion !== false;
  p.catch(() => undefined);
  return new Promise<T>((resolver, rechazar) => {
    let reloj: NodeJS.Timeout | undefined;
    const terminar = (fn: () => void): void => {
      if (reloj === undefined) return;
      clearTimeout(reloj);
      reloj = undefined;
      if (vigilar) browser?.off("disconnected", alDesconectar);
      fn();
    };
    const alDesconectar = (): void => terminar(() => rechazar(error()));
    reloj = setTimeout(() => {
      terminar(() => {
        const e = error();
        matarNavegador(browser);
        rechazar(e);
      });
    }, t.ms ?? MS_OPERACION_NAVEGADOR);
    if (vigilar && browser !== null) {
      if (!browser.isConnected()) return alDesconectar();
      browser.on("disconnected", alDesconectar);
    }
    p.then(
      (v) => terminar(() => resolver(v)),
      (e: unknown) => terminar(() => rechazar(e)),
    );
  });
}

/** Páginas cuyo renderer cayó (`crash`, T14-6). Una página caída no se cierra sola: `isClosed()` sigue en `false`. */
const caidas = new WeakSet<Page>();

/** ¿Cayó el renderer de `page`? */
export function paginaCaida(page: Page): boolean {
  return caidas.has(page);
}

/** La página ya no sirve: cerrada, con el renderer caído o con el navegador desconectado (T14-6). */
export function paginaMuerta(page: Page): boolean {
  return page.isClosed() || caidas.has(page) || page.context().browser()?.isConnected() === false;
}

/** ¿El error de Playwright dice que el destino cayó o se cerró? Solo se mira el texto; nunca se conserva. */
export function esErrorDeDestino(e: unknown): boolean {
  try {
    return e instanceof Error && /Target crashed|Target .*closed|has been closed|disconnected/i.test(e.message);
  } catch {
    return false;
  }
}

/**
 * (T14-6) Llama a `alMorir` (una vez) si el renderer de `page` cae, la página o su contexto se cierran o el navegador se
 * desconecta; si ya está muerta, en la próxima vuelta. Devuelve la función que deja de vigilar (quita el oyente del
 * navegador, que es compartido). Nunca lanza.
 */
export function vigilarMuerte(page: Page, alMorir: () => void): () => void {
  let activo = true;
  const ctx = page.context();
  const browser = ctx.browser();
  const morir = (): void => {
    if (!activo) return;
    soltar();
    alMorir();
  };
  const alCaer = (): void => {
    caidas.add(page);
    morir();
  };
  const soltar = (): void => {
    activo = false;
    page.off("crash", alCaer);
    page.off("close", morir);
    ctx.off("close", morir);
    browser?.off("disconnected", morir);
  };
  page.on("crash", alCaer);
  page.on("close", morir);
  ctx.on("close", morir);
  browser?.on("disconnected", morir);
  if (paginaMuerta(page)) queueMicrotask(morir);
  return soltar;
}

/** Navegadores retirados (muertos o reciclados) que un mismo trabajo tolera antes de rendirse (H10). */
const MAX_RELANZAMIENTOS = 2;

interface Navegador {
  browser: Browser;
  asignados: number;
  activos: number;
  retirado: boolean;
}

interface Espera {
  entrar: () => void;
  rechazar: (e: unknown) => void;
}

export class PoolNavegador {
  private readonly maxContextos: number;
  private readonly reciclarCada: number;
  private readonly lanzar: () => Promise<Browser>;
  private actual: Promise<Navegador> | null = null;
  /** El navegador ya lanzado de `actual` (null mientras se lanza). */
  private navActual: Navegador | null = null;
  private readonly todos = new Set<Navegador>();
  private enUso = 0;
  private readonly cola: Espera[] = [];
  private cerrado = false;

  constructor(op: OpcionesPool) {
    exigirSinDebugPlaywright();
    if (!Number.isInteger(op.maxContextos) || op.maxContextos < 1) throw new ErrorConfiguracionSol("opciones");
    if (!Number.isInteger(op.reciclarCada) || op.reciclarCada < 1) throw new ErrorConfiguracionSol("opciones");
    this.maxContextos = op.maxContextos;
    this.reciclarCada = op.reciclarCada;
    const headless = op.conVentana !== true;
    const canal = op.canal;
    this.lanzar = op.lanzar ?? (() => chromium.launch({ headless, ...(canal === undefined ? {} : { channel: canal }) }));
  }

  /** Ejecuta `fn` con un contexto nuevo y lo cierra siempre (también si `fn` lanza). Propaga lo que lance `fn`. */
  async conContexto<T>(fn: (ctx: BrowserContext) => Promise<T>): Promise<T> {
    await this.adquirirCupo();
    try {
      const nav = await this.asignar();
      try {
        let ctx: BrowserContext;
        try {
          ctx = await conTopeNavegador(nav.browser.newContext(OPCIONES_CONTEXTO), { browser: nav.browser });
        } catch {
          throw new ErrorTransitorioSol("navegador");
        }
        // T14-6: si un renderer de este contexto cae, el navegador queda bajo sospecha: se retira (se cierra al quedar sin
        // trabajos) y el siguiente trabajo usa otro.
        ctx.on("page", (p) => {
          p.once("crash", () => {
            caidas.add(p);
            this.marcarInestable(nav);
          });
        });
        try {
          return await fn(ctx);
        } finally {
          // Un contexto que no cierra a tiempo (navegador congelado) mata el navegador, que se retira al soltarlo.
          await conTopeNavegador(ctx.close(), { browser: nav.browser }).catch(() => undefined);
        }
      } finally {
        await this.soltar(nav);
      }
    } finally {
      this.liberarCupo();
    }
  }

  /** Cierra los navegadores (aun con trabajos en curso) y rechaza los que esperan cupo. Idempotente. */
  async cerrar(): Promise<void> {
    this.cerrado = true;
    for (const e of this.cola.splice(0)) e.rechazar(new ErrorTransitorioSol("navegador"));
    const pendiente = this.actual;
    this.actual = null;
    this.navActual = null;
    if (pendiente) {
      // `lanzarNavegador` ya tiene topes; este es solo un respaldo para que `cerrar()` termine siempre.
      const nav = await conTopeNavegador(pendiente, { browser: null, ms: MS_LANZAR_NAVEGADOR + 2 * MS_OPERACION_NAVEGADOR }).catch(() => null);
      if (nav) this.todos.add(nav);
    }
    const navs = [...this.todos];
    this.todos.clear();
    await Promise.all(navs.map((n) => this.cerrarBrowser(n.browser)));
  }

  private adquirirCupo(): Promise<void> {
    if (this.cerrado) return Promise.reject(new ErrorTransitorioSol("navegador"));
    if (this.enUso < this.maxContextos) {
      this.enUso++;
      return Promise.resolve();
    }
    return new Promise<void>((entrar, rechazar) => this.cola.push({ entrar, rechazar }));
  }

  /** Pasa el cupo al primero de la cola (FIFO) o lo devuelve. */
  private liberarCupo(): void {
    const siguiente = this.cola.shift();
    if (siguiente) siguiente.entrar();
    else this.enUso--;
  }

  private async asignar(): Promise<Navegador> {
    let retirados = 0;
    for (;;) {
      if (this.cerrado) throw new ErrorTransitorioSol("navegador");
      const p = this.actual ?? (this.actual = this.lanzarNavegador());
      let nav: Navegador;
      try {
        nav = await p;
      } catch {
        if (this.actual === p) this.actual = null;
        throw new ErrorTransitorioSol("navegador");
      }
      if (this.actual !== p) continue; // otro lo reemplazó mientras se esperaba
      if (this.cerrado) throw new ErrorTransitorioSol("navegador");
      if (nav.browser.isConnected() && nav.asignados < this.reciclarCada) {
        this.navActual = nav;
        nav.asignados++;
        nav.activos++;
        return nav;
      }
      this.actual = null;
      this.navActual = null;
      await this.retirar(nav);
      // Un Chromium que muere al arrancar no puede relanzarse sin fin (H10): el trabajo falla y lo reintenta 008.
      if (++retirados >= MAX_RELANZAMIENTOS) throw new ErrorTransitorioSol("navegador");
    }
  }

  private async lanzarNavegador(): Promise<Navegador> {
    const lanzado = this.lanzar();
    let browser: Browser;
    try {
      browser = await conTopeNavegador(lanzado, { browser: null, ms: MS_LANZAR_NAVEGADOR });
    } catch {
      // Si llega tarde, se mata: nadie lo va a usar.
      lanzado.then(matarNavegador, () => undefined);
      throw new ErrorTransitorioSol("navegador");
    }
    try {
      // Con tope y atento a la desconexión: `Fetch.enable` no se resuelve si el navegador muere en ese momento (R2-2).
      await conTopeNavegador(instalarBarreraNavegador(browser), { browser });
      await conTopeNavegador(anotarPid(browser), { browser });
    } catch {
      // Sin la segunda barrera el navegador no se usa (falla cerrado).
      await this.cerrarBrowser(browser);
      throw new ErrorTransitorioSol("navegador");
    }
    const nav: Navegador = { browser, asignados: 0, activos: 0, retirado: false };
    this.todos.add(nav);
    return nav;
  }

  private async soltar(nav: Navegador): Promise<void> {
    nav.activos--;
    if (!nav.retirado && (nav.asignados >= this.reciclarCada || !nav.browser.isConnected())) {
      if (this.navActual === nav) {
        this.actual = null;
        this.navActual = null;
      }
      nav.retirado = true;
    }
    if (nav.retirado && nav.activos === 0) await this.cerrarNavegador(nav);
  }

  /** (T14-6) Deja de asignarlo; se cierra en `soltar` cuando no le quedan trabajos. */
  private marcarInestable(nav: Navegador): void {
    if (this.navActual === nav) {
      this.actual = null;
      this.navActual = null;
    }
    nav.retirado = true;
  }

  /** Lo marca como retirado y lo cierra cuando no le quedan trabajos. */
  private async retirar(nav: Navegador): Promise<void> {
    nav.retirado = true;
    if (nav.activos === 0) await this.cerrarNavegador(nav);
  }

  private async cerrarNavegador(nav: Navegador): Promise<void> {
    this.todos.delete(nav);
    await this.cerrarBrowser(nav.browser);
  }

  /** `browser.close()` con tope: si no cierra a tiempo, se mata el proceso. Nunca lanza. */
  private async cerrarBrowser(browser: Browser): Promise<void> {
    if (!browser.isConnected()) {
      matarNavegador(browser);
      return;
    }
    await conTopeNavegador(browser.close(), { browser, vigilarDesconexion: false }).catch(() => undefined);
  }
}
