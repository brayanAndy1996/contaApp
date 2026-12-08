// 045 · Detector de la pantalla actual y catálogo de intermedias con su único botón permitido (P-1, P-2).
// La detección es una sola lectura del DOM (una «foto»): URL + selector propio de cada pantalla. Si nada coincide, `null`.
import type { FrameLocator, Locator, Page } from "playwright";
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
 * Botón por rol y nombre accesible exacto **y** texto visible exacto (H11): un `aria-label` no puede disfrazar otro botón.
 */
export function botonExacto(raiz: Page | FrameLocator, texto: string): Locator {
  return raiz
    .getByRole("button", { name: texto, exact: true })
    .filter({ hasText: new RegExp(`^\\s*${texto.trim().split(/\s+/).map(escaparRegex).join("\\s+")}\\s*$`) });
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
      // T11: en SOL real «Valida tus datos» puede tener varios pasos dentro del iframe (dos «Continuar sin confirmar» y el
      // modal «Informativo» con «Finalizar», arriba o dentro) y al terminar el iframe se oculta sin salir del DOM. Se pulsa
      // solo un botón permitido por paso, se espera a que desaparezca, y se termina cuando el iframe ya no se ve.
      const marco = page.locator(DATOS_CONTACTO.iframe);
      const dentro = page.frameLocator(DATOS_CONTACTO.iframe);
      const candidatos = (): Locator[] => [
        boton(DATOS_CONTACTO.botonFinalizar),
        boton(DATOS_CONTACTO.botonFinalizar, dentro),
        boton(DATOS_CONTACTO.botonContinuar, dentro),
      ];
      const fin = Date.now() + ms;
      for (let pasos = 0; ; ) {
        if (!(await marco.isVisible().catch(() => false))) {
          if (pasos > 0) return;
        } else {
          let pulsado: Locator | null = null;
          for (const c of candidatos()) {
            const unico = c.first();
            if ((await c.count().catch(() => 0)) > 0 && (await unico.isVisible().catch(() => false))) {
              pulsado = unico;
              break;
            }
          }
          if (pulsado !== null) {
            if (++pasos > DATOS_CONTACTO.maxPasos) throw new Error("datos_contacto: demasiados pasos");
            // Se espera a que ESTE elemento se oculte (el siguiente paso puede tener un botón con el mismo texto).
            const elemento = await pulsado.elementHandle({ timeout: Math.max(1, fin - Date.now()) });
            await pulsado.click({ timeout: Math.max(1, fin - Date.now()) });
            await elemento
              ?.waitForElementState("hidden", { timeout: Math.max(1, fin - Date.now()) })
              .catch(() => undefined);
            await elemento?.dispose().catch(() => undefined);
            continue;
          }
        }
        if (Date.now() >= fin) {
          // Sin botón permitido a la vista: lo reporta como el clic que no se pudo hacer.
          await boton(DATOS_CONTACTO.botonContinuar, dentro).click({ timeout: 1 });
          return;
        }
        await page.waitForTimeout(MS_SONDEO);
      }
    }
  }
}

export function esIntermedia(p: NombrePantalla): p is PantallaIntermedia {
  return (INTERMEDIAS as readonly string[]).includes(p);
}
