#!/usr/bin/env node
// Spike SOL (desechable, NO es código de producción). Mide login, captcha, forma de la bandeja, paginación y si
// listar marca mensajes como leídos. Lo corre el usuario en su máquina con su propia empresa. Ver README.md.
//
// Reglas que el script hace cumplir:
// - Nunca hace clic dentro del buzón: tú navegas; el script solo observa y mide.
// - Un login rechazado, sin confirmar o con captcha detiene la corrida. Nunca reintenta.
// - La salida no lleva texto, valores ni parámetros: solo formas y tiempos. Sin capturas de pantalla.
// - RUC, usuario y clave viven solo en memoria.
import { mkdir, writeFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import readline from "node:readline";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import {
  URL_INICIO, PATRON_URL_LOGIN, PATRON_URL_MENU, PATRON_URL_RETORNO_OAUTH, PATRON_FRAME_BUZON, PATRON_JSON_FORMA,
  PATRON_LISTADO, PATRON_BLOQUEO_LECTURA, SELECTORES_LOGIN, PATRONES_CAPTCHA, ESPERAS, TIPOS_RED, MAX_NODOS,
} from "./config.mjs";
import {
  analizarPagina, listaPrincipal, gruposFirma, compararListas, crearRegistroRed, rutaSegura, enmascarar,
  verificarSalida, compararFormas,
} from "./lib.mjs";

const AQUI = dirname(fileURLToPath(import.meta.url));
const OPC_ANALISIS = { maxNodos: MAX_NODOS, patronesCaptcha: PATRONES_CAPTCHA };

// ---------- argumentos ----------
const args = process.argv.slice(2);
const arg = (n) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : undefined;
};
const REPETICIONES = Math.max(2, Number(arg("--repeticiones") ?? 3) || 3);
const CANAL = arg("--canal"); // chrome | msedge | (vacío = Chromium de Playwright)
const LOGIN_MANUAL = args.includes("--login-manual");
const SIN_DETALLE = args.includes("--sin-detalle");
// Solo para prueba-flujo.mjs: apunta a un SOL falso en localhost, sin ventana y sin pausas largas.
const PRUEBA = process.env.SOL_SPIKE_PRUEBA_URL;
if (PRUEBA && !/^http:\/\/127\.0\.0\.1:\d+\//.test(PRUEBA)) throw new Error("SOL_SPIKE_PRUEBA_URL solo admite 127.0.0.1");
const URL_ENTRADA = PRUEBA ?? URL_INICIO;
const PAUSA_ENTRE_LOGINS = PRUEBA ? 200 : ESPERAS.entreLogins;

// ---------- terminal ----------
// Una sola interfaz con cola de líneas: funciona igual en una terminal y con entrada por tubería (prueba local).
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: Boolean(process.stdin.isTTY) });
const cola = [];
const esperando = [];
let cerrada = false;
let mudo = false;
rl._writeToOutput = (s) => {
  if (!mudo) rl.output.write(s);
};
rl.on("line", (l) => (esperando.length ? esperando.shift()(l) : cola.push(l)));
rl.on("close", () => {
  cerrada = true;
  esperando.splice(0).forEach((r) => r(""));
});
const leerLinea = () =>
  cola.length ? Promise.resolve(cola.shift()) : cerrada ? Promise.resolve("") : new Promise((r) => esperando.push(r));
async function preguntar(texto) {
  process.stdout.write(texto);
  return (await leerLinea()).trim();
}
async function preguntarOculto(texto) {
  process.stdout.write(texto);
  mudo = true;
  try {
    return await leerLinea();
  } finally {
    mudo = false;
    process.stdout.write("\n");
  }
}
async function preguntarNumero(texto) {
  const r = await preguntar(texto);
  return /^\d{1,4}$/.test(r) ? Number(r) : null;
}
const pausa = (texto) => preguntar(`\n${texto}\n> `);
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- login ----------
async function primerVisible(frame, candidatos) {
  for (const sel of candidatos) {
    try {
      const loc = frame.locator(sel).first();
      if (await loc.isVisible()) return { sel, loc };
    } catch {
      /* selector no válido en este frame */
    }
  }
  return null;
}

async function buscarCampos(page) {
  const limite = Date.now() + ESPERAS.selector;
  while (Date.now() < limite) {
    for (const frame of page.frames()) {
      const ruc = await primerVisible(frame, SELECTORES_LOGIN.ruc);
      const usuario = await primerVisible(frame, SELECTORES_LOGIN.usuario);
      const clave = await primerVisible(frame, SELECTORES_LOGIN.clave);
      const aceptar = await primerVisible(frame, SELECTORES_LOGIN.aceptar);
      if (ruc && usuario && clave && aceptar) return { frame, ruc, usuario, clave, aceptar };
    }
    // El campo RUC puede estar oculto tras la pestaña «RUC».
    for (const frame of page.frames()) {
      const pestana = await primerVisible(frame, SELECTORES_LOGIN.pestanaRuc);
      if (pestana) await pestana.loc.click().catch(() => {});
    }
    await dormir(500);
  }
  return null;
}

async function errorVisible(page) {
  for (const frame of page.frames()) if (await primerVisible(frame, SELECTORES_LOGIN.error)) return true;
  return false;
}

async function hayCaptcha(page) {
  for (const f of page.frames()) {
    if (PATRONES_CAPTCHA.urlFrame.test(f.url())) return true;
    const enFrame = await f
      .evaluate(({ clases, titulo }) => clases.some((s) => {
        try {
          return document.querySelector(s) !== null;
        } catch {
          return false;
        }
      }) || new RegExp(titulo, "i").test(document.title || ""), { clases: PATRONES_CAPTCHA.clases, titulo: PATRONES_CAPTCHA.titulo.source })
      .catch(() => false);
    if (enFrame) return true;
  }
  return false;
}

async function esperarResultadoLogin(page) {
  const limite = Date.now() + ESPERAS.resultadoLogin;
  while (Date.now() < limite) {
    if (PATRON_URL_MENU.test(page.url()) && !PATRON_URL_LOGIN.test(page.url())) return "ok";
    if (await errorVisible(page)) return "rechazado";
    if (await hayCaptcha(page)) return "captcha";
    await dormir(500);
  }
  return PATRON_URL_RETORNO_OAUTH.test(page.url()) ? "retorno_oauth_sin_menu" : "sin_confirmar";
}

async function login(page, cred) {
  const r = { modo: cred.manual ? "manual" : "auto" };
  const t0 = Date.now();
  try {
    await page.goto(URL_ENTRADA, { waitUntil: "domcontentloaded", timeout: ESPERAS.navegacion });
  } catch (e) {
    r.resultado = "portal_no_responde";
    r.detalle = enmascarar(e.message?.split("\n")[0], 120);
    return r;
  }
  r.ms_hasta_pagina_login = Date.now() - t0;
  r.url_login = rutaSegura(page.url());
  const inicial = await analizarPagina(page, OPC_ANALISIS);
  r.formas_login = inicial.frames.map((f) => ({ url: f.url, formularios: f.resumen?.formularios, inputs: f.resumen?.inputs }));
  r.captcha_antes = inicial.captcha;
  if (inicial.captcha) {
    r.resultado = "captcha";
    return r;
  }

  let manual = cred.manual;
  if (!manual) {
    const campos = await buscarCampos(page);
    if (!campos) {
      manual = true;
      r.modo = "manual (selectores no encontrados)";
    } else {
      r.selectores = { ruc: campos.ruc.sel, usuario: campos.usuario.sel, clave: campos.clave.sel, aceptar: campos.aceptar.sel };
      r.ms_hasta_formulario = Date.now() - t0;
      await campos.ruc.loc.fill(cred.ruc);
      await campos.usuario.loc.fill(cred.usuario);
      await campos.clave.loc.fill(cred.clave);
      const t1 = Date.now();
      await campos.aceptar.loc.click();
      r.resultado = await esperarResultadoLogin(page);
      r.ms_envio_hasta_salir_de_login = Date.now() - t1;
    }
  }
  if (manual) {
    await pausa("Ingresa TÚ en el navegador con el usuario secundario. Cuando veas el Menú SOL, pulsa Enter.\n" +
      "Si SUNAT rechaza la clave o aparece un captcha, NO reintentes: escribe x y Enter.");
    r.resultado = PATRON_URL_MENU.test(page.url()) && !PATRON_URL_LOGIN.test(page.url()) ? "ok"
      : PATRON_URL_RETORNO_OAUTH.test(page.url()) ? "retorno_oauth_sin_menu" : "sin_confirmar";
  }
  r.mfa_en_url = /[?&]mfaActivo/i.test(page.url());
  if (r.resultado !== "ok") return r;

  const t2 = Date.now();
  await page.waitForLoadState("networkidle", { timeout: ESPERAS.redQuieta }).catch(() => {});
  r.ms_menu_quieto = Date.now() - t2;
  if (!manual) r.ms_total = Date.now() - t0;
  r.url_menu = rutaSegura(page.url());
  r.captcha_despues = await hayCaptcha(page);
  return r;
}

// ---------- resúmenes ----------
const resumenFrames = (a) =>
  a.frames.map((f) => ({ url: f.url, nombre: f.nombre, error: f.error, nodos: f.nodos, truncado: f.truncado, ...f.resumen }));
const resumenLista = (l) =>
  l ? { frame: l.frame, camino: l.camino, item: l.item, filas: l.filas.length, grupos_por_forma: gruposFirma(l) } : null;
const resumenRed = (tramo) => ({
  red_activa_ms: tramo.red_activa_ms,
  llamadas: tramo.eventos.length,
  respuestas_json: tramo.eventos.filter((e) => /json/i.test(e.ctype ?? "")).length,
  eventos: tramo.eventos,
});
/** Forma JSON del primer listado (`listNotiMenPag`) de un tramo de red. */
const formaListado = (tramo) => tramo.eventos.find((e) => PATRON_LISTADO.test(e.ruta) && e.forma)?.forma ?? null;
/** Pedidos de detalle o contenido que hizo el visor en un tramo, y cuántos bloqueó el spike. */
const lecturas = (tramo) => {
  const ev = tramo.eventos.filter((e) => PATRON_BLOQUEO_LECTURA.test(e.ruta));
  return { pedidos: ev.length, bloqueados: ev.filter((e) => /BLOCKED/i.test(e.fallo ?? "")).length };
};
const lista = (a) => listaPrincipal(a, PATRON_FRAME_BUZON);
const mediana = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : null;
};

// ---------- flujo ----------
async function main() {
  console.log(`
Spike SOL · solo lectura
- Usa tu propia empresa y un USUARIO SECUNDARIO con acceso solo al buzón.
- En el buzón tú navegas; nunca abras un mensaje NO leído. El script no hace clic en el buzón.
- Se harán ${REPETICIONES} logins con ${PAUSA_ENTRE_LOGINS / 1000} s de pausa. Un rechazo o captcha detiene todo.
- La salida (carpeta salida/) solo tiene formas y tiempos. Revísala antes de compartirla.
`);
  const ruc = await preguntar("RUC (11 dígitos): ");
  if (!/^\d{11}$/.test(ruc)) throw new Error("RUC inválido");
  const usuario = await preguntar("Usuario secundario SOL: ");
  if (!/^[A-Za-z0-9]{1,20}$/.test(usuario)) throw new Error("usuario inválido");
  if ((await preguntar("¿Es un usuario secundario con acceso solo al buzón? (s/n): ")).toLowerCase() !== "s") {
    throw new Error("crea primero el usuario secundario de perfil mínimo (P-2) y vuelve a correr el spike");
  }
  const clave = LOGIN_MANUAL ? "" : await preguntarOculto("Clave SOL del usuario secundario (no se muestra ni se guarda): ");
  const hayLeido = !SIN_DETALLE &&
    (await preguntar("¿Hay al menos un mensaje YA LEÍDO en el buzón? (s/n): ")).toLowerCase() === "s";
  const cred = { ruc, usuario, clave, manual: LOGIN_MANUAL };

  const pw = createRequire(import.meta.url)("playwright/package.json").version;
  const browser = await chromium.launch({ headless: Boolean(PRUEBA), ...(CANAL ? { channel: CANAL } : {}) });
  const resultado = {
    spike: "sol-buzon",
    version_script: 2,
    fecha: new Date().toISOString().slice(0, 10),
    navegador: { playwright: pw, canal: CANAL ?? "chromium", version: browser.version(), headless: Boolean(PRUEBA), prueba_local: Boolean(PRUEBA) },
    opciones: { repeticiones: REPETICIONES, login_manual: LOGIN_MANUAL, detalle: hayLeido },
    sesiones: [],
    bandeja: null,
    paginacion: null,
    marca_al_listar: null,
    detalle: null,
    tras_detalle: null,
    tiempos: null,
    detenido_por: null,
  };
  const formas = {};
  let lista1 = null;
  let noLeidos1 = null;
  let formaJson1 = null;

  try {
    for (let i = 1; i <= REPETICIONES; i++) {
      if (i > 1) {
        console.log(`\nPausa de ${PAUSA_ENTRE_LOGINS / 1000} s antes del login ${i}…`);
        await dormir(PAUSA_ENTRE_LOGINS);
      }
      const ctx = await browser.newContext({ locale: "es-PE", timezoneId: "America/Lima" });
      const nuevas = [];
      ctx.on("page", (p) => nuevas.push(p));
      // Bloqueo de lectura: el visor pide solo el detalle del primer mensaje; mientras se lista, se aborta.
      const bloqueo = { activo: true, n: 0 };
      await ctx.route(PATRON_BLOQUEO_LECTURA, (route) => {
        if (bloqueo.activo) {
          bloqueo.n++;
          return route.abort("blockedbyclient");
        }
        return route.continue();
      });
      const page = await ctx.newPage();
      const red = crearRegistroRed(page, TIPOS_RED, PATRON_JSON_FORMA);
      console.log(`\n== Sesión ${i}: login ==`);
      const l = await login(page, cred);
      const sesion = { n: i, login: l, red_login: resumenRed(await red.cortar()) };
      resultado.sesiones.push(sesion);
      if (l.resultado !== "ok") {
        resultado.detenido_por = `login ${l.resultado} en la sesión ${i}`;
        console.log(`\nDetenido: login ${l.resultado}. No se reintenta.`);
        await ctx.close();
        break;
      }
      console.log(`Login ok${l.ms_total ? ` en ${(l.ms_total / 1000).toFixed(1)} s` : ""}.`);

      if (i === 1) {
        await pausa("1) Abre «Buzón Electrónico» SIN hacer clic en ningún mensaje. Cuando veas la lista, pulsa Enter.");
        const tramo = await red.cortar();
        const a = await analizarPagina(page, OPC_ANALISIS);
        formas.bandeja_sesion_1 = a.frames;
        lista1 = lista(a);
        formaJson1 = formaListado(tramo);
        resultado.bandeja = {
          red: resumenRed(tramo),
          captcha: a.captcha,
          forma_listado: formaJson1,
          lecturas_al_listar: lecturas(tramo),
          lista: resumenLista(lista1),
          frames: resumenFrames(a),
        };
        noLeidos1 = await preguntarNumero("¿Cuántos mensajes NO leídos ves en esta página? (número, o Enter si no se distingue): ");
        const urlP1 = page.url();
        const r = await pausa("2) Si hay otra página, pasa a la 2 con «Siguiente» (o «2»), espera que cargue y pulsa Enter.\n" +
          "   Si hay una sola página, escribe n y Enter.");
        if (r.toLowerCase() !== "n") {
          const tramoP = await red.cortar();
          const p2 = await analizarPagina(page, OPC_ANALISIS);
          formas.bandeja_pagina_2 = p2.frames;
          const lp2 = lista(p2);
          const ids1 = new Set((lista1?.filas ?? []).map((f) => f.id));
          resultado.paginacion = {
            hay_mas_de_una: true,
            red: resumenRed(tramoP),
            lecturas_al_paginar: lecturas(tramoP),
            cambia_url_de_la_pagina: rutaSegura(urlP1) !== rutaSegura(page.url()),
            lista_pagina_2: resumenLista(lp2),
            misma_forma_que_pagina_1: lp2?.item === lista1?.item,
            filas_repetidas_con_pagina_1: (lp2?.filas ?? []).filter((f) => ids1.has(f.id)).length,
          };
        } else {
          resultado.paginacion = { hay_mas_de_una: false };
        }
      }

      if (i === 2 && lista1) {
        await pausa("1) Abre otra vez «Buzón Electrónico» SIN hacer clic en ningún mensaje. Cuando veas la lista, pulsa Enter.");
        const tramo = await red.cortar();
        const a = await analizarPagina(page, OPC_ANALISIS);
        formas.bandeja_sesion_2 = a.frames;
        const lista2 = lista(a);
        const noLeidos2 = await preguntarNumero("¿Cuántos mensajes NO leídos ves ahora? (número, o Enter si no se distingue): ");
        const cmp = compararListas(lista1, lista2);
        const formaJson2 = formaListado(tramo);
        const cambiosJson = compararFormas(formaJson1, formaJson2);
        const mismosNoLeidos = noLeidos1 === null || noLeidos2 === null || noLeidos1 === noLeidos2;
        resultado.marca_al_listar = {
          red_bandeja_sesion_2: resumenRed(tramo),
          lecturas_al_listar: lecturas(tramo),
          json_cambios: cambiosJson,
          dom: cmp,
          no_leidos_vistos: { sesion_1: noLeidos1, sesion_2: noLeidos2 },
          // Manda el JSON del listado (fuente de datos del visor); el DOM es secundario.
          conclusion: cambiosJson === null
            ? (cmp.comparadas === 0 ? "sin_datos" : cmp.cambiadas === 0 && mismosNoLeidos ? "listar_no_marca (solo DOM)" : "REVISAR (solo DOM)")
            : cambiosJson.length === 0 && mismosNoLeidos ? "listar_no_marca"
            : "REVISAR: cambió el listado JSON o los no leídos",
        };

        if (hayLeido) {
          bloqueo.activo = false; // solo durante este paso se permite pedir un detalle
          const r = await pausa("3) Haz clic SOLO en un mensaje que YA figure como LEÍDO. Cuando veas su detalle, pulsa Enter.\n" +
            "   Si dudas de que esté leído, escribe n y Enter (no se abre nada).");
          bloqueo.activo = true;
          if (r.toLowerCase() !== "n") {
            const tramoD = await red.cortar();
            const otras = nuevas.filter((p) => p !== page && !p.isClosed());
            const objetivo = otras.length ? otras[otras.length - 1] : page;
            const d = await analizarPagina(objetivo, OPC_ANALISIS);
            formas.detalle = d.frames;
            resultado.detalle = {
              red: resumenRed(tramoD),
              lecturas: lecturas(tramoD),
              abre_pestana_nueva: otras.length > 0,
              url: rutaSegura(objetivo.url()),
              frames: resumenFrames(d),
            };
            const yaLeido = (await preguntar("¿Ese mensaje ya estaba leído antes de abrirlo? (s/n): ")).toLowerCase() === "s";
            await pausa("4) Vuelve a la bandeja (página 1) sin abrir otro mensaje y pulsa Enter.");
            const tramo3 = await red.cortar();
            const a3 = await analizarPagina(page, OPC_ANALISIS);
            const lista3 = lista(a3);
            const noLeidos3 = await preguntarNumero("¿Cuántos mensajes NO leídos ves ahora? (número, o Enter): ");
            const cmp3 = compararListas(lista2, lista3);
            const formaJson3 = formaListado(tramo3);
            resultado.tras_detalle = {
              mensaje_ya_leido_segun_usuario: yaLeido,
              lecturas_al_volver: lecturas(tramo3),
              json_cambios: compararFormas(formaJson2, formaJson3),
              dom: cmp3,
              no_leidos_vistos: { antes: noLeidos2, despues: noLeidos3 },
              conclusion: (compararFormas(formaJson2, formaJson3) ?? []).length === 0 && noLeidos2 === noLeidos3
                ? "abrir_un_leido_no_cambio_nada" : "REVISAR: cambió la bandeja tras abrir",
            };
          }
        }
      }

      await pausa("Cierra la sesión con «Salir» en SOL (si lo encuentras) y pulsa Enter.");
      sesion.red_salida = resumenRed(await red.cortar());
      sesion.lecturas_bloqueadas = bloqueo.n;
      await ctx.close();
    }
  } finally {
    await browser.close().catch(() => {});
  }
  rl.close();

  const logins = resultado.sesiones.map((s) => s.login.ms_total).filter((x) => typeof x === "number");
  const bandejaMs = resultado.bandeja?.red?.red_activa_ms ?? null;
  resultado.tiempos = {
    login_ms: { n: logins.length, min: logins.length ? Math.min(...logins) : null, mediana: mediana(logins), max: logins.length ? Math.max(...logins) : null },
    bandeja_red_activa_ms: bandejaMs,
    pagina_siguiente_red_activa_ms: resultado.paginacion?.red?.red_activa_ms ?? null,
    estimado_por_cliente_ms: mediana(logins) !== null && bandejaMs !== null ? mediana(logins) + bandejaMs : null,
    objetivo_ms: 30_000,
  };

  // ---------- salida ----------
  const sello = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
  const dir = join(AQUI, "salida", sello);
  await mkdir(dir, { recursive: true });
  const prohibidos = [ruc, usuario, clave].filter(Boolean);
  for (const [nombre, datos] of [["resumen.json", resultado], ["formas.json", formas]]) {
    const problemas = verificarSalida(datos, prohibidos);
    const archivo = problemas.length ? `NO-COMPARTIR-${nombre}` : nombre;
    await writeFile(join(dir, archivo), JSON.stringify(datos, null, 2));
    if (problemas.length) console.log(`\nAVISO: ${archivo} no pasó la revisión (${problemas.join("; ")}). No lo compartas.`);
  }

  console.log(`
== Resultado ==
Detenido por:        ${resultado.detenido_por ?? "—"}
Captcha:             ${resultado.sesiones.some((s) => s.login.captcha_antes || s.login.captcha_despues) ? "SÍ" : "no detectado"}
Login (mediana):     ${resultado.tiempos.login_ms.mediana ?? "—"} ms
Bandeja (red):       ${bandejaMs ?? "—"} ms
Estimado/cliente:    ${resultado.tiempos.estimado_por_cliente_ms ?? "—"} ms (objetivo < 30000)
Filas en la bandeja: ${resultado.bandeja?.lista?.filas ?? "—"}
Paginación:          ${resultado.paginacion?.hay_mas_de_una ? "sí" : resultado.paginacion ? "no" : "—"}
Listar marca leído:  ${resultado.marca_al_listar?.conclusion ?? "—"}
Tras abrir un leído: ${resultado.tras_detalle?.conclusion ?? "—"}

Archivos en ${dir}
Comparte solo resumen.json (y formas.json si te lo pido), después de revisarlos.`);
}

main().catch((e) => {
  rl.close();
  console.error(`\nError: ${enmascarar(e?.message?.split("\n")[0] ?? String(e), 200)}`);
  process.exitCode = 1;
});
