// 045 · Guardas del navegador (CA-6): lista blanca de hosts, sin imágenes/fuentes/medios, sin lecturas que marquen un
// mensaje como leído y sin envío del formulario de datos de contacto. Tres barreras con la misma decisión (`decidirPedido`):
//  1. `route` del contexto (cubre iframes, popups y workers dedicados);
//  2. `Fetch` de CDP a nivel de navegador (T9: ve cada salto de una redirección, los SharedWorker y todo lo que `route` no ve);
//  3. un script de arranque en cada documento que neutraliza las speculation rules (prefetch/prerender), que ningún
//     interceptor de red ve (T9, H5).
import type { Browser, BrowserContext, Request, Route } from "playwright";
import {
  CABECERA_ESPECULACION,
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
  TIPO_SCRIPT_ESPECULACION,
  TIPO_SCRIPT_INERTE,
} from "./selectores.js";

export interface OpcionesGuardas {
  /** Permite además `127.0.0.1` (solo cuando `urlInicio` es de 127.0.0.1). */
  permitirPruebas: boolean;
}

export interface PedidoGuarda {
  url: string;
  metodo: string;
  tipoRecurso: string;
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
 * Ruta como la ve un servidor Java (H3): `%XX` decodificado hasta estable, sin parámetros de ruta (`;jsessionid=…`) y en
 * minúsculas, seguida de la consulta (decodificada si se puede; los patrones se miran en ambas). `null` = ruta mal
 * codificada: se aborta.
 */
export function normalizarRuta(u: URL): string | null {
  const ruta = decodificarHastaEstable(u.pathname);
  if (ruta === null) return null;
  const consulta = decodificarHastaEstable(u.search) ?? u.search;
  return `${ruta.replace(/;[^/]*/g, "")}${consulta}`.toLowerCase();
}

/** Decide si un pedido sale. Falla cerrado: lo que no se puede leer se aborta. */
export function decidirPedido(p: PedidoGuarda, op: OpcionesGuardas): "continuar" | "abortar" {
  if (RECURSOS_BLOQUEADOS.includes(p.tipoRecurso.toLowerCase())) return "abortar";
  if (!urlPermitida(p.url, op.permitirPruebas)) return "abortar";
  let ruta: string | null;
  try {
    const u = new URL(p.url);
    ruta = normalizarRuta(u);
    if (ruta === null) return "abortar";
    // También la forma cruda: un patrón que solo aparezca sin decodificar sigue contando.
    if (PATRON_LECTURAS.test(`${u.pathname}${u.search}`)) return "abortar";
  } catch {
    return "abortar";
  }
  if (PATRON_LECTURAS.test(ruta)) return "abortar";
  if (PATRON_REGISTRO_DATOS_CONTACTO.test(ruta)) return "abortar";
  if (PATRON_ENVIO_DATOS_CONTACTO.test(ruta) && !METODOS_LECTURA.includes(p.metodo.toUpperCase())) return "abortar";
  return "continuar";
}

// ── Barrera 2: Fetch de CDP en el navegador ──────────────────────────────────────────────────────────────────────

interface BarreraNavegador {
  /** Contextos vivos que permiten 127.0.0.1 (solo pruebas). La barrera lo permite si hay alguno. */
  pruebas: number;
}

const barreras = new WeakMap<Browser, BarreraNavegador>();

/**
 * Intercepta en CDP (sesión del navegador) cada pedido de cada destino: páginas, iframes, workers dedicados y
 * compartidos, y cada salto de una redirección (H1, H2, H4). Aplica `decidirPedido` igual que `route`. A los documentos
 * les quita la cabecera `Speculation-Rules` (H5). Lo llama el pool al lanzar; si falla, el navegador no se usa.
 */
export async function instalarBarreraNavegador(browser: Browser): Promise<void> {
  const cdp = await browser.newBrowserCDPSession();
  const barrera: BarreraNavegador = { pruebas: 0 };
  const continuar = (requestId: string): Promise<unknown> => cdp.send("Fetch.continueRequest", { requestId });
  cdp.on("Fetch.requestPaused", (ev) => {
    void (async () => {
      try {
        if (ev.responseStatusCode !== undefined || ev.responseErrorReason !== undefined) {
          const cabeceras = ev.responseHeaders ?? [];
          const sinEspeculacion = cabeceras.filter((c) => c.name.toLowerCase() !== CABECERA_ESPECULACION);
          if (ev.responseStatusCode !== undefined && sinEspeculacion.length !== cabeceras.length) {
            await cdp.send("Fetch.continueResponse", {
              requestId: ev.requestId,
              responseCode: ev.responseStatusCode,
              responseHeaders: sinEspeculacion,
            });
          } else {
            await continuar(ev.requestId);
          }
          return;
        }
        const decision = decidirPedido(
          { url: ev.request.url, metodo: ev.request.method, tipoRecurso: ev.resourceType },
          { permitirPruebas: barrera.pruebas > 0 },
        );
        if (decision === "abortar") await cdp.send("Fetch.failRequest", { requestId: ev.requestId, errorReason: "BlockedByClient" });
        else await continuar(ev.requestId);
      } catch {
        // El pedido ya terminó o el navegador se cerró.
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
 * las speculation rules, así que se impide que se declaren: todo `<script>` cuyo `type` sea `speculationrules` pasa a un
 * tipo inerte, por cualquier vía (propiedad, atributo, `Attr`, fragmento, `document.write` o el parser).
 */
function neutralizarEspeculacion(d: { tipo: string; inerte: string }): void {
  try {
    const prohibido = (v: unknown): boolean => String(v).trim().toLowerCase() === d.tipo;
    const esType = (n: unknown): boolean => String(n).toLowerCase().split(":").pop() === "type";
    const Ep = Element.prototype;
    const setAttr = Ep.setAttribute;
    const neutralizar = (raiz: Node): void => {
      const scripts: Element[] = [];
      if (raiz instanceof HTMLScriptElement) scripts.push(raiz);
      if (raiz instanceof Element || raiz instanceof Document || raiz instanceof DocumentFragment) {
        scripts.push(...Array.from(raiz.querySelectorAll("script")));
      }
      for (const s of scripts) if (prohibido(s.getAttribute("type") ?? "")) setAttr.call(s, "type", d.inerte);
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
    const deAttr = (el: unknown, v: unknown): unknown => (el instanceof Attr && esType(el.name) && prohibido(v) ? d.inerte : v);
    envolverSetter(Attr.prototype, "value", deAttr);
    envolverSetter(Node.prototype, "nodeValue", deAttr);
    envolverSetter(Node.prototype, "textContent", deAttr);
    Ep.setAttribute = function (this: Element, n: string, v: string): void {
      setAttr.call(this, n, this instanceof HTMLScriptElement && esType(n) && prohibido(v) ? d.inerte : v);
    };
    const setAttrNS = Ep.setAttributeNS;
    Ep.setAttributeNS = function (this: Element, ns: string | null, n: string, v: string): void {
      setAttrNS.call(this, ns, n, this instanceof HTMLScriptElement && esType(n) && prohibido(v) ? d.inerte : v);
    };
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
    for (const metodo of ["write", "writeln"] as const) {
      const original = Document.prototype[metodo];
      Document.prototype[metodo] = function (this: Document, ...partes: string[]): void {
        if (declara(partes.join(""))) return;
        original.apply(this, partes);
      };
    }
    // Respaldo para el HTML que trae el servidor: el parser hace un punto de control de microtareas antes de preparar
    // cada `<script>`, y ahí el observador ya lo neutralizó.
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
  await ctx.addInitScript(neutralizarEspeculacion, { tipo: TIPO_SCRIPT_ESPECULACION, inerte: TIPO_SCRIPT_INERTE });
  await ctx.route(
    () => true,
    async (route: Route) => {
      const r = route.request();
      const decision = decidirPedido({ url: r.url(), metodo: r.method(), tipoRecurso: r.resourceType() }, op);
      if (decision === "abortar") {
        abortadas.add(r);
        await route.abort("blockedbyclient").catch(() => undefined);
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
