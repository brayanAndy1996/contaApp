// E-20 · Corregir la fecha y el tipo de cambio de una compra (spec 058b, B10; CA-6 a CA-12 y CA-14, casos mixta y redondeo
// USD), con el backend, el worker y la base reales: la misma cifra en grilla, pie, resumen, previo, Excel, archivo e
// historial; deshacer; la elección «Recalcular» o «Dejar»; la fecha con un IGV al 10.5 %; el diálogo desde la lupa; 1366 y
// 390 px y teclado. Cifras a mano: 370.00 + 66.60 a 3.700 son US$ 100.00 + 18.00; a 3.750, 375.00 + 67.50 = 442.50.
import { readFileSync } from "node:fs";
import type { Locator, Page } from "@playwright/test";
import {
  PERIODO,
  RUCS,
  estado,
  expect,
  test,
  type Api,
  type Cliente,
  type Estudio,
  type Sesion,
  type Sesiones,
} from "../soporte/fixtures.js";
import {
  abrirPanelArchivo,
  botonGenerar,
  erroresDe,
  versiones,
} from "../soporte/selectores/archivo.js";
import {
  abrirMenuAcciones,
  apiCompras,
  casilleroDelResumen,
  celda,
  celdaPie,
  compraPorComprobante,
  fila,
  filasDeCompras,
  grilla,
  irAlInicio,
  mostrarAcciones,
  pie,
  rutaCompras,
  totalDelResumen,
} from "../soporte/selectores/compras.js";
import { abrirLupaConEnter, esperarXmlDescargados } from "../soporte/selectores/lupa.js";
import type { Siembra } from "../soporte/siembra.js";
import { sembrarCompras, type CompraSembrada } from "../soporte/siembra-grilla.js";
import { sembrarComprasAntiguas } from "../soporte/siembra-usd.js";
import { leerXlsx, porTitulo } from "../soporte/xlsx.js";
import { lineasDe, primeraEntradaZip } from "../soporte/zip.js";

test.setTimeout(150_000);

const ESCRITORIO = { width: 1366, height: 768 };
const MOVIL = { width: 390, height: 844 };
const PERIODO_2027 = "202701";
const SIN_CONFIRMAR = "Primero confirma si los montos están en dólares o en soles.";

/** La fila del SIRE de CA-6: US$ 100.00 + 18.00 que SUNAT ya trae en soles con TC 3.700. */
const SIRE_USD: CompraSembrada = {
  serie: "F010",
  numero: 1,
  moneda: "USD",
  tipoCambio: "3.700",
  montos: ["370.00", "66.60", "436.60"],
};

interface Preparado {
  estudio: Estudio;
  cliente: Cliente;
  llamadas: Api;
}

async function preparar(siembra: Siembra, sesiones: Sesiones, api: (s: Sesion) => Api): Promise<Preparado> {
  const estudio = await siembra.estudio();
  const cliente = await siembra.cliente(estudio.tenantId, { ruc: RUCS.contribuyente });
  const llamadas = api(await sesiones.entrar(estudio.dueno));
  return { estudio, cliente, llamadas };
}

async function abrir(
  sesiones: Sesiones,
  { estudio, cliente }: Preparado,
  opciones: { periodo?: string; ventana?: { width: number; height: number }; filas?: number } = {},
): Promise<Page> {
  const { page } = await sesiones.paginaDe(estudio.dueno);
  await page.setViewportSize(opciones.ventana ?? ESCRITORIO);
  await page.goto(rutaCompras(cliente.id, opciones.periodo ?? PERIODO));
  await expect(grilla(page)).toBeVisible();
  if (opciones.filas !== undefined) await expect(filasDeCompras(page)).toHaveCount(opciones.filas);
  return page;
}

async function mostrarColumnas(page: Page, nombres: string[]): Promise<void> {
  await page.getByRole("button", { name: "Columnas", exact: true }).click();
  const grupo = page.getByRole("group", { name: "Columnas visibles" });
  for (const n of nombres) await grupo.getByRole("checkbox", { name: n, exact: true }).check();
  await page.keyboard.press("Escape");
  await expect(grupo).toHaveCount(0);
}

/** El texto de una celda, desplazando la grilla a lo ancho hasta que la columna virtualizada aparezca. */
async function enCelda(page: Page, comprobante: string, columna: Parameters<typeof celda>[2], texto: string | RegExp) {
  await expect(async () => {
    await grilla(page).evaluate(async (g, col) => {
      for (let x = 0; x <= g.scrollWidth; x += 100) {
        g.scrollLeft = x;
        await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
        const c = g.querySelector<HTMLElement>(`[data-fila] [data-col="${col}"]`);
        const marco = g.getBoundingClientRect();
        if (c && c.getBoundingClientRect().right <= marco.right + 1) break;
      }
    }, columna);
    await expect(celda(page, comprobante, columna)).toContainText(texto, { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
}

async function montosEnGrilla(page: Page, comprobante: string, [base, igv, total]: readonly string[]): Promise<void> {
  await enCelda(page, comprobante, "biDg", base!);
  await enCelda(page, comprobante, "igvDg", igv!);
  await expect(celda(page, comprobante, "total")).toContainText(total!);
  await irAlInicio(page);
}

async function montosEnPie(page: Page, [base, igv, total]: readonly string[]): Promise<void> {
  await expect(pie(page)).toHaveAttribute("aria-busy", "false");
  await expect(async () => {
    await grilla(page).evaluate((g) => (g.scrollLeft = g.scrollWidth / 3));
    await expect(celdaPie(page, "biDg")).toHaveText(base!, { timeout: 1_000 });
    await expect(celdaPie(page, "igvDg")).toHaveText(igv!, { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  await expect(celdaPie(page, "total")).toHaveText(total!);
  await irAlInicio(page);
}

/** El diálogo de corregir abierto desde el menú de la fila. */
async function abrirCorregir(page: Page, comprobante: string, enSoles = false): Promise<Locator> {
  const nombre = enSoles ? "Corregir fecha" : "Corregir fecha y tipo de cambio";
  const menu = await abrirMenuAcciones(page, comprobante);
  await menu.getByRole("menuitem", { name: nombre, exact: true }).click();
  const dialogo = page.getByRole("dialog", { name: `${nombre} ${comprobante}`, exact: true });
  await expect(dialogo).toBeVisible();
  return dialogo;
}

const campoTc = (d: Locator): Locator => d.getByRole("textbox", { name: "Tipo de cambio" });
const campoFecha = (d: Locator): Locator => d.getByLabel("Fecha de emisión");
const botonGuardar = (d: Locator): Locator => d.getByRole("button", { name: "Guardar", exact: true });

/** Las celdas de una fila de «Antes y después»: (dólares), antes, después. */
async function lineaDelDialogo(d: Locator, casillero: string, celdas: string[]): Promise<void> {
  const linea = d
    .getByRole("table", { name: "Antes y después" })
    .getByRole("row")
    .filter({ has: d.page().getByRole("rowheader", { name: casillero, exact: true }) });
  await expect(linea.getByRole("cell")).toHaveText(celdas);
}

async function guardar(page: Page, d: Locator): Promise<void> {
  await botonGuardar(d).click();
  await expect(estado(page, "Compra corregida.")).toHaveCount(1);
  await expect(d).toHaveCount(0);
}

/** Ctrl+Z desde la celda del comprobante y espera a que el aviso salga. */
async function deshacer(page: Page, comprobante: string): Promise<void> {
  await irAlInicio(page);
  await celda(page, comprobante, "comprobante").focus();
  const respuesta = page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("deshacer"));
  await page.keyboard.press("Control+z");
  expect((await respuesta).status()).toBeLessThan(300);
  await expect(estado(page, /Se deshizo/)).not.toHaveCount(0);
}

interface Montos {
  biDg: string;
  igvDg: string;
  total: string;
}
interface Vigente {
  id: string;
  fecha: string;
  version: number;
  moneda: string;
  tipoCambio: string | null;
  estadoMontos: string;
  montos: Montos;
}
interface Detalle {
  original: Vigente;
  vigente: Vigente;
  versiones: { n: number; accion: string; montos: Montos; fecha?: string; tipoCambio?: string | null }[];
}

async function detalleDe({ llamadas, cliente }: Preparado, comprobante: string, periodo = PERIODO): Promise<Detalle> {
  const { id } = await compraPorComprobante(llamadas, cliente.id, periodo, comprobante);
  return llamadas.exigir<Detalle>("GET", `${apiCompras(cliente.id, periodo)}/${id}`);
}

const cifras = (m: Montos): string[] => [m.biDg, m.igvDg, m.total];

async function historialDe(page: Page, comprobante: string): Promise<Locator> {
  await mostrarAcciones(page);
  await page.getByRole("button", { name: `Historial de ${comprobante}` }).click();
  const panel = page.getByRole("complementary", { name: "Historial de la compra" });
  await expect(panel.getByRole("region", { name: "Versiones" })).toBeVisible();
  return panel;
}

/** La fila de la hoja «Compras» del Excel descargado desde la pantalla. */
async function filaDelExcel(page: Page, numero: string): Promise<Record<string, string>> {
  const [descarga] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Exportar a Excel", exact: true }).click(),
  ]);
  const libro = leerXlsx(await descarga.path());
  expect(libro.conFormulas).toBe(false);
  const hallada = porTitulo(libro.filas[0]!).find((f) => f["Número"] === numero);
  if (!hallada) throw new Error(`El Excel no trae la compra ${numero}.`);
  return hallada;
}

const numerosDelExcel = (f: Record<string, string>): number[] =>
  [f["BI gravada (DG) (S/)"], f["IGV (DG) (S/)"], f["Total (S/)"]].map((x) => Number(x));

/** Genera desde el panel abierto y devuelve las líneas del TXT de la versión descargada en pantalla. */
async function generarYLeer(page: Page, panel: Locator): Promise<string[]> {
  await botonGenerar(panel).click();
  await expect(estado(page, "Archivo generado.")).toHaveCount(1);
  const [descarga] = await Promise.all([
    page.waitForEvent("download"),
    versiones(panel).getByRole("button", { name: "Descargar la versión 1" }).click(),
  ]);
  return lineasDe(primeraEntradaZip(readFileSync(await descarga.path())).bytes);
}

const avisosDelPrevio = (panel: Locator): Locator => panel.getByRole("region", { name: "Avisos", exact: true });
const resumenDelPrevio = (panel: Locator): Locator =>
  panel.getByRole("region", { name: "Resumen de cambios del archivo" });

test.describe("E-20 · corregir fecha y tipo de cambio", () => {
  test("CA-6 · TC 3.700 → 3.750: la misma cifra en grilla, pie, resumen, previo, Excel, archivo e historial; se deshace", async ({
    siembra,
    sesiones,
    api,
  }) => {
    const preparado = await preparar(siembra, sesiones, api);
    await sembrarCompras(preparado.cliente, PERIODO, [SIRE_USD]);
    const page = await abrir(sesiones, preparado, { filas: 1 });
    await mostrarColumnas(page, ["Tipo de cambio", "Origen"]);

    await montosEnGrilla(page, "F010-1", ["370.00", "66.60", "436.60"]);
    await montosEnPie(page, ["370.00", "66.60", "436.60"]);
    await expect(totalDelResumen(page).nth(0)).toHaveText("436.60");
    await expect(totalDelResumen(page).nth(1)).toHaveText("436.60");

    // El diálogo muestra los dólares, antes y después; hasta guardar no se escribe nada.
    const dialogo = await abrirCorregir(page, "F010-1");
    await expect(campoFecha(dialogo)).toBeFocused();
    await expect(botonGuardar(dialogo)).toBeDisabled();
    await campoTc(dialogo).fill("3.750");
    await lineaDelDialogo(dialogo, "Base DG", ["100.00", "370.00", "375.00"]);
    await lineaDelDialogo(dialogo, "IGV DG", ["18.00", "66.60", "67.50"]);
    await lineaDelDialogo(dialogo, "Total", ["118.00", "436.60", "442.50"]);
    await expect(dialogo.getByRole("group")).toHaveCount(0);
    expect((await detalleDe(preparado, "F010-1")).versiones).toHaveLength(1);
    await guardar(page, dialogo);

    // Grilla, pie y resumen.
    await montosEnGrilla(page, "F010-1", ["375.00", "67.50", "442.50"]);
    await enCelda(page, "F010-1", "tipoCambio", "3.750");
    await enCelda(page, "F010-1", "origen", "SUNAT · corregida");
    await irAlInicio(page);
    await montosEnPie(page, ["375.00", "67.50", "442.50"]);
    await expect(totalDelResumen(page)).toHaveText(["436.60", "442.50", "+5.90 (aumenta)"]);
    await expect(casilleroDelResumen(page, "IGV DG")).toHaveText(["66.60", "67.50", "+0.90 (aumenta)"]);

    // Excel.
    const excel = await filaDelExcel(page, "1");
    expect(excel["Tipo de cambio"]).toBe("3.750");
    expect(numerosDelExcel(excel)).toEqual([375, 67.5, 442.5]);

    // Historial.
    const historial = await historialDe(page, "F010-1");
    const comparacion = historial.getByRole("table", { name: "Valor original del SIRE / Valor vigente" });
    await expect(comparacion.getByRole("row", { name: /^Total/ }).getByRole("cell")).toHaveText([
      "436.60",
      /^442\.50/,
    ]);
    await expect(comparacion.getByRole("row", { name: /^IGV DG(?!NG)/ }).getByRole("cell")).toHaveText(["66.60", /^67\.50/]);
    const ultima = historial.getByRole("region", { name: "Versiones" }).getByRole("listitem").last();
    await expect(ultima).toContainText("Corregida · Total 442.50");
    await expect(ultima).toContainText("Tipo de cambio: 3.700 → 3.750");
    await historial.getByRole("button", { name: "Cerrar", exact: true }).click();

    // Previo y archivo.
    const panel = await abrirPanelArchivo(page);
    await expect(estado(page, "El archivo está listo para generarse.")).toBeVisible();
    await expect(avisosDelPrevio(panel)).toContainText("F010-1 ·");
    await expect(avisosDelPrevio(panel)).toContainText("Tipo de cambio corregido");
    await expect(avisosDelPrevio(panel)).toContainText(
      "El SIRE propone el tipo de cambio 3.700 y se enviará 3.750.",
    );
    await expect(resumenDelPrevio(panel)).toContainText("Modificadas1");
    await expect(resumenDelPrevio(panel)).toContainText("DG0.90");
    await expect(resumenDelPrevio(panel)).toContainText("Total0.90");
    const [linea, ...otras] = await generarYLeer(page, panel);
    expect(otras).toHaveLength(0);
    expect(linea).toContain("|375.00|67.50|");
    expect(linea).toContain("|442.50|USD|3.750|");

    // CA-11: el original y la versión 1 no cambian.
    const d = await detalleDe(preparado, "F010-1");
    expect([...cifras(d.original.montos), d.original.tipoCambio]).toEqual(["370.00", "66.60", "436.60", "3.700"]);
    expect([...cifras(d.versiones[0]!.montos), d.versiones[0]!.tipoCambio]).toEqual([
      "370.00",
      "66.60",
      "436.60",
      "3.700",
    ]);

    // Reabrir y deshacer: todo vuelve, y el previo ya no avisa.
    await panel.getByRole("button", { name: "Cerrar" }).click();
    await page.getByRole("button", { name: "Reabrir", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Confirmar" }).click();
    await expect(estado(page, "Periodo reabierto.")).toHaveCount(1);
    await deshacer(page, "F010-1");
    await montosEnGrilla(page, "F010-1", ["370.00", "66.60", "436.60"]);
    await enCelda(page, "F010-1", "tipoCambio", "3.700");
    await enCelda(page, "F010-1", "origen", /^SUNAT$/);
    await irAlInicio(page);
    await montosEnPie(page, ["370.00", "66.60", "436.60"]);
    await expect(totalDelResumen(page).nth(1)).toHaveText("436.60");
    expect(numerosDelExcel(await filaDelExcel(page, "1"))).toEqual([370, 66.6, 436.6]);
    const otra = await abrirPanelArchivo(page);
    await expect(estado(page, "El archivo está listo para generarse.")).toBeVisible();
    await expect(otra).not.toContainText("Tipo de cambio corregido");
  });

  test("CA-14 · con los soles editados a mano obliga a elegir «Dejar» o «Recalcular»; tras «Dejar» vuelve a preguntar", async ({
    siembra,
    sesiones,
    api,
    vigilancia,
  }) => {
    vigilancia.permitirError(/422/);
    const preparado = await preparar(siembra, sesiones, api);
    await sembrarCompras(preparado.cliente, PERIODO, [{ ...SIRE_USD, serie: "F020" }]);
    const page = await abrir(sesiones, preparado, { filas: 1 });

    // Los soles se corrigen a mano en la grilla.
    await irAlInicio(page);
    await celda(page, "F020-1", "comprobante").focus();
    for (let i = 0; i < 20; i += 1) {
      if ((await page.evaluate(() => document.activeElement?.getAttribute("data-col"))) === "biDg") break;
      await page.keyboard.press("ArrowRight");
    }
    await page.keyboard.press("Enter");
    await expect(page.getByLabel("Base DG de F020-1")).toBeFocused();
    await page.keyboard.type("375.00");
    await page.keyboard.press("Tab");
    await page.keyboard.type("67.50");
    await page.keyboard.press("Enter");
    await expect(estado(page, "Cambios guardados.")).toHaveCount(1);
    await montosEnPie(page, ["375.00", "67.50", "442.50"]);

    const pregunta = "Los soles de esta compra ya se corrigieron o confirmaron a mano. ¿Qué hacemos con ellos?";
    let dialogo = await abrirCorregir(page, "F020-1");
    await campoTc(dialogo).fill("3.750");
    await expect(dialogo.getByRole("group", { name: pregunta })).toBeVisible();
    await expect(botonGuardar(dialogo)).toBeDisabled();
    // Sin elegir, nada escrito: tampoco por la API.
    const antes = await detalleDe(preparado, "F020-1");
    const sinElegir = await preparado.llamadas.pedir(
      "POST",
      `${apiCompras(preparado.cliente.id, PERIODO)}/${antes.vigente.id}/corregir`,
      { versionBase: antes.vigente.version, tipoCambio: "3.750" },
    );
    expect(sinElegir.status).toBe(422);
    expect((await detalleDe(preparado, "F020-1")).versiones).toHaveLength(antes.versiones.length);

    // «Dejar», con el teclado: flechas y espacio sobre los radios.
    await dialogo.getByRole("radio", { name: "Recalcular los soles" }).focus();
    await page.keyboard.press("ArrowDown");
    await expect(dialogo.getByRole("radio", { name: "Dejar los soles como están" })).toBeChecked();
    await lineaDelDialogo(dialogo, "Total", ["442.50", "442.50"]);
    await guardar(page, dialogo);
    await montosEnGrilla(page, "F020-1", ["375.00", "67.50", "442.50"]);
    let d = await detalleDe(preparado, "F020-1");
    expect([d.vigente.tipoCambio, ...cifras(d.vigente.montos)]).toEqual(["3.750", "375.00", "67.50", "442.50"]);

    // Tras «Dejar», el siguiente cambio de TC vuelve a pedir elegir. Esc cierra sin escribir y devuelve el foco.
    dialogo = await abrirCorregir(page, "F020-1");
    await campoTc(dialogo).fill("3.800");
    await expect(dialogo.getByRole("group", { name: pregunta })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialogo).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Acciones F020-1", exact: true })).toBeFocused();
    expect((await detalleDe(preparado, "F020-1")).versiones).toHaveLength(d.versiones.length);

    // Deshacer y elegir «Recalcular»: 101.35 + 18.24 dólares a 3.750.
    await deshacer(page, "F020-1");
    d = await detalleDe(preparado, "F020-1");
    expect([d.vigente.tipoCambio, ...cifras(d.vigente.montos)]).toEqual(["3.700", "375.00", "67.50", "442.50"]);
    await page.reload();
    await expect(filasDeCompras(page)).toHaveCount(1);
    dialogo = await abrirCorregir(page, "F020-1");
    await campoTc(dialogo).fill("3.750");
    await dialogo.getByRole("radio", { name: "Recalcular los soles" }).check();
    await lineaDelDialogo(dialogo, "Base DG", ["101.35", "375.00", "380.06"]);
    await lineaDelDialogo(dialogo, "IGV DG", ["18.24", "67.50", "68.40"]);
    await lineaDelDialogo(dialogo, "Total", ["119.59", "442.50", "448.46"]);
    await guardar(page, dialogo);
    await montosEnGrilla(page, "F020-1", ["380.06", "68.40", "448.46"]);
    await montosEnPie(page, ["380.06", "68.40", "448.46"]);
    await expect(totalDelResumen(page).nth(1)).toHaveText("448.46");

    // Tras «Recalcular», el siguiente cambio ya no pregunta.
    dialogo = await abrirCorregir(page, "F020-1");
    await campoTc(dialogo).fill("3.800");
    await lineaDelDialogo(dialogo, "Base DG", ["101.35", "380.06", "385.13"]);
    await expect(dialogo.getByRole("group")).toHaveCount(0);
    await expect(botonGuardar(dialogo)).toBeEnabled();
  });

  test("CA-7 · SIRE sin TC: sin elegir no guarda; «Convertir a soles» y «Ya están en soles»; deshacer la deja en dólares", async ({
    siembra,
    sesiones,
    api,
  }) => {
    const preparado = await preparar(siembra, sesiones, api);
    await sembrarCompras(preparado.cliente, PERIODO, [
      { serie: "F021", numero: 1, moneda: "USD", tipoCambio: null, montos: ["100.00", "18.00", "118.00"] },
    ]);
    const page = await abrir(sesiones, preparado, { filas: 1 });
    await expect(pie(page)).toContainText("1 sin tipo de cambio");
    const pregunta = "Esta compra no tenía tipo de cambio. ¿Qué son los montos que tiene hoy?";

    let dialogo = await abrirCorregir(page, "F021-1");
    await campoTc(dialogo).fill("3.750");
    await expect(dialogo.getByRole("group", { name: pregunta })).toBeVisible();
    await expect(botonGuardar(dialogo)).toBeDisabled();
    await campoTc(dialogo).press("Enter");
    expect((await detalleDe(preparado, "F021-1")).versiones).toHaveLength(1);
    await dialogo.getByRole("radio", { name: "Convertir a soles" }).check();
    await lineaDelDialogo(dialogo, "Base DG", ["100.00", "100.00", "375.00"]);
    await expect(dialogo).toContainText("«Antes» muestra los montos en dólares.");
    await guardar(page, dialogo);
    await montosEnGrilla(page, "F021-1", ["375.00", "67.50", "442.50"]);
    await montosEnPie(page, ["375.00", "67.50", "442.50"]);
    await expect(pie(page)).not.toContainText("sin tipo de cambio");
    // Sin TC original, suma solo en «Vigente».
    await expect(totalDelResumen(page).nth(0)).toHaveText("0.00");
    await expect(totalDelResumen(page).nth(1)).toHaveText("442.50");

    await deshacer(page, "F021-1");
    await expect(pie(page)).toContainText("1 sin tipo de cambio");
    await expect(totalDelResumen(page).nth(1)).toHaveText("0.00");
    let d = await detalleDe(preparado, "F021-1");
    expect([d.vigente.moneda, d.vigente.tipoCambio, ...cifras(d.vigente.montos)]).toEqual([
      "USD",
      null,
      "100.00",
      "18.00",
      "118.00",
    ]);

    dialogo = await abrirCorregir(page, "F021-1");
    await campoTc(dialogo).fill("3.750");
    await dialogo.getByRole("radio", { name: "Ya están en soles" }).check();
    await lineaDelDialogo(dialogo, "Total", ["118.00", "118.00"]);
    await guardar(page, dialogo);
    await montosEnGrilla(page, "F021-1", ["100.00", "18.00", "118.00"]);
    await montosEnPie(page, ["100.00", "18.00", "118.00"]);
    await expect(totalDelResumen(page).nth(1)).toHaveText("118.00");
    d = await detalleDe(preparado, "F021-1");
    expect([d.vigente.tipoCambio, d.vigente.estadoMontos]).toEqual(["3.750", "en_soles"]);
    // Tras «Ya están en soles», el siguiente cambio de TC vuelve a pedir elegir.
    dialogo = await abrirCorregir(page, "F021-1");
    await campoTc(dialogo).fill("3.800");
    await expect(dialogo.getByRole("radio", { name: "Dejar los soles como están" })).toBeVisible();
    await expect(botonGuardar(dialogo)).toBeDisabled();
  });

  // En la fila, R-MIX es la alerta del IGV que no cuadra: se ve antes de corregir y se va después.
  test("CA-9 y CA-10 · 202701 con IGV 10.50: con el teclado, la fecha pasa a 2026-12-28 y se va R-MIX", async ({
    siembra,
    sesiones,
    api,
    vigilancia,
  }) => {
    vigilancia.permitirError(/400/);
    const preparado = await preparar(siembra, sesiones, api);
    const { cliente, llamadas } = preparado;
    await sembrarCompras(cliente, PERIODO_2027, [
      { serie: "F030", numero: 1, fecha: "2027-01-05", montos: ["100.00", "10.50", "110.50"] },
    ]);
    // Las alertas se calculan al crear una versión: la siembra por SQL no las trae. Anotar el vencimiento la crea.
    const sembrada = await compraPorComprobante(llamadas, cliente.id, PERIODO_2027, "F030-1");
    await llamadas.exigir("POST", `${apiCompras(cliente.id, PERIODO_2027)}/${sembrada.id}/editar`, {
      versionBase: sembrada.version,
      cambios: { datosOficiales: { fechaVencimiento: "2027-01-20" } },
    });
    const page = await abrir(sesiones, preparado, { periodo: PERIODO_2027, filas: 1 });
    await expect(fila(page, "F030-1")).toContainText("R-MIX");

    // CA-10: fecha fuera del periodo en pantalla y, por las dos rutas, todos los rechazos sin versión nueva.
    let dialogo = await abrirCorregir(page, "F030-1", true);
    await expect(campoTc(dialogo)).toHaveCount(0);
    await campoFecha(dialogo).fill("2027-02-01");
    await expect(dialogo.getByRole("alert")).not.toHaveCount(0);
    await expect(botonGuardar(dialogo)).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(dialogo).toHaveCount(0);
    const d0 = await detalleDe(preparado, "F030-1", PERIODO_2027);
    const ruta = `${apiCompras(cliente.id, PERIODO_2027)}/${d0.vigente.id}/corregir`;
    for (const cambios of [{ fecha: "2027-02-01" }, { tipoCambio: "3.750" }]) {
      expect((await llamadas.pedir("POST", ruta, { versionBase: 2, ...cambios })).status).toBe(400);
      expect((await llamadas.pedir("POST", `${ruta}/vista`, cambios)).status).toBe(400);
    }
    expect((await detalleDe(preparado, "F030-1", PERIODO_2027)).versiones).toHaveLength(2);

    // Solo con el teclado: menú con flechas, fecha tecleada y Enter.
    await irAlInicio(page);
    await mostrarAcciones(page);
    const acciones = page.getByRole("button", { name: "Acciones F030-1", exact: true });
    await acciones.focus();
    await page.keyboard.press("Enter");
    const menu = page.getByRole("menu", { name: "Acciones F030-1", exact: true });
    await expect(menu).toBeVisible();
    const opcion = menu.getByRole("menuitem", { name: "Corregir fecha", exact: true });
    for (let i = 0; i < 12; i += 1) {
      if (await opcion.evaluate((e) => e === document.activeElement)) break;
      await page.keyboard.press("ArrowDown");
    }
    await expect(opcion).toBeFocused();
    await page.keyboard.press("Enter");
    dialogo = page.getByRole("dialog", { name: "Corregir fecha F030-1", exact: true });
    await expect(campoFecha(dialogo)).toBeFocused();
    // El foco está en el primer segmento; el Chromium de la E2E los pide en orden mes, día y año.
    await page.keyboard.type("12282026");
    await expect(campoFecha(dialogo)).toHaveValue("2026-12-28");
    await expect(dialogo.getByRole("table", { name: "Antes y después" })).toBeVisible();
    await lineaDelDialogo(dialogo, "Total", ["110.50", "110.50"]);
    await expect(dialogo).not.toContainText("El IGV ya no cuadra");
    await page.keyboard.press("Enter");
    await expect(estado(page, "Compra corregida.")).toHaveCount(1);
    await expect(dialogo).toHaveCount(0);
    await expect(acciones).toBeFocused();

    await enCelda(page, "F030-1", "fecha", "2026-12-28");
    await irAlInicio(page);
    await expect(fila(page, "F030-1")).not.toContainText("R-MIX");
    await montosEnGrilla(page, "F030-1", ["100.00", "10.50", "110.50"]);
    await montosEnPie(page, ["100.00", "10.50", "110.50"]);

    const excel = await filaDelExcel(page, "1");
    expect(excel["Fecha"]).toBe("2026-12-28");
    expect(numerosDelExcel(excel)).toEqual([100, 10.5, 110.5]);

    const historial = await historialDe(page, "F030-1");
    await expect(historial.getByRole("region", { name: "Versiones" }).getByRole("listitem").last()).toContainText(
      // `fechaCorta` de la app no rellena con ceros (5/1/2027); el previo sí.
      /Fecha: 0?5\/0?1\/2027 → 28\/12\/2026/,
    );
    await historial.getByRole("button", { name: "Cerrar", exact: true }).click();

    // El previo y el archivo de un periodo posterior al mes en curso se rechazan (012b); ver la prueba siguiente.
    expect((await detalleDe(preparado, "F030-1", PERIODO_2027)).original.fecha).toBe("2027-01-05");
  });

  // El mismo recorrido de CA-9 en un periodo ya abierto a la generación: el 10.5 % vale en 2026 y en 2025 no (10 %).
  test("CA-9 · previo y archivo: con la fecha corregida se va el error de IGV, avisa y la línea lleva la fecha nueva", async ({
    siembra,
    sesiones,
    api,
  }) => {
    const preparado = await preparar(siembra, sesiones, api);
    await sembrarCompras(preparado.cliente, PERIODO, [
      { serie: "F031", numero: 1, fecha: "2025-12-28", montos: ["100.00", "10.50", "110.50"] },
    ]);
    const page = await abrir(sesiones, preparado, { filas: 1 });

    let panel = await abrirPanelArchivo(page);
    await expect(estado(page, /^El archivo no se puede generar todavía\./)).toBeVisible();
    await expect(erroresDe(panel)).toContainText("F031-1 ·");
    await expect(erroresDe(panel)).toContainText("10.50");
    await expect(botonGenerar(panel)).toBeDisabled();
    await panel.getByRole("button", { name: "Cerrar" }).click();

    const dialogo = await abrirCorregir(page, "F031-1", true);
    await campoFecha(dialogo).fill("2026-01-05");
    await lineaDelDialogo(dialogo, "Total", ["110.50", "110.50"]);
    await guardar(page, dialogo);

    panel = await abrirPanelArchivo(page);
    await expect(estado(page, "El archivo está listo para generarse.")).toBeVisible();
    await expect(erroresDe(panel).getByText("F031-1 ·")).toHaveCount(0);
    await expect(avisosDelPrevio(panel)).toContainText("Fecha corregida");
    await expect(avisosDelPrevio(panel)).toContainText("El SIRE propone 28/12/2025 y se enviará 05/01/2026.");
    const [linea] = await generarYLeer(page, panel);
    expect(linea).toContain("|05/01/2026|");
    expect(linea).toContain("|100.00|10.50|");
    expect(linea).not.toContain("28/12/2025");
  });

  test("lupa · redondeo USD (F001-4062) y mixta 21.48 / 1.61: cifras, «revisa el TC» y la re-descarga no las pisa (CA-11)", async ({
    siembra,
    sesiones,
    api,
  }) => {
    const preparado = await preparar(siembra, sesiones, api);
    const { cliente, llamadas } = preparado;
    await llamadas.cargarCredenciales(cliente.id);
    await llamadas.descargar(cliente.id, PERIODO);
    await esperarXmlDescargados(llamadas, cliente.id);
    await sembrarCompras(cliente, PERIODO, [
      { serie: "F022", numero: 1, moneda: "USD", tipoCambio: "3.700", montos: ["79.48", "5.96", "85.44"] },
    ]);
    const page = await abrir(sesiones, preparado, { filas: 5 });

    // Desde la lupa: redondeo, total = suma (0.56 + 0.11 = 0.67, no 0.18 × 3.750 = 0.68).
    let lupa = await abrirLupaConEnter(page, "F001-4062");
    const abrirDesdeLupa = async (comprobante: string, nombre: string): Promise<Locator> => {
      const boton = lupa.getByRole("button", { name: `Acciones ${comprobante}` });
      await boton.scrollIntoViewIfNeeded();
      await page.evaluate(
        () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
      );
      await boton.click();
      await page.getByRole("menuitem", { name: nombre, exact: true }).click();
      const d = page.getByRole("dialog", { name: `${nombre} ${comprobante}`, exact: true });
      await expect(d).toBeVisible();
      return d;
    };
    let dialogo = await abrirDesdeLupa("F001-4062", "Corregir fecha y tipo de cambio");
    // Solo la fecha: avisa «revisa el tipo de cambio» y no toca TC ni montos (CA-9, P-9).
    await campoFecha(dialogo).fill("2026-10-13");
    await expect(dialogo).toContainText("Cambiaste la fecha: revisa el tipo de cambio.");
    await lineaDelDialogo(dialogo, "Total", ["0.60", "0.60"]);
    await campoFecha(dialogo).fill("2026-10-12");
    await expect(dialogo).not.toContainText("revisa el tipo de cambio");
    await campoTc(dialogo).fill("3.750");
    await lineaDelDialogo(dialogo, "Base DG", ["0.15", "0.50", "0.56"]);
    await lineaDelDialogo(dialogo, "IGV DG", ["0.03", "0.10", "0.11"]);
    await lineaDelDialogo(dialogo, "Total", ["0.18", "0.60", "0.67"]);
    // Escape cierra solo el diálogo: la lupa sigue.
    await campoTc(dialogo).press("Escape");
    await expect(dialogo).toHaveCount(0);
    await expect(lupa).toBeVisible();
    dialogo = await abrirDesdeLupa("F001-4062", "Corregir fecha y tipo de cambio");
    await campoTc(dialogo).fill("3.750");
    await lineaDelDialogo(dialogo, "Total", ["0.18", "0.60", "0.67"]);
    await guardar(page, dialogo);
    await expect(lupa).toContainText("0.67");
    await lupa.getByRole("button", { name: "Cerrar comprobante" }).click();
    await montosEnGrilla(page, "F001-4062", ["0.56", "0.11", "0.67"]);
    await expect(celda(page, "F001-4062", "moneda")).toContainText("3.750");

    // Mixta del fixture (en soles): corregir la fecha deja 21.48 / 1.61 / 23.09 y su alerta.
    dialogo = await abrirCorregir(page, "F001-2056", true);
    await campoFecha(dialogo).fill("2026-10-06");
    await lineaDelDialogo(dialogo, "Base DG", ["21.48", "21.48"]);
    await lineaDelDialogo(dialogo, "IGV DG", ["1.61", "1.61"]);
    await lineaDelDialogo(dialogo, "Total", ["23.09", "23.09"]);
    await guardar(page, dialogo);
    await montosEnGrilla(page, "F001-2056", ["21.48", "1.61", "23.09"]);
    await expect(fila(page, "F001-2056")).toContainText("R-MIX");

    // La mixta en dólares se recalcula por columna.
    dialogo = await abrirCorregir(page, "F022-1");
    await campoTc(dialogo).fill("3.750");
    await lineaDelDialogo(dialogo, "Base DG", ["21.48", "79.48", "80.55"]);
    await lineaDelDialogo(dialogo, "IGV DG", ["1.61", "5.96", "6.04"]);
    await lineaDelDialogo(dialogo, "Total", ["23.09", "85.44", "86.59"]);
    await guardar(page, dialogo);
    await montosEnGrilla(page, "F022-1", ["80.55", "6.04", "86.59"]);

    // CA-11: re-descargar da 0 nuevas y 0 distintas; lo corregido sigue y el original no cambió.
    const antes = await detalleDe(preparado, "F001-4062");
    await llamadas.descargar(cliente.id, PERIODO);
    await esperarXmlDescargados(llamadas, cliente.id);
    const propuestas = await llamadas.exigir<{ filasNuevas: number; filasDistintas: number; creadaEn: string }[]>(
      "GET",
      `${apiCompras(cliente.id, PERIODO)}/propuestas`,
    );
    const ultima = [...propuestas].sort((a, b) => b.creadaEn.localeCompare(a.creadaEn))[0]!;
    expect([ultima.filasNuevas, ultima.filasDistintas]).toEqual([0, 0]);
    const despues = await detalleDe(preparado, "F001-4062");
    expect(despues.vigente.version).toBe(antes.vigente.version);
    expect([despues.vigente.tipoCambio, ...cifras(despues.vigente.montos)]).toEqual(["3.750", "0.56", "0.11", "0.67"]);
    expect([despues.original.tipoCambio, ...cifras(despues.original.montos)]).toEqual([
      "3.300",
      "0.50",
      "0.10",
      "0.60",
    ]);
    expect(despues.versiones[0]).toEqual(antes.versiones[0]);
    lupa = await abrirLupaConEnter(page, "F001-4062");
    await expect(lupa).toContainText("0.67");
  });

  test("CA-8 · «por confirmar» y «por revisar»: el TC se rechaza, la fecha se guarda y siguen en su lista", async ({
    siembra,
    sesiones,
    api,
    vigilancia,
  }) => {
    vigilancia.permitirError(/409/);
    const preparado = await preparar(siembra, sesiones, api);
    const { cliente, llamadas } = preparado;
    await sembrarComprasAntiguas(cliente, PERIODO, [
      {
        origen: "agregada",
        serie: "F040",
        numero: 1,
        tipoCambio: "3.750",
        versiones: [["100.00", "18.00", "118.00"]],
      },
      {
        origen: "sire",
        serie: "F040",
        numero: 2,
        tipoCambio: "3.750",
        versiones: [
          ["375.00", "67.50", "442.50"],
          ["400.00", "72.00", "472.00"],
        ],
      },
    ]);
    const page = await abrir(sesiones, preparado, { filas: 2 });

    for (const [comprobante, filtro] of [
      ["F040-1", "Montos por confirmar"],
      ["F040-2", "Montos por revisar"],
    ] as const) {
      const antes = await detalleDe(preparado, comprobante);
      let dialogo = await abrirCorregir(page, comprobante);
      await campoTc(dialogo).fill("3.800");
      await expect(dialogo).toContainText(SIN_CONFIRMAR);
      await expect(botonGuardar(dialogo)).toBeDisabled();
      const r = await llamadas.pedir("POST", `${apiCompras(cliente.id, PERIODO)}/${antes.vigente.id}/corregir`, {
        versionBase: antes.vigente.version,
        tipoCambio: "3.800",
      });
      expect(r.status).toBe(409);
      expect((await detalleDe(preparado, comprobante)).versiones).toHaveLength(antes.versiones.length);
      await campoTc(dialogo).fill("3.750");
      await campoFecha(dialogo).fill("2026-10-11");
      await expect(botonGuardar(dialogo)).toBeEnabled();
      await guardar(page, dialogo);
      const despues = await detalleDe(preparado, comprobante);
      expect(despues.vigente.fecha).toBe("2026-10-11");
      expect([despues.vigente.estadoMontos, despues.vigente.tipoCambio, ...cifras(despues.vigente.montos)]).toEqual([
        antes.vigente.estadoMontos,
        "3.750",
        ...cifras(antes.vigente.montos),
      ]);
      await page.getByRole("checkbox", { name: filtro }).check();
      await expect(filasDeCompras(page)).toHaveCount(1);
      await expect(fila(page, comprobante)).toHaveCount(1);
      await page.getByRole("checkbox", { name: filtro }).uncheck();
      await expect(filasDeCompras(page)).toHaveCount(2);
      // El diálogo siguiente no hereda el aviso anterior.
      dialogo = page.getByRole("dialog");
      await expect(dialogo).toHaveCount(0);
    }
  });

  test("CA-12 · versión obsoleta, excluida, periodo generado, lectura y compra ajena", async ({
    siembra,
    sesiones,
    api,
    vigilancia,
  }) => {
    vigilancia.permitirError(/403|404|409/);
    const preparado = await preparar(siembra, sesiones, api);
    const { estudio, cliente, llamadas } = preparado;
    await sembrarCompras(cliente, PERIODO, [
      { ...SIRE_USD, serie: "F050" },
      { serie: "F050", numero: 2, montos: ["100.00", "18.00", "118.00"], excluidaCon: { motivo: "Duplicada" } },
    ]);
    const page = await abrir(sesiones, preparado, { filas: 1 });
    const { id } = await compraPorComprobante(llamadas, cliente.id, PERIODO, "F050-1");
    const ruta = `${apiCompras(cliente.id, PERIODO)}/${id}/corregir`;

    // Otra persona corrige mientras el diálogo está abierto.
    const dialogo = await abrirCorregir(page, "F050-1");
    await campoTc(dialogo).fill("3.750");
    await lineaDelDialogo(dialogo, "Total", ["118.00", "436.60", "442.50"]);
    await llamadas.exigir("POST", ruta, { versionBase: 1, tipoCambio: "3.800" });
    await botonGuardar(dialogo).click();
    await expect(dialogo).toContainText("Otra persona cambió");
    await page.keyboard.press("Escape");
    await montosEnGrilla(page, "F050-1", ["380.00", "68.40", "448.40"]);
    await montosEnPie(page, ["380.00", "68.40", "448.40"]);
    expect((await detalleDe(preparado, "F050-1")).versiones).toHaveLength(2);

    // Excluida: el menú no ofrece corregir y la API responde 409.
    await page.getByRole("radio", { name: "Excluidas", exact: true }).check();
    const menu = await abrirMenuAcciones(page, "F050-2");
    await expect(menu.getByRole("menuitem", { name: /^Corregir/ })).toHaveCount(0);
    await page.keyboard.press("Escape");
    const excluida = await compraPorComprobante(llamadas, cliente.id, PERIODO, "F050-2");
    const enExcluida = `${apiCompras(cliente.id, PERIODO)}/${excluida.id}/corregir`;
    expect((await llamadas.pedir("POST", enExcluida, { versionBase: 2, fecha: "2026-10-13" })).status).toBe(409);

    // Lectura: 403 en las dos rutas. Otro estudio: 404.
    const lectura = await siembra.miembro(estudio.tenantId, "lectura");
    await siembra.asignar(cliente, lectura);
    const comoLectura = api(await sesiones.entrar(lectura));
    expect((await comoLectura.pedir("POST", ruta, { versionBase: 3, tipoCambio: "3.750" })).status).toBe(403);
    expect((await comoLectura.pedir("POST", `${ruta}/vista`, { tipoCambio: "3.750" })).status).toBe(403);
    const otro = await siembra.estudio();
    const ajeno = api(await sesiones.entrar(otro.dueno));
    expect((await ajeno.pedir("POST", ruta, { versionBase: 2, tipoCambio: "3.750" })).status).toBe(404);
    expect((await ajeno.pedir("POST", `${ruta}/vista`, { tipoCambio: "3.750" })).status).toBe(404);

    // Periodo generado: las acciones quedan deshabilitadas y la API responde 409.
    await llamadas.generarArchivo(cliente.id, PERIODO);
    await page.reload();
    await expect(filasDeCompras(page)).toHaveCount(1);
    await mostrarAcciones(page);
    await expect(page.getByRole("button", { name: "Acciones F050-1", exact: true })).toBeDisabled();
    expect((await llamadas.pedir("POST", ruta, { versionBase: 2, tipoCambio: "3.750" })).status).toBe(409);
    expect((await detalleDe(preparado, "F050-1")).versiones).toHaveLength(2);
  });

  test("390 px y teclado: el diálogo cabe, no se desplaza la página, el foco no sale y se guarda con Enter", async ({
    siembra,
    sesiones,
    api,
  }) => {
    const preparado = await preparar(siembra, sesiones, api);
    await sembrarCompras(preparado.cliente, PERIODO, [{ ...SIRE_USD, serie: "F060" }]);
    const page = await abrir(sesiones, preparado, { ventana: MOVIL, filas: 1 });
    const desborde = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    const cabe = async (d: Locator) => {
      const caja = (await d.boundingBox())!;
      expect(caja.x).toBeGreaterThanOrEqual(0);
      expect(caja.y).toBeGreaterThanOrEqual(0);
      expect(caja.x + caja.width).toBeLessThanOrEqual(MOVIL.width);
      expect(caja.y + caja.height).toBeLessThanOrEqual(MOVIL.height);
      expect(await desborde()).toBeLessThanOrEqual(0);
    };

    await mostrarAcciones(page);
    const acciones = page.getByRole("button", { name: "Acciones F060-1", exact: true });
    await acciones.scrollIntoViewIfNeeded();
    await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
    await acciones.focus();
    await page.keyboard.press("Enter");
    const menu = page.getByRole("menu", { name: "Acciones F060-1", exact: true });
    const opcion = menu.getByRole("menuitem", { name: "Corregir fecha y tipo de cambio", exact: true });
    for (let i = 0; i < 12; i += 1) {
      if (await opcion.evaluate((e) => e === document.activeElement)) break;
      await page.keyboard.press("ArrowDown");
    }
    await page.keyboard.press("Enter");
    const dialogo = page.getByRole("dialog", { name: "Corregir fecha y tipo de cambio F060-1", exact: true });
    await expect(campoFecha(dialogo)).toBeFocused();
    await cabe(dialogo);
    for (let i = 0; i < 8; i += 1) {
      if (await campoTc(dialogo).evaluate((e) => e === document.activeElement)) break;
      await page.keyboard.press("Tab");
    }
    await expect(campoTc(dialogo)).toBeFocused();
    await page.keyboard.press("Control+a");
    await page.keyboard.type("3.750");
    await lineaDelDialogo(dialogo, "Total", ["118.00", "436.60", "442.50"]);
    await cabe(dialogo);
    // La tabla entera se lee sin desplazar a lo ancho.
    const tabla = dialogo.getByRole("table", { name: "Antes y después" });
    const cajaTabla = (await tabla.boundingBox())!;
    expect(cajaTabla.x + cajaTabla.width).toBeLessThanOrEqual(MOVIL.width);
    // Tab no sale del diálogo.
    for (let i = 0; i < 14; i += 1) {
      await page.keyboard.press("Tab");
      expect(await dialogo.evaluate((d) => d.contains(document.activeElement))).toBe(true);
    }
    await campoTc(dialogo).focus();
    await page.keyboard.press("Enter");
    await expect(estado(page, "Compra corregida.")).toHaveCount(1);
    await expect(dialogo).toHaveCount(0);
    await expect(acciones).toBeFocused();
    expect(await desborde()).toBeLessThanOrEqual(0);
    await montosEnPie(page, ["375.00", "67.50", "442.50"]);
    await expect(totalDelResumen(page).nth(1)).toHaveText("442.50");
  });
});
