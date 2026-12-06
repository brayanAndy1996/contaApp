// 045 · Pool de navegador (P-6, CA-8): un `Browser` perezoso por proceso, contextos con tope (cola FIFO), contexto cerrado
// siempre, reciclado tras `reciclarCada` trabajos y relanzamiento si el navegador murió.
import { chromium, type Browser, type BrowserContext, type BrowserContextOptions } from "playwright";
import { ErrorConfiguracionSol, ErrorTransitorioSol } from "./errores.js";
import { instalarBarreraNavegador } from "./guardas.js";

export interface OpcionesPool {
  /** Contextos simultáneos como máximo (= concurrencia de la cola `sol`). */
  maxContextos: number;
  /** Trabajos por navegador antes de reciclarlo. */
  reciclarCada: number;
  /** Lanza el navegador (por omisión `chromium.launch()`). */
  lanzar?: () => Promise<Browser>;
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

/** Falla si `DEBUG` activa los registros de Playwright (pueden incluir selectores y valores tecleados). */
export function exigirSinDebugPlaywright(): void {
  const debug = process.env.DEBUG ?? "";
  const pwdebug = process.env.PWDEBUG ?? "";
  if (debugEnciendePlaywright(debug) || pwdebug !== "") throw new ErrorConfiguracionSol("debug_playwright");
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
    this.lanzar = op.lanzar ?? (() => chromium.launch());
  }

  /** Ejecuta `fn` con un contexto nuevo y lo cierra siempre (también si `fn` lanza). Propaga lo que lance `fn`. */
  async conContexto<T>(fn: (ctx: BrowserContext) => Promise<T>): Promise<T> {
    await this.adquirirCupo();
    try {
      const nav = await this.asignar();
      try {
        let ctx: BrowserContext;
        try {
          ctx = await nav.browser.newContext(OPCIONES_CONTEXTO);
        } catch {
          throw new ErrorTransitorioSol("navegador");
        }
        try {
          return await fn(ctx);
        } finally {
          await ctx.close().catch(() => undefined);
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
      const nav = await pendiente.catch(() => null);
      if (nav) this.todos.add(nav);
    }
    const navs = [...this.todos];
    this.todos.clear();
    await Promise.all(navs.map((n) => n.browser.close().catch(() => undefined)));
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
    const browser = await this.lanzar();
    try {
      await instalarBarreraNavegador(browser);
    } catch {
      // Sin la segunda barrera el navegador no se usa (falla cerrado).
      await browser.close().catch(() => undefined);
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

  /** Lo marca como retirado y lo cierra cuando no le quedan trabajos. */
  private async retirar(nav: Navegador): Promise<void> {
    nav.retirado = true;
    if (nav.activos === 0) await this.cerrarNavegador(nav);
  }

  private async cerrarNavegador(nav: Navegador): Promise<void> {
    this.todos.delete(nav);
    await nav.browser.close().catch(() => undefined);
  }
}
