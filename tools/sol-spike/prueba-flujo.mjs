// Prueba del flujo completo de spike.mjs contra un SOL FALSO en 127.0.0.1 (sin red externa ni datos reales).
// Simula las respuestas del usuario por la entrada estándar y revisa resumen.json.
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import { readFile, readdir, rm } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const AQUI = dirname(fileURLToPath(import.meta.url));
// `--canal msedge` o `--canal chrome` usa el navegador instalado (sin descargar Chromium).
const iCanal = process.argv.indexOf("--canal");
const CANAL = iCanal >= 0 ? ["--canal", process.argv[iCanal + 1]] : [];
const RUC = "20999999991";
const USUARIO = "PRUEBA01";
const CLAVE = "clave-falsa-123";

const fila = (i, leido) =>
  `<tr class="${leido ? "leido" : "noleido"}" onclick="ver('${i}')"><td>Asunto ${RUC} ${i}</td><td>2026-11-0${i}</td></tr>`;
const paginas = {
  "/v1/clientessol/abc/oauth2/loginMenuSol": `<html><body>
    <button id="btnPorRuc">RUC</button>
    <input id="txtRuc"><input id="txtUsuario"><input id="txtContrasena" type="password">
    <button id="btnAceptar" type="button">Iniciar sesión</button><span id="spanMensajeError" style="display:none">Clave incorrecta</span>
    <script>
      btnAceptar.onclick = async () => {
        await fetch('/api/login', { method: 'POST' });
        if (txtUsuario.value === 'MALO') spanMensajeError.style.display = 'inline';
        else location.href = '/cl-ti-itmenu/menu.htm';
      };
    </script></body></html>`,
  // Menú con 10 opciones (más filas que la bandeja: el spike debe elegir la bandeja del iframe del visor).
  "/cl-ti-itmenu/menu.htm": `<html><body><ul class="ulMenu">${"<li class='liOpcion'>Opción</li>".repeat(10)}</ul>
    <iframe id="iframeApplication" src="/ol-ti-itvisornoti/visor/master"></iframe></body></html>`,
  // Visor: lista por JSON y, como el real, pide SOLO el detalle del primer mensaje (el spike debe bloquearlo).
  "/ol-ti-itvisornoti/visor/master": `<html><body><table id="lista"><tbody></tbody></table>
    <script>
      // Se recarga cada 150 ms para que cada tramo medido por el spike tenga su listado (aquí nadie hace clic).
      const cargar = () => fetch('/ol-ti-itvisornoti/visor/listNotiMenPag?page=1&ruc=${RUC}').then(r => r.json()).then(() => {
        document.querySelector('tbody').innerHTML = ${JSON.stringify([1, 2, 3, 4, 5].map((i) => fila(i, i > 2)).join(""))};
        return fetch('/ol-ti-itvisornoti/visor/obtenerDetalleNotiMen?codigoMensaje=1234567');
      }).catch(() => {});
      cargar();
      setInterval(cargar, 150);
    </script></body></html>`,
};

let detallesServidos = 0;
const servidor = http.createServer((req, res) => {
  const ruta = req.url.split("?")[0];
  if (ruta === "/cl-ti-itmenu/MenuInternet.htm") {
    res.writeHead(302, { location: "/v1/clientessol/abc/oauth2/loginMenuSol?state=xyz" });
    return res.end();
  }
  if (ruta === "/ol-ti-itvisornoti/visor/listNotiMenPag") {
    res.writeHead(200, { "content-type": "application/json" });
    const rows = [1, 2, 3, 4, 5].map((i) => ({ codMensaje: `123456${i}`, leido: i > 2 ? "1" : "0", asunto: `Asunto ${RUC}` }));
    return res.end(JSON.stringify({ rows, total: 5 }));
  }
  if (ruta === "/ol-ti-itvisornoti/visor/obtenerDetalleNotiMen") {
    detallesServidos++;
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ cuerpo: "Texto del mensaje" }));
  }
  if (ruta.startsWith("/api/")) {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ ok: true, ruc: RUC }));
  }
  if (paginas[ruta]) {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    return res.end(paginas[ruta]);
  }
  res.writeHead(404);
  res.end();
});
await new Promise((r) => servidor.listen(0, "127.0.0.1", r));
const URL = `http://127.0.0.1:${servidor.address().port}/cl-ti-itmenu/MenuInternet.htm`;

async function correr(respuestas, extra = []) {
  await rm(join(AQUI, "salida"), { recursive: true, force: true });
  const hijo = spawn(process.execPath, [join(AQUI, "spike.mjs"), ...extra, ...CANAL], {
    env: { ...process.env, SOL_SPIKE_PRUEBA_URL: URL },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let salida = "";
  hijo.stdout.on("data", (d) => (salida += d));
  hijo.stderr.on("data", (d) => (salida += d));
  hijo.stdin.end(respuestas.join("\n") + "\n");
  const codigo = await new Promise((r) => hijo.on("close", r));
  assert.equal(codigo, 0, salida);
  const [dir] = await readdir(join(AQUI, "salida"));
  const archivos = await readdir(join(AQUI, "salida", dir));
  const textos = Object.fromEntries(
    await Promise.all(archivos.map(async (a) => [a, await readFile(join(AQUI, "salida", dir, a), "utf8")])),
  );
  for (const [a, t] of Object.entries(textos)) {
    for (const p of [RUC, USUARIO, CLAVE, "Asunto", "Clave incorrecta", "xyz", "1234561", "Texto del mensaje"]) assert.ok(!t.includes(p), `${a} contiene «${p}»`);
  }
  assert.ok(!salida.includes(CLAVE), "la clave no se muestra en la terminal");
  if (!textos["resumen.json"]) throw new Error(`sin resumen.json: ${archivos}\n${salida.slice(-3000)}`);
  return { resumen: JSON.parse(textos["resumen.json"]), archivos, salida };
}

try {
  // 1. Corrida feliz: 3 logins, bandeja de 5 filas (2 no leídas), sin paginación, sin detalle.
  const ok = await correr([RUC, USUARIO, "s", CLAVE, "n", "", "2", "n", "", "", "2", "", ""], ["--repeticiones", "3"]);
  const r = ok.resumen;
  assert.deepEqual(ok.archivos.sort(), ["formas.json", "resumen.json"]);
  assert.equal(r.detenido_por, null);
  assert.equal(r.sesiones.length, 3);
  assert.ok(r.sesiones.every((s) => s.login.resultado === "ok" && s.login.modo === "auto"));
  assert.equal(r.sesiones[0].login.selectores.clave, "#txtContrasena");
  assert.equal(r.bandeja.lista.filas, 5);
  assert.deepEqual(r.bandeja.lista.grupos_por_forma.map((g) => g.filas), [3, 2]);
  assert.equal(r.paginacion.hay_mas_de_una, false);
  // El detalle automático del visor se bloqueó: nunca llegó al servidor.
  assert.ok(r.bandeja.lecturas_al_listar.pedidos >= 1);
  assert.equal(r.bandeja.lecturas_al_listar.bloqueados, r.bandeja.lecturas_al_listar.pedidos);
  assert.equal(detallesServidos, 0);
  assert.deepEqual(r.bandeja.forma_listado["$.rows[].leido"].valores, { 0: 2, 1: 3 });
  assert.equal(r.bandeja.forma_listado["$.rows[].codMensaje"].valores, undefined);
  assert.deepEqual(r.marca_al_listar.json_cambios, []);
  assert.equal(r.marca_al_listar.conclusion, "listar_no_marca");
  assert.equal(r.marca_al_listar.dom.comparadas, 5);
  assert.ok(r.sesiones[0].red_login.eventos.some((e) => e.metodo === "POST" && e.ruta.endsWith("/api/login")));
  assert.ok(typeof r.tiempos.login_ms.mediana === "number");
  assert.equal(r.navegador.prueba_local, true);

  // 2. Login rechazado: se detiene en la sesión 1 y no reintenta.
  const malo = await correr([RUC, "MALO", "s", CLAVE, "n"]);
  assert.equal(malo.resumen.sesiones.length, 1);
  assert.equal(malo.resumen.sesiones[0].login.resultado, "rechazado");
  assert.match(malo.resumen.detenido_por, /rechazado/);
  assert.equal(malo.resumen.sesiones[0].red_login.eventos.filter((e) => e.ruta.endsWith("/api/login")).length, 1);

  // 3. Con detalle de un mensaje ya leído (2 logins).
  const det = await correr([RUC, USUARIO, "s", CLAVE, "s", "", "2", "n", "", "", "2", "", "s", "", "2", ""], ["--repeticiones", "2"]);
  assert.equal(det.resumen.sesiones.length, 2);
  assert.equal(det.resumen.detalle.abre_pestana_nueva, false);
  assert.equal(det.resumen.tras_detalle.mensaje_ya_leido_segun_usuario, true);
  assert.equal(det.resumen.tras_detalle.conclusion, "abrir_un_leido_no_cambio_nada");

  // 4. Sin usuario secundario no corre.
  await rm(join(AQUI, "salida"), { recursive: true, force: true });
  const hijo = spawn(process.execPath, [join(AQUI, "spike.mjs"), ...CANAL], { env: { ...process.env, SOL_SPIKE_PRUEBA_URL: URL } });
  hijo.stdin.end([RUC, USUARIO, "n"].join("\n") + "\n");
  assert.equal(await new Promise((res) => hijo.on("close", res)), 1);

  console.log("prueba-flujo: ok (4 escenarios)");
} finally {
  await rm(join(AQUI, "salida"), { recursive: true, force: true });
  servidor.close();
}
