// 045 · Sesión SOL: login → pantallas intermedias → menú, como máquina de estados que falla cerrado; `cerrar()` hace
// «Salir» y cierra el contexto. Sin reintentos: el POST de login sale una sola vez (los reintentos son de 008).
import { ErrorCredencial, ErrorSunat, type CredencialSol } from "@contapp/sunat";
import { errors, type BrowserContext, type Frame, type Page, type Request } from "playwright";
import { ErrorConfiguracionSol, ErrorPortalSol, ErrorTransitorioSol } from "./errores.js";
import {
  codigoRed,
  crearDiagnostico,
  describirUrl,
  metodoSeguro,
  nombreClase,
  pistaDe,
  recursoSeguro,
  type CausaInventario,
  type Diagnostico,
  type EventoDiagnosticoSol,
  type RamaTraduccion,
} from "./diagnostico.js";
import { inventarioSeguro } from "./inventario.js";
import { fueAbortadaPorGuarda, instalarGuardas, urlPermitida, type EventoGuarda } from "./guardas.js";
import { conTopeNavegador, MS_OPERACION_NAVEGADOR, paginaMuerta, type PoolNavegador } from "./navegador.js";
import { botonExacto, detectarPantalla, esIntermedia, resolverIntermedia, type NombrePantalla } from "./pantallas.js";
import {
  DATOS_CONTACTO,
  HOST_PRUEBAS,
  LOGIN,
  MAX_INTERMEDIAS_POR_SESION,
  MENU,
  MS_MENU_ESTABLE,
  MS_SONDEO,
  PROTOCOLOS_PRUEBAS,
  URL_INICIO_SUNAT,
} from "./selectores.js";

export interface OpcionesSol {
  /** Tope de cada paso (navegación, transición de pantalla o clic). */
  msPorPaso: number;
  /** Presupuesto total de login hasta el menú. */
  msTotal: number;
  /** Solo pruebas: entrada en 127.0.0.1. Por omisión, la de SUNAT. */
  urlInicio?: string;
  /**
   * Diagnóstico seguro (T11, prueba de contrato): navegaciones y respuestas del frame principal, fallos de pedidos de
   * cualquier frame, abortos de las guardas y la rama del error entregado. Solo formas (ver `EventoDiagnosticoSol`).
   * Un oyente que lanza se ignora.
   */
  diagnostico?: (ev: EventoDiagnosticoSol) => void;
}

export interface SesionSol {
  /** Pantallas por las que pasó, sin repetir seguidas (solo nombres: nunca contenido). */
  pantallasVistas: readonly NombrePantalla[];
  page: Page;
  /** «Salir» (si se puede) y cierre del contexto. Idempotente; no lanza. */
  cerrar(): Promise<void>;
  /**
   * Tras `cerrar()`: `confirmada` si después de «Salir» se vio el formulario de login; `sin_confirmar` si se pulsó pero no
   * se vio; `sin_boton` si no había «Salir» que pulsar; `null` antes de cerrar (T11).
   */
  readonly salida: EstadoSalida | null;
}

export type EstadoSalida = "confirmada" | "sin_confirmar" | "sin_boton";

/** Estado de la salida por página (lo escribe `salir`). */
const salidas = new WeakMap<Page, EstadoSalida>();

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

/** Para `PlaywrightSolAuth`: cierra la sesión y dice si «Salir» quedó tapado por una intermedia (null = no). */
const cierresComprobados = new WeakMap<SesionSol, () => Promise<NombrePantalla | null>>();

/**
 * Cierra la sesión como `cerrar()`, pero si «Salir» no se pudo pulsar porque una intermedia quedó encima, no lo oculta
 * (H9): `ErrorPortalSol("pantalla_desconocida")`. Cualquier otra falla de «Salir» se sigue tragando.
 */
export async function cerrarComprobandoSalida(sesion: SesionSol): Promise<void> {
  const cerrar = cierresComprobados.get(sesion);
  if (cerrar === undefined) return sesion.cerrar();
  if ((await cerrar()) !== null) throw new ErrorPortalSol("pantalla_desconocida");
}

export async function abrirSesionSol(pool: PoolNavegador, cred: CredencialSol, op: OpcionesSol): Promise<SesionSol> {
  const { url, permitirPruebas } = validarOpciones(op);
  const diag = crearDiagnostico(op.diagnostico);
  return new Promise<SesionSol>((resolver, rechazar) => {
    let entregada = false;
    let soltar: () => void = () => undefined;
    const suelta = new Promise<void>((r) => (soltar = r));
    const trabajo: Promise<void> = pool.conContexto(async (ctx) => {
      // Vigía (R2-3): los pasos de `entrar` tienen tope, pero una llamada de CDP a un navegador congelado (crear la
      // página, instalar guardas, mirar la pantalla) no; si `entrar` pasa de `msTotal` + margen, se mata el navegador.
      const { page, pantallasVistas } = await conTopeNavegador(entrar(ctx, cred, op, url, permitirPruebas, diag), {
        browser: ctx.browser(),
        ms: op.msTotal + MS_OPERACION_NAVEGADOR,
        error: () => new ErrorTransitorioSol("timeout"),
        vigilarDesconexion: false,
      });
      let cerrando: Promise<NombrePantalla | null> | null = null;
      const cerrarInterno = (): Promise<NombrePantalla | null> =>
        (cerrando ??= (async () => {
          let tapada: NombrePantalla | null = null;
          diag.fase = "salir";
          try {
            // Con tope (R2-3): «Salir» tiene topes por paso, pero contar el enlace o mirar la pantalla no.
            tapada = await conTopeNavegador(
              (async () => ((await salir(page, op.msPorPaso).catch(() => false)) ? null : intermediaVisible(page)))(),
              { browser: ctx.browser(), ms: 2 * op.msPorPaso + MS_OPERACION_NAVEGADOR, vigilarDesconexion: false },
            ).catch(() => null);
          } finally {
            // «Salir» es de buena educación: el contexto se cierra igual.
            soltar();
            await trabajo.catch(() => undefined);
          }
          return tapada;
        })());
      const sesion: SesionSol = {
        pantallasVistas,
        page,
        cerrar: () => cerrarInterno().then(() => undefined),
        get salida() {
          return cerrando === null ? null : (salidas.get(page) ?? "sin_boton");
        },
      };
      cierresComprobados.set(sesion, cerrarInterno);
      entregada = true;
      resolver(sesion);
      await suelta;
    });
    trabajo.catch((e: unknown) => {
      if (entregada) return;
      if (!(e instanceof ErrorSunat)) diag.emitir({ tipo: "error_traducido", rama: "no_clasificado", claseError: nombreClase(e) });
      rechazar(e instanceof ErrorSunat ? e : new ErrorTransitorioSol("navegador"));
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
  /** Token `net::ERR_*` de esa falla (solo diagnóstico). */
  codigoFallo: string | undefined;
  /** Pedidos en curso de la página y sus frames, con el documento principal en que nacieron. */
  enCurso: Map<Request, number>;
  /** Documento principal actual (sube con cada navegación principal). */
  documento: number;
  /**
   * Navegaciones que empezaron, por frame: dice si un clic ya disparó la siguiente pantalla (H7). Solo cuentan las del
   * frame principal y las del frame del botón (R2-5): un iframe ajeno que se recarga no convierte un botón tapado en
   * transitorio.
   */
  navegaciones: Map<Frame, number>;
}

/**
 * Pedidos que aún cuentan: los nacidos en el documento principal actual. Un pedido `keepalive` de un documento que ya se
 * fue nunca avisa que terminó; se descarta.
 */
function pedidosVivos(o: Observador): number {
  for (const [r, doc] of o.enCurso) if (doc !== o.documento) o.enCurso.delete(r);
  return o.enCurso.size;
}

/** Ruta segura de un pedido para el diagnóstico (sin valores). */
function formaPedido(r: Request): Pick<EventoDiagnosticoSol, "host" | "ruta" | "parametros" | "metodo" | "recurso"> {
  return { ...describirUrl(r.url()), metodo: metodoSeguro(r.method()), recurso: recursoSeguro(r.resourceType()) };
}

function observar(page: Page, diag: Diagnostico): Observador {
  const o: Observador = {
    estado: null,
    pendiente: null,
    falloRed: false,
    codigoFallo: undefined,
    enCurso: new Map(),
    documento: 0,
    navegaciones: new Map(),
  };
  const principal = (r: Request): boolean => {
    try {
      return r.isNavigationRequest() && r.frame() === page.mainFrame();
    } catch {
      return false;
    }
  };
  const delPrincipal = (r: Request): boolean => {
    try {
      return r.frame() === page.mainFrame();
    } catch {
      return false;
    }
  };
  page.on("request", (r) => {
    o.enCurso.set(r, o.documento);
    try {
      if (r.isNavigationRequest()) {
        const f = r.frame();
        o.navegaciones.set(f, (o.navegaciones.get(f) ?? 0) + 1);
      }
    } catch {
      // sin frame: no cuenta
    }
    if (!principal(r)) return;
    o.pendiente = r;
    o.falloRed = false;
    o.codigoFallo = undefined;
    if (diag.activo) diag.emitir({ tipo: "navegacion", frame: "principal", ...formaPedido(r) });
  });
  page.on("requestfinished", (r) => {
    o.enCurso.delete(r);
    if (o.pendiente === r) o.pendiente = null;
  });
  page.on("requestfailed", (r) => {
    o.enCurso.delete(r);
    if (o.pendiente === r) o.pendiente = null;
    const guarda = fueAbortadaPorGuarda(r);
    const texto = r.failure()?.errorText ?? "";
    // Los abortos de la `route` ya se avisaron como `abortado_guarda`.
    if (diag.activo && !guarda) {
      diag.emitir({
        tipo: "fallo_pedido",
        frame: delPrincipal(r) ? "principal" : "otro",
        ...formaPedido(r),
        codigoRed: codigoRed(texto) ?? "-",
      });
    }
    if (!principal(r) || guarda) return;
    if (/net::ERR_/.test(texto) && !/ERR_ABORTED|ERR_BLOCKED_BY_CLIENT/.test(texto)) {
      o.falloRed = true;
      o.codigoFallo = codigoRed(texto);
    }
  });
  page.on("framenavigated", (f) => {
    if (f === page.mainFrame()) o.documento++;
  });
  page.on("response", (resp) => {
    const r = resp.request();
    if (!principal(r)) return;
    o.estado = resp.status();
    if (diag.activo) diag.emitir({ tipo: "respuesta", frame: "principal", ...formaPedido(r), estado: resp.status() });
  });
  return o;
}

/** Aviso de las guardas → evento seguro (`frame` solo si la guarda del contexto lo conoce). */
function eventoDeGuarda(ev: EventoGuarda, page: Page | null): Omit<EventoDiagnosticoSol, "fase" | "ms"> {
  const forma = { ...describirUrl(ev.url), metodo: metodoSeguro(ev.metodo), recurso: recursoSeguro(ev.tipoRecurso) };
  if (ev.tipo === "fallo_barrera") return { tipo: "fallo_barrera", barrera: "navegador", ...forma, etapa: ev.etapa };
  const frame =
    ev.frame === undefined || page === null ? {} : { frame: ev.frame === page.mainFrame() ? ("principal" as const) : ("otro" as const) };
  return { tipo: "abortado_guarda", barrera: ev.barrera, ...frame, ...forma, motivo: ev.motivo };
}

const dormir = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Error de Playwright → error con `detalle` literal. Nunca conserva el original (su `message` puede traer valores). */
function traducir(e: unknown, page: Page, tipo: "navegacion" | "accion", presupuestoAgotado: boolean, diag: Diagnostico): ErrorSunat {
  const texto = e instanceof Error ? e.message : "";
  const avisar = (rama: RamaTraduccion, error: ErrorSunat): ErrorSunat => {
    if (diag.activo) {
      const red = codigoRed(texto);
      diag.emitir({
        tipo: "error_traducido",
        claseError: nombreClase(e),
        rama,
        ...(red === undefined ? {} : { codigoRed: red }),
        ...(rama === "generico" ? { pista: pistaDe(texto) } : {}),
      });
    }
    return error;
  };
  if (e instanceof ErrorSunat) return avisar("error_sunat", e);
  if (paginaMuerta(page)) {
    return avisar("navegador_cerrado", new ErrorTransitorioSol("navegador"));
  }
  if (/net::ERR_BLOCKED_BY_CLIENT/.test(texto)) return avisar("bloqueado_por_cliente", new ErrorPortalSol("pantalla_desconocida"));
  if (/net::ERR_/.test(texto)) return avisar("net_err", new ErrorTransitorioSol("red"));
  if (/Target crashed|Target .*closed|has been closed|disconnected/i.test(texto)) return avisar("destino_cerrado", new ErrorTransitorioSol("navegador"));
  if (e instanceof errors.TimeoutError) {
    return avisar(
      "timeout",
      tipo === "navegacion" || presupuestoAgotado ? new ErrorTransitorioSol("timeout") : new ErrorPortalSol("selector"),
    );
  }
  return avisar("generico", tipo === "navegacion" ? new ErrorTransitorioSol("red") : new ErrorPortalSol("selector"));
}

async function entrar(
  ctx: BrowserContext,
  cred: CredencialSol,
  op: OpcionesSol,
  url: string,
  permitirPruebas: boolean,
  diag: Diagnostico,
): Promise<{ page: Page; pantallasVistas: NombrePantalla[] }> {
  const limite = Date.now() + op.msTotal;
  const restante = (): number => limite - Date.now();
  /** Tope del próximo paso; si el presupuesto ya venció, `timeout`. */
  const paso = (): { ms: number; porPresupuesto: boolean } => {
    const r = restante();
    if (r <= 0) throw new ErrorTransitorioSol("timeout");
    return { ms: Math.min(op.msPorPaso, r), porPresupuesto: r < op.msPorPaso };
  };

  let paginaDiag: Page | null = null;
  const alEvento = diag.activo ? (ev: EventoGuarda): void => diag.emitir(eventoDeGuarda(ev, paginaDiag)) : undefined;
  const fallar = (rama: RamaTraduccion, e: unknown, error: ErrorSunat): ErrorSunat => {
    diag.emitir({ tipo: "error_traducido", rama, claseError: nombreClase(e) });
    return error;
  };
  try {
    await instalarGuardas(ctx, { permitirPruebas, ...(alEvento === undefined ? {} : { alEvento }) });
  } catch (e) {
    throw fallar("instalar_guardas", e, new ErrorTransitorioSol("navegador"));
  }
  let page: Page;
  try {
    page = await ctx.newPage();
  } catch (e) {
    throw fallar("nueva_pagina", e, new ErrorTransitorioSol("navegador"));
  }
  paginaDiag = page;
  // T14-6: ninguna otra página vive en el contexto (el flujo nunca usa ventanas nuevas; el script de arranque ya anula
  // `window.open`): un popup (`target=_blank`, formulario) se cierra apenas aparece, para que un bucle no tumbe el renderer.
  ctx.on("page", (p) => {
    if (p !== page) void p.close().catch(() => undefined);
  });
  const obs = observar(page, diag);

  /** Solo con diagnóstico: un evento `inventario` por frame (con tope propio, `INVENTARIO.ms`). Nunca lanza. */
  const inventariar = async (causa: CausaInventario): Promise<void> => {
    if (!diag.activo) return;
    for (const ev of await inventarioSeguro(page, causa)) diag.emitir(ev);
  };

  const intentar = async <T>(tipo: "navegacion" | "accion", fn: (ms: number) => Promise<T>): Promise<T> => {
    const p = paso();
    try {
      return await fn(p.ms);
    } catch (e) {
      throw traducir(e, page, tipo, p.porPresupuesto || restante() <= 0, diag);
    }
  };

  /**
   * Espera una pantalla reconocida distinta de `excluir` (la que se acaba de resolver) mientras siga el mismo documento
   * principal `docExcluido`; en un documento nuevo, la misma pantalla vuelve a contar (p. ej. el login tras el POST, H8).
   * Falla cerrado.
   */
  const esperarPantalla = async (excluir: NombrePantalla | null, docExcluido: number): Promise<NombrePantalla> => {
    const p = paso();
    const fin = Date.now() + p.ms;
    let ultima: NombrePantalla | null = null;
    for (;;) {
      if (paginaMuerta(page)) throw new ErrorTransitorioSol("navegador");
      const actual = await detectarPantalla(page);
      if (actual !== null && (actual !== excluir || obs.documento !== docExcluido)) return actual;
      ultima = actual;
      if (actual === null && obs.pendiente === null) {
        if (obs.falloRed) {
          diag.emitir({ tipo: "error_traducido", rama: "documento_fallo_red", codigoRed: obs.codigoFallo ?? "-" });
          throw new ErrorTransitorioSol("red");
        }
        if (obs.estado !== null && obs.estado >= 500) {
          diag.emitir({ tipo: "error_traducido", rama: "documento_5xx", estado: obs.estado });
          throw new ErrorTransitorioSol("red");
        }
      }
      if (Date.now() >= fin) break;
      await dormir(Math.min(MS_SONDEO, Math.max(0, fin - Date.now())));
    }
    await inventariar(ultima === null ? "pantalla_no_reconocida" : "sin_avance");
    if (p.porPresupuesto || restante() <= 0) throw new ErrorTransitorioSol("timeout");
    if (excluir !== null && ultima === excluir) {
      throw new ErrorTransitorioSol(excluir === "retorno_oauth" ? "retorno_oauth" : "timeout");
    }
    if (obs.pendiente !== null) throw new ErrorTransitorioSol("timeout");
    throw new ErrorPortalSol("pantalla_desconocida");
  };

  /**
   * Un clic que lleva a otra pantalla (H7). Si vence mientras espera la navegación que el mismo clic ya disparó (SUNAT
   * lento), es `timeout` (transitorio), no `selector`: `selector` queda para un botón que no está o no se puede pulsar.
   */
  const pulsar = async (fn: (ms: number) => Promise<void>, frameBoton: Frame | null = null): Promise<void> => {
    const frames = frameBoton === null ? [page.mainFrame()] : [page.mainFrame(), frameBoton];
    const contar = (): number => frames.reduce((n, f) => n + (obs.navegaciones.get(f) ?? 0), 0);
    const antes = contar();
    const p = paso();
    try {
      await fn(p.ms);
    } catch (e) {
      const error = traducir(e, page, "accion", p.porPresupuesto || restante() <= 0, diag);
      const navego = contar() !== antes || obs.pendiente !== null;
      if (error instanceof ErrorPortalSol && error.detalle === "selector" && navego) throw new ErrorTransitorioSol("timeout");
      throw error;
    }
  };

  /**
   * El menú solo cuenta si sigue siendo el menú, sin intermedias encima, durante `MS_MENU_ESTABLE` (H9): un aviso que
   * llega con un XHR tardío del menú se ve aquí y se resuelve antes de entregar la sesión.
   */
  const menuEstable = async (): Promise<boolean> => {
    const fin = Date.now() + Math.min(MS_MENU_ESTABLE, Math.max(0, restante()));
    for (;;) {
      if (paginaMuerta(page)) throw new ErrorTransitorioSol("navegador");
      if ((await detectarPantalla(page)) !== "menu") return false;
      if (Date.now() >= fin) return true;
      await dormir(Math.min(MS_SONDEO, Math.max(0, fin - Date.now())));
    }
  };

  /**
   * Tras pulsar un botón, deja que terminen los pedidos que disparó (p. ej. el que registra «Ver más tarde») antes de
   * mirar la pantalla siguiente o entregar la sesión. Con tope de `msPorPaso` (antes 2 s fijos: un XHR más lento del
   * menú traía el aviso después de entregar la sesión). Nunca falla por esto.
   */
  const esperarRedQuieta = async (): Promise<void> => {
    const fin = Date.now() + Math.min(op.msPorPaso, Math.max(0, restante()));
    let quietos = 0;
    while (Date.now() < fin && quietos < 3) {
      quietos = pedidosVivos(obs) === 0 ? quietos + 1 : 0;
      await dormir(MS_SONDEO);
    }
  };

  /**
   * Tras volver al login sin error visible, espera a que se pinte el error (R2-4) hasta `msPorPaso` (o lo que quede del
   * presupuesto). `true` si aparece.
   */
  const esperarErrorLogin = async (): Promise<boolean> => {
    const fin = Date.now() + Math.min(op.msPorPaso, Math.max(0, restante()));
    for (;;) {
      if (paginaMuerta(page)) throw new ErrorTransitorioSol("navegador");
      const actual = await detectarPantalla(page);
      if (actual === "error_login") return true;
      if (actual !== null && actual !== "login") return false;
      if (Date.now() >= fin) return false;
      await dormir(Math.min(MS_SONDEO, Math.max(0, fin - Date.now())));
    }
  };

  await intentar("navegacion", (ms) => page.goto(url, { waitUntil: "domcontentloaded", timeout: ms }));

  const vistas: NombrePantalla[] = [];
  let loginEnviado = false;
  let intermedias = 0;
  let excluir: NombrePantalla | null = null;
  let docExcluido = obs.documento;
  for (;;) {
    const pantalla = await esperarPantalla(excluir, docExcluido);
    const docPantalla = obs.documento;
    diag.fase = pantalla;
    if (vistas[vistas.length - 1] !== pantalla) vistas.push(pantalla);
    switch (pantalla) {
      case "menu":
        await esperarRedQuieta();
        if (await menuEstable()) return { page, pantallasVistas: vistas };
        excluir = null; // algo se puso encima: se vuelve a mirar
        continue;
      case "captcha":
        throw new ErrorPortalSol("captcha");
      case "mfa_codigo":
        throw new ErrorPortalSol("mfa_obligatorio");
      case "error_login":
        if (loginEnviado) throw new ErrorCredencial();
        throw new ErrorPortalSol("pantalla_desconocida");
      case "login":
        // Volvió al formulario (H8): nunca otro POST (podría bloquear la clave) y nunca transitorio (008 lo reintentaría
        // con otro POST). Si el error lo pinta un script o un XHR, llega tarde (R2-4): se espera hasta `msPorPaso`.
        if (loginEnviado) {
          if (await esperarErrorLogin()) throw new ErrorCredencial();
          throw new ErrorPortalSol("pantalla_desconocida");
        }
        await intentar("accion", async (ms) => {
          await page.locator(LOGIN.ruc).fill(cred.ruc, { timeout: ms });
          await page.locator(LOGIN.usuario).fill(cred.usuarioSol, { timeout: ms });
          await page.locator(LOGIN.clave).fill(cred.claveSol, { timeout: ms });
        });
        loginEnviado = true; // desde aquí, nunca otro clic en «Aceptar»
        await pulsar((ms) => page.locator(LOGIN.aceptar).click({ timeout: ms }));
        break;
      case "retorno_oauth":
        // Pantalla de paso: se espera a que avance sola.
        break;
      case "desconocida":
        throw new ErrorPortalSol("pantalla_desconocida");
      default:
        if (!esIntermedia(pantalla)) throw new ErrorPortalSol("pantalla_desconocida");
        // H12: intermedias que se reabren entre sí no se pulsan sin fin.
        if (++intermedias > MAX_INTERMEDIAS_POR_SESION) throw new ErrorPortalSol("pantalla_desconocida");
        try {
          await pulsar((ms) => resolverIntermedia(page, pantalla, ms), await frameDelBoton(page, pantalla));
        } catch (e) {
          await inventariar("intermedia");
          throw e;
        }
        await esperarRedQuieta();
    }
    excluir = pantalla;
    docExcluido = docPantalla;
  }
}

/** Frame del botón de la intermedia si no es el principal (el de «Continuar sin confirmar» es un iframe). Nunca lanza. */
async function frameDelBoton(page: Page, pantalla: NombrePantalla): Promise<Frame | null> {
  if (pantalla !== "datos_contacto") return null;
  try {
    const el = await page.$(DATOS_CONTACTO.iframe);
    return (await el?.contentFrame()) ?? null;
  } catch {
    return null;
  }
}

// ── Salir ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** Intermedia que se ve ahora (o null). Nunca lanza. */
async function intermediaVisible(page: Page): Promise<NombrePantalla | null> {
  if (paginaMuerta(page)) return null;
  const p = await detectarPantalla(page);
  return p !== null && esIntermedia(p) ? p : null;
}

/**
 * «Salir» del menú: un clic en el enlace y espera a que el pedido de salida tenga respuesta (o falle). `false` si no hubo
 * enlace que pulsar; lanza si el clic falló.
 */
async function salir(page: Page, ms: number): Promise<boolean> {
  if (paginaMuerta(page)) return false;
  // Un solo plazo para todo «Salir» (clic, pedido, respuesta y vuelta al login): así cabe en el tope de `cerrarInterno`
  // (2·msPorPaso + margen) y nunca se mata un navegador compartido por una salida lenta (T12, O-1).
  const fin = Date.now() + ms;
  const queda = (): number => Math.max(1, fin - Date.now());
  // En SOL real «Salir» visible es un `button` (hay un `a` oculto con el mismo texto) y lleva icono (T11).
  const enlace = botonExacto(page, MENU.salir, "a, button, [role=button]");
  if ((await enlace.count()) !== 1) return false;
  const principal = (r: Request): boolean => {
    try {
      return r.isNavigationRequest() && r.frame() === page.mainFrame();
    } catch {
      return false;
    }
  };
  const pedido = page.waitForRequest(principal, { timeout: queda() });
  pedido.catch(() => undefined);
  await enlace.click({ timeout: queda() });
  const req = await pedido;
  let reloj: NodeJS.Timeout | undefined;
  await Promise.race([
    req.response().catch(() => null),
    new Promise<void>((r) => (reloj = setTimeout(r, queda()))),
  ]).finally(() => clearTimeout(reloj));
  // ¿Llegó de verdad al login? (T11: en SOL real el clic recarga el menú y luego vuelve al login por OAuth.)
  salidas.set(page, "sin_confirmar");
  while (Date.now() < fin && !paginaMuerta(page)) {
    if ((await detectarPantalla(page)) === "login") {
      salidas.set(page, "confirmada");
      break;
    }
    await dormir(MS_SONDEO);
  }
  return true;
}
