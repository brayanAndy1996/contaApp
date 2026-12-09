// 045 · T11 · Inventario seguro de clicables (solo diagnóstico): al fallar una intermedia o no reconocer la pantalla, qué
// botones hay en cada frame, si se ven, si están habilitados o tapados, y su texto SOLO si es un rótulo de interfaz conocido
// (`ROTULOS_INVENTARIO`); si no, solo su largo. Nunca texto libre, valores de campos, URLs ni atributos arbitrarios.
// Lo que devuelve la página se vuelve a validar aquí: un script hostil de la página no puede colar texto.
import type { Frame, Page } from "playwright";
import { describirUrl, type CausaInventario, type Cubierto, type ElementoInventario, type EventoDiagnosticoSol, type TextoSeguro } from "./diagnostico.js";
import { INVENTARIO, ROTULOS_INVENTARIO } from "./selectores.js";

/** Etiquetas que se pueden nombrar; cualquier otra sale «otro». */
const ETIQUETAS: readonly string[] = [
  "a", "button", "input", "div", "span", "li", "ul", "td", "tr", "th", "img", "i", "b", "em", "strong", "label", "p",
  "section", "article", "nav", "header", "footer", "h1", "h2", "h3", "h4", "svg", "area", "summary",
];
const ROLES: readonly string[] = [
  "-", "button", "link", "menuitem", "tab", "checkbox", "radio", "option", "switch", "dialog", "img", "presentation", "none",
];
const TIPOS_INPUT: readonly string[] = [
  "button", "submit", "reset", "text", "password", "checkbox", "radio", "image", "email", "tel", "number", "hidden", "file",
];
const CUBIERTOS: readonly Cubierto[] = ["si", "no", "fuera", "-"];
const LARGO_MAX = 9999;

/** Texto en la página: índice del rótulo (en minúsculas) o largo. */
type TextoCrudo = { i: number } | { l: number };
interface ElementoCrudo {
  e: string;
  r: string;
  t?: string;
  v: boolean;
  h: boolean;
  c: string;
  tx?: TextoCrudo;
  ar?: TextoCrudo;
  va?: TextoCrudo;
}
interface FrameCrudo {
  total: number;
  modal: boolean;
  elementos: ElementoCrudo[];
}
interface DatosInventario {
  clicables: string;
  modales: string;
  /** Rótulos ya normalizados y en minúsculas. */
  rotulos: string[];
  max: number;
}

const normalizarRotulo = (t: string): string => t.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();

const DATOS: DatosInventario = {
  clicables: INVENTARIO.clicables,
  modales: INVENTARIO.modales,
  rotulos: ROTULOS_INVENTARIO.map(normalizarRotulo),
  max: INVENTARIO.maxElementos,
};

/** Corre dentro del frame: autocontenida. Devuelve solo formas (índices, largos, banderas). */
function inventariarEnFrame(d: DatosInventario): FrameCrudo {
  const visible = (el: Element): boolean => {
    const st = getComputedStyle(el);
    if (st.display === "none" || st.visibility === "hidden") return false;
    return el.getClientRects().length > 0;
  };
  const clasificar = (t: string | null): TextoCrudo => {
    const x = (t ?? "").normalize("NFC").replace(/\s+/g, " ").trim();
    const i = d.rotulos.indexOf(x.toLowerCase());
    return i >= 0 ? { i } : { l: x.length };
  };
  const cubierto = (el: Element): string => {
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return "fuera";
    const arriba = document.elementFromPoint(x, y);
    if (arriba === null) return "fuera";
    return arriba === el || el.contains(arriba) ? "no" : "si";
  };
  const implicito = (el: Element): string => {
    const tag = el.tagName.toLowerCase();
    if (tag === "button") return "button";
    if (tag === "a") return el.hasAttribute("href") ? "link" : "-";
    if (tag === "input") {
      const t = (el as HTMLInputElement).type.toLowerCase();
      return t === "button" || t === "submit" || t === "reset" || t === "image" ? "button" : "-";
    }
    return "-";
  };
  const todos = Array.from(document.querySelectorAll(d.clicables));
  const vistos = todos.map((el) => ({ el, v: visible(el) }));
  const orden = [...vistos.filter((x) => x.v), ...vistos.filter((x) => !x.v)].slice(0, d.max);
  const elementos = orden.map(({ el, v }): ElementoCrudo => {
    const tag = el.tagName.toLowerCase();
    const explicito = (el.getAttribute("role") ?? "").trim().split(/\s+/)[0]?.toLowerCase() ?? "";
    const esInput = el instanceof HTMLInputElement;
    const tipo = esInput ? el.type.toLowerCase() : undefined;
    const inputBoton = tipo === "button" || tipo === "submit" || tipo === "reset";
    const aria = el.getAttribute("aria-label");
    const valor = el.getAttribute("value");
    const out: ElementoCrudo = {
      e: tag,
      r: explicito !== "" ? explicito : implicito(el),
      v,
      h: !el.matches(":disabled") && el.getAttribute("aria-disabled") !== "true",
      c: v ? cubierto(el) : "-",
    };
    if (tipo !== undefined) out.t = tipo;
    // En un <input> solo se mira el valor si es un botón (su rótulo); nunca el de un campo.
    if (!esInput) out.tx = clasificar(el.textContent);
    else if (inputBoton) out.tx = clasificar((el as HTMLInputElement).value);
    if (aria !== null) out.ar = clasificar(aria);
    if (valor !== null && (tag === "button" || inputBoton)) out.va = clasificar(valor);
    return out;
  });
  const modal = Array.from(document.querySelectorAll(d.modales)).some(visible);
  return { total: todos.length, modal, elementos };
}

/** Corre en el frame padre, sobre el `<iframe>`: ¿algo tapa su centro? */
function iframeTapado(el: Element): string {
  const st = getComputedStyle(el);
  if (st.display === "none" || st.visibility === "hidden" || el.getClientRects().length === 0) return "-";
  const r = el.getBoundingClientRect();
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return "fuera";
  const arriba = document.elementFromPoint(x, y);
  if (arriba === null) return "fuera";
  return arriba === el || el.contains(arriba) ? "no" : "si";
}

// ── Validación en Node (lo de la página no es de confiar) ───────────────────────────────────────────────────────

const enteroEn = (n: unknown, min: number, max: number): n is number => typeof n === "number" && Number.isInteger(n) && n >= min && n <= max;
const deLista = (x: unknown, lista: readonly string[]): string => (typeof x === "string" && lista.includes(x) ? x : "otro");
const cubiertoSeguro = (x: unknown): Cubierto => (CUBIERTOS as readonly unknown[]).includes(x) ? (x as Cubierto) : "-";

function textoSeguro(x: unknown): TextoSeguro | undefined {
  if (typeof x !== "object" || x === null) return undefined;
  const o = x as { i?: unknown; l?: unknown };
  if (enteroEn(o.i, 0, ROTULOS_INVENTARIO.length - 1)) return { rotulo: ROTULOS_INVENTARIO[o.i] as string };
  if (enteroEn(o.l, 0, Number.MAX_SAFE_INTEGER)) return { largo: Math.min(o.l, LARGO_MAX) };
  return undefined;
}

function elementoSeguro(x: unknown): ElementoInventario | null {
  if (typeof x !== "object" || x === null) return null;
  const c = x as Partial<Record<keyof ElementoCrudo, unknown>>;
  const el: ElementoInventario = {
    etiqueta: deLista(c.e, ETIQUETAS),
    rol: deLista(c.r, ROLES),
    visible: c.v === true,
    habilitado: c.h === true,
    cubierto: cubiertoSeguro(c.c),
  };
  if (c.t !== undefined) el.tipo = deLista(c.t, TIPOS_INPUT);
  const tx = textoSeguro(c.tx);
  const ar = textoSeguro(c.ar);
  const va = textoSeguro(c.va);
  if (tx !== undefined) el.texto = tx;
  if (ar !== undefined) el.aria = ar;
  if (va !== undefined) el.valor = va;
  return el;
}

function frameSeguro(x: unknown): Pick<EventoDiagnosticoSol, "modal" | "clicables" | "elementos"> | null {
  if (typeof x !== "object" || x === null) return null;
  const f = x as { total?: unknown; modal?: unknown; elementos?: unknown };
  if (!enteroEn(f.total, 0, Number.MAX_SAFE_INTEGER) || !Array.isArray(f.elementos)) return null;
  const elementos = (f.elementos as unknown[])
    .slice(0, INVENTARIO.maxElementos)
    .map(elementoSeguro)
    .filter((e): e is ElementoInventario => e !== null);
  return { modal: f.modal === true, clicables: Math.min(f.total, LARGO_MAX), elementos };
}

// ── Recorrido ───────────────────────────────────────────────────────────────────────────────────────────────────

/** La promesa o `undefined` si vence `fin` o falla (nunca lanza). */
async function antesDe<T>(p: Promise<T>, fin: number): Promise<T | undefined> {
  p.catch(() => undefined);
  let reloj: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([p, new Promise<undefined>((r) => (reloj = setTimeout(() => r(undefined), Math.max(0, fin - Date.now()))))]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(reloj);
  }
}

/** Id del `<iframe>` si es conocido; si no, «otro». Y si su centro está tapado en el padre. */
async function describirIframe(f: Frame, fin: number): Promise<Pick<EventoDiagnosticoSol, "iframe" | "iframeCubierto">> {
  const el = await antesDe(f.frameElement(), fin);
  if (el === undefined) return { iframe: "otro" };
  const id = await antesDe(el.getAttribute("id"), fin);
  const tapado = await antesDe(el.evaluate(iframeTapado), fin);
  return {
    iframe: deLista(id, INVENTARIO.iframesConocidos),
    iframeCubierto: cubiertoSeguro(tapado),
  };
}

/**
 * Un evento `inventario` por frame (hasta `INVENTARIO.maxFrames`), en `INVENTARIO.ms` como mucho. Nunca lanza. Con
 * `soloIframe` (046 T13), solo los frames cuyo `<iframe>` tiene ese id (el visor del buzón: `iframeApplication`).
 */
export async function inventarioSeguro(
  page: Page,
  causa: CausaInventario,
  op: { soloIframe?: string } = {},
): Promise<Omit<EventoDiagnosticoSol, "fase" | "ms">[]> {
  const fin = Date.now() + INVENTARIO.ms;
  const eventos: Omit<EventoDiagnosticoSol, "fase" | "ms">[] = [];
  let frames: Frame[];
  try {
    if (page.isClosed()) return eventos;
    frames = page.frames().slice(0, INVENTARIO.maxFrames);
  } catch {
    return eventos;
  }
  for (const f of frames) {
    if (Date.now() >= fin) break;
    const principal = f === page.mainFrame();
    if (op.soloIframe !== undefined) {
      if (principal) continue;
      const el = await antesDe(f.frameElement(), fin);
      const id = el === undefined ? undefined : await antesDe(el.getAttribute("id"), fin);
      if (id !== op.soloIframe) continue;
    }
    const quien = principal ? { frame: "principal" as const } : { frame: "otro" as const, ...(await describirIframe(f, fin)) };
    let host: string | undefined;
    try {
      host = describirUrl(f.url()).host;
    } catch {
      host = "externo";
    }
    const crudo = await antesDe(f.evaluate(inventariarEnFrame, DATOS), fin);
    const seguro = frameSeguro(crudo);
    eventos.push({
      tipo: "inventario",
      causa,
      ...quien,
      ...(host === undefined ? {} : { host }),
      ...(seguro === null ? { lectura: "fallo" as const } : { lectura: "ok" as const, ...seguro }),
    });
  }
  return eventos;
}
