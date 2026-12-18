// 045 · Detector de la pantalla actual y catálogo de intermedias con su único botón permitido (P-1, P-2).
// La detección es una sola lectura del DOM (una «foto»): URL + selector propio de cada pantalla. Si nada coincide, `null`.
import type { ElementHandle, FrameLocator, Locator, Page } from "playwright";
import {
  MS_SONDEO,
  AVISO_NO_LEIDOS,
  CAPTCHA,
  CONTROLES,
  DATOS_CONTACTO,
  LOGIN,
  MENU,
  METODO_AUTENTICACION,
  MFA_CODIGO,
  RETORNO_OAUTH,
  URL_PANTALLA,
} from "./selectores.js";

export type NombrePantalla =
  | "login"
  | "error_login"
  | "metodo_autenticacion"
  | "datos_contacto"
  | "aviso_no_leidos"
  | "retorno_oauth"
  | "menu"
  | "captcha"
  | "mfa_codigo"
  | "desconocida";

/** Intermedias que el robot sabe resolver, cada una con su botón permitido. */
export type PantallaIntermedia = "metodo_autenticacion" | "datos_contacto" | "aviso_no_leidos";
export const INTERMEDIAS: readonly PantallaIntermedia[] = ["metodo_autenticacion", "datos_contacto", "aviso_no_leidos"];

type Patron = readonly [string, string];
const patron = (r: RegExp): Patron => [r.source, r.flags];

/** Todo lo que el detector necesita, serializable para `page.evaluate`. */
interface DatosDeteccion {
  url: { login: Patron; mfa: Patron; retornoOauth: Patron; menu: Patron };
  login: { campos: string[]; error: string };
  captcha: { iframes: Patron; selectores: string[]; titulo: Patron };
  metodo: { boton: string };
  mfa: { campo: string };
  retorno: { encabezado: Patron };
  datos: { iframe: string };
  aviso: { boton: string };
  menu: { opciones: string; dialogo: string };
  controles: { botones: string; encabezados: string; interactivos: string; iframes: string };
}

const DATOS: DatosDeteccion = {
  url: {
    login: patron(URL_PANTALLA.login),
    mfa: patron(URL_PANTALLA.mfa),
    retornoOauth: patron(URL_PANTALLA.retornoOauth),
    menu: patron(URL_PANTALLA.menu),
  },
  login: { campos: [LOGIN.ruc, LOGIN.usuario, LOGIN.clave, LOGIN.aceptar], error: LOGIN.error },
  captcha: { iframes: patron(CAPTCHA.iframes), selectores: [...CAPTCHA.selectores], titulo: patron(CAPTCHA.titulo) },
  metodo: { boton: METODO_AUTENTICACION.botonPermitido },
  mfa: { campo: MFA_CODIGO.campo },
  retorno: { encabezado: patron(RETORNO_OAUTH.encabezado) },
  datos: { iframe: DATOS_CONTACTO.iframe },
  aviso: { boton: AVISO_NO_LEIDOS.botonPermitido },
  menu: { opciones: MENU.opciones, dialogo: MENU.dialogo },
  controles: { ...CONTROLES },
};

/** Corre dentro de la página: debe ser autocontenida. Orden = prioridad (captcha manda sobre todo). */
function detectarEnPagina(d: DatosDeteccion): NombrePantalla | null {
  if (document.readyState === "loading") return null;
  const re = (p: readonly [string, string]): RegExp => new RegExp(p[0], p[1]);
  const visible = (el: Element | null): boolean => {
    if (el === null) return false;
    const st = getComputedStyle(el);
    if (st.display === "none" || st.visibility === "hidden") return false;
    return el.getClientRects().length > 0;
  };
  const limpio = (t: string | null | undefined): string => (t ?? "").replace(/\s+/g, " ").trim();
  /** Texto que se ve (el `value` en los `<input>`). */
  const textoVisible = (el: Element): string => limpio(el instanceof HTMLInputElement ? el.value : el.textContent);
  /** Nombre accesible simplificado: `aria-label` manda sobre el texto. */
  const nombre = (el: Element): string => {
    const etiqueta = el.getAttribute("aria-label");
    return etiqueta !== null ? limpio(etiqueta) : textoVisible(el);
  };
  // H11: el botón cuenta solo si el nombre accesible y el texto visible son exactamente el permitido.
  const hayBoton = (raiz: ParentNode, texto: string): boolean =>
    Array.from(raiz.querySelectorAll(d.controles.botones)).some(
      (b) => nombre(b) === texto && textoVisible(b) === texto && visible(b),
    );
  const url = location.href;

  const iframes = Array.from(document.querySelectorAll(d.controles.iframes)).filter(
    (f): f is HTMLIFrameElement => f instanceof HTMLIFrameElement,
  );
  if (
    iframes.some((f) => re(d.captcha.iframes).test(f.src)) ||
    d.captcha.selectores.some((s) => document.querySelector(s) !== null) ||
    re(d.captcha.titulo).test(document.title)
  ) {
    return "captcha";
  }

  if (re(d.url.login).test(url)) {
    if (visible(document.querySelector(d.login.error))) return "error_login";
    if (d.login.campos.every((s) => document.querySelector(s) !== null)) return "login";
    return null;
  }

  if (re(d.url.mfa).test(url)) {
    if (hayBoton(document, d.metodo.boton)) return "metodo_autenticacion";
    if (document.querySelector(d.mfa.campo) !== null) return "mfa_codigo";
    return null;
  }

  if (re(d.url.menu).test(url)) {
    // SOL real oculta el iframe al terminar pero lo deja en el DOM (T11): solo cuenta si se ve.
    if (visible(document.querySelector(d.datos.iframe))) return "datos_contacto";
    const dialogos = Array.from(document.querySelectorAll(d.menu.dialogo)).filter(visible);
    if (dialogos.some((dl) => hayBoton(dl, d.aviso.boton))) return "aviso_no_leidos";
    if (dialogos.length === 0 && document.querySelector(d.menu.opciones) !== null) return "menu";
    return null;
  }

  if (re(d.url.retornoOauth).test(url)) {
    const encabezado = Array.from(document.querySelectorAll(d.controles.encabezados)).some((h) => re(d.retorno.encabezado).test(nombre(h)));
    const controles = document.querySelector(d.controles.interactivos);
    if (encabezado && controles === null) return "retorno_oauth";
  }
  return null;
}

/** Pantalla actual o `null` si ninguna coincide (o la página está cargando o navegando). Nunca lanza. */
export async function detectarPantalla(page: Page): Promise<NombrePantalla | null> {
  try {
    return await page.evaluate(detectarEnPagina, DATOS);
  } catch {
    return null;
  }
}

const escaparRegex = (t: string): string => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Botón por su **texto visible** exacto (H11): `button` o `[role=button]` cuyo texto, con espacios normalizados, es
 * exactamente el permitido, y cuyo `aria-label`, si lo tiene, también lo es (un `aria-label` no puede disfrazar otro
 * botón). Solo los visibles (SOL real deja copias ocultas de «Finalizar»). No se usa el nombre accesible: en SOL real los botones llevan iconos de Bootstrap cuyo contenido CSS (`::before`)
 * entra en el nombre accesible y lo cambia (T11).
 */
export function botonExacto(raiz: Page | FrameLocator | Locator, texto: string, controles = "button, [role=button]"): Locator {
  const exacto = new RegExp(`^\\s*${texto.trim().split(/\s+/).map(escaparRegex).join("\\s+")}\\s*$`);
  return raiz
    .locator(controles)
    .filter({ hasText: exacto, visible: true })
    .and(raiz.locator(`:not([aria-label]), [aria-label=${JSON.stringify(texto)}]`));
}

/**
 * Pulsa el único botón permitido de la intermedia (por rol y texto exacto). Nunca «Continuar con código seguro», «Ir al
 * Buzón Electrónico» ni el envío del formulario de datos de contacto.
 */
export async function resolverIntermedia(page: Page, pantalla: PantallaIntermedia, ms: number): Promise<void> {
  const boton = (texto: string, raiz: Page | FrameLocator = page): Locator => botonExacto(raiz, texto);
  switch (pantalla) {
    case "metodo_autenticacion":
      await boton(METODO_AUTENTICACION.botonPermitido).click({ timeout: ms });
      return;
    case "aviso_no_leidos":
      await boton(AVISO_NO_LEIDOS.botonPermitido).click({ timeout: ms });
      return;
    case "datos_contacto": {
      // T11, visto en SOL real: dentro del iframe, «Continuar sin confirmar» abre el modal «Informativo» (también dentro)
      // con «Finalizar», que tapa al primero sin ocultarlo; al terminar, el iframe se oculta sin salir del DOM. Se pulsa
      // solo un botón permitido que se vea y no esté tapado; tras cada clic se espera a que cambie algo (se oculte, quede
      // tapado o se oculte el iframe), con tope de pasos. Se termina cuando el iframe ya no se ve.
      const marco = page.locator(DATOS_CONTACTO.iframe).first();
      const dentro = page.frameLocator(DATOS_CONTACTO.iframe).first();
      const candidatos = (): Locator[] => [
        boton(DATOS_CONTACTO.botonFinalizar).first(),
        boton(DATOS_CONTACTO.botonFinalizar, dentro).first(),
        boton(DATOS_CONTACTO.botonContinuar, dentro).first(),
      ];
      const marcoVisible = (): Promise<boolean> => marco.isVisible().catch(() => false);
      const fin = Date.now() + ms;
      const queda = (): number => Math.max(1, fin - Date.now());
      for (let pasos = 0; ; ) {
        if (!(await marcoVisible())) {
          if (pasos > 0) return;
        } else {
          let pulsado: Locator | null = null;
          for (const c of candidatos()) {
            if ((await c.isVisible().catch(() => false)) && (await estaLibre(c))) {
              pulsado = c;
              break;
            }
          }
          if (pulsado !== null) {
            if (++pasos > DATOS_CONTACTO.maxPasos) throw new Error("datos_contacto: demasiados pasos");
            // ESTE elemento (el siguiente paso puede tener un botón con el mismo texto).
            const elemento = await pulsado.elementHandle({ timeout: queda() });
            await pulsado.click({ timeout: queda() });
            while (Date.now() < fin) {
              if (!(await marcoVisible())) break;
              if (elemento === null || !(await elemento.isVisible().catch(() => false))) break;
              if (!(await libreHandle(elemento))) break; // lo tapó un modal nuevo (p. ej. «Informativo»)
              await page.waitForTimeout(MS_SONDEO);
            }
            await elemento?.dispose().catch(() => undefined);
            continue;
          }
        }
        if (Date.now() >= fin) {
          // Sin botón permitido libre a la vista: lo reporta como el clic que no se pudo hacer.
          await boton(DATOS_CONTACTO.botonContinuar, dentro).click({ timeout: 1 });
          return;
        }
        await page.waitForTimeout(MS_SONDEO);
      }
    }
  }
}

/** ¿El centro del elemento recibe el clic (no lo tapa otro elemento de su documento)? Nunca lanza. */
function centroLibre(el: Element): boolean {
  const r = el.getBoundingClientRect();
  if (r.width === 0 || r.height === 0) return false;
  const arriba = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return arriba !== null && (arriba === el || el.contains(arriba));
}

async function estaLibre(l: Locator): Promise<boolean> {
  await l.scrollIntoViewIfNeeded({ timeout: 1000 }).catch(() => undefined);
  return l.evaluate(centroLibre).catch(() => false);
}

async function libreHandle(h: ElementHandle): Promise<boolean> {
  return h.evaluate(centroLibre).catch(() => false);
}

export function esIntermedia(p: NombrePantalla): p is PantallaIntermedia {
  return (INTERMEDIAS as readonly string[]).includes(p);
}
