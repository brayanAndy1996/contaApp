// Spec 060a (T18): exportación, IVAP y descuentos en ventas, con el backend, el worker y la base reales. CA-1 a CA-8, la
// versión nueva del archivo de P-8 y el paso 27 de «Pruébalo» (docs/guia/07-ventas.md) tal como está escrito. El archivo es
// `fixtures/sire/http/ventas-propuesta-202610-060.txt`; las variantes (rango, total con un céntimo de más, F001-1 sin cliente
// y una venta nueva) se arman en memoria a partir de él. Datos inventados; RUC del catálogo sintético.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import type { Locator, Page, TestInfo } from "@playwright/test";
import { Pool } from "pg";
import {
  PERIODO,
  RUCS,
  alerta,
  estado,
  expect,
  test,
  type Api,
  type Cliente,
  type Estudio,
  type Sesiones,
  type Sesion,
} from "../soporte/fixtures.js";
import { BD_E2E } from "../soporte/pila/entorno.js";
import type { Siembra } from "../soporte/siembra.js";
import { seccionEnvio } from "../soporte/selectores/envios.js";
import { rutaProrrata, selectorMes, valorIgv } from "../soporte/selectores/prorrata.js";
import {
  abrirPanel,
  botonDescargar,
  botonExcluir,
  botonExportar,
  botonGenerar,
  campoMotivo,
  confirmar,
  dialogoExcluir,
  grilla,
  panelGenerar,
  regionResumen,
  rutaVentas,
} from "../soporte/selectores/ventas.js";
import { leerXlsx, porTitulo } from "../soporte/xlsx.js";

test.setTimeout(180_000);

const TXT_060 = "ventas-propuesta-202610-060.txt";
const R9 =
  "La propuesta trae comprobantes agrupados por rango (columna «Nro Final (Rango)»), que ContApp aún no maneja. No se guardó nada.";
const GRUPO = "Exportación, IVAP y descuentos";

/** Los 13 montos, en el orden de la grilla y del resumen con todas las columnas en uso. */
const TODAS = [
  "Base gravada",
  "Dscto. base",
  "IGV",
  "Dscto. IGV",
  "Exportación",
  "Exonerada",
  "Inafecta",
  "ISC",
  "Base IVAP",
  "IVAP",
  "ICBPER",
  "Otros",
  "Total",
] as const;
/** Sin columnas nuevas, como antes de la 060. */
const DE_SIEMPRE = ["Base gravada", "IGV", "Exonerada", "Inafecta", "ISC", "ICBPER", "Otros", "Total"] as const;

/** Trece montos con solo los dados; el resto, 0.00. */
const trece = (o: Partial<Record<(typeof TODAS)[number], string>>): string[] => TODAS.map((c) => o[c] ?? "0.00");

const F1 = trece({ "Base gravada": "1000.00", IGV: "180.00", Total: "1180.00" });
const F2 = trece({ Exportación: "2000.00", Total: "2000.00" });
const F3 = trece({ "Base IVAP": "500.00", IVAP: "20.00", Total: "520.00" });
const B1 = trece({ Exonerada: "300.00", Total: "300.00" });
const NC = trece({ "Dscto. base": "-100.00", "Dscto. IGV": "-18.00", Total: "-118.00" });

// --- Archivo de la propuesta ------------------------------------------------------------------------

const texto060 = (): string =>
  readFileSync(new URL(`../../../fixtures/sire/http/${TXT_060}`, import.meta.url), "utf8");

/** El TXT con la fila de `serie`-`numero` cambiada (columnas por nombre), o con una fila copiada de ella al final. */
function variante(serie: string, numero: string, cambios: Record<string, string>, agregar = false): string {
  const lineas = texto060().split("\n").filter((l) => l.trim() !== "");
  const cabecera = (lineas[0] ?? "").replace(/^﻿/, "").split("|").map((c) => c.trim());
  const columna = (nombre: string): number => {
    const i = cabecera.indexOf(nombre);
    if (i === -1) throw new Error(`No está la columna ${nombre}.`);
    return i;
  };
  const indice = lineas.findIndex((l) => {
    const c = l.split("|");
    return c[columna("Serie del CDP")] === serie && c[columna("Nro CP o Doc. Nro Inicial (Rango)")] === numero;
  });
  if (indice === -1) throw new Error(`No está ${serie}-${numero}.`);
  const campos = lineas[indice]!.split("|");
  for (const [nombre, valor] of Object.entries(cambios)) campos[columna(nombre)] = valor;
  if (agregar) lineas.push(campos.join("|"));
  else lineas[indice] = campos.join("|");
  return `${lineas.join("\n")}\n`;
}

async function revisarArchivo(page: Page, cliente: Cliente, contenido: string): Promise<void> {
  await page.goto(`/clientes/${cliente.id}/ventas/importar?periodo=${PERIODO}`);
  await page.getByLabel(/^Archivo/).setInputFiles({
    name: TXT_060,
    mimeType: "text/plain",
    buffer: Buffer.from(contenido, "utf8"),
  });
  await page.getByRole("button", { name: "Revisar archivo" }).click();
}

async function importar(page: Page, cliente: Cliente, contenido: string, filas: number, resultado: string): Promise<void> {
  await revisarArchivo(page, cliente, contenido);
  const vista = page.getByLabel("Vista previa");
  await expect(vista.getByText(`Filas válidas: ${filas}`)).toBeVisible();
  await expect(vista.getByText("Filas con error: 0")).toBeVisible();
  await vista.getByRole("button", { name: "Confirmar importación" }).click();
  await expect(page.getByLabel("Resultado").getByText(resultado)).toBeVisible();
}

// --- Pantalla ----------------------------------------------------------------------------------------

const fila = (page: Page, comprobante: string): Locator =>
  grilla(page)
    .getByRole("row")
    .filter({ hasText: new RegExp(`${comprobante}(?!\\d)`) });

async function montos(page: Page, comprobante: string, esperados: readonly string[]): Promise<void> {
  await expect
    .poll(async () => (await fila(page, comprobante).getByRole("cell").allTextContents()).slice(6))
    .toEqual(esperados);
}

const columnasDeMontos = async (tabla: Locator, fijas: number): Promise<string[]> =>
  (await tabla.getByRole("columnheader").allTextContents()).slice(fijas);

const resumenDe = (page: Page, tipo: string): Locator =>
  regionResumen(page)
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader", { name: tipo, exact: true }) })
    .getByRole("cell");

const menu = async (page: Page, comprobante: string, accion: string): Promise<void> => {
  await fila(page, comprobante)
    .getByRole("button", { name: `Más acciones de ${comprobante}`, exact: true })
    .click();
  await page.getByRole("menuitem", { name: accion, exact: true }).click();
};

const dialogoCorregir = (page: Page, comprobante: string): Locator =>
  page.getByRole("dialog", { name: `Corregir montos ${comprobante}` });
const campo = (dialogo: Locator, nombre: string): Locator => dialogo.getByLabel(nombre, { exact: true });
const guardar = (dialogo: Locator): Locator => dialogo.getByRole("button", { name: "Guardar", exact: true });
const botonGrupo = (dialogo: Locator): Locator => dialogo.getByRole("button", { name: GRUPO, exact: true });
const totalNuevo = (dialogo: Locator): Locator => dialogo.locator("dt", { hasText: "Total nuevo" }).locator("+ dd");

const informativos = (page: Page, comprobante: string): Locator =>
  page
    .getByRole("dialog", { name: `Comprobante de venta ${comprobante}` })
    .getByRole("region", { name: "Otros datos del SIRE" });

async function cerrarPanel(page: Page): Promise<void> {
  await panelGenerar(page).getByRole("button", { name: "Cerrar", exact: true }).click();
  await expect(panelGenerar(page)).toHaveCount(0);
}

async function reabrir(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Reabrir", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirmar" }).click();
  await expect(estado(page, "Periodo reabierto.")).toHaveCount(1);
}

const resumenDelPrevio = (page: Page): Locator =>
  panelGenerar(page).getByRole("region", { name: "Resumen de cambios del archivo" });

const aceptarPropuesta = (page: Page): Locator =>
  seccionEnvio(panelGenerar(page)).getByRole("button", { name: "Aceptar propuesta en SUNAT", exact: true });
const enviar = (page: Page): Locator =>
  seccionEnvio(panelGenerar(page)).getByRole("button", { name: "Enviar a SUNAT", exact: true });

async function generarEnPanel(page: Page): Promise<void> {
  await abrirPanel(page).click();
  await expect(panelGenerar(page).getByText("El archivo está listo para generarse.")).toBeVisible();
  await botonGenerar(page).click();
  await expect(estado(page, "Archivo generado.")).toHaveCount(1, { timeout: 30_000 });
}

/** Las líneas del TXT dentro del ZIP que se baja con «Descargar la versión N», por `serie-número`. */
async function lineasDeLaVersion(page: Page, testInfo: TestInfo, version: number): Promise<Map<string, string[]>> {
  const descarga = page.waitForEvent("download");
  await panelGenerar(page).getByRole("button", { name: `Descargar la versión ${version}` }).click();
  const ruta = testInfo.outputPath(`ventas-v${version}.zip`);
  await (await descarga).saveAs(ruta);
  const lineas = execFileSync("unzip", ["-p", ruta, "*.TXT"])
    .toString("utf8")
    .split(/\r?\n/)
    .filter((l) => l !== "");
  const porComprobante = new Map<string, string[]>();
  for (const linea of lineas) {
    const campos = linea.split("|");
    const serie = campos.findIndex((c) => /^[FB][A-Z0-9]\d\d$/.test(c));
    porComprobante.set(`${campos[serie]}-${Number(campos[serie + 1])}`, campos);
  }
  expect(porComprobante.size).toBe(lineas.length);
  return porComprobante;
}

/** Campos 14 a 26 del Anexo 3 (exportación … total), numerados desde 1. */
const DEL_14_AL_26 = [14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26] as const;
const campos14a26 = (lineas: Map<string, string[]>, comprobante: string): Record<number, string> => {
  const c = lineas.get(comprobante);
  expect(c, `línea de ${comprobante}`).toBeDefined();
  return Object.fromEntries(DEL_14_AL_26.map((n) => [n, c![n - 1] ?? ""]));
};
const linea = (o: Record<number, string>): Record<number, string> =>
  Object.fromEntries(DEL_14_AL_26.map((n) => [n, o[n] ?? "0.00"]));

// --- Base y API ----------------------------------------------------------------------------------------

async function consultar<T extends Record<string, unknown>>(sql: string, parametros: unknown[]): Promise<T[]> {
  const url = process.env.MIGRATIONS_DATABASE_URL;
  if (url === undefined || new URL(url).pathname !== `/${BD_E2E}`) throw new Error(`Solo se lee ${BD_E2E}.`);
  const pool = new Pool({ connectionString: url, max: 1 });
  try {
    return (await pool.query<T>(sql, parametros)).rows;
  } finally {
    await pool.end();
  }
}
const cuantas = async (tabla: "venta" | "venta_version" | "propuesta", cliente: Cliente): Promise<number> =>
  Number((await consultar<{ n: string }>(`select count(*)::text as n from ${tabla} where cliente_id = $1`, [cliente.id]))[0]?.n);

const base = (cliente: Cliente): string => `/clientes/${cliente.id}/periodos/${PERIODO}/ventas`;

interface VentaApi {
  readonly id: string;
  readonly serie: string;
  readonly numero: string;
  readonly version: number;
}
async function venta(api: Api, cliente: Cliente, comprobante: string): Promise<VentaApi> {
  const r = await api.exigir<{ filas: VentaApi[] }>("GET", `${base(cliente)}?tamano=todas`);
  const v = r.filas.find((f) => `${f.serie}-${f.numero}` === comprobante);
  if (v === undefined) throw new Error(`No está la venta ${comprobante}.`);
  return v;
}

/** Los 11 meses anteriores de la ventana de prorrata, en 0.00 a mano. */
async function mesesEnCero(api: Api, clienteId: string): Promise<void> {
  const meses = ["202511", "202512"].concat(Array.from({ length: 9 }, (_, i) => `20260${i + 1}`));
  for (const mes of meses) {
    await api.exigir("PUT", `/clientes/${clienteId}/prorrata/meses/${mes}`, {
      gravadas: "0.00",
      exportaciones: "0.00",
      noGravadas: "0.00",
      motivo: "Sin operaciones",
      version: 0,
    });
  }
}

interface Entorno {
  siembra: Siembra;
  sesiones: Sesiones;
  api: (s: Sesion) => Api;
}
async function preparar({ siembra, sesiones, api }: Entorno, conEnvio = false) {
  const estudio: Estudio = await siembra.estudio();
  if (conEnvio) await siembra.escrituraSire(estudio.tenantId, true);
  const cliente = await siembra.cliente(estudio.tenantId, { ruc: RUCS.contribuyente });
  const { page, sesion } = await sesiones.paginaDe(estudio.dueno);
  const llamadas = api(sesion);
  if (conEnvio) await llamadas.cargarCredenciales(cliente.id);
  return { estudio, cliente, page, llamadas };
}

// --- Pruebas -------------------------------------------------------------------------------------------

test("CA-1, CA-2, CA-6, CA-8 y paso 27 de la guía: importar, resumen, grilla, lupa, Excel, prorrata, archivo y reimportar", async ({
  siembra,
  sesiones,
  api,
}, testInfo) => {
  const { cliente, page, llamadas } = await preparar({ siembra, sesiones, api });

  await test.step("paso 27: importar el archivo en un periodo sin ventas", async () => {
    await importar(page, cliente, texto060(), 5, "5 nuevos, 0 difieren");
    await page.getByRole("link", { name: "Ver ventas del periodo" }).click();
    await expect(page).toHaveURL(rutaVentas(cliente.id, PERIODO));
  });

  await test.step("CA-1: resumen y grilla, cada monto en su columna (total 3882.00)", async () => {
    await expect(resumenDe(page, "01")).toHaveText([
      "3",
      ...trece({
        "Base gravada": "1000.00",
        IGV: "180.00",
        Exportación: "2000.00",
        "Base IVAP": "500.00",
        IVAP: "20.00",
        Total: "3700.00",
      }),
    ]);
    await expect(resumenDe(page, "03")).toHaveText(["1", ...B1]);
    await expect(resumenDe(page, "07")).toHaveText(["1", ...NC]);
    await expect(resumenDe(page, "Total")).toHaveText([
      "5",
      ...trece({
        "Base gravada": "1000.00",
        "Dscto. base": "-100.00",
        IGV: "180.00",
        "Dscto. IGV": "-18.00",
        Exportación: "2000.00",
        Exonerada: "300.00",
        "Base IVAP": "500.00",
        IVAP: "20.00",
        Total: "3882.00",
      }),
    ]);
    expect(await columnasDeMontos(regionResumen(page), 2)).toEqual([...TODAS]);
    expect(await columnasDeMontos(grilla(page), 6)).toEqual([...TODAS]);
    await montos(page, "F001-1", F1);
    await montos(page, "F001-2", F2);
    await montos(page, "F001-3", F3);
    await montos(page, "B001-1", B1);
    await montos(page, "FC01-1", NC);
    for (const sinBadge of ["F001-2", "F001-3", "FC01-1"]) {
      await expect(fila(page, sinBadge)).not.toContainText(/No cuadra|IGV no cuadra/);
    }
  });

  await test.step("CA-6 y paso 27: la lupa muestra FOB y gratuitas, sin sumarlos; exportación no se compara", async () => {
    await fila(page, "F001-2").getByRole("button", { name: "Ver comprobante F001-2" }).click();
    const d = page.getByRole("dialog", { name: "Comprobante de venta F001-2" });
    await expect(informativos(page, "F001-2")).toContainText(/Valor FOB embarcado\s*1,950\.00/);
    await expect(informativos(page, "F001-2")).toContainText(/Operaciones gratuitas\s*Sin dato/);
    for (const [columna, sire] of [
      ["Exportación", "2,000.00"],
      ["Base IVAP", "0.00"],
      ["IVAP", "0.00"],
    ] as const) {
      const f = d.getByRole("row").filter({ has: page.getByRole("rowheader", { name: columna, exact: true }) });
      await expect(f).toContainText(sire);
      await expect(f).toContainText("No se compara");
    }
    await d.getByRole("button", { name: "Cerrar comprobante" }).click();
    await fila(page, "B001-1").getByRole("button", { name: "Ver comprobante B001-1" }).click();
    await expect(informativos(page, "B001-1")).toContainText(/Operaciones gratuitas\s*25\.50/);
    await expect(informativos(page, "B001-1")).toContainText(/Valor FOB embarcado\s*Sin dato/);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  await test.step("CA-8: el Excel trae las 7 columnas, celda por celda", async () => {
    const descarga = page.waitForEvent("download");
    await botonExportar(page).click();
    const ruta = testInfo.outputPath("ventas.xlsx");
    await (await descarga).saveAs(ruta);
    const libro = leerXlsx(ruta);
    expect(libro.conFormulas).toBe(false);
    const siete = [
      "Dscto. base",
      "Dscto. IGV",
      "Exportación",
      "Base IVAP",
      "IVAP",
      "Valor FOB embarcado",
      "Operaciones gratuitas",
    ] as const;
    const filas = Object.fromEntries(
      porTitulo(libro.filas[0] ?? []).map((f) => [
        `${f["Serie"]}-${f["Número"]}`,
        [...siete.map((c) => f[c]), f["Total"]],
      ]),
    );
    expect(filas).toEqual({
      "F001-1": ["0.00", "0.00", "0.00", "0.00", "0.00", "", "", "1180.00"],
      "F001-2": ["0.00", "0.00", "2000.00", "0.00", "0.00", "1950.00", "", "2000.00"],
      "F001-3": ["0.00", "0.00", "0.00", "500.00", "20.00", "", "", "520.00"],
      "B001-1": ["0.00", "0.00", "0.00", "0.00", "0.00", "", "25.50", "300.00"],
      "FC01-1": ["-100.00", "-18.00", "0.00", "0.00", "0.00", "", "", "-118.00"],
    });
  });

  await test.step("CA-8: otro estudio recibe 404 en ventas, resumen, Excel y corregir", async () => {
    const ajeno = await siembra.estudio();
    const otro = api(await sesiones.entrar(ajeno.dueno));
    const id = (await venta(llamadas, cliente, "F001-2")).id;
    for (const ruta of ["", "/resumen", "/exportar", `/${id}/detalle`, `/${id}/versiones`]) {
      expect((await otro.pedir("GET", `${base(cliente)}${ruta}`)).status, `GET ${ruta}`).toBe(404);
    }
    expect((await otro.pedir("POST", `${base(cliente)}/${id}/cero`, { versionBase: 1 })).status).toBe(404);
  });

  await test.step("CA-1: IGV de ventas estimado, 162.00", async () => {
    await mesesEnCero(llamadas, cliente.id);
    await siembra.comprasPorSql(cliente.id, PERIODO, 1); // sin compras del mes no hay IGV estimado
    await page.goto(rutaProrrata(cliente.id));
    await selectorMes(page).selectOption(PERIODO);
    await expect(valorIgv(page, "IGV de ventas")).toContainText("162.00");
  });

  await test.step("CA-7: volver a importar lo mismo, 0 nuevas y 0 distintas", async () => {
    const antes = await consultar("select to_jsonb(v) as v from venta v where cliente_id = $1 order by id", [cliente.id]);
    await importar(page, cliente, texto060(), 5, "0 nuevos, 0 difieren");
    expect(await consultar("select to_jsonb(v) as v from venta v where cliente_id = $1 order by id", [cliente.id])).toEqual(antes);
  });

  await test.step("CA-2, CA-5 y paso 27: cada monto en su campo del archivo; F001-2 sin cliente se genera", async () => {
    await page.goto(rutaVentas(cliente.id, PERIODO));
    await generarEnPanel(page);
    await expect(panelGenerar(page).getByText("5 líneas")).toBeVisible();
    const lineas = await lineasDeLaVersion(page, testInfo, 1);
    expect([...lineas.keys()].sort()).toEqual(["B001-1", "F001-1", "F001-2", "F001-3", "FC01-1"]);
    expect(campos14a26(lineas, "F001-1")).toEqual(linea({ 15: "1000.00", 17: "180.00", 26: "1180.00" }));
    expect(campos14a26(lineas, "F001-2")).toEqual(linea({ 14: "2000.00", 26: "2000.00" }));
    expect(campos14a26(lineas, "F001-3")).toEqual(linea({ 22: "500.00", 23: "20.00", 26: "520.00" }));
    expect(campos14a26(lineas, "B001-1")).toEqual(linea({ 19: "300.00", 26: "300.00" }));
    expect(campos14a26(lineas, "FC01-1")).toEqual(linea({ 16: "-100.00", 18: "-18.00", 26: "-118.00" }));
  });
  await expect(alerta(page, /./)).toHaveCount(0);
});

test("CA-2 y CA-5: la nota a mano en base da la misma línea; una nota de exportación de -200.00 va en el 14", async ({
  siembra,
  sesiones,
  api,
}, testInfo) => {
  const { cliente, page } = await preparar({ siembra, sesiones, api });
  await importar(page, cliente, texto060(), 5, "5 nuevos, 0 difieren");
  await page.goto(rutaVentas(cliente.id, PERIODO));
  await expect(fila(page, "FC01-1")).toBeVisible();

  const agregarNota = async (
    numero: string,
    montosNota: Record<string, string>,
    enGrupo: boolean,
    modifica: { fecha: string; serie: string; numero: string },
  ): Promise<void> => {
    await page.getByRole("button", { name: "Agregar venta manual" }).click();
    const form = page.getByRole("form", { name: "Agregar venta" });
    await form.getByLabel("Tipo", { exact: true }).fill("07");
    await form.getByLabel("Serie", { exact: true }).fill("FC01");
    await form.getByLabel("Número", { exact: true }).fill(numero);
    await form.getByLabel("Fecha de emisión").fill("2026-10-10");
    await form.getByLabel("Tipo de documento", { exact: true }).fill("6");
    await form.getByLabel("Documento", { exact: true }).fill("20700000096");
    const grupo = form.getByRole("button", { name: GRUPO, exact: true });
    await expect(grupo).toHaveAttribute("aria-expanded", "false");
    if (enGrupo) await grupo.click();
    for (const [nombre, valor] of Object.entries(montosNota)) await form.getByLabel(nombre, { exact: true }).fill(valor);
    await form.getByLabel("Nombre o razón social del cliente").fill("PRUEBA PROVEEDOR GENERICO S.A.C.");
    await form.getByLabel("Fecha del documento modificado").fill(modifica.fecha);
    await form.getByLabel("Tipo del documento modificado").fill("01");
    await form.getByLabel("Serie del documento modificado").fill(modifica.serie);
    await form.getByLabel("Número del documento modificado").fill(modifica.numero);
    await form.getByRole("button", { name: "Agregar", exact: true }).click();
    await expect(form).toHaveCount(0);
    await expect(fila(page, `FC01-${numero}`)).toBeVisible();
  };

  const septiembre = { fecha: "2026-09-15", serie: "F002", numero: "5" };
  await agregarNota("2", { "Base gravada": "-100.00", IGV: "-18.00", Total: "-118.00" }, false, septiembre);
  await agregarNota("3", { Exportación: "-200.00", Total: "-200.00" }, true, { fecha: "2026-10-03", serie: "F001", numero: "2" });
  await agregarNota("4", { Exportación: "-200.00", Total: "-200.00" }, true, septiembre);
  await montos(page, "FC01-2", trece({ "Base gravada": "-100.00", IGV: "-18.00", Total: "-118.00" }));
  await montos(page, "FC01-4", trece({ Exportación: "-200.00", Total: "-200.00" }));

  await generarEnPanel(page);
  const lineas = await lineasDeLaVersion(page, testInfo, 1);
  expect(campos14a26(lineas, "FC01-2")).toEqual(campos14a26(lineas, "FC01-1"));
  expect(campos14a26(lineas, "FC01-2")).toEqual(linea({ 16: "-100.00", 18: "-18.00", 26: "-118.00" }));
  for (const nota of ["FC01-3", "FC01-4"]) {
    expect(campos14a26(lineas, nota), nota).toEqual(linea({ 14: "-200.00", 26: "-200.00" }));
  }
});

test("CA-5: F001-2 sin cliente pasa y F001-1 sin cliente bloquea el archivo", async ({ siembra, sesiones, api }) => {
  const { cliente, page } = await preparar({ siembra, sesiones, api });
  const sinCliente = variante("F001", "1", { "Tipo Doc Identidad": "", "Nro Doc Identidad": "", "Apellidos Nombres/ Razón Social": "" });
  await importar(page, cliente, sinCliente, 5, "5 nuevos, 0 difieren");
  await page.goto(rutaVentas(cliente.id, PERIODO));
  await abrirPanel(page).click();
  const panel = panelGenerar(page);
  await expect(panel.getByText("El archivo no se puede generar todavía.")).toBeVisible();
  const errores = panel.getByRole("region", { name: "Errores" });
  // Los tres campos del cliente faltan en F001-1 y en ninguna otra; la exportación F001-2 no los pide.
  await expect(errores.getByRole("list").last().getByRole("listitem")).toHaveText([
    /F001-1 .*docContraparte/,
    /F001-1 .*tipoDocContraparte/,
    /F001-1 .*Falta el nombre del cliente/,
  ]);
  await expect(errores).not.toContainText("F001-2");
  await expect(botonGenerar(page)).toBeDisabled();
});

test("CA-3: corregir la exportación a 2500.00 es 1 modificada sin IGV ni «Aceptar propuesta»; volver al original; 7 montos, 400", async ({
  siembra,
  sesiones,
  api,
}, testInfo) => {
  const { cliente, page, llamadas } = await preparar({ siembra, sesiones, api }, true);
  await importar(page, cliente, texto060(), 5, "5 nuevos, 0 difieren");
  await page.goto(rutaVentas(cliente.id, PERIODO));
  await generarEnPanel(page);
  await expect(aceptarPropuesta(page)).toBeVisible();
  await cerrarPanel(page);
  await reabrir(page);

  await test.step("con 7 montos, 400 y nada escrito", async () => {
    const v = await venta(llamadas, cliente, "F001-2");
    const antes = await consultar("select to_jsonb(v) as v from venta v where cliente_id = $1 order by id", [cliente.id]);
    const siete = {
      baseGravada: "0.00",
      igv: "0.00",
      exonerada: "0.00",
      inafecta: "0.00",
      isc: "0.00",
      icbper: "0.00",
      otros: "0.00",
    };
    for (const ruta of ["corregir/vista", "corregir"]) {
      const cuerpo = ruta === "corregir" ? { versionBase: v.version, montos: siete } : { montos: siete };
      expect((await llamadas.pedir("POST", `${base(cliente)}/${v.id}/${ruta}`, cuerpo)).status, ruta).toBe(400);
    }
    expect(await cuantas("venta_version", cliente)).toBe(0);
    expect(await consultar("select to_jsonb(v) as v from venta v where cliente_id = $1 order by id", [cliente.id])).toEqual(antes);
  });

  await test.step("corregir a 2500.00 con el grupo abierto de entrada", async () => {
    await menu(page, "F001-2", "Corregir montos");
    const d = dialogoCorregir(page, "F001-2");
    await expect(botonGrupo(d)).toHaveAttribute("aria-expanded", "true");
    await campo(d, "Exportación").fill("2500.00");
    await expect(totalNuevo(d)).toHaveText("2,500.00");
    await expect(d.getByRole("alert")).toHaveCount(0);
    await guardar(d).click();
    await expect(estado(page, "Venta corregida.")).toHaveCount(1);
    await montos(page, "F001-2", trece({ Exportación: "2500.00", Total: "2500.00" }));
    await generarEnPanel(page);
    await expect(enviar(page)).toBeVisible();
    await expect(aceptarPropuesta(page)).toHaveCount(0);
    await expect(resumenDelPrevio(page)).toContainText(/Modificadas\s*1(?!\d)/);
    await expect(resumenDelPrevio(page)).toContainText(/Total\s*0\.00/);
    expect(campos14a26(await lineasDeLaVersion(page, testInfo, 2), "F001-2")).toEqual(linea({ 14: "2500.00", 26: "2500.00" }));
    await cerrarPanel(page);
    await menu(page, "F001-2", "Historial");
    const h = page.getByRole("dialog", { name: "Historial de F001-2" });
    await expect(h).toContainText("Exportación: 2,000.00 → 2,500.00");
    await expect(h).toContainText("Total: 2,000.00 → 2,500.00");
    await page.keyboard.press("Escape");
  });

  await test.step("volver al original: 2000.00 y «Aceptar propuesta» otra vez", async () => {
    await reabrir(page);
    await menu(page, "F001-2", "Volver al original");
    const d = page.getByRole("alertdialog", { name: "Volver al original F001-2" });
    const tabla = d.getByRole("table", { name: "Antes y después" });
    await expect(tabla.getByRole("row").filter({ hasText: "Exportación" })).toContainText(/2,500\.00\s*2,000\.00/);
    await confirmar(d).click();
    await expect(estado(page, "Venta devuelta al original.")).toHaveCount(1);
    await montos(page, "F001-2", F2);
    await generarEnPanel(page);
    await expect(resumenDelPrevio(page)).toContainText(/Modificadas\s*0(?!\d)/);
    await expect(aceptarPropuesta(page)).toBeVisible();
  });
});

test("CA-4: un descuento positivo y -18.02 de descuento de IGV bloquean; -18.01 cuadra", async ({
  siembra,
  sesiones,
  api,
}) => {
  const { cliente, page } = await preparar({ siembra, sesiones, api });
  await importar(page, cliente, texto060(), 5, "5 nuevos, 0 difieren");
  await page.goto(rutaVentas(cliente.id, PERIODO));

  /** Corrige el dscto. de F001-1 y comprueba el previo: con `bloqueo`, un error de esa fila con ese texto; sin él, listo. */
  const corregirYPrever = async (descuentoBase: string, descuentoIgv: string, bloqueo: RegExp | null): Promise<void> => {
    await menu(page, "F001-1", "Corregir montos");
    const d = dialogoCorregir(page, "F001-1");
    if ((await botonGrupo(d).getAttribute("aria-expanded")) === "false") await botonGrupo(d).click();
    await campo(d, "Dscto. base").fill(descuentoBase);
    await campo(d, "Dscto. IGV").fill(descuentoIgv);
    await expect(guardar(d)).toBeEnabled();
    const lista = d.getByRole("status").getByRole("listitem");
    if (bloqueo === null) await expect(lista).toHaveCount(0);
    else await expect(lista).toContainText([bloqueo]);
    await guardar(d).click();
    await expect(d).toHaveCount(0);
    await abrirPanel(page).click();
    const panel = panelGenerar(page);
    if (bloqueo === null) {
      await expect(panel.getByText("El archivo está listo para generarse.")).toBeVisible();
      await expect(botonGenerar(page)).toBeEnabled();
    } else {
      const errores = panel.getByRole("region", { name: "Errores" });
      await expect(errores).toContainText("F001-1");
      await expect(errores).toContainText(bloqueo);
      await expect(botonGenerar(page)).toBeDisabled();
    }
    await cerrarPanel(page);
  };

  await test.step("descuento en positivo", async () => {
    await corregirYPrever("100.00", "18.00", /descuentoBase es un descuento: debe ir en negativo/);
  });
  await test.step("descuento de IGV -18.02 bloquea", async () => {
    await corregirYPrever("-100.00", "-18.02", /-18\.02/);
  });
  await test.step("-18.01 cuadra", async () => {
    await corregirYPrever("-100.00", "-18.01", null);
  });
});

test("CA-4: un total que difiere en 0.01 sale «No cuadra» y bloquea", async ({ siembra, sesiones, api }) => {
  const { cliente, page } = await preparar({ siembra, sesiones, api });
  await importar(page, cliente, variante("F001", "2", { "Total CP": "2000.01" }), 5, "5 nuevos, 0 difieren");
  await page.goto(rutaVentas(cliente.id, PERIODO));
  await expect(fila(page, "F001-2")).toContainText("No cuadra");
  await abrirPanel(page).click();
  const errores = panelGenerar(page).getByRole("region", { name: "Errores" });
  await expect(errores.getByRole("listitem")).toHaveCount(1);
  await expect(errores).toContainText("F001-2");
  await expect(errores).toContainText("Los montos no cuadran con el total");
  await expect(errores).toContainText("0.01");
  await expect(botonGenerar(page)).toBeDisabled();
});

test("CA-6: un archivo con rango muestra el texto de R-9 y no guarda nada", async ({ siembra, sesiones, api, vigilancia }) => {
  vigilancia.permitirError(/status of 422/);
  const { cliente, page } = await preparar({ siembra, sesiones, api });
  await revisarArchivo(page, cliente, variante("F001", "1", { "Nro Final (Rango)": "5" }));
  await expect(alerta(page, R9)).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirmar importación" })).toHaveCount(0);
  for (const tabla of ["venta", "venta_version", "propuesta"] as const) expect(await cuantas(tabla, cliente)).toBe(0);
  await page.goto(rutaVentas(cliente.id, PERIODO));
  await expect(grilla(page)).toContainText("No hay ventas en este periodo.");
});

test("P-8: generar, reabrir, entra una venta nueva, se excluye y generar da la versión 2 sin «Aceptar propuesta»", async ({
  siembra,
  sesiones,
  api,
}) => {
  const { cliente, page, llamadas } = await preparar({ siembra, sesiones, api }, true);
  await importar(page, cliente, texto060(), 5, "5 nuevos, 0 difieren");
  await page.goto(rutaVentas(cliente.id, PERIODO));
  await generarEnPanel(page);
  await expect(aceptarPropuesta(page)).toBeVisible();
  await cerrarPanel(page);
  await reabrir(page);

  const conNueva = variante(
    "F001",
    "1",
    { "Nro CP o Doc. Nro Inicial (Rango)": "4", "CAR SUNAT": "CARPRUEBA060F" },
    true,
  );
  await importar(page, cliente, conNueva, 6, "1 nuevos, 0 difieren");
  await page.goto(rutaVentas(cliente.id, PERIODO));
  await botonExcluir(page, "F001-4").click();
  const d = dialogoExcluir(page, "F001-4");
  await campoMotivo(d).fill("Emitida por error en la prueba");
  await confirmar(d).click();
  await expect(d).toHaveCount(0);
  await expect(fila(page, "F001-4")).toContainText("Excluida");

  await generarEnPanel(page);
  const panel = panelGenerar(page);
  await expect(panel.getByRole("button", { name: "Descargar la versión 2" })).toBeVisible();
  await expect(resumenDelPrevio(page)).toContainText(/Excluidas\s*1(?!\d)/);
  await expect(resumenDelPrevio(page)).toContainText(/Modificadas\s*0(?!\d)/);
  await expect(enviar(page)).toBeVisible();
  await expect(aceptarPropuesta(page)).toHaveCount(0);

  const versiones = await llamadas.versionesArchivo(cliente.id, PERIODO, "ventas");
  expect(versiones.map((v) => v.version).sort()).toEqual([1, 2]);
  expect(new Set(versiones.map((v) => v.sha256Txt)).size).toBe(1);
  await page.reload();
  await abrirPanel(page).click();
  await expect(panel.getByRole("button", { name: "Descargar la versión 2" })).toBeVisible();
  await expect(aceptarPropuesta(page)).toHaveCount(0);
});

test("CA-7: un periodo sin columnas nuevas se ve como antes y volver a descargar no trae nada", async ({
  siembra,
  sesiones,
  api,
}, testInfo) => {
  const { cliente, page, llamadas } = await preparar({ siembra, sesiones, api });
  await llamadas.cargarCredenciales(cliente.id);
  await page.goto(rutaVentas(cliente.id, PERIODO));
  await botonDescargar(page).click();
  await expect(page.getByText("11 nuevos, 0 difieren")).toBeVisible({ timeout: 30_000 });
  await expect(regionResumen(page).getByRole("table")).toBeVisible();
  expect(await columnasDeMontos(regionResumen(page), 2)).toEqual([...DE_SIEMPRE]);
  expect(await columnasDeMontos(grilla(page), 6)).toEqual([...DE_SIEMPRE]);
  await expect(resumenDe(page, "01")).toHaveText(["4", "1160.00", "208.80", "150.00", "0.00", "0.00", "0.00", "0.00", "1518.80"]);
  // La venta en USD sin tipo de cambio de la descarga de prueba bloquea el archivo, como antes de la 060.
  await botonExcluir(page, "F002-2").click();
  const exclusion = dialogoExcluir(page, "F002-2");
  await campoMotivo(exclusion).fill("Sin tipo de cambio en la prueba");
  await confirmar(exclusion).click();
  await expect(exclusion).toHaveCount(0);
  await menu(page, "F001-11", "Corregir montos");
  const d = dialogoCorregir(page, "F001-11");
  await expect(botonGrupo(d)).toHaveAttribute("aria-expanded", "false");
  await expect(campo(d, "Exportación")).toBeHidden();
  await d.getByRole("button", { name: "Cancelar" }).click();

  const guardadas = await consultar("select to_jsonb(v) as v from venta v where cliente_id = $1 order by id", [cliente.id]);
  await generarEnPanel(page);
  const lineas = await lineasDeLaVersion(page, testInfo, 1);
  for (const campos of lineas.values()) {
    for (const n of [14, 16, 18, 22, 23]) expect(campos[n - 1]).toBe("0.00");
  }
  await cerrarPanel(page);
  await reabrir(page);
  await botonDescargar(page).click();
  await expect(page.getByText("0 nuevos, 0 difieren")).toBeVisible({ timeout: 30_000 });
  expect(await consultar("select to_jsonb(v) as v from venta v where cliente_id = $1 order by id", [cliente.id])).toEqual(guardadas);
});

test("390 y 1366 px: grilla, resumen, lupa, corregir con el grupo, historial y archivo, sin desplazar la página", async ({
  siembra,
  sesiones,
  api,
}) => {
  const { cliente, page } = await preparar({ siembra, sesiones, api });
  await importar(page, cliente, texto060(), 5, "5 nuevos, 0 difieren");

  const sinDesplazamiento = async (donde: string): Promise<void> => {
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
      donde,
    ).toBeLessThanOrEqual(0);
  };
  /** El diálogo cabe a lo ancho y nada dentro de él obliga a desplazarlo de lado. */
  const cabe = async (dialogo: Locator, ancho: number): Promise<void> => {
    const caja = (await dialogo.boundingBox())!;
    expect(caja.x).toBeGreaterThanOrEqual(0);
    expect(caja.x + caja.width).toBeLessThanOrEqual(ancho + 0.5);
    expect(await dialogo.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  };

  for (const vista of [
    { width: 1366, height: 768 },
    { width: 390, height: 844 },
  ]) {
    await test.step(`${vista.width} px`, async () => {
      await page.setViewportSize(vista);
      await page.goto(`/clientes/${cliente.id}/ventas/importar?periodo=${PERIODO}`);
      await sinDesplazamiento("importar");
      await page.goto(rutaVentas(cliente.id, PERIODO));
      await expect(fila(page, "FC01-1")).toBeVisible();
      await sinDesplazamiento("ventas");
      expect((await fila(page, "F001-2").boundingBox())!.height).toBeCloseTo(36, 0);
      // Cada cabecera de monto queda alineada con su columna.
      const cabeceras = await grilla(page).getByRole("columnheader").all();
      const celdas = await fila(page, "F001-2").getByRole("cell").all();
      expect(cabeceras).toHaveLength(19);
      expect(celdas).toHaveLength(19);
      for (let i = 6; i < 19; i += 1) {
        const c = (await cabeceras[i]!.boundingBox())!;
        const f = (await celdas[i]!.boundingBox())!;
        expect(Math.abs(c.x + c.width - (f.x + f.width)), `columna ${TODAS[i - 6]}`).toBeLessThan(1);
      }

      await fila(page, "F001-2").getByRole("button", { name: "Ver comprobante F001-2" }).click();
      const lupa = page.getByRole("dialog", { name: "Comprobante de venta F001-2" });
      await expect(informativos(page, "F001-2")).toContainText("1,950.00");
      await cabe(lupa, vista.width);
      await sinDesplazamiento("lupa");
      await page.keyboard.press("Escape");

      await menu(page, "FC01-1", "Corregir montos");
      const d = dialogoCorregir(page, "FC01-1");
      await expect(botonGrupo(d)).toHaveAttribute("aria-expanded", "true");
      for (const nombre of ["Dscto. base", "Dscto. IGV", "Exportación", "Base IVAP", "IVAP"]) {
        await expect(campo(d, nombre)).toBeVisible();
      }
      await cabe(d, vista.width);
      await sinDesplazamiento("corregir");
      await d.getByRole("button", { name: "Cancelar" }).click();

      await menu(page, "F001-3", "Poner en 0.00");
      const c = page.getByRole("alertdialog", { name: "Poner en 0.00 F001-3" });
      await expect(c.getByRole("table", { name: "Antes y después" })).toContainText("Base IVAP");
      await cabe(c, vista.width);
      await c.getByRole("button", { name: "Cancelar" }).click();

      await abrirPanel(page).click();
      await expect(panelGenerar(page).getByText("El archivo está listo para generarse.")).toBeVisible();
      await sinDesplazamiento("panel");
      await cerrarPanel(page);
    });
  }
});

test("con las 13 columnas, el resumen no necesita desplazarse a 1366 ni a 1280 px; a 390 px la página no se desplaza", async ({
  siembra,
  sesiones,
  api,
}) => {
  const { cliente, page } = await preparar({ siembra, sesiones, api });
  await importar(page, cliente, texto060(), 5, "5 nuevos, 0 difieren");
  const tabla = regionResumen(page).getByRole("table");
  /** Lo que sobra a lo ancho del contenedor de la tabla (su propio desplazamiento; la página no lo nota). */
  const sobra = (): Promise<number> =>
    tabla.evaluate((t) => t.parentElement!.scrollWidth - t.parentElement!.clientWidth);

  for (const vista of [
    { width: 1366, height: 768 },
    { width: 1280, height: 800 },
    { width: 390, height: 844 },
  ]) {
    await test.step(`${vista.width} px`, async () => {
      await page.setViewportSize(vista);
      await page.goto(rutaVentas(cliente.id, PERIODO));
      await expect(resumenDe(page, "Total")).toHaveCount(1 + TODAS.length);
      expect(await columnasDeMontos(tabla, 2)).toEqual([...TODAS]);
      await page.evaluate(() => document.fonts.ready);
      // En el celular la tabla sí se desplaza dentro de su tarjeta; lo que no puede moverse es la página.
      if (vista.width >= 1280) expect(await sobra(), `resumen a ${vista.width} px`).toBeLessThanOrEqual(0);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
        `página a ${vista.width} px`,
      ).toBeLessThanOrEqual(0);
    });
  }
});
