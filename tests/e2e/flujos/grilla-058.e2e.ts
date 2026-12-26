// E-19 · Grilla de compras, ver y excluir (spec 058a, T12), con el backend, el worker y la base reales: columnas nuevas
// (CA-3), ocultar y ordenar con más de una página (R-3), totales al pie iguales al resumen (CA-1, CA-2), motivo
// obligatorio en fila, lote y API (CA-4), exclusiones antiguas (CA-5), R-GP e ISC (casos reales), y 1366 y 390 px.
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import {
  PERIODO,
  RUCS,
  alerta,
  estado,
  expect,
  test,
  type Api,
  type Cliente,
  type Sesion,
  type Sesiones,
} from "../soporte/fixtures.js";
import { RAIZ, URL_BACKEND, URL_FRONTEND } from "../soporte/pila/entorno.js";
import {
  CASILLEROS,
  abrirMenuAcciones,
  apiCompras,
  casilleroDelResumen,
  celda,
  celdaPie,
  compraPorComprobante,
  filasDeCompras,
  grilla,
  irACelda,
  irAlInicio,
  mostrarAcciones,
  pie,
  rutaCompras,
  totalDelResumen,
} from "../soporte/selectores/compras.js";
import { dialogoAprender } from "../soporte/selectores/gastos.js";
import { esperarXmlDescargados } from "../soporte/selectores/lupa.js";
import type { Siembra } from "../soporte/siembra.js";
import { sembrarCompras, sembrarVolumen } from "../soporte/siembra-grilla.js";
import { sembrarComprasAntiguas } from "../soporte/siembra-usd.js";

test.setTimeout(150_000);

interface Entorno {
  siembra: Siembra;
  sesiones: Sesiones;
  api: (sesion: Sesion) => Api;
}

const OBLIGATORIO = "Escribe el motivo de la exclusión.";
const SIN_MOTIVO = "Sin motivo registrado";
const MOTIVO = "No corresponde al giro del negocio";

async function preparar({ siembra, sesiones, api }: Entorno) {
  const estudio = await siembra.estudio();
  const cliente = await siembra.cliente(estudio.tenantId, { ruc: RUCS.contribuyente });
  const abierta = await sesiones.paginaDe(estudio.dueno);
  return { estudio, cliente, llamadas: api(abierta.sesion), ...abierta };
}

/** Las 5 compras de fixture descargadas, con sus XML (simulados) ya procesados, y la pantalla abierta. */
async function conFixtures(entorno: Entorno) {
  const p = await preparar(entorno);
  await p.llamadas.cargarCredenciales(p.cliente.id);
  await p.llamadas.descargar(p.cliente.id, PERIODO);
  await esperarXmlDescargados(p.llamadas, p.cliente.id);
  return p;
}

async function abrir(page: Page, cliente: Cliente, filas?: number): Promise<void> {
  await page.goto(rutaCompras(cliente.id, PERIODO));
  await expect(grilla(page)).toBeVisible();
  if (filas !== undefined) await expect(filasDeCompras(page)).toHaveCount(filas);
}

/** Sube un XML como lo haría la persona: queda `subido` (no simulado) y su primer ítem es la glosa. */
async function subirXml(api: Api, cliente: Cliente, compraId: string, archivo: string): Promise<void> {
  const r = await fetch(`${URL_BACKEND}${apiCompras(cliente.id, PERIODO)}/${compraId}/xml`, {
    method: "POST",
    headers: {
      Cookie: api.sesion.cookie,
      "X-Estudio": api.sesion.tenantId,
      "X-Forwarded-For": api.sesion.ip,
      "X-CSRF-Token": api.sesion.csrf,
      Origin: URL_FRONTEND,
      "Content-Type": "application/xml",
    },
    body: readFileSync(`${RAIZ}/fixtures/xml/${archivo}`, "utf8"),
  });
  const cuerpo = await r.text();
  expect(r.status, cuerpo).toBeLessThan(300);
}

async function columnas(page: Page, marcar: string[], desmarcar: string[] = []): Promise<void> {
  const boton = page.getByRole("button", { name: "Columnas", exact: true });
  await boton.click();
  const grupo = page.getByRole("group", { name: "Columnas visibles" });
  for (const n of marcar) await grupo.getByRole("checkbox", { name: n, exact: true }).check();
  for (const n of desmarcar) await grupo.getByRole("checkbox", { name: n, exact: true }).uncheck();
  await page.keyboard.press("Escape");
  await expect(grupo).toHaveCount(0);
}

/** El encabezado de una columna (no el de su grupo, que puede llamarse igual: «Total»). */
const encabezado = (page: Page, nombre: string) =>
  grilla(page).locator(`[role="columnheader"][aria-label="${nombre}"]`);

/** Con columnas de más a la vista, llega a una celda con las flechas, sea cual sea el orden. */
async function irHasta(page: Page, comprobante: string, columna: string): Promise<void> {
  await irAlInicio(page);
  await celda(page, comprobante, "comprobante").focus();
  for (let i = 0; i < 30; i += 1) {
    const actual = await page.evaluate(() => document.activeElement?.getAttribute("data-col"));
    if (actual === columna) return;
    await page.keyboard.press("ArrowRight");
  }
  throw new Error(`No se llegó a la columna ${columna}.`);
}

/** Las 11 cifras del pie, cuando ya están calculadas. */
async function cifrasDelPie(page: Page): Promise<string[]> {
  await expect(pie(page)).toHaveAttribute("aria-busy", "false");
  const salida: string[] = [];
  for (const [id] of CASILLEROS) salida.push((await celdaPie(page, id).innerText()).trim());
  return salida;
}

/** La columna «Vigente» del resumen, en el mismo orden. */
async function vigenteDelResumen(page: Page): Promise<string[]> {
  const salida: string[] = [];
  for (const [, nombre] of CASILLEROS) {
    salida.push((await casilleroDelResumen(page, nombre).nth(1).innerText()).trim());
  }
  return salida;
}

const centimos = (texto: string): number => Math.round(Number(texto.replaceAll(",", "")) * 100);
const sumarCifras = (a: string[], b: string[]): number[] => a.map((x, i) => centimos(x) + centimos(b[i]!));

async function verVista(page: Page, vista: "Con IGV" | "Sin IGV" | "Excluidas"): Promise<void> {
  await page.getByRole("radio", { name: vista, exact: true }).check();
}

/** El pie de «Con IGV» más el de «Sin IGV» es el «Vigente» del resumen en los 11 casilleros (CA-2). */
async function pieIgualAlResumen(page: Page): Promise<void> {
  await expect(async () => {
    await verVista(page, "Con IGV");
    const con = await cifrasDelPie(page);
    await verVista(page, "Sin IGV");
    const sin = await cifrasDelPie(page);
    expect(sumarCifras(con, sin)).toEqual((await vigenteDelResumen(page)).map(centimos));
  }).toPass({ timeout: 20_000 });
  await verVista(page, "Con IGV");
}

/** Recorre toda la grilla (virtualizada) y devuelve el texto de una columna fila por fila, en el orden en pantalla. */
async function columnaEntera(page: Page, columna: string): Promise<string[]> {
  return grilla(page).evaluate(async (g, col) => {
    const pintado = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
    const vistas = new Map<number, string>();
    // Las columnas se virtualizan: se lee desde el principio a lo ancho.
    g.scrollLeft = 0;
    for (let arriba = 0; ; arriba += 350) {
      g.scrollTop = arriba;
      await pintado();
      for (const f of g.querySelectorAll("[data-fila]")) {
        const celdaDeFila = f.querySelector(`[data-col="${col}"]`);
        if (celdaDeFila) vistas.set(Number(f.getAttribute("aria-rowindex")), celdaDeFila.textContent ?? "");
      }
      if (g.scrollTop + g.clientHeight >= g.scrollHeight - 1) break;
    }
    g.scrollTop = 0;
    return [...vistas].sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  }, columna);
}

async function historialDe(page: Page, comprobante: string) {
  await mostrarAcciones(page);
  await page.getByRole("button", { name: `Historial de ${comprobante}` }).click();
  const panel = page.getByRole("complementary", { name: "Historial de la compra" });
  await expect(panel.getByRole("region", { name: "Versiones" })).toBeVisible();
  return panel;
}

interface Detalle {
  vigente: { excluida: boolean; motivo: string | null; version: number };
  versiones: { excluida: boolean; motivo: string | null; accion: string }[];
}
const detalle = (api: Api, cliente: Cliente, id: string): Promise<Detalle> =>
  api.exigir<Detalle>("GET", `${apiCompras(cliente.id, PERIODO)}/${id}`);

test("columnas nuevas con y sin dato; deshacer devuelve el origen a «SUNAT» (CA-3)", async ({
  siembra,
  sesiones,
  api,
}) => {
  const { page, cliente, llamadas } = await conFixtures({ siembra, sesiones, api });
  await sembrarCompras(cliente, PERIODO, [{ serie: "F009", numero: 1, montos: ["100.00", "18.00", "118.00"] }]);
  const deDos = await compraPorComprobante(llamadas, cliente.id, PERIODO, "F001-2056");
  await subirXml(llamadas, cliente, deDos.id, "20700000045-01-F001-2056.xml");
  const deUno = await compraPorComprobante(llamadas, cliente.id, PERIODO, "F001-4062");
  await subirXml(llamadas, cliente, deUno.id, "20700000061-01-F001-4062.xml");
  const bolsas = await compraPorComprobante(llamadas, cliente.id, PERIODO, "F001-3064");
  await llamadas.exigir("POST", `${apiCompras(cliente.id, PERIODO)}/${bolsas.id}/editar`, {
    versionBase: bolsas.version,
    cambios: { datosOficiales: { fechaVencimiento: "2026-10-30" } },
  });
  await llamadas.exigir("POST", apiCompras(cliente.id, PERIODO), {
    tipo: "01",
    serie: "F002",
    numero: "7",
    proveedor: { tipo: "6", numero: RUCS.generico, razonSocial: "PRUEBA AGREGADA" },
    fecha: "2026-10-20",
    moneda: "PEN",
    montos: { biDg: "10.00", igvDg: "1.80" },
  });
  const zapatilla = await compraPorComprobante(llamadas, cliente.id, PERIODO, "F001-5070");
  await llamadas.exigir("POST", `${apiCompras(cliente.id, PERIODO)}/${zapatilla.id}/excluir`, {
    versionBase: zapatilla.version,
    motivo: MOTIVO,
  });

  await abrir(page, cliente, 5);
  // Al inicio TC, Glosa y Origen no se ven (P-6).
  for (const n of ["Vencimiento", "Estado", "Moneda"]) await expect(encabezado(page, n)).toHaveCount(1);
  for (const n of ["Tipo de cambio", "Glosa", "Origen"]) await expect(encabezado(page, n)).toHaveCount(0);
  await columnas(page, ["Tipo de cambio", "Glosa", "Origen"]);

  const ver = async (comprobante: string, columna: "vencimiento" | "tipoCambio" | "glosa" | "estado" | "origen") => {
    await irHasta(page, comprobante, columna);
    return celda(page, comprobante, columna);
  };
  await expect(await ver("F001-3064", "vencimiento")).toHaveText("2026-10-30");
  await expect(await ver("F009-1", "vencimiento")).toHaveText("—");
  await expect(await ver("F001-4062", "tipoCambio")).toHaveText("3.300");
  await expect(await ver("F009-1", "tipoCambio")).toHaveText("—");
  const glosaDos = await ver("F001-2056", "glosa");
  await expect(glosaDos).toHaveText("Producto gravado de prueba (PRUEBA)y 1 más");
  const glosaUno = await ver("F001-4062", "glosa");
  await expect(glosaUno).toHaveText("Servicio de prueba en dólares (PRUEBA)");
  // Con XML simulado, o sin XML, no hay glosa.
  await expect(await ver("F001-3064", "glosa")).toHaveText("—");
  await expect(await ver("F009-1", "glosa")).toHaveText("—");
  await expect(await ver("F009-1", "estado")).toHaveText("OK");
  await expect(await ver("F001-2056", "estado")).toHaveText("Con observación");
  await expect(await ver("F009-1", "origen")).toHaveText("SUNAT");
  await expect(await ver("F002-7", "origen")).toHaveText("A mano");

  await verVista(page, "Excluidas");
  await expect(filasDeCompras(page)).toHaveCount(1);
  await expect(await ver("F001-5070", "estado")).toHaveText(`Excluida${MOTIVO}`);
  await verVista(page, "Con IGV");
  await expect(filasDeCompras(page)).toHaveCount(5);

  // Editar un monto la vuelve «SUNAT · corregida»; deshacer, otra vez «SUNAT».
  await irHasta(page, "F009-1", "biDg");
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Base DG de F009-1")).toBeFocused();
  await page.keyboard.type("200.00");
  await page.keyboard.press("Enter");
  await expect(estado(page, "Cambios guardados.")).toHaveCount(1);
  await celda(page, "F009-1", "comprobante").focus();
  await expect(await ver("F009-1", "origen")).toHaveText("SUNAT · corregida");
  await celda(page, "F009-1", "comprobante").focus();
  await page.keyboard.press("Control+z");
  await expect(estado(page, /Se deshizo/)).toHaveCount(1);
  await expect(await ver("F009-1", "origen")).toHaveText("SUNAT");
});

test("ocultar una columna y mostrar otra se recuerda tras recargar; las fijas no se ofrecen (R-3)", async ({
  siembra,
  sesiones,
  api,
}) => {
  const { page, cliente } = await preparar({ siembra, sesiones, api });
  await sembrarCompras(cliente, PERIODO, [{ serie: "F009", numero: 1, montos: ["100.00", "18.00", "118.00"] }]);
  await abrir(page, cliente, 1);

  await page.getByRole("button", { name: "Columnas", exact: true }).click();
  const grupo = page.getByRole("group", { name: "Columnas visibles" });
  for (const fija of ["Seleccionar", "Tipo", "Comprobante", "Proveedor", "Total", "Ver comprobante", "Acciones"]) {
    await expect(grupo.getByRole("checkbox", { name: fija, exact: true })).toHaveCount(0);
  }
  await page.keyboard.press("Escape");

  await columnas(page, ["Glosa"], ["Vencimiento", "Base DG"]);
  const comprobar = async () => {
    await expect(encabezado(page, "Vencimiento")).toHaveCount(0);
    await expect(encabezado(page, "Base DG")).toHaveCount(0);
    await expect(encabezado(page, "Glosa")).toHaveCount(1);
    await expect(celda(page, "F009-1", "vencimiento")).toHaveCount(0);
    await expect(celda(page, "F009-1", "glosa")).toHaveCount(1);
    await expect(celdaPie(page, "biDg")).toHaveCount(0);
  };
  await comprobar();
  await page.reload();
  await expect(filasDeCompras(page)).toHaveCount(1);
  await comprobar();
  expect(await page.evaluate(() => localStorage.getItem("contapp.compras.columnas"))).toBe(
    JSON.stringify({ v: 1, ocultas: ["tipoCambio", "origen", "vencimiento", "biDg"] }),
  );
  await columnas(page, ["Vencimiento", "Base DG"]);
  await expect(encabezado(page, "Vencimiento")).toHaveCount(1);
});

test("ordenar 2.300 compras por encabezado y por «Ordenar por»: el orden es del servidor y completo", async ({
  siembra,
  sesiones,
  api,
}) => {
  const N = 2_300;
  const { page, cliente } = await preparar({ siembra, sesiones, api });
  await sembrarVolumen(cliente, PERIODO, N);
  const listados: URLSearchParams[] = [];
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (r.method() === "GET" && u.pathname.endsWith(`/periodos/${PERIODO}/compras`)) listados.push(u.searchParams);
  });
  await abrir(page, cliente);
  const cargadas = page.getByRole("button", { name: `Seleccionar las ${N} del filtro` });
  await expect(cargadas).toBeEnabled({ timeout: 30_000 });
  const bases = Array.from({ length: N }, (_, k) => 10_000 + k); // céntimos: 100.00 … 122.99
  const totales = bases.map((b) => b + Math.round((b * 18) / 100));

  listados.length = 0;
  /** Espera a que lleguen los tres bloques del orden pedido y a que la lista quede completa. */
  const completa = async (orden: string, sentido: string) => {
    await expect
      .poll(() => listados.filter((q) => q.get("orden") === orden && q.get("sentido") === sentido && q.has("cursor")).length)
      .toBeGreaterThanOrEqual(2);
    await expect(page.getByRole("status").filter({ hasText: `${N} compras cargadas` })).toHaveCount(1, {
      timeout: 30_000,
    });
  };
  await page.getByRole("button", { name: "Ordenar por Total", exact: true }).click();
  await expect(encabezado(page, "Total")).toHaveAttribute("aria-sort", "ascending");
  await completa("total", "asc");
  expect(listados.every((q) => q.get("orden") === "total" && q.get("sentido") === "asc")).toBe(true);
  expect(listados.filter((q) => q.has("cursor")).length).toBeGreaterThanOrEqual(2);
  expect((await columnaEntera(page, "total")).map(centimos)).toEqual(totales);

  await page.getByRole("button", { name: "Ordenar por Total", exact: true }).click();
  await expect(encabezado(page, "Total")).toHaveAttribute("aria-sort", "descending");
  await completa("total", "desc");
  expect((await columnaEntera(page, "total")).map(centimos)).toEqual([...totales].reverse());

  await page.getByLabel("Ordenar por", { exact: true }).selectOption({ label: "Proveedor" });
  await page.getByLabel("Sentido", { exact: true }).selectOption({ label: "Ascendente" });
  await expect(encabezado(page, "Proveedor")).toHaveAttribute("aria-sort", "ascending");
  await completa("proveedor", "asc");
  const nombres = (await columnaEntera(page, "proveedor")).map((t) => /PRUEBA PROVEEDOR \d{5}/.exec(t)?.[0]);
  expect(nombres).toEqual(
    Array.from({ length: N }, (_, k) => `PRUEBA PROVEEDOR ${String(k).padStart(5, "0")}`),
  );
  // El pie no depende del orden ni de lo cargado.
  await expect(celdaPie(page, "total")).toHaveText(
    (totales.reduce((s, t) => s + t, 0) / 100).toLocaleString("en-US", { minimumFractionDigits: 2 }),
  );
});

test("reordenar con todo seleccionado conserva la selección, espera la carga y el lote se aplica a todas", async ({
  siembra,
  sesiones,
  api,
}) => {
  const N = 2_300;
  const { page, cliente, llamadas } = await preparar({ siembra, sesiones, api });
  await sembrarVolumen(cliente, PERIODO, N);
  await abrir(page, cliente);
  const todas = page.getByRole("button", { name: `Seleccionar las ${N} del filtro` });
  await expect(todas).toBeEnabled({ timeout: 30_000 });
  await todas.click();
  const barra = page.getByRole("toolbar", { name: "Acciones sobre la selección" });
  await expect(barra).toContainText(`${N} seleccionadas`);

  // Los bloques siguientes del orden nuevo se retienen: mientras falten, la barra no puede actuar.
  let soltar: () => void = () => undefined;
  const retenidos = new Promise<void>((r) => (soltar = r));
  await page.route(
    (u) => u.pathname.endsWith(`/periodos/${PERIODO}/compras`) && u.searchParams.has("cursor"),
    async (ruta) => {
      await retenidos;
      await ruta.continue();
    },
  );
  await page.getByRole("button", { name: "Ordenar por Total", exact: true }).click();
  await expect(barra).toContainText("Aún faltan cargar compras seleccionadas");
  await expect(barra).toContainText(`${N} seleccionadas`);
  await expect(barra.getByRole("button", { name: "Excluir", exact: true })).toBeDisabled();
  soltar();
  await expect(page.getByRole("status").filter({ hasText: `${N} compras cargadas` })).toHaveCount(1, {
    timeout: 30_000,
  });
  await expect(barra.getByRole("button", { name: "Excluir", exact: true })).toBeEnabled();

  const lotes: { items: unknown[]; motivo?: string }[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/masivas/excluir")) lotes.push(r.postDataJSON());
  });
  await barra.getByRole("button", { name: "Excluir", exact: true }).click();
  await barra.getByLabel("Motivo", { exact: true }).fill(MOTIVO);
  await barra.getByRole("button", { name: "Excluir", exact: true }).last().click();
  const informe = page.getByRole("dialog", { name: "Resultado de la acción masiva" });
  await expect(informe).toContainText(`${N} aplicadas`, { timeout: 60_000 });
  expect(lotes).toHaveLength(1);
  expect(lotes[0]?.items).toHaveLength(N);
  await informe.getByRole("button", { name: "Cerrar" }).click();
  await expect(celdaPie(page, "total")).toHaveText("0.00");
  const excluidas = await llamadas.exigir<{ n: number }>(
    "GET",
    `${apiCompras(cliente.id, PERIODO)}/totales?vista=excluidas`,
  );
  expect(excluidas.n).toBe(N);
});

test("el pie es «Vigente» del resumen y cambia al editar, excluir, deshacer y filtrar (CA-2)", async ({
  siembra,
  sesiones,
  api,
}) => {
  const { page, cliente } = await conFixtures({ siembra, sesiones, api });
  await abrir(page, cliente, 4);
  const total = celdaPie(page, "total");
  await expect(total).toHaveText("320.19");
  await expect(pie(page)).toContainText("4 compras");
  await expect(celdaPie(page, "biDg")).toHaveText("271.98");
  await expect(celdaPie(page, "igvDg")).toHaveText("46.71");
  await verVista(page, "Sin IGV");
  await expect(total).toHaveText("770.00");
  await verVista(page, "Excluidas");
  await expect(total).toHaveText("0.00");
  await expect(pie(page)).toContainText("0 compras");
  await pieIgualAlResumen(page);

  // Editar.
  await irACelda(page, "F001-3064", "biDg");
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Base DG de F001-3064")).toBeFocused();
  await page.keyboard.type("200.00");
  await page.keyboard.press("Tab");
  await page.keyboard.type("36.00");
  await page.keyboard.press("Enter");
  await expect(total).toHaveText("438.19");
  await expect(celdaPie(page, "biDg")).toHaveText("371.98");
  await pieIgualAlResumen(page);

  // Excluir.
  const menu = await abrirMenuAcciones(page, "F001-5070");
  await menu.getByRole("menuitem", { name: "Excluir", exact: true }).click();
  const dialogo = page.getByRole("dialog", { name: "Excluir F001-5070" });
  await dialogo.getByLabel("Motivo", { exact: true }).fill(MOTIVO);
  await dialogo.getByRole("button", { name: "Excluir", exact: true }).click();
  const aprender = dialogoAprender(page);
  await expect(aprender).toBeVisible();
  await aprender.getByRole("button", { name: "Ahora no" }).click();
  await expect(total).toHaveText("261.19");
  await verVista(page, "Excluidas");
  await expect(total).toHaveText("177.00");
  await expect(celdaPie(page, "biDg")).toHaveText("150.00");
  await expect(celdaPie(page, "igvDg")).toHaveText("27.00");
  await expect(pie(page)).toContainText("1 compra");
  await pieIgualAlResumen(page);

  // Deshacer.
  await celda(page, "F001-2056", "comprobante").focus();
  await page.keyboard.press("Control+z");
  await expect(estado(page, /Se deshizo/)).toHaveCount(1);
  await expect(total).toHaveText("438.19");
  await verVista(page, "Excluidas");
  await expect(total).toHaveText("0.00");
  await verVista(page, "Con IGV");

  // Filtrar.
  const buscar = page.getByRole("searchbox", { name: "Buscar por RUC, razón social o serie-número" });
  await buscar.fill("BOLSAS");
  await expect(filasDeCompras(page)).toHaveCount(1);
  await expect(total).toHaveText("237.50");
  await expect(pie(page)).toContainText("1 compra");
  await buscar.fill("zzz");
  await expect(filasDeCompras(page)).toHaveCount(0);
  await expect(total).toHaveText("0.00");
  await buscar.fill("");
  await expect(total).toHaveText("438.19");
  // Con una columna de montos oculta, el pie sigue alineado con las suyas.
  await columnas(page, [], ["Base DG"]);
  await expect(celdaPie(page, "biDg")).toHaveCount(0);
  await expect(total).toHaveText("438.19");
});

test("cifras de CA-1: nota de crédito, USD del SIRE, excluidas y «1 por confirmar»", async ({
  siembra,
  sesiones,
  api,
}) => {
  const { page, cliente } = await preparar({ siembra, sesiones, api });
  await sembrarCompras(cliente, PERIODO, [
    { serie: "F010", numero: 1, montos: ["100.00", "18.00", "118.00"] },
    { tipo: "07", serie: "FC10", numero: 1, montos: ["-50.00", "-9.00", "-59.00"] },
    { serie: "F010", numero: 2, moneda: "USD", tipoCambio: "3.750", montos: ["370.00", "66.60", "436.60"] },
    { serie: "F010", numero: 3, montos: ["200.00", "36.00", "236.00"], excluidaCon: { motivo: MOTIVO } },
  ]);
  await abrir(page, cliente, 3);
  const tres = async (base: string, igv: string, total: string) => {
    await expect(celdaPie(page, "biDg")).toHaveText(base);
    await expect(celdaPie(page, "igvDg")).toHaveText(igv);
    await expect(celdaPie(page, "total")).toHaveText(total);
  };
  await tres("420.00", "75.60", "495.60");
  await expect(pie(page)).not.toContainText("por confirmar");
  await verVista(page, "Excluidas");
  await expect(celdaPie(page, "total")).toHaveText("236.00");
  await verVista(page, "Con IGV");

  await sembrarComprasAntiguas(cliente, PERIODO, [
    { origen: "agregada", serie: "F010", numero: 4, tipoCambio: "3.750", versiones: [["100.00", "18.00", "118.00"]] },
  ]);
  await page.reload();
  await expect(filasDeCompras(page)).toHaveCount(4);
  await tres("795.00", "143.10", "938.10");
  await expect(pie(page)).toContainText("1 por confirmar");
  await pieIgualAlResumen(page);
});

test("el pie es «Vigente» también con una por confirmar y una sin tipo de cambio (CA-2)", async ({
  siembra,
  sesiones,
  api,
}) => {
  const { page, cliente } = await conFixtures({ siembra, sesiones, api });
  await sembrarCompras(cliente, PERIODO, [
    { serie: "F011", numero: 1, moneda: "USD", tipoCambio: null, montos: ["100.00", "18.00", "118.00"] },
  ]);
  await sembrarComprasAntiguas(cliente, PERIODO, [
    { origen: "agregada", serie: "F011", numero: 2, tipoCambio: "3.750", versiones: [["100.00", "18.00", "118.00"]] },
  ]);
  await abrir(page, cliente, 6);
  await expect(celdaPie(page, "total")).toHaveText("762.69"); // 320.19 + 442.50; la sin TC no suma
  await expect(pie(page)).toContainText("6 compras");
  await expect(pie(page)).toContainText("1 por confirmar");
  await expect(pie(page)).toContainText("1 sin tipo de cambio");
  await pieIgualAlResumen(page);
  await expect(totalDelResumen(page).nth(1)).toHaveText("1,532.69");
});

test("una exclusión antigua sin motivo y otra con motivo en blanco dicen «Sin motivo registrado» y no bloquean (CA-5)", async ({
  siembra,
  sesiones,
  api,
}) => {
  const { page, cliente, llamadas } = await preparar({ siembra, sesiones, api });
  await sembrarCompras(cliente, PERIODO, [
    { serie: "F012", numero: 1, montos: ["100.00", "18.00", "118.00"], excluidaCon: { motivo: null } },
    { serie: "F012", numero: 2, montos: ["200.00", "36.00", "236.00"], excluidaCon: { motivo: "   " } },
    { serie: "F012", numero: 3, montos: ["300.00", "54.00", "354.00"] },
  ]);
  await abrir(page, cliente, 1);
  await verVista(page, "Excluidas");
  await expect(filasDeCompras(page)).toHaveCount(2);
  await expect(celdaPie(page, "total")).toHaveText("354.00");
  for (const c of ["F012-1", "F012-2"]) {
    await irHasta(page, c, "estado");
    await expect(celda(page, c, "estado")).toHaveText(`Excluida${SIN_MOTIVO}`);
    const panel = await historialDe(page, c);
    const versiones = panel.getByRole("region", { name: "Versiones" }).getByRole("listitem");
    await expect(versiones).toHaveCount(2);
    await expect(versiones.filter({ hasText: "Excluida" })).toContainText(SIN_MOTIVO);
    await expect(panel.getByText(SIN_MOTIVO)).toHaveCount(1);
    await panel.getByRole("button", { name: "Cerrar", exact: true }).click();
  }
  // No bloquean: se trabaja el resto, se restaura una y el periodo se marca revisado.
  const menu = await abrirMenuAcciones(page, "F012-1");
  await menu.getByRole("menuitem", { name: "Restaurar" }).click();
  await expect(estado(page, "Compra restaurada.")).toHaveCount(1);
  await celda(page, "F012-2", "comprobante").focus();
  await page.keyboard.press("Control+z");
  await expect(estado(page, /Se deshizo/)).toHaveCount(1);
  const vuelta = await compraPorComprobante(llamadas, cliente.id, PERIODO, "F012-1");
  expect(vuelta.excluida).toBe(true);
  expect((await detalle(llamadas, cliente, vuelta.id)).vigente.motivo).toBeNull();
});

test("motivo obligatorio en fila, en lote de 12 y en la API; queda en el historial (CA-4)", async ({
  siembra,
  sesiones,
  api,
  vigilancia,
}) => {
  vigilancia.permitirError(/409|400/);
  const { page, cliente, llamadas } = await preparar({ siembra, sesiones, api });
  await siembra.comprasPorSql(cliente.id, PERIODO, 13);
  await abrir(page, cliente, 13);
  const escrituras: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && /\/excluir$/.test(r.url())) escrituras.push(r.url());
  });

  // Fila.
  const menu = await abrirMenuAcciones(page, "F001-1");
  await menu.getByRole("menuitem", { name: "Excluir", exact: true }).click();
  const dialogo = page.getByRole("dialog", { name: "Excluir F001-1" });
  const confirmar = dialogo.getByRole("button", { name: "Excluir", exact: true });
  const campo = dialogo.getByLabel("Motivo", { exact: true });
  for (const malo of ["", "     "]) {
    await campo.fill(malo);
    await confirmar.click();
    await expect(dialogo.getByRole("alert")).toHaveText(OBLIGATORIO);
    await expect(campo).toHaveAttribute("aria-invalid", "true");
  }
  expect(escrituras).toHaveLength(0);
  await campo.fill("Motivo de una fila");
  await confirmar.click();
  const aprender = dialogoAprender(page);
  await expect(aprender.or(estado(page, "Compra excluida.")).first()).toBeVisible();
  if (await aprender.isVisible()) await aprender.getByRole("button", { name: "Ahora no" }).click();
  await expect(filasDeCompras(page)).toHaveCount(12);
  expect(escrituras).toHaveLength(1);

  // API: sin motivo, con espacios o invisible no escribe nada, en la fila y en el lote.
  const otra = await compraPorComprobante(llamadas, cliente.id, PERIODO, "F001-2");
  const base = apiCompras(cliente.id, PERIODO);
  for (const motivo of [undefined, "", "    ", "\u200B\u200B", "x".repeat(201)]) {
    const cuerpo = motivo === undefined ? {} : { motivo };
    const fila1 = await llamadas.pedir("POST", `${base}/${otra.id}/excluir`, { versionBase: 1, ...cuerpo });
    expect(fila1.status).toBe(400);
    const lote = await llamadas.pedir("POST", `${base}/masivas/excluir`, {
      items: [{ compraId: otra.id, versionBase: 1 }],
      ...cuerpo,
    });
    expect(lote.status).toBe(400);
  }
  expect((await detalle(llamadas, cliente, otra.id)).versiones).toHaveLength(1);

  // Lote de 12.
  await page.getByRole("button", { name: "Seleccionar las 12 del filtro" }).click();
  const barra = page.getByRole("toolbar", { name: "Acciones sobre la selección" });
  await barra.getByRole("button", { name: "Excluir", exact: true }).click();
  const formulario = barra.getByRole("form");
  const delLote = formulario.getByLabel("Motivo", { exact: true });
  for (const malo of ["", "   "]) {
    await delLote.fill(malo);
    await formulario.getByRole("button", { name: "Excluir", exact: true }).click();
    await expect(barra.getByRole("alert")).toHaveText(OBLIGATORIO);
  }
  expect(escrituras).toHaveLength(1);
  const antes = await llamadas.exigir<{ filas: { id: string }[] }>("GET", `${base}?vista=con_igv&limite=100`);
  expect(antes.filas).toHaveLength(12);
  await delLote.fill("Motivo común del lote");
  await formulario.getByRole("button", { name: "Excluir", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Resultado de la acción masiva" })).toContainText("12 aplicadas");
  await page.getByRole("button", { name: "Cerrar", exact: true }).click();
  for (const f of antes.filas) {
    const d = await detalle(llamadas, cliente, f.id);
    expect(d.vigente).toMatchObject({ excluida: true, motivo: "Motivo común del lote" });
  }
  await verVista(page, "Excluidas");
  await expect(filasDeCompras(page)).toHaveCount(13);
  const panel = await historialDe(page, "F001-2");
  await expect(panel.getByRole("region", { name: "Versiones" })).toContainText("Motivo común del lote");
});

test("casos reales: la zapatilla queda con el motivo de R-GP y San Juan suma su ISC al pie", async ({
  siembra,
  sesiones,
  api,
}) => {
  const { page, cliente, llamadas } = await conFixtures({ siembra, sesiones, api });
  await abrir(page, cliente, 4);

  const menu = await abrirMenuAcciones(page, "F001-5070");
  await menu.getByRole("menuitem", { name: "Aceptar sugerencias" }).click();
  const sugerencias = page.getByRole("dialog", { name: "Aceptar sugerencias F001-5070" });
  await sugerencias.getByRole("button", { name: "Aceptar R-GP" }).click();
  await sugerencias.getByRole("button", { name: "Confirmar", exact: true }).click();
  await expect(estado(page, "Sugerencia aceptada.")).toHaveCount(1);
  await verVista(page, "Excluidas");
  await expect(filasDeCompras(page)).toHaveCount(1);
  await irHasta(page, "F001-5070", "estado");
  await expect(celda(page, "F001-5070", "estado")).toContainText(/^ExcluidaGasto personal \(R-GP\): zapatilla/);
  const zapatilla = await compraPorComprobante(llamadas, cliente.id, PERIODO, "F001-5070");
  expect((await detalle(llamadas, cliente, zapatilla.id)).vigente.motivo).toMatch(/^Gasto personal \(R-GP\): zapatilla/);
  const panel = await historialDe(page, "F001-5070");
  await expect(panel.getByRole("region", { name: "Versiones" })).toContainText("Gasto personal (R-GP): zapatilla");
  await panel.getByRole("button", { name: "Cerrar", exact: true }).click();

  await verVista(page, "Sin IGV");
  await expect(celdaPie(page, "isc")).toHaveText("0.00");
  await expect(celdaPie(page, "total")).toHaveText("770.00");
  const sanJuan = await abrirMenuAcciones(page, "F001-1040");
  await sanJuan.getByRole("menuitem", { name: "Aceptar sugerencias" }).click();
  await page
    .getByRole("dialog", { name: "Aceptar sugerencias F001-1040" })
    .getByRole("button", { name: "Aceptar R-ISC" })
    .click();
  await expect(estado(page, "Sugerencia aceptada.")).toHaveCount(1);
  await expect(celdaPie(page, "isc")).toHaveText("770.00");
  await expect(celdaPie(page, "biDg")).toHaveText("0.00");
  await expect(celdaPie(page, "total")).toHaveText("770.00");
  await columnas(page, ["Origen"]);
  await irHasta(page, "F001-1040", "origen");
  await expect(celda(page, "F001-1040", "origen")).toHaveText("SUNAT · corregida");
});

/** La celda con el foco se ve entera: dentro de la grilla, bajo la cabecera, sobre el pie y sin una fija encima. */
async function celdaActivaDestapada(page: Page): Promise<string> {
  return grilla(page).evaluate(async (g) => {
    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
    const activa = (document.activeElement as HTMLElement).closest<HTMLElement>('[role="gridcell"]');
    if (!activa) return "sin celda activa";
    const c = activa.getBoundingClientRect();
    const caja = g.getBoundingClientRect();
    const nombre = `${activa.dataset.col} fila ${activa.dataset.r}`;
    if (c.left < caja.left - 1 || c.right > caja.right + 1) return `${nombre}: fuera a lo ancho ${c.left}-${c.right}`;
    const puntos: [number, number][] = [
      [c.left + 6, c.top + c.height / 2],
      [c.right - 3, c.top + c.height / 2],
      [c.left + c.width / 2, c.top + 3],
      [c.left + c.width / 2, c.bottom - 3],
    ];
    for (const [x, y] of puntos) {
      const arriba = document.elementFromPoint(x, y);
      if (!arriba || !activa.contains(arriba)) {
        const tapa = arriba?.closest<HTMLElement>("[data-col],[role]");
        return `${nombre}: tapada en ${Math.round(x)},${Math.round(y)} por ${tapa?.dataset.col ?? tapa?.getAttribute("role")}`;
      }
    }
    return "ok";
  });
}

test("a 1366 px quedan fijas casilla, comprobante y total, y el teclado no deja celdas tapadas", async ({
  siembra,
  sesiones,
  api,
}, testInfo) => {
  const { page, cliente } = await preparar({ siembra, sesiones, api });
  await sembrarVolumen(cliente, PERIODO, 40, { conXml: true });
  await page.setViewportSize({ width: 1366, height: 768 });
  await abrir(page, cliente);
  await expect(page.getByRole("status").filter({ hasText: "40 compras cargadas" })).toHaveCount(1);
  await columnas(page, ["Tipo de cambio", "Glosa", "Origen"]);

  const fijas = await grilla(page).evaluate((g) =>
    [...g.querySelector("[data-fila]")!.querySelectorAll<HTMLElement>("[data-col]")]
      .filter((c) => getComputedStyle(c).position === "sticky")
      .map((c) => c.dataset.col),
  );
  expect(fijas).toEqual(["seleccionar", "comprobante", "total"]);

  const columnasTotales = Number(await grilla(page).getAttribute("aria-colcount"));
  expect(columnasTotales).toBe(26);
  const fallos: string[] = [];
  const revisar = async (paso: string) => {
    const r = await celdaActivaDestapada(page);
    if (r !== "ok") fallos.push(`${paso}: ${r}`);
  };
  // El teclado desplaza la grilla, no la página (015): como haría la persona, se deja la grilla entera en la ventana.
  await grilla(page).evaluate((g) => g.scrollIntoView({ block: "center" }));
  await grilla(page).locator('[data-r="0"][data-c="0"]').focus();
  for (let i = 1; i < columnasTotales; i += 1) {
    await page.keyboard.press("ArrowRight");
    await revisar("derecha");
  }
  await page.screenshot({ path: testInfo.outputPath("1366-derecha.png") });
  for (let i = 1; i < columnasTotales; i += 1) {
    await page.keyboard.press("ArrowLeft");
    await revisar("izquierda");
  }
  // Tab recorre igual las celdas y sus controles.
  await grilla(page).locator('[data-r="0"][data-c="0"]').focus();
  await page.keyboard.press("End");
  await revisar("fin");
  await page.keyboard.press("Home");
  await revisar("inicio");
  for (let i = 1; i < columnasTotales; i += 1) await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Home");
  for (let i = 0; i < 8; i += 1) await page.keyboard.press("ArrowRight");
  expect(await page.evaluate(() => document.activeElement?.getAttribute("data-col"))).toBe("glosa");
  for (let i = 0; i < 39; i += 1) {
    await page.keyboard.press("ArrowDown");
    await revisar("abajo");
  }
  await page.screenshot({ path: testInfo.outputPath("1366-abajo.png") });
  for (let i = 0; i < 39; i += 1) {
    await page.keyboard.press("ArrowUp");
    await revisar("arriba");
  }
  await page.keyboard.press("PageDown");
  await revisar("av-pag");
  await page.keyboard.press("Control+End");
  await revisar("ctrl-fin");
  await page.keyboard.press("Control+Home");
  await revisar("ctrl-inicio");
  expect(fallos).toEqual([]);

  // Edición: Tab por las 10 celdas de monto, con el campo siempre a la vista.
  const primero = (await columnaEntera(page, "comprobante"))[0]!.trim();
  await irHasta(page, primero, "biDg");
  await grilla(page).evaluate((g) => g.scrollIntoView({ block: "center" }));
  await page.keyboard.press("Enter");
  await expect(page.getByLabel(`Base DG de ${primero}`)).toBeFocused();
  for (let i = 0; i < 9; i += 1) {
    await page.keyboard.press("Tab");
    await revisar("tab en edición");
  }
  await page.keyboard.press("Escape");
  for (let i = 0; i < 9; i += 1) {
    await page.keyboard.press("ArrowLeft");
    await revisar("tras Esc");
  }
  expect(fallos).toEqual([]);

  // Los encabezados que ordenan se alcanzan con el teclado y ordenan con Enter.
  const boton = page.getByRole("button", { name: "Ordenar por Proveedor", exact: true });
  await boton.focus();
  await page.keyboard.press("Enter");
  await expect(encabezado(page, "Proveedor")).toHaveAttribute("aria-sort", "ascending");
});

test("a 390 px solo se desplaza la grilla: columnas, orden, pie y excluir (CA-13)", async ({
  siembra,
  sesiones,
  api,
}, testInfo) => {
  const { page, cliente } = await preparar({ siembra, sesiones, api });
  await sembrarVolumen(cliente, PERIODO, 60);
  await page.setViewportSize({ width: 390, height: 844 });
  await abrir(page, cliente);
  await expect(page.getByRole("status").filter({ hasText: "60 compras cargadas" })).toHaveCount(1);
  const sinDesplazar = async () =>
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  await sinDesplazar();
  expect(await grilla(page).evaluate((g) => g.scrollWidth > g.clientWidth)).toBe(true);
  await expect(pie(page)).toBeVisible();

  await page.getByRole("button", { name: "Columnas", exact: true }).click();
  await sinDesplazar();
  await page.screenshot({ path: testInfo.outputPath("390-columnas.png") });
  await page.keyboard.press("Escape");

  await page.getByLabel("Ordenar por", { exact: true }).selectOption({ label: "Total" });
  await page.getByLabel("Sentido", { exact: true }).selectOption({ label: "Descendente" });
  await expect(encabezado(page, "Total")).toHaveAttribute("aria-sort", "descending");
  // Base 100.59 (la mayor de 60) más su IGV 18.11.
  await mostrarAcciones(page);
  await expect(filasDeCompras(page).first().locator('[data-col="total"]')).toHaveText("118.70");
  await sinDesplazar();
  await grilla(page).scrollIntoViewIfNeeded();
  await expect(celdaPie(page, "total")).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath("390-pie.png") });
  await irAlInicio(page);

  await filasDeCompras(page).first().getByRole("checkbox").check();
  const barra = page.getByRole("toolbar", { name: "Acciones sobre la selección" });
  await barra.getByRole("button", { name: "Excluir", exact: true }).click();
  await sinDesplazar();
  await barra.getByRole("form").getByRole("button", { name: "Excluir", exact: true }).click();
  await expect(alerta(page, OBLIGATORIO)).toHaveCount(1);
  await sinDesplazar();
  await page.screenshot({ path: testInfo.outputPath("390-motivo.png") });
  await barra.getByLabel("Motivo", { exact: true }).fill(MOTIVO);
  await barra.getByRole("form").getByRole("button", { name: "Excluir", exact: true }).click();
  await page.getByRole("dialog", { name: "Resultado de la acción masiva" }).getByRole("button", { name: "Cerrar" }).click();
  await expect(pie(page)).toContainText("59 compras");
  await sinDesplazar();
});
