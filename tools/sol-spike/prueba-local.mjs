// Prueba local del spike con HTML sintético (sin red, sin SUNAT, sin datos reales).
// Verifica que el análisis encuentra la bandeja, distingue leídos de no leídos por forma, detecta cambios y captcha,
// y que la salida no filtra texto, números de documento ni valores de campos.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { analizarPagina, listaPrincipal, gruposFirma, compararListas, verificarSalida, rutaSegura } from "./lib.mjs";
import { PATRONES_CAPTCHA, MAX_NODOS } from "./config.mjs";

const OPC = { maxNodos: MAX_NODOS, patronesCaptcha: PATRONES_CAPTCHA };
const SECRETO = "TEXTO-SECRETO";
const RUC = "20999999991";

const fila = (i, leido) => `
  <tr class="fila ${leido ? "leido" : "noleido"}" onclick="verMensaje('${RUC}${i}')" style="font-weight:${leido ? 400 : 700}">
    <td><img src="/img/${leido ? "sobre-abierto" : "sobre"}.png"></td>
    <td>${SECRETO} asunto ${i} RUC ${RUC}</td><td>2026-11-0${i}</td>
    <td><a href="https://e-menu.sunat.gob.pe/buzon/adjunto?id=${RUC}${i}&ruc=${RUC}">descargar.pdf</a></td>
  </tr>`;
const bandeja = (leidos) => `
  <html><head><title>Buzón ${SECRETO}</title></head><body>
  <form action="/buzon/listar?ruc=${RUC}" method="post"><input name="ruc" type="hidden" value="${RUC}"></form>
  <table id="tblMensajes"><tbody>${leidos.map((l, i) => fila(i + 1, l)).join("")}</tbody></table>
  <div class="paginador"><a href="#">«</a><a href="#">1</a><a href="#">2</a><a href="#">Siguiente</a></div>
  </body></html>`;

// `--canal msedge` o `--canal chrome` usa el navegador instalado (sin descargar Chromium).
const i = process.argv.indexOf("--canal");
const CANAL = i >= 0 ? process.argv[i + 1] : undefined;
const browser = await chromium.launch(CANAL ? { channel: CANAL } : {});
try {
  const page = await browser.newPage();
  const estados = [false, false, false, true, true, true, true];
  await page.setContent(`<html><body><h1>${SECRETO}</h1><iframe id="iframeApplication" srcdoc='${bandeja(estados).replace(/'/g, "&#39;")}'></iframe></body></html>`);
  await page.frames()[1].waitForSelector("#tblMensajes");

  // 1. Encuentra la bandeja dentro del iframe y agrupa por forma (3 no leídos y 4 leídos).
  const a1 = await analizarPagina(page, OPC);
  const l1 = listaPrincipal(a1);
  assert.equal(l1.filas.length, 7);
  const grupos = gruposFirma(l1);
  assert.deepEqual(grupos.map((g) => g.filas), [4, 3]);
  assert.ok(grupos[1].firma.includes("noleido") && grupos[1].firma.includes("fw700"));
  assert.equal(a1.captcha, false);
  const marco = a1.frames.find((f) => f.listas?.length);
  assert.ok(marco.resumen.paginacionCuenta >= 3, "debe ver los controles de paginación");
  assert.equal(marco.resumen.enlacesAdjunto, 7);
  assert.equal(marco.resumen.tablas[0].filas, 7);

  // 2. La salida no lleva texto, RUC, valores ni parámetros.
  const json = JSON.stringify(a1);
  for (const prohibido of [SECRETO, RUC, "asunto", "2026-11-0", "descargar.pdf", "Buzón"]) {
    assert.ok(!json.includes(prohibido), `la salida no debe contener «${prohibido}»`);
  }
  assert.ok(json.includes("verMensaje(…)"), "las funciones de onclick se conservan sin argumentos");
  assert.ok(json.includes("e-menu.sunat.gob.pe/buzon/adjunto?id&ruc"), "de la query solo quedan los nombres");
  assert.deepEqual(verificarSalida(a1, [RUC]), []);
  assert.ok(l1.filas.every((f) => /^[a-p]{12}$/.test(f.id)), "ids de fila sin dígitos");

  // 3. Mismo listado otra vez: sin cambios.
  const l1b = listaPrincipal(await analizarPagina(page, OPC));
  assert.equal(compararListas(l1, l1b).cambiadas, 0);
  assert.equal(compararListas(l1, l1b).comparadas, 7);

  // 4. Un mensaje pasa a leído: se detecta como un cambio de forma en una fila.
  await page.frames()[1].evaluate(() => {
    const tr = document.querySelector("tr.noleido");
    tr.className = "fila leido";
    tr.style.fontWeight = "400";
    tr.querySelector("img").setAttribute("src", "/img/sobre-abierto.png");
  });
  const cmp = compararListas(l1, listaPrincipal(await analizarPagina(page, OPC)));
  assert.equal(cmp.cambiadas, 1);
  assert.equal(cmp.tiposDeCambio.length, 1);

  // 5. Captcha por clase y por iframe.
  await page.setContent(`<html><body><div class="g-recaptcha"></div></body></html>`);
  assert.equal((await analizarPagina(page, OPC)).captcha, true);
  await page.setContent(`<html><head><title>Just a moment...</title></head><body></body></html>`);
  assert.equal((await analizarPagina(page, OPC)).captcha, true);

  // 6. Rutas y defensa final.
  assert.equal(rutaSegura(`https://e-menu.sunat.gob.pe/x/${RUC}/y?ruc=${RUC}&k=1`), "e-menu.sunat.gob.pe/x/#/y?ruc&k");
  assert.deepEqual(verificarSalida({ a: "fila #" }, [RUC]), []);
  assert.ok(verificarSalida({ a: `x${RUC}` }, []).length > 0);
  assert.ok(verificarSalida({ a: "usuarioX" }, ["usuarioX"]).length > 0);

  console.log("prueba-local: ok (6 bloques)");
} finally {
  await browser.close();
}
