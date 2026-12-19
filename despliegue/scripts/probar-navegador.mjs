// Spec 050: ¿arranca Chromium CON ventana dentro de Xvfb en esta imagen? No abre ninguna página externa ni usa credenciales.
import { createRequire } from "node:module";
const require = createRequire("/repo/packages/sunat-sol/package.json");
const { chromium } = require("playwright");

const t0 = Date.now();
const navegador = await chromium.launch({ headless: false });
try {
  const pagina = await navegador.newPage();
  await pagina.setContent("<title>contapp-navegador-ok</title><h1>ok</h1>");
  const titulo = await pagina.title();
  console.log(`✔ Chromium ${navegador.version()} abrió una página con ventana (DISPLAY=${process.env.DISPLAY ?? "sin definir"}) · título=${titulo} · ${Date.now() - t0} ms`);
  if (titulo !== "contapp-navegador-ok") throw new Error("la página no cargó");
} finally {
  await navegador.close();
}
