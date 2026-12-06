// 045 · Sesión SOL: login → pantallas intermedias → menú, como máquina de estados que falla cerrado; `cerrar()` hace
// «Salir» y cierra el contexto. Sin reintentos: el POST de login sale una sola vez (los reintentos son de 008).
import { ErrorCredencial, ErrorSunat, type CredencialSol } from "@contapp/sunat";
import { errors, type BrowserContext, type Page, type Request } from "playwright";
import { ErrorConfiguracionSol, ErrorPortalSol, ErrorTransitorioSol } from "./errores.js";
import { fueAbortadaPorGuarda, instalarGuardas, urlPermitida } from "./guardas.js";
import type { PoolNavegador } from "./navegador.js";
import { detectarPantalla, esIntermedia, resolverIntermedia, type NombrePantalla } from "./pantallas.js";
import { HOST_PRUEBAS, LOGIN, MENU, MS_SONDEO, PROTOCOLOS_PRUEBAS, URL_INICIO_SUNAT } from "./selectores.js";

export interface OpcionesSol {
  /** Tope de cada paso (navegación, transición de pantalla o clic). */
  msPorPaso: number;
  /** Presupuesto total de login hasta el menú. */
  msTotal: number;
  /** Solo pruebas: entrada en 127.0.0.1. Por omisión, la de SUNAT. */
  urlInicio?: string;
}

export interface SesionSol {
  /** Pantallas por las que pasó, sin repetir seguidas (solo nombres: nunca contenido). */
  pantallasVistas: readonly NombrePantalla[];
  page: Page;
  /** «Salir» (si se puede) y cierre del contexto. Idempotente; no lanza. */
  cerrar(): Promise<void>;
}

/**
 * Valida `urlInicio`: la entrada real de SUNAT, o una URL de `127.0.0.1` (pruebas). Devuelve la URL y si la guarda debe
 * permitir 127.0.0.1. Nunca repite el valor en el error.
 */
export function resolverUrlInicio(urlInicio: string | undefined): { url: string; permitirPruebas: boolean } {
  if (urlInicio === undefined || urlInicio === URL_INICIO_SUNAT) return { url: URL_INICIO_SUNAT, permitirPruebas: false };
  let u: URL;
  try {
    u = new URL(urlInicio);
  } catch {
    throw new ErrorConfiguracionSol("url_inicio");
  }
  if (u.hostname !== HOST_PRUEBAS || u.username !== "" || u.password !== "" || !PROTOCOLOS_PRUEBAS.includes(u.protocol)) {
    throw new ErrorConfiguracionSol("url_inicio");
  }
  if (!urlPermitida(u.href, true)) throw new ErrorConfiguracionSol("url_inicio");
  return { url: u.href, permitirPruebas: true };
}

export function validarOpciones(op: OpcionesSol): { url: string; permitirPruebas: boolean } {
  const positivo = (n: number): boolean => Number.isFinite(n) && n > 0;
  if (!positivo(op.msPorPaso) || !positivo(op.msTotal)) throw new ErrorConfiguracionSol("opciones");
  return resolverUrlInicio(op.urlInicio);
}

export async function abrirSesionSol(pool: PoolNavegador, cred: CredencialSol, op: OpcionesSol): Promise<SesionSol> {
  const { url, permitirPruebas } = validarOpciones(op);
  return new Promise<SesionSol>((resolver, rechazar) => {
    let entregada = false;
    let soltar: () => void = () => undefined;
    const suelta = new Promise<void>((r) => (soltar = r));
    const trabajo: Promise<void> = pool.conContexto(async (ctx) => {
      const { page, pantallasVistas } = await entrar(ctx, cred, op, url, permitirPruebas);
      let cerrando: Promise<void> | null = null;
      const sesion: SesionSol = {
        pantallasVistas,
        page,
        cerrar: () =>
          (cerrando ??= (async () => {
            try {
              await salir(page, op.msPorPaso);
            } catch {
              // «Salir» es de buena educación: el contexto se cierra igual.
            } finally {
              soltar();
              await trabajo.catch(() => undefined);
            }
          })()),
      };
      entregada = true;
      resolver(sesion);
      await suelta;
    });
    trabajo.catch((e: unknown) => {
      if (!entregada) rechazar(e instanceof ErrorSunat ? e : new ErrorTransitorioSol("navegador"));
    });
  });
}

// ── Recorrido ───────────────────────────────────────────────────────────────────────────────────────────────────

interface Observador {
  /** Estado HTTP del último documento principal. */
  estado: number | null;
  /** Navegación principal en curso. */
  pendiente: Request | null;
  /** La última navegación principal falló por red (no por la guarda ni por otra navegación). */
  falloRed: boolean;
  /** Pedidos en curso de la página y sus frames, con el documento principal en que nacieron. */
  enCurso: Map<Request, number>;
  /** Documento principal actual (sube con cada navegación principal). */
  documento: number;
}

/**
 * Pedidos que aún cuentan: los nacidos en el documento principal actual. Un pedido `keepalive` de un documento que ya se
 * fue nunca avisa que terminó; se descarta.
 */
function pedidosVivos(o: Observador): number {
  for (const [r, doc] of o.enCurso) if (doc !== o.documento) o.enCurso.delete(r);
  return o.enCurso.size;
}

function observar(page: Page): Observador {
  const o: Observador = { estado: null, pendiente: null, falloRed: false, enCurso: new Map(), documento: 0 };
  const principal = (r: Request): boolean => {
    try {
      return r.isNavigationRequest() && r.frame() === page.mainFrame();
    } catch {
      return false;
    }
  };
  page.on("request", (r) => {
    o.enCurso.set(r, o.documento);
    if (!principal(r)) return;
    o.pendiente = r;
    o.falloRed = false;
  });
  page.on("requestfinished", (r) => {
    o.enCurso.delete(r);
    if (o.pendiente === r) o.pendiente = null;
  });
  page.on("requestfailed", (r) => {
    o.enCurso.delete(r);
    if (o.pendiente === r) o.pendiente = null;
    if (!principal(r) || fueAbortadaPorGuarda(r)) return;
    const texto = r.failure()?.errorText ?? "";
    if (/net::ERR_/.test(texto) && !/ERR_ABORTED|ERR_BLOCKED_BY_CLIENT/.test(texto)) o.falloRed = true;
  });
  page.on("framenavigated", (f) => {
    if (f === page.mainFrame()) o.documento++;
  });
  page.on("response", (resp) => {
    if (principal(resp.request())) o.estado = resp.status();
  });
  return o;
}

/** Tope de la espera a que terminen los pedidos disparados por un clic. */
const MS_RED_QUIETA = 2000;

const dormir = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Error de Playwright → error con `detalle` literal. Nunca conserva el original (su `message` puede traer valores). */
function traducir(e: unknown, page: Page, tipo: "navegacion" | "accion", presupuestoAgotado: boolean): ErrorSunat {
  if (e instanceof ErrorSunat) return e;
  if (page.isClosed() || page.context().browser()?.isConnected() === false) return new ErrorTransitorioSol("navegador");
  const texto = e instanceof Error ? e.message : "";
  if (/net::ERR_BLOCKED_BY_CLIENT/.test(texto)) return new ErrorPortalSol("pantalla_desconocida");
  if (/net::ERR_/.test(texto)) return new ErrorTransitorioSol("red");
  if (/Target .*closed|has been closed|disconnected/i.test(texto)) return new ErrorTransitorioSol("navegador");
  if (e instanceof errors.TimeoutError) {
    return tipo === "navegacion" || presupuestoAgotado ? new ErrorTransitorioSol("timeout") : new ErrorPortalSol("selector");
  }
  return tipo === "navegacion" ? new ErrorTransitorioSol("red") : new ErrorPortalSol("selector");
}

async function entrar(
  ctx: BrowserContext,
  cred: CredencialSol,
  op: OpcionesSol,
  url: string,
  permitirPruebas: boolean,
): Promise<{ page: Page; pantallasVistas: NombrePantalla[] }> {
  const limite = Date.now() + op.msTotal;
  const restante = (): number => limite - Date.now();
  /** Tope del próximo paso; si el presupuesto ya venció, `timeout`. */
  const paso = (): { ms: number; porPresupuesto: boolean } => {
    const r = restante();
    if (r <= 0) throw new ErrorTransitorioSol("timeout");
    return { ms: Math.min(op.msPorPaso, r), porPresupuesto: r < op.msPorPaso };
  };

  try {
    await instalarGuardas(ctx, { permitirPruebas });
  } catch {
    throw new ErrorTransitorioSol("navegador");
  }
  let page: Page;
  try {
    page = await ctx.newPage();
  } catch {
    throw new ErrorTransitorioSol("navegador");
  }
  const obs = observar(page);

  const intentar = async <T>(tipo: "navegacion" | "accion", fn: (ms: number) => Promise<T>): Promise<T> => {
    const p = paso();
    try {
      return await fn(p.ms);
    } catch (e) {
      throw traducir(e, page, tipo, p.porPresupuesto || restante() <= 0);
    }
  };

  /** Espera una pantalla reconocida distinta de `excluir` (la que se acaba de resolver). Falla cerrado. */
  const esperarPantalla = async (excluir: NombrePantalla | null): Promise<NombrePantalla> => {
    const p = paso();
    const fin = Date.now() + p.ms;
    let ultima: NombrePantalla | null = null;
    for (;;) {
      if (page.isClosed() || ctx.browser()?.isConnected() === false) throw new ErrorTransitorioSol("navegador");
      const actual = await detectarPantalla(page);
      if (actual !== null && actual !== excluir) return actual;
      ultima = actual;
      if (actual === null && obs.pendiente === null) {
        if (obs.falloRed) throw new ErrorTransitorioSol("red");
        if (obs.estado !== null && obs.estado >= 500) throw new ErrorTransitorioSol("red");
      }
      if (Date.now() >= fin) break;
      await dormir(Math.min(MS_SONDEO, Math.max(0, fin - Date.now())));
    }
    if (p.porPresupuesto || restante() <= 0) throw new ErrorTransitorioSol("timeout");
    if (excluir !== null && ultima === excluir) {
      throw new ErrorTransitorioSol(excluir === "retorno_oauth" ? "retorno_oauth" : "timeout");
    }
    if (obs.pendiente !== null) throw new ErrorTransitorioSol("timeout");
    throw new ErrorPortalSol("pantalla_desconocida");
  };

  /**
   * Tras pulsar un botón, deja que terminen los pedidos que disparó (p. ej. el que registra «Ver más tarde») antes de
   * mirar la pantalla siguiente o entregar la sesión. Con tope: nunca falla por esto.
   */
  const esperarRedQuieta = async (): Promise<void> => {
    const fin = Date.now() + Math.min(MS_RED_QUIETA, Math.max(0, restante()));
    let quietos = 0;
    while (Date.now() < fin && quietos < 3) {
      quietos = pedidosVivos(obs) === 0 ? quietos + 1 : 0;
      await dormir(MS_SONDEO);
    }
  };

  await intentar("navegacion", (ms) => page.goto(url, { waitUntil: "domcontentloaded", timeout: ms }));

  const vistas: NombrePantalla[] = [];
  let loginEnviado = false;
  let excluir: NombrePantalla | null = null;
  for (;;) {
    const pantalla = await esperarPantalla(excluir);
    if (vistas[vistas.length - 1] !== pantalla) vistas.push(pantalla);
    switch (pantalla) {
      case "menu":
        await esperarRedQuieta();
        return { page, pantallasVistas: vistas };
      case "captcha":
        throw new ErrorPortalSol("captcha");
      case "mfa_codigo":
        throw new ErrorPortalSol("mfa_obligatorio");
      case "error_login":
        if (loginEnviado) throw new ErrorCredencial();
        throw new ErrorPortalSol("pantalla_desconocida");
      case "login":
        if (loginEnviado) throw new ErrorTransitorioSol("timeout"); // no se repite el POST
        await intentar("accion", async (ms) => {
          await page.locator(LOGIN.ruc).fill(cred.ruc, { timeout: ms });
          await page.locator(LOGIN.usuario).fill(cred.usuarioSol, { timeout: ms });
          await page.locator(LOGIN.clave).fill(cred.claveSol, { timeout: ms });
        });
        loginEnviado = true; // desde aquí, nunca otro clic en «Aceptar»
        await intentar("accion", (ms) => page.locator(LOGIN.aceptar).click({ timeout: ms }));
        break;
      case "retorno_oauth":
        // Pantalla de paso: se espera a que avance sola.
        break;
      case "desconocida":
        throw new ErrorPortalSol("pantalla_desconocida");
      default:
        if (!esIntermedia(pantalla)) throw new ErrorPortalSol("pantalla_desconocida");
        await intentar("accion", (ms) => resolverIntermedia(page, pantalla, ms));
        await esperarRedQuieta();
    }
    excluir = pantalla;
  }
}

// ── Salir ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** «Salir» del menú: un clic en el enlace y espera a que el pedido de salida tenga respuesta (o falle). */
async function salir(page: Page, ms: number): Promise<void> {
  if (page.isClosed()) return;
  const enlace = page.getByRole("link", { name: MENU.salir, exact: true });
  if ((await enlace.count()) !== 1) return;
  const principal = (r: Request): boolean => {
    try {
      return r.isNavigationRequest() && r.frame() === page.mainFrame();
    } catch {
      return false;
    }
  };
  const pedido = page.waitForRequest(principal, { timeout: ms });
  pedido.catch(() => undefined);
  await enlace.click({ timeout: ms });
  const req = await pedido;
  let reloj: NodeJS.Timeout | undefined;
  await Promise.race([
    req.response().catch(() => null),
    new Promise<void>((r) => (reloj = setTimeout(r, ms))),
  ]).finally(() => clearTimeout(reloj));
}
