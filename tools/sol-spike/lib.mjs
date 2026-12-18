// Funciones del spike que no dependen de SUNAT. Regla: nada de lo que sale de aquí lleva texto, valores de campos,
// parámetros de URL ni números de más de 2 dígitos. Lo que identifica filas se reduce a un hash con sal aleatoria
// que vive solo en memoria durante la corrida.
import { createHash, randomBytes } from "node:crypto";

const SAL = randomBytes(32);

/** Reemplaza dígitos y recorta. Exportada para las pruebas. */
export function enmascarar(s, max = 60) {
  return String(s ?? "").replace(/\d+/g, "#").replace(/[A-Za-z0-9_-]{25,}/g, "*").slice(0, max);
}

/** host + ruta enmascarada; de la query solo los nombres de parámetros. */
export function rutaSegura(url) {
  try {
    const u = new URL(url);
    if (u.protocol === "about:" || u.protocol === "data:" || u.protocol === "blob:") return u.protocol;
    const nombres = [...new Set([...u.searchParams.keys()].map((k) => enmascarar(k, 30)))];
    return `${u.hostname}${enmascarar(u.pathname, 120)}${nombres.length ? "?" + nombres.join("&") : ""}`;
  } catch {
    return "(url-no-valida)";
  }
}

export function hashFila(crudo) {
  // Solo letras (a–p): así ningún id parece un número de documento.
  return [...createHash("sha256").update(SAL).update(crudo).digest().subarray(0, 6)]
    .map((b) => String.fromCharCode(97 + (b >> 4), 97 + (b & 15)))
    .join("");
}

/**
 * Se ejecuta DENTRO de cada frame (Playwright la serializa): debe ser autocontenida.
 * Devuelve el esqueleto sin texto, un resumen, las listas repetidas (candidatas a bandeja) y señales de captcha.
 * `claveCruda` de cada fila sale del frame solo para hashearla en Node y se borra enseguida.
 */
export function analizarDocumento({ maxNodos, clasesCaptcha, fuenteTitulo }) {
  const mask = (s, max = 60) =>
    String(s ?? "").replace(/\d+/g, "#").replace(/[A-Za-z0-9_-]{25,}/g, "*").slice(0, max);
  const funciones = (js) =>
    [...new Set([...String(js).matchAll(/([A-Za-z_$][\w$.]*)\s*\(/g)].map((m) => mask(m[1], 40)))].join(",") + "(…)";
  const ruta = (v) => {
    const s = String(v ?? "").trim();
    if (/^javascript:/i.test(s)) return "javascript:" + funciones(s);
    if (s.startsWith("#")) return "#ancla";
    try {
      const u = new URL(s, location.href);
      if (!/^https?:$/.test(u.protocol)) return u.protocol;
      const k = [...new Set([...u.searchParams.keys()].map((x) => mask(x, 30)))];
      return u.hostname + mask(u.pathname, 120) + (k.length ? "?" + k.join("&") : "");
    } catch {
      return "(no-valida)";
    }
  };
  const descr = (el) => {
    let d = el.tagName.toLowerCase();
    if (el.id) d += "#" + mask(el.id, 40);
    const cls = typeof el.className === "string" ? el.className.trim().split(/\s+/).filter(Boolean) : [];
    if (cls.length) d += "." + cls.slice(0, 6).map((c) => mask(c, 30)).join(".");
    return d;
  };
  const atributos = (el) => {
    const out = {};
    for (const a of el.attributes) {
      const n = a.name.toLowerCase();
      if (n === "id" || n === "class" || n === "style") continue;
      if (n === "href" || n === "src" || n === "action") out[n] = ruta(a.value);
      else if (n.startsWith("on")) out[n] = funciones(a.value);
      else if (["name", "type", "role", "method", "target"].includes(n)) out[n] = mask(a.value, 40);
      else out[mask(n, 30)] = "…";
    }
    return Object.keys(out).length ? out : undefined;
  };
  const longitudTexto = (el) => {
    let n = 0;
    for (const c of el.childNodes) if (c.nodeType === 3) n += c.textContent.trim().length;
    if (!n) return undefined;
    return n < 10 ? "<10" : n < 50 ? "<50" : n < 200 ? "<200" : "200+";
  };
  const OMITIR = new Set(["script", "style", "noscript", "template", "svg", "path", "meta", "link"]);

  let nodos = 0;
  let truncado = false;
  const recorrer = (el, prof) => {
    if (nodos >= maxNodos || prof > 40) {
      truncado = true;
      return null;
    }
    nodos++;
    const tag = el.tagName.toLowerCase();
    const n = { e: descr(el) };
    const at = atributos(el);
    if (at) n.a = at;
    const t = longitudTexto(el);
    if (t) n.t = t;
    if (OMITIR.has(tag)) return n;
    // Hermanos consecutivos con subárbol idéntico se colapsan en uno con `x` = cuántos son.
    const hijos = [];
    let ultimaClave = null;
    for (const h of el.children) {
      const r = recorrer(h, prof + 1);
      if (!r) continue;
      const clave = JSON.stringify(r);
      if (clave === ultimaClave) {
        const u = hijos[hijos.length - 1];
        u.x = (u.x ?? 1) + 1;
        continue;
      }
      ultimaClave = clave;
      hijos.push(r);
    }
    if (hijos.length) n.h = hijos;
    return n;
  };

  const raiz = document.documentElement;
  const esqueleto = raiz ? recorrer(raiz, 0) : null;

  // Listas repetidas: el grupo más grande de hermanos con la misma forma, por padre.
  const firmaFila = (el) => {
    const cs = getComputedStyle(el);
    const partes = [descr(el), "fw" + cs.fontWeight];
    const sub = el.querySelectorAll("*");
    const formas = [];
    for (let i = 0; i < sub.length && i < 40; i++) {
      const s = sub[i];
      const w = getComputedStyle(s).fontWeight;
      let f = descr(s) + (w !== cs.fontWeight ? "~fw" + w : "");
      if (s.tagName === "IMG") f += "[" + mask((s.getAttribute("src") || "").split("/").pop(), 40) + "]";
      formas.push(f);
    }
    partes.push(formas.join(">"));
    return partes.join("|");
  };
  const caminoCorto = (el) => {
    const p = [];
    for (let e = el; e && e.nodeType === 1 && p.length < 5; e = e.parentElement) p.unshift(descr(e));
    return p.join(" > ");
  };
  const candidatas = [];
  for (const padre of document.querySelectorAll("*")) {
    if (padre.children.length < 3) continue;
    const grupos = new Map();
    // Se agrupa por etiqueta, no por clases: leído y no leído suelen diferir justo en la clase.
    for (const h of padre.children) {
      const d = h.tagName.toLowerCase();
      grupos.set(d, (grupos.get(d) ?? []).concat(h));
    }
    let mejor = null;
    for (const [d, els] of grupos) if (!mejor || els.length > mejor.els.length) mejor = { d, els };
    if (mejor && mejor.els.length >= 3 && !["option", "meta", "link", "script"].includes(mejor.els[0].tagName.toLowerCase())) {
      candidatas.push({ padre, ...mejor });
    }
  }
  candidatas.sort((a, b) => b.els.length - a.els.length);
  const listas = candidatas.slice(0, 3).map((c) => ({
    camino: caminoCorto(c.padre),
    item: c.d,
    filas: c.els.map((el) => ({
      firma: firmaFila(el),
      claveCruda: (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 500) + "|" +
        [...el.querySelectorAll("[onclick],[href],[data-id],[id]")].slice(0, 5)
          .map((x) => (x.getAttribute("onclick") || "") + (x.getAttribute("href") || "") + (x.getAttribute("data-id") || "") + x.id)
          .join("|"),
    })),
  }));

  const contar = (sel) => document.querySelectorAll(sel).length;
  const tablas = [...document.querySelectorAll("table")].map((t) => ({ e: descr(t), filas: t.rows.length }));
  const inputs = {};
  for (const i of document.querySelectorAll("input,select,textarea")) {
    const k = i.tagName.toLowerCase() + ":" + (i.getAttribute("type") || "-");
    inputs[k] = (inputs[k] ?? 0) + 1;
  }
  const PAG = /^(siguiente|anterior|primero|último|ultimo|»|«|›|‹|>|<|>>|<<|\d{1,3})$/i;
  const paginacion = [];
  for (const el of document.querySelectorAll("a,button,li,span,input[type=button],input[type=submit]")) {
    const tx = (el.textContent || el.getAttribute("value") || "").trim();
    const cls = typeof el.className === "string" ? el.className : "";
    if ((tx.length <= 12 && PAG.test(tx)) || /pag/i.test(cls)) paginacion.push(descr(el) + (/^\d+$/.test(tx) ? "[n]" : ""));
  }
  const ADJ = /descarg|adjunt|archivo|\.pdf|\.zip|\.xml|download/i;
  let enlacesAdjunto = 0;
  for (const el of document.querySelectorAll("a,button,[onclick]")) {
    if (ADJ.test((el.getAttribute("href") || "") + (el.getAttribute("onclick") || "") + (el.getAttribute("download") !== null ? "download" : ""))) enlacesAdjunto++;
  }

  const captcha =
    clasesCaptcha.some((s) => {
      try {
        return document.querySelector(s) !== null;
      } catch {
        return false;
      }
    }) || new RegExp(fuenteTitulo, "i").test(document.title || "");

  return {
    esqueleto,
    truncado,
    nodos,
    listas,
    resumen: {
      tablas,
      formularios: [...document.forms].map((f) => ({ action: ruta(f.getAttribute("action") || ""), method: mask(f.method, 10) })),
      inputs,
      botones: contar("button,input[type=button],input[type=submit]"),
      enlaces: contar("a"),
      iframes: [...document.querySelectorAll("iframe,frame")].map((f) => ({ e: descr(f), src: ruta(f.getAttribute("src") || "") })),
      embebidos: contar("embed,object"),
      paginacion: [...new Set(paginacion)].slice(0, 30),
      paginacionCuenta: paginacion.length,
      enlacesAdjunto,
    },
    captcha,
  };
}

/** Analiza todos los frames de la página. Hashea las claves de fila y las descarta. */
export async function analizarPagina(page, { maxNodos, patronesCaptcha }) {
  const frames = [];
  let captcha = false;
  for (const f of page.frames()) {
    const url = rutaSegura(f.url());
    if (patronesCaptcha.urlFrame.test(f.url())) captcha = true;
    try {
      const r = await f.evaluate(analizarDocumento, {
        maxNodos,
        clasesCaptcha: patronesCaptcha.clases,
        fuenteTitulo: patronesCaptcha.titulo.source,
      });
      for (const l of r.listas) for (const fila of l.filas) {
        fila.id = hashFila(fila.claveCruda);
        delete fila.claveCruda;
      }
      captcha ||= r.captcha;
      frames.push({ url, nombre: enmascarar(f.name(), 40), ...r });
    } catch (e) {
      frames.push({ url, error: enmascarar(e.message?.split("\n")[0] ?? "error", 120) });
    }
  }
  return { frames, captcha };
}

/** La lista con más filas entre todos los frames: la candidata a bandeja. */
export function listaPrincipal(analisis, patronFrame = null) {
  // Si hay un frame del buzón, solo se mira ese (en la corrida 1 la lista más larga era el menú).
  const delBuzon = patronFrame ? analisis.frames.filter((f) => patronFrame.test(f.url)) : [];
  const frames = delBuzon.length ? delBuzon : analisis.frames;
  let mejor = null;
  for (const f of frames) for (const l of f.listas ?? []) {
    if (!mejor || l.filas.length > mejor.filas.length) mejor = { frame: f.url, ...l };
  }
  return mejor;
}

/** Cuántas filas hay de cada firma (la firma es solo forma: etiquetas, clases y grosor de letra). */
export function gruposFirma(lista) {
  const g = new Map();
  for (const f of lista?.filas ?? []) g.set(f.firma, (g.get(f.firma) ?? 0) + 1);
  return [...g].map(([firma, filas]) => ({ firma, filas })).sort((a, b) => b.filas - a.filas);
}

/** Compara dos listados por id de fila (hash). Un cambio de firma en la misma fila sugiere que cambió su estado. */
export function compararListas(antes, despues) {
  const a = new Map((antes?.filas ?? []).map((f) => [f.id, f.firma]));
  let comparadas = 0;
  let iguales = 0;
  const cambios = new Map();
  for (const f of despues?.filas ?? []) {
    if (!a.has(f.id)) continue;
    comparadas++;
    if (a.get(f.id) === f.firma) iguales++;
    else {
      const k = JSON.stringify({ antes: a.get(f.id), despues: f.firma });
      cambios.set(k, (cambios.get(k) ?? 0) + 1);
    }
  }
  return {
    filasAntes: antes?.filas.length ?? 0,
    filasDespues: despues?.filas.length ?? 0,
    comparadas,
    iguales,
    cambiadas: comparadas - iguales,
    tiposDeCambio: [...cambios].map(([k, n]) => ({ ...JSON.parse(k), filas: n })),
  };
}

/** Registro de red: método, tipo, ruta segura, estado, duración y tipo de contenido. Nunca cuerpos ni cabeceras. */
export function crearRegistroRed(page, tipos, patronForma = null) {
  // Se anota al SALIR la petición (un POST de login seguido de una navegación no siempre emite «requestfinished»)
  // y se completa con la respuesta, el final o el fallo.
  const eventos = [];
  const porPeticion = new WeakMap();
  const origen = Date.now();
  const pendientes = new Set();
  const seguir = (p) => {
    const q = p.catch(() => {}).finally(() => pendientes.delete(q));
    pendientes.add(q);
  };
  page.on("request", (req) => {
    if (!tipos.has(req.resourceType())) return;
    const e = {
      ms_desde_inicio: Date.now() - origen,
      metodo: req.method(),
      tipo: req.resourceType(),
      ruta: rutaSegura(req.url()),
      estado: null,
      ms: null,
      ctype: null,
      bytes: null,
    };
    porPeticion.set(req, e);
    eventos.push(e);
  });
  page.on("response", (res) => {
    const e = porPeticion.get(res.request());
    if (!e) return;
    e.estado = res.status();
    e.ctype = (res.headers()["content-type"] || "").split(";")[0] || null;
    if (patronForma && patronForma.test(res.url()) && /json/i.test(e.ctype ?? "")) {
      seguir(res.json().then((j) => (e.forma = formaJson(j))));
    }
  });
  page.on("requestfinished", (req) => {
    const e = porPeticion.get(req);
    if (!e) return;
    const t = req.timing();
    e.ms = t.responseEnd >= 0 ? Math.round(t.responseEnd) : null;
    seguir(req.sizes().then((z) => (e.bytes = z.responseBodySize)));
  });
  page.on("requestfailed", (req) => {
    const e = porPeticion.get(req);
    if (e) e.fallo = enmascarar(req.failure()?.errorText ?? "fallo", 60);
  });
  let corte = 0;
  return {
    /** Devuelve los eventos desde el último corte y la «red activa» (primera petición → última respuesta). */
    async cortar() {
      await new Promise((r) => setTimeout(r, 300));
      await Promise.allSettled([...pendientes]);
      const tramo = eventos.slice(corte);
      corte = eventos.length;
      if (!tramo.length) return { eventos: [], red_activa_ms: 0 };
      const ini = Math.min(...tramo.map((e) => e.ms_desde_inicio));
      const fin = Math.max(...tramo.map((e) => e.ms_desde_inicio + (e.ms ?? 0)));
      return { eventos: tramo, red_activa_ms: fin - ini };
    },
  };
}

/** Última defensa: ningún texto de la salida puede tener 5+ dígitos seguidos ni contener los valores dados. */
export function verificarSalida(json, prohibidos) {
  const problemas = new Set();
  const visitar = (v) => {
    if (typeof v === "string") {
      if (/\d{5,}/.test(v)) problemas.add("un texto tiene 5 o más dígitos seguidos");
      for (const p of prohibidos) if (p && v.includes(p)) problemas.add("un texto contiene un valor prohibido");
    } else if (Array.isArray(v)) v.forEach(visitar);
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) visitar(k), visitar(x);
  };
  visitar(json);
  return [...problemas];
}

/**
 * Forma de una respuesta JSON: por cada ruta de campo, sus tipos y (solo para códigos cortos: booleanos, textos de hasta
 * 2 caracteres y enteros de -99 a 99) cuántas veces aparece cada valor. Así se ve, por ejemplo, cuántos mensajes tienen
 * un indicador de leído en «0» o «1», sin guardar asuntos, fechas, códigos de mensaje ni ningún otro valor.
 */
export function formaJson(valor) {
  const campos = {};
  const visitar = (x, ruta, prof) => {
    if (prof > 8) return;
    const tipo = x === null ? "null" : Array.isArray(x) ? "array" : typeof x;
    const c = (campos[ruta] ??= { tipos: {}, valores: {} });
    c.tipos[tipo] = (c.tipos[tipo] ?? 0) + 1;
    if (tipo === "array") {
      c.largo_max = Math.max(c.largo_max ?? 0, x.length);
      x.slice(0, 500).forEach((y) => visitar(y, ruta + "[]", prof + 1));
      return;
    }
    if (tipo === "object") {
      for (const [k, y] of Object.entries(x)) visitar(y, ruta + "." + enmascarar(k, 40), prof + 1);
      return;
    }
    const corto = tipo === "boolean" || (tipo === "string" && x.length <= 2) ||
      (tipo === "number" && Number.isInteger(x) && Math.abs(x) < 100);
    if (corto) c.valores[String(x)] = (c.valores[String(x)] ?? 0) + 1;
  };
  visitar(valor, "$", 0);
  for (const c of Object.values(campos)) {
    // Muchos valores distintos = no es un indicador (podría ser un día, una hora…): no se guardan.
    if (Object.keys(c.valores).length === 0 || Object.keys(c.valores).length > 12) delete c.valores;
  }
  return campos;
}

/** Compara los conteos de códigos cortos de dos formas JSON (p. ej. el listado de la sesión 1 contra el de la 2). */
export function compararFormas(a, b) {
  const cambios = [];
  if (!a || !b) return null;
  for (const ruta of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const va = JSON.stringify(a[ruta]?.valores ?? null);
    const vb = JSON.stringify(b[ruta]?.valores ?? null);
    if (va !== vb) cambios.push({ campo: ruta, antes: a[ruta]?.valores ?? null, despues: b[ruta]?.valores ?? null });
  }
  return cambios;
}
