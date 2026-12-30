// Spec 059b (C11): corregir los montos de una venta, «Poner en 0.00», volver al original e historial, con el backend, el worker
// y la base reales. CA-6 a CA-12, la boleta 291, el redondeo USD, los avisos (notas vigentes, factura en negativo), «Aceptar
// propuesta» y la pantalla a 390 y 1366 px solo con teclado. La primera prueba sigue al pie de la letra los pasos 18 a 26 de
// «Pruébalo» (docs/guia/07-ventas.md). Datos inventados; RUC del catálogo sintético.
import { execFileSync } from "node:child_process";
import type { Locator, Page, TestInfo } from "@playwright/test";
import { Pool } from "pg";
import {
  PERIODO,
  RUCS,
  estado,
  expect,
  test,
  type Api,
  type Cliente,
} from "../soporte/fixtures.js";
import { BD_E2E } from "../soporte/pila/entorno.js";
import {
  boleta,
  factura,
  notaFC01,
  sembrarVentas,
  ventasCA1,
} from "../soporte/siembra-ventas.js";
import {
  rutaProrrata,
  selectorMes,
  tarjetaCoeficiente,
} from "../soporte/selectores/prorrata.js";
import {
  abrirPanel,
  botonDescargar,
  botonExcluir,
  botonExportar,
  botonGenerar,
  confirmar,
  dialogoExcluir,
  grilla,
  panelGenerar,
  regionResumen,
  rutaVentas,
  serieDe,
  tarjetaSol,
  totalDelResumen,
} from "../soporte/selectores/ventas.js";
import {
  estadoEnvio,
  seccionEnvio,
} from "../soporte/selectores/envios.js";
import { leerXlsx, porTitulo } from "../soporte/xlsx.js";
import { primeraEntradaZip, sha256 } from "../soporte/zip.js";

test.setTimeout(180_000);

const ESCRITORIO = { width: 1366, height: 768 };
const MOVIL = { width: 390, height: 844 };

const AVISO_CERO =
  "La venta sigue en el archivo, con todos sus montos en 0.00. Úsalo si está anulada o de baja. Puedes volver al original.";
const notas = (lista: string): string =>
  `Esta venta tiene notas vigentes: ${lista}. Seguirán sumando aunque la venta quede en 0.00. Revisa si también están de baja.`;
const EN_POSITIVO =
  "Una nota de crédito va con montos negativos: en positivo suma en vez de restar.";
const EN_NEGATIVO =
  "Un comprobante que no es nota de crédito lleva montos positivos: en negativo resta ventas e IGV.";
const OBSOLETA =
  "Otra persona cambió esta venta. Revisa los montos y vuelve a intentarlo.";

// --- Grilla y diálogos ---------------------------------------------------------------------------

/** La fila de ese comprobante exacto («F001-1» no es F001-10). */
const fila = (page: Page, comprobante: string): Locator =>
  grilla(page)
    .getByRole("row")
    .filter({ hasText: new RegExp(`${comprobante}(?!\\d)`) });

const botonMas = (page: Page, comprobante: string): Locator =>
  fila(page, comprobante).getByRole("button", {
    name: `Más acciones de ${comprobante}`,
    exact: true,
  });

const opcion = (page: Page, nombre: string): Locator =>
  page.getByRole("menuitem", { name: nombre, exact: true });

async function elegir(
  page: Page,
  comprobante: string,
  accion: string,
): Promise<void> {
  await botonMas(page, comprobante).click();
  await opcion(page, accion).click();
}

/** Las opciones que ofrece «Más», y lo cierra. */
async function opciones(page: Page, comprobante: string): Promise<string[]> {
  await botonMas(page, comprobante).click();
  await expect(page.getByRole("menu")).toBeVisible();
  const nombres = await page.getByRole("menuitem").allTextContents();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  return nombres;
}

/** Base, IGV, exonerada, inafecta, ISC, ICBPER, otros y total de la fila. */
async function montos(
  page: Page,
  comprobante: string,
  esperados: readonly string[],
): Promise<void> {
  await expect
    .poll(async () =>
      (await fila(page, comprobante).getByRole("cell").allTextContents()).slice(
        6,
      ),
    )
    .toEqual(esperados);
}

/** Con solo base, IGV y total (las demás columnas en 0.00). */
const simple = (base: string, igv: string, total: string): string[] => [
  base,
  igv,
  "0.00",
  "0.00",
  "0.00",
  "0.00",
  "0.00",
  total,
];
const CERO = simple("0.00", "0.00", "0.00");

const corregida = (page: Page, comprobante: string): Locator =>
  fila(page, comprobante).getByText("Corregida", { exact: true });

const resumenDe = (page: Page, tipo: string): Locator =>
  regionResumen(page)
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader", { name: tipo, exact: true }) })
    .getByRole("cell");

/** Cantidad, base, IGV, exonerada, inafecta, ISC, ICBPER, otros y total. */
const cifras = (
  cantidad: string,
  base: string,
  igv: string,
  exonerada: string,
  total: string,
): string[] => [
  cantidad,
  base,
  igv,
  exonerada,
  "0.00",
  "0.00",
  "0.00",
  "0.00",
  total,
];

const dialogoCorregir = (page: Page, comprobante: string): Locator =>
  page.getByRole("dialog", { name: `Corregir montos ${comprobante}` });
const campo = (dialogo: Locator, nombre: string): Locator =>
  dialogo.getByLabel(nombre, { exact: true });
const guardar = (dialogo: Locator): Locator =>
  dialogo.getByRole("button", { name: "Guardar", exact: true });
/** El total que calculó el servidor («Total nuevo»). */
const totalNuevo = (dialogo: Locator): Locator =>
  dialogo.locator("dt", { hasText: "Total nuevo" }).locator("+ dd");
const totalActual = (dialogo: Locator): Locator =>
  dialogo.locator("dt", { hasText: "Total actual" }).locator("+ dd");

async function escribir(
  dialogo: Locator,
  valores: Readonly<Record<string, string>>,
): Promise<void> {
  for (const [nombre, valor] of Object.entries(valores)) {
    await campo(dialogo, nombre).fill(valor);
  }
}

async function corregir(
  page: Page,
  comprobante: string,
  valores: Readonly<Record<string, string>>,
): Promise<void> {
  await elegir(page, comprobante, "Corregir montos");
  const dialogo = dialogoCorregir(page, comprobante);
  await escribir(dialogo, valores);
  await expect(guardar(dialogo)).toBeEnabled();
  await guardar(dialogo).click();
  await expect(dialogo).toHaveCount(0);
  await expect(estado(page, "Venta corregida.")).toHaveCount(1);
}

const dialogoCero = (page: Page, comprobante: string): Locator =>
  page.getByRole("alertdialog", { name: `Poner en 0.00 ${comprobante}` });
const dialogoVolver = (page: Page, comprobante: string): Locator =>
  page.getByRole("alertdialog", { name: `Volver al original ${comprobante}` });

async function ponerEnCero(page: Page, comprobante: string): Promise<void> {
  await elegir(page, comprobante, "Poner en 0.00");
  const dialogo = dialogoCero(page, comprobante);
  await confirmar(dialogo).click();
  await expect(dialogo).toHaveCount(0);
  await expect(estado(page, "Venta puesta en 0.00.")).toHaveCount(1);
}

async function volver(page: Page, comprobante: string): Promise<void> {
  await elegir(page, comprobante, "Volver al original");
  const dialogo = dialogoVolver(page, comprobante);
  await confirmar(dialogo).click();
  await expect(dialogo).toHaveCount(0);
  await expect(estado(page, "Venta devuelta al original.")).toHaveCount(1);
}

const historial = (page: Page, comprobante: string): Locator =>
  page.getByRole("dialog", { name: `Historial de ${comprobante}` });

async function cerrarPanel(page: Page): Promise<void> {
  await panelGenerar(page)
    .getByRole("button", { name: "Cerrar", exact: true })
    .click();
  await expect(panelGenerar(page)).toHaveCount(0);
}

const resumenDelPrevio = (page: Page): Locator =>
  panelGenerar(page).getByRole("region", {
    name: "Resumen de cambios del archivo",
  });

async function reabrir(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Reabrir", exact: true }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Confirmar" })
    .click();
  await expect(estado(page, "Periodo reabierto.")).toHaveCount(1);
}

async function exportarExcel(
  page: Page,
  testInfo: TestInfo,
  nombre: string,
): Promise<Record<string, string>[]> {
  const descarga = page.waitForEvent("download");
  await botonExportar(page).click();
  const ruta = testInfo.outputPath(nombre);
  await (await descarga).saveAs(ruta);
  return porTitulo(leerXlsx(ruta).filas[0] ?? []);
}
const versionesDelExcel = (
  filas: Record<string, string>[],
): Record<string, string | undefined> =>
  Object.fromEntries(
    filas.map((f) => [`${f["Serie"]}-${f["Número"]}`, f["Versión"]]),
  );

/** Las líneas del TXT dentro del ZIP que se baja con «Descargar la versión N». */
async function lineasDeLaVersion(
  page: Page,
  testInfo: TestInfo,
  version: number,
): Promise<string[]> {
  const descarga = page.waitForEvent("download");
  await panelGenerar(page)
    .getByRole("button", { name: `Descargar la versión ${version}` })
    .click();
  const ruta = testInfo.outputPath(`ventas-v${version}.zip`);
  await (await descarga).saveAs(ruta);
  return execFileSync("unzip", ["-p", ruta, "*.TXT"])
    .toString("utf8")
    .split(/\r?\n/)
    .filter((l) => l !== "");
}

function lineaDe(
  lineas: readonly string[],
  serie: string,
  numero: number,
): string {
  const halladas = lineas.filter((l) =>
    new RegExp(`\\|${serie}\\|0*${numero}\\|`).test(l),
  );
  expect(halladas, `línea de ${serie}-${numero}`).toHaveLength(1);
  return halladas[0]!;
}
/** Los campos de la línea que son importes (con dos decimales). */
const importes = (linea: string): string[] =>
  linea.split("|").filter((c) => /^-?\d+\.\d{2}$/.test(c));

// --- Base de datos y API ---------------------------------------------------------------------------

/** La fila `venta` tal como está guardada (CA-9: corregir y volver a descargar no la cambian). */
async function filasGuardadas(cliente: Cliente): Promise<unknown[]> {
  const url = process.env.MIGRATIONS_DATABASE_URL;
  if (url === undefined || new URL(url).pathname !== `/${BD_E2E}`) {
    throw new Error(`Solo se lee ${BD_E2E}.`);
  }
  const pool = new Pool({ connectionString: url, max: 1 });
  try {
    const r = await pool.query<{ v: unknown }>(
      "select to_jsonb(v) as v from venta v where cliente_id = $1 order by id",
      [cliente.id],
    );
    return r.rows.map((f) => f.v);
  } finally {
    await pool.end();
  }
}

const base = (cliente: Cliente, periodo = PERIODO): string =>
  `/clientes/${cliente.id}/periodos/${periodo}/ventas`;

interface VentaApi {
  readonly id: string;
  readonly serie: string;
  readonly numero: string;
  readonly version: number;
  readonly total: string;
}

async function venta(
  api: Api,
  cliente: Cliente,
  comprobante: string,
  periodo = PERIODO,
): Promise<VentaApi> {
  const r = await api.exigir<{ filas: VentaApi[] }>(
    "GET",
    `${base(cliente, periodo)}?tamano=todas`,
  );
  const v = r.filas.find((f) => `${f.serie}-${f.numero}` === comprobante);
  if (v === undefined) throw new Error(`No está la venta ${comprobante}.`);
  return v;
}

// Spec 060a (R-6): corregir exige los 12 componentes; con 7, como antes, responde 400.
const componentes = (
  baseGravada: string,
  igv: string,
): Record<string, string> => ({
  baseGravada,
  igv,
  exonerada: "0.00",
  inafecta: "0.00",
  isc: "0.00",
  icbper: "0.00",
  otros: "0.00",
  exportacion: "0.00",
  descuentoBase: "0.00",
  descuentoIgv: "0.00",
  baseIvap: "0.00",
  ivap: "0.00",
});

/** Una venta agregada a mano (RUC y nombre inventados del catálogo), con lo que modifica si es una nota. */
async function agregarAMano(
  api: Api,
  cliente: Cliente,
  datos: {
    tipo: string;
    serie: string;
    numero: string;
    base: string;
    igv: string;
    total: string;
    modifica?: { serie: string; numero: string };
  },
): Promise<void> {
  await api.exigir("POST", base(cliente), {
    tipo: datos.tipo,
    serie: datos.serie,
    numero: datos.numero,
    fechaEmision: "2026-10-08",
    moneda: "PEN",
    tipoDocContraparte: "6",
    docContraparte: "20700000011",
    ...componentes(datos.base, datos.igv),
    total: datos.total,
    datosOficiales: {
      nombreContraparte: "PRUEBA CLIENTE S.A.C.",
      ...(datos.modifica === undefined
        ? {}
        : {
            modificado: { fecha: "2026-10-05", tipo: "01", ...datos.modifica },
          }),
    },
  });
}

/** Los 11 meses anteriores de la ventana de prorrata, en 0.00 a mano. */
async function mesesEnCero(api: Api, clienteId: string): Promise<void> {
  const meses = ["202511", "202512"].concat(
    Array.from({ length: 9 }, (_, i) => `20260${i + 1}`),
  );
  for (const mes of meses) {
    await api.exigir(
      "PUT",
      `/clientes/${clienteId}/prorrata/meses/${mes}`,
      {
        gravadas: "0.00",
        exportaciones: "0.00",
        noGravadas: "0.00",
        motivo: "Sin operaciones",
        version: 0,
      },
    );
  }
}

async function coeficiente(
  page: Page,
  clienteId: string,
  esperado: string,
): Promise<void> {
  await page.goto(rutaProrrata(clienteId));
  await selectorMes(page).selectOption(PERIODO);
  await expect(tarjetaCoeficiente(page)).toContainText(esperado);
}

// --- Pruebas -------------------------------------------------------------------------------------

test("guía 07, pasos 18 a 26, con la descarga de prueba: corregir, historial, volver, 0.00, Excel y descargar de nuevo (CA-9)", async ({
  siembra,
  sesiones,
  api,
}, testInfo) => {
  const estudio = await siembra.estudio();
  const cliente = await siembra.cliente(estudio.tenantId, {
    ruc: RUCS.contribuyente,
  });
  const { page, sesion } = await sesiones.paginaDe(estudio.dueno);
  const llamadas = api(sesion);
  await llamadas.cargarCredenciales(cliente.id);
  await page.goto(rutaVentas(cliente.id, PERIODO));
  await botonDescargar(page).click();
  await expect(page.getByText("11 nuevos, 0 difieren")).toBeVisible({
    timeout: 30_000,
  });
  const antes01 = cifras("4", "1160.00", "208.80", "150.00", "1518.80");
  await expect(resumenDe(page, "01")).toHaveText(antes01);
  const guardadas = await filasGuardadas(cliente);
  expect(guardadas).toHaveLength(11);

  await test.step("18: corregir F001-11, con el aviso del IGV que no cuadra", async () => {
    await elegir(page, "F001-11", "Corregir montos");
    const d = dialogoCorregir(page, "F001-11");
    await escribir(d, { "Base gravada": "320.00", IGV: "57.70" });
    const aviso = d.getByText("57.70 no es 18 % ni 10.5 % de 320.00");
    await expect(aviso).toBeVisible();
    await expect(guardar(d)).toBeEnabled(); // no impide guardar
    await campo(d, "IGV").fill("57.60");
    await expect(totalNuevo(d)).toHaveText("377.60");
    await expect(aviso).toHaveCount(0);
    await guardar(d).click();
    await expect(estado(page, "Venta corregida.")).toHaveCount(1);
    await montos(page, "F001-11", simple("320.00", "57.60", "377.60"));
    await expect(corregida(page, "F001-11")).toBeVisible();
    await expect(resumenDe(page, "01")).toHaveText(
      cifras("4", "1180.00", "212.40", "150.00", "1542.40"),
    );
  });

  await test.step("19: historial con dos versiones", async () => {
    await elegir(page, "F001-11", "Historial");
    const d = historial(page, "F001-11");
    const versiones = d.getByRole("listitem");
    await expect(versiones).toHaveCount(2);
    for (const texto of [
      "Versión 1 · Original",
      "SIRE",
      "Base gravada: 300.00",
      "IGV: 54.00",
      "Total: 354.00",
    ]) {
      await expect(versiones.nth(0)).toContainText(texto);
    }
    for (const texto of [
      "Versión 2 · Corrección",
      "Dueño E2E",
      "Base gravada: 300.00 → 320.00",
      "IGV: 54.00 → 57.60",
      "Total: 354.00 → 377.60",
    ]) {
      await expect(versiones.nth(1)).toContainText(texto);
    }
    await d.getByRole("button", { name: "Cerrar", exact: true }).click();
    await expect(d).toHaveCount(0);
  });

  await test.step("20: volver al original", async () => {
    await volver(page, "F001-11");
    await expect(corregida(page, "F001-11")).toHaveCount(0);
    await montos(page, "F001-11", simple("300.00", "54.00", "354.00"));
    await expect(resumenDe(page, "01")).toHaveText(antes01);
    await elegir(page, "F001-11", "Historial");
    await expect(historial(page, "F001-11").getByRole("listitem")).toHaveCount(
      3,
    );
    await page.keyboard.press("Escape");
  });

  await test.step("21: F001-10 en 0.00, con el aviso de su nota", async () => {
    await elegir(page, "F001-10", "Poner en 0.00");
    const d = dialogoCero(page, "F001-10");
    await expect(d).toContainText(AVISO_CERO);
    await expect(d).toContainText(notas("F001-1"));
    await confirmar(d).click();
    await expect(estado(page, "Venta puesta en 0.00.")).toHaveCount(1);
    await montos(page, "F001-10", CERO);
    await expect(corregida(page, "F001-10")).toBeVisible();
    await expect(resumenDe(page, "01")).toHaveText(
      cifras("4", "960.00", "172.80", "150.00", "1282.80"),
    );
    await montos(page, "F001-1", simple("-50.00", "-9.00", "-59.00"));
  });

  await test.step("22: previo con 1 modificada y la columna «Versión» del Excel", async () => {
    await abrirPanel(page).click();
    await expect(resumenDelPrevio(page)).toContainText(/Modificadas\s*1(?!\d)/);
    await cerrarPanel(page);
    const excel = versionesDelExcel(
      await exportarExcel(page, testInfo, "guia.xlsx"),
    );
    expect(excel["F001-10"]).toBe("2");
    expect(excel["F001-11"]).toBe("3");
    const resto = Object.entries(excel).filter(
      ([k]) => k !== "F001-10" && k !== "F001-11",
    );
    expect(resto).toHaveLength(9);
    expect(new Set(resto.map(([, v]) => v))).toEqual(new Set(["1"]));
  });

  await test.step("23: descargar de nuevo no trae nada distinto y las filas guardadas no cambian (CA-9)", async () => {
    await botonDescargar(page).click();
    await expect(page.getByText("0 nuevos, 0 difieren")).toBeVisible({
      timeout: 30_000,
    });
    await montos(page, "F001-10", CERO);
    expect(await filasGuardadas(cliente)).toEqual(guardadas);
  });

  await test.step("24: avisos sin guardar", async () => {
    await elegir(page, "F001-1", "Corregir montos");
    const nc = dialogoCorregir(page, "F001-1");
    await escribir(nc, { "Base gravada": "50.00", IGV: "9.00" });
    await expect(nc.getByText(EN_POSITIVO)).toBeVisible();
    await nc.getByRole("button", { name: "Cancelar" }).click();
    await expect(nc).toHaveCount(0);
    await elegir(page, "F001-11", "Corregir montos");
    const f = dialogoCorregir(page, "F001-11");
    await escribir(f, { "Base gravada": "-300.00", IGV: "-54.00" });
    await expect(f.getByText(EN_NEGATIVO)).toBeVisible();
    await f.getByRole("button", { name: "Cancelar" }).click();
    await montos(page, "F001-11", simple("300.00", "54.00", "354.00"));
    await montos(page, "F001-1", simple("-50.00", "-9.00", "-59.00"));
  });

  // Spec 072 (corte 2, R-9 y guía 07, paso 25): antes la venta en dólares no se corregía; ahora se corrige en soles. La que no
  // tiene tipo de cambio sigue sin «Corregir montos».
  await test.step("25: en dólares se corrige en soles; sin tipo de cambio no", async () => {
    expect(await opciones(page, "F002-1")).toEqual([
      "Corregir montos",
      "Poner en 0.00",
      "Historial",
    ]);
    await elegir(page, "F002-1", "Corregir montos");
    const usd = dialogoCorregir(page, "F002-1");
    await expect(usd).toContainText(
      "Escribe los montos en soles (S/), como los declara el archivo. El comprobante está en dólares, tipo de cambio 3.300: la moneda y el tipo de cambio no cambian.",
    );
    await expect(campo(usd, "Base gravada")).toHaveValue("660.00");
    await expect(campo(usd, "IGV")).toHaveValue("118.80");
    await usd.getByRole("button", { name: "Cancelar" }).click();
    await expect(usd).toHaveCount(0);
    expect(await opciones(page, "F002-2")).not.toContain("Corregir montos");
  });

  await test.step("26: dejarlo como estaba", async () => {
    await volver(page, "F001-10");
    await montos(page, "F001-10", simple("200.00", "36.00", "236.00"));
    await expect(resumenDe(page, "01")).toHaveText(antes01);
    await expect(
      grilla(page).getByText("Corregida", { exact: true }),
    ).toHaveCount(0);
  });
});

test("CA-6 y CA-8: corregir F001-12 y poner F001-10 en 0.00 desde excluir: resumen, previo, prorrata, TXT, Excel e historial", async ({
  siembra,
  sesiones,
  api,
}, testInfo) => {
  const estudio = await siembra.estudio();
  const cliente = await siembra.cliente(estudio.tenantId, {
    ruc: RUCS.generico,
  });
  await sembrarVentas(cliente, PERIODO, ventasCA1);
  const { page, sesion } = await sesiones.paginaDe(estudio.dueno);
  const llamadas = api(sesion);
  await mesesEnCero(llamadas, cliente.id);
  await coeficiente(page, cliente.id, "85,00 %");

  await page.goto(rutaVentas(cliente.id, PERIODO));
  await expect(totalDelResumen(page)).toHaveText(
    cifras("4", "1700.00", "306.00", "300.00", "2306.00"),
  );
  await abrirPanel(page).click();
  await expect(resumenDelPrevio(page)).toContainText(/Modificadas\s*0(?!\d)/);
  await cerrarPanel(page);

  await test.step("CA-6: F001-12 a 550.00 + 99.00", async () => {
    await elegir(page, "F001-12", "Corregir montos");
    const d = dialogoCorregir(page, "F001-12");
    await expect(totalActual(d)).toHaveText("590.00");
    await expect(guardar(d)).toBeDisabled(); // sin cambios
    await escribir(d, { "Base gravada": "550.00", IGV: "99.00" });
    await expect(totalNuevo(d)).toHaveText("649.00");
    await guardar(d).click();
    await expect(estado(page, "Venta corregida.")).toHaveCount(1);
    await montos(page, "F001-12", simple("550.00", "99.00", "649.00"));
    await expect(totalDelResumen(page)).toHaveText(
      cifras("4", "1750.00", "315.00", "300.00", "2365.00"),
    );
    await abrirPanel(page).click();
    await expect(resumenDelPrevio(page)).toContainText(/Modificadas\s*1(?!\d)/);
    await expect(resumenDelPrevio(page)).toContainText(/Total\s*9\.00/);
    await coeficiente(page, cliente.id, "85,37 %");
    await page.goto(rutaVentas(cliente.id, PERIODO));
  });

  await test.step("CA-8: F001-10 en 0.00 desde el diálogo de excluir", async () => {
    await botonExcluir(page, "F001-10").click();
    const excluir = dialogoExcluir(page, "F001-10");
    await excluir.getByRole("button", { name: "Poner en 0.00" }).click();
    await expect(excluir).toHaveCount(0);
    const d = dialogoCero(page, "F001-10");
    const tabla = d.getByRole("table", { name: "Antes y después" });
    await expect(
      tabla.getByRole("row").filter({ hasText: "Total" }).getByRole("cell"),
    ).toHaveText(["1,180.00", "0.00"]);
    await confirmar(d).click();
    await expect(estado(page, "Venta puesta en 0.00.")).toHaveCount(1);
    await montos(page, "F001-10", CERO);
    await expect(fila(page, "F001-10")).not.toContainText("Excluida");
    await expect(botonExcluir(page, "F001-10")).toBeVisible();
    await expect(totalDelResumen(page)).toHaveText(
      cifras("4", "750.00", "135.00", "300.00", "1185.00"),
    );
    await expect(serieDe(page, "01", "F001")).toContainText(
      "Numeración completa",
    );
  });

  await test.step("generar: la línea de F001-10 sigue, en 0.00, y la de F001-12 lleva lo corregido", async () => {
    await abrirPanel(page).click();
    await expect(resumenDelPrevio(page)).toContainText(/Modificadas\s*2(?!\d)/);
    await expect(resumenDelPrevio(page)).toContainText(/Total\s*-171\.00/);
    await botonGenerar(page).click();
    await expect(estado(page, "Archivo generado.")).toHaveCount(1, {
      timeout: 30_000,
    });
    const lineas = await lineasDeLaVersion(page, testInfo, 1);
    expect(lineas).toHaveLength(4);
    const cero = importes(lineaDe(lineas, "F001", 10));
    expect(cero.length).toBeGreaterThan(0);
    expect(new Set(cero)).toEqual(new Set(["0.00"]));
    const doce = importes(lineaDe(lineas, "F001", 12));
    expect(doce).toEqual(expect.arrayContaining(["550.00", "99.00", "649.00"]));
    for (const viejo of ["500.00", "90.00", "590.00"]) {
      expect(doce).not.toContain(viejo);
    }
    await cerrarPanel(page);
  });

  await test.step("Excel con «Versión»; con el periodo generado solo queda «Historial»", async () => {
    const excel = await exportarExcel(page, testInfo, "ca6.xlsx");
    expect(versionesDelExcel(excel)).toEqual({
      "F001-10": "2",
      "F001-11": "1",
      "F001-12": "2",
      "B001-20": "1",
    });
    expect(excel.find((f) => f["Número"] === "12")).toMatchObject({
      "Base gravada": "550.00",
      IGV: "99.00",
      Total: "649.00",
    });
    await botonMas(page, "F001-10").click();
    for (const nombre of [
      "Corregir montos",
      "Poner en 0.00",
      "Volver al original",
    ]) {
      await expect(opcion(page, nombre)).toBeDisabled();
    }
    await expect(opcion(page, "Historial")).toBeEnabled();
    await page.keyboard.press("Escape");
    const v = await venta(llamadas, cliente, "F001-10");
    const r = await llamadas.pedir("POST", `${base(cliente)}/${v.id}/original`, {
      versionBase: v.version,
    });
    expect(r.status).toBe(409);
    expect(r.cuerpo).toMatchObject({ codigo: "periodo_generado" });
  });

  await test.step("CA-8: reabrir y volver al original: 1,180.00 y tres versiones", async () => {
    await reabrir(page);
    await volver(page, "F001-10");
    await montos(page, "F001-10", simple("1000.00", "180.00", "1180.00"));
    await elegir(page, "F001-10", "Historial");
    const versiones = historial(page, "F001-10").getByRole("listitem");
    await expect(versiones).toHaveCount(3);
    await expect(versiones.nth(0)).toContainText("Versión 1 · Original");
    await expect(versiones.nth(1)).toContainText("Versión 2 · Puesta en 0.00");
    await expect(versiones.nth(1)).toContainText("Total: 1,180.00 → 0.00");
    await expect(versiones.nth(2)).toContainText("Versión 3 · Vuelta al original");
    await expect(versiones.nth(2)).toContainText("Total: 0.00 → 1,180.00");
    await page.keyboard.press("Escape");
    await expect(totalDelResumen(page)).toHaveText(
      cifras("4", "1750.00", "315.00", "300.00", "2365.00"),
    );
  });
});

test("CA-7 y CA-12: tolerancia del IGV en las dos fechas, «IGV no cuadra» bloquea y la boleta de 708.00 pide el cliente", async ({
  siembra,
  sesiones,
}) => {
  const estudio = await siembra.estudio();
  const cliente = await siembra.cliente(estudio.tenantId, {
    ruc: RUCS.generico,
  });
  await sembrarVentas(cliente, PERIODO, [
    { ...factura(30, "500.00", "90.00", "590.00"), fecha: "2026-10-15" },
    {
      ...boleta("B001", 30),
      baseGravada: "500.00",
      igv: "90.00",
      total: "590.00",
    },
  ]);
  await sembrarVentas(cliente, "202701", [
    { ...factura(31, "500.00", "90.00", "590.00"), fecha: "2027-01-05" },
  ]);
  const { page } = await sesiones.paginaDe(estudio.dueno);
  const noEs = (igv: string): RegExp =>
    new RegExp(`${igv.replace(".", "\\.")} no es .* de 550\\.00`);

  await test.step("CA-7 en 2027-01-05: 57.75 no cuadra", async () => {
    await page.goto(rutaVentas(cliente.id, "202701"));
    await elegir(page, "F001-31", "Corregir montos");
    const d = dialogoCorregir(page, "F001-31");
    await escribir(d, { "Base gravada": "550.00", IGV: "57.75" });
    await expect(totalNuevo(d)).toHaveText("607.75");
    await expect(d.getByText(noEs("57.75"))).toBeVisible();
    await campo(d, "IGV").fill("99.00");
    await expect(totalNuevo(d)).toHaveText("649.00");
    await expect(d.getByText(/no es .* de 550\.00/)).toHaveCount(0);
    await d.getByRole("button", { name: "Cancelar" }).click();
  });

  await test.step("CA-7 en 2026-10-15: 99.01 y 57.75 cuadran; 99.02 no, y bloquea generar", async () => {
    await page.goto(rutaVentas(cliente.id, PERIODO));
    await abrirPanel(page).click();
    const panel = panelGenerar(page);
    await expect(botonGenerar(page)).toBeEnabled();
    await cerrarPanel(page);
    await elegir(page, "F001-30", "Corregir montos");
    const d = dialogoCorregir(page, "F001-30");
    for (const igv of ["99.01", "57.75"]) {
      await escribir(d, { "Base gravada": "550.00", IGV: igv });
      await expect(totalNuevo(d)).toContainText(
        igv === "99.01" ? "649.01" : "607.75",
      );
      await expect(d.getByText(/no es .* de 550\.00/)).toHaveCount(0);
    }
    await campo(d, "IGV").fill("99.02");
    await expect(totalNuevo(d)).toHaveText("649.02");
    await expect(d.getByText(noEs("99.02"))).toBeVisible();
    await guardar(d).click();
    await expect(estado(page, "Venta corregida.")).toHaveCount(1);
    await expect(
      fila(page, "F001-30").getByText("IGV no cuadra", { exact: true }),
    ).toBeVisible();
    await abrirPanel(page).click();
    await expect(
      panel.getByRole("region", { name: "Errores", exact: true }),
    ).toContainText("F001-30");
    await expect(botonGenerar(page)).toBeDisabled();
    await cerrarPanel(page);
    await volver(page, "F001-30");
    await expect(
      fila(page, "F001-30").getByText("IGV no cuadra", { exact: true }),
    ).toHaveCount(0);
  });

  await test.step("CA-12: boleta sin cliente de 590.00 a 708.00", async () => {
    await elegir(page, "B001-30", "Corregir montos");
    const d = dialogoCorregir(page, "B001-30");
    await escribir(d, { "Base gravada": "600.00", IGV: "108.00" });
    await expect(totalNuevo(d)).toHaveText("708.00");
    await expect(d.getByRole("status").getByRole("listitem")).toHaveText([
      "El campo docContraparte es obligatorio",
      "El campo tipoDocContraparte es obligatorio",
      /nombreContraparte es obligatorio .*boletas de 700\.00 o más/,
    ]);
    await guardar(d).click();
    await expect(estado(page, "Venta corregida.")).toHaveCount(1);
    await abrirPanel(page).click();
    const errores = panelGenerar(page).getByRole("region", {
      name: "Errores",
      exact: true,
    });
    await expect(errores).toContainText("B001-30");
    await expect(errores).toContainText("nombreContraparte es obligatorio");
    await expect(botonGenerar(page)).toBeDisabled();
  });
});

// Spec 072 (corte 2): el paso de dólares esperaba 409 `venta_en_dolares`, que ya no existe (R-9). Ahora la venta del SIRE en
// dólares con tipo de cambio se corrige en soles (CA-13, CA-14) y el rechazo que no escribe es el de la que no tiene tipo de cambio.
test("CA-10, excluida, dólares (redondeo) y rol Lectura: un rechazo no escribe nada", async ({
  siembra,
  sesiones,
  api,
  vigilancia,
}) => {
  vigilancia.permitirError(/409/);
  const estudio = await siembra.estudio();
  const cliente = await siembra.cliente(estudio.tenantId, {
    ruc: RUCS.generico,
  });
  const contador = await siembra.miembro(estudio.tenantId, "contador");
  const lectura = await siembra.miembro(estudio.tenantId, "lectura");
  await siembra.asignar(cliente, contador);
  await siembra.asignar(cliente, lectura);
  await sembrarVentas(cliente, PERIODO, [
    ...ventasCA1,
    {
      ...factura(62, "0.56", "0.11", "0.67"),
      moneda: "USD",
      tipoCambio: "3.752",
    },
    { ...factura(63, "100.00", "18.00", "118.00"), moneda: "USD" },
  ]);
  const { page, sesion } = await sesiones.paginaDe(estudio.dueno);
  const dueno = api(sesion);
  const otra = api(await sesiones.entrar(contador));
  await page.goto(rutaVentas(cliente.id, PERIODO));

  await test.step("dos personas: la segunda no pisa; el diálogo relee y deja repetir", async () => {
    await elegir(page, "F001-10", "Corregir montos");
    const d = dialogoCorregir(page, "F001-10");
    await escribir(d, { "Base gravada": "1100.00", IGV: "198.00" });
    await expect(totalNuevo(d)).toHaveText("1,298.00");
    const v = await venta(otra, cliente, "F001-10");
    await otra.exigir("POST", `${base(cliente)}/${v.id}/corregir`, {
      versionBase: v.version,
      montos: componentes("900.00", "162.00"),
    });
    await guardar(d).click();
    await expect(d.getByText(OBSOLETA)).toBeVisible();
    await expect(totalActual(d)).toHaveText("1,062.00");
    await expect(campo(d, "Base gravada")).toHaveValue("1100.00");
    await expect(guardar(d)).toBeEnabled();
    await guardar(d).click();
    await expect(estado(page, "Venta corregida.")).toHaveCount(1);
    await montos(page, "F001-10", simple("1100.00", "198.00", "1298.00"));
  });

  await test.step("CA-10: dos a la vez desde la misma versión: una entra y la otra 409", async () => {
    const v = await venta(dueno, cliente, "F001-12");
    const ruta = `${base(cliente)}/${v.id}/corregir`;
    const [a, b] = await Promise.all([
      dueno.pedir("POST", ruta, {
        versionBase: v.version,
        montos: componentes("510.00", "91.80"),
      }),
      otra.pedir("POST", ruta, {
        versionBase: v.version,
        montos: componentes("520.00", "93.60"),
      }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect((a.status === 409 ? a : b).cuerpo).toMatchObject({
      codigo: "version_obsoleta",
    });
    expect((await venta(dueno, cliente, "F001-12")).version).toBe(2);
  });

  await test.step("excluida: solo «Historial» y 409 venta_excluida", async () => {
    const v = await venta(dueno, cliente, "F001-11");
    await dueno.exigir("POST", `${base(cliente)}/${v.id}/excluir`, {
      motivo: "Emitida por error",
    });
    await page.reload();
    await expect(fila(page, "F001-11")).toContainText("Excluida");
    expect(await opciones(page, "F001-11")).toEqual(["Historial"]);
    for (const [ruta, cuerpo] of [
      ["corregir", { versionBase: 1, montos: componentes("1.00", "0.18") }],
      ["corregir/vista", { montos: componentes("1.00", "0.18") }],
      ["cero", { versionBase: 1 }],
    ] as const) {
      const r = await dueno.pedir(
        "POST",
        `${base(cliente)}/${v.id}/${ruta}`,
        cuerpo,
      );
      expect(r.status, ruta).toBe(409);
      expect(r.cuerpo).toMatchObject({ codigo: "venta_excluida" });
    }
  });

  await test.step("redondeo USD: se corrige en soles sin reconvertir; 0.00 y volver dejan 0.56 + 0.11 = 0.67", async () => {
    const original = simple("0.56", "0.11", "0.67");
    await montos(page, "F001-62", original);
    expect(await opciones(page, "F001-62")).toEqual([
      "Corregir montos",
      "Poner en 0.00",
      "Historial",
    ]);
    // 0.57 × 18 % = 0.1026: con IGV 0.10 cuadra; las cifras escritas son las que quedan (no se multiplican por 3.752).
    await elegir(page, "F001-62", "Corregir montos");
    const d = dialogoCorregir(page, "F001-62");
    await escribir(d, { "Base gravada": "0.57", IGV: "0.10" });
    await expect(totalNuevo(d)).toHaveText("0.67");
    await guardar(d).click();
    await expect(d).toHaveCount(0);
    await montos(page, "F001-62", simple("0.57", "0.10", "0.67"));
    await expect(corregida(page, "F001-62")).toHaveCount(1);
    await ponerEnCero(page, "F001-62");
    await montos(page, "F001-62", CERO);
    await volver(page, "F001-62");
    await montos(page, "F001-62", original);
    await expect(corregida(page, "F001-62")).toHaveCount(0);
  });

  await test.step("USD sin tipo de cambio: 409 `venta_sin_tipo_cambio` y nada escrito", async () => {
    expect(await opciones(page, "F001-63")).not.toContain("Corregir montos");
    const v = await venta(dueno, cliente, "F001-63");
    for (const [ruta, cuerpo] of [
      ["corregir", { versionBase: v.version, montos: componentes("90.00", "16.20") }],
      ["corregir/vista", { montos: componentes("90.00", "16.20") }],
    ] as const) {
      const r = await dueno.pedir("POST", `${base(cliente)}/${v.id}/${ruta}`, cuerpo);
      expect(r.status, ruta).toBe(409);
      expect(r.cuerpo).toMatchObject({ codigo: "venta_sin_tipo_cambio" });
    }
    expect((await venta(dueno, cliente, "F001-63")).version).toBe(v.version);
  });

  await test.step("rol Lectura: ve el historial y no escribe (403)", async () => {
    const solo = await sesiones.paginaDe(lectura);
    await solo.page.goto(rutaVentas(cliente.id, PERIODO));
    expect(await opciones(solo.page, "F001-10")).toEqual(["Historial"]);
    await elegir(solo.page, "F001-10", "Historial");
    await expect(
      historial(solo.page, "F001-10").getByRole("listitem"),
    ).toHaveCount(3);
    const llamadas = api(solo.sesion);
    const v = await venta(llamadas, cliente, "F001-10");
    const r = await llamadas.pedir("POST", `${base(cliente)}/${v.id}/cero`, {
      versionBase: v.version,
    });
    expect(r.status).toBe(403);
    expect((await venta(dueno, cliente, "F001-10")).version).toBe(v.version);
  });
});

test("avisos: notas vigentes al poner en 0.00 (del SIRE y a mano) y factura o boleta en negativo", async ({
  siembra,
  sesiones,
  api,
}) => {
  const estudio = await siembra.estudio();
  const cliente = await siembra.cliente(estudio.tenantId, {
    ruc: RUCS.generico,
  });
  await sembrarVentas(cliente, PERIODO, [...ventasCA1, notaFC01]);
  const { page, sesion } = await sesiones.paginaDe(estudio.dueno);
  const llamadas = api(sesion);
  await agregarAMano(llamadas, cliente, {
    tipo: "01",
    serie: "F001",
    numero: "50",
    base: "100.00",
    igv: "18.00",
    total: "118.00",
  });
  for (const [numero, modifica] of [
    ["1", "50"],
    ["2", "12"],
  ] as const) {
    await agregarAMano(llamadas, cliente, {
      tipo: "07",
      serie: "FC02",
      numero,
      base: "-50.00",
      igv: "-9.00",
      total: "-59.00",
      modifica: { serie: "F001", numero: modifica },
    });
  }
  await page.goto(rutaVentas(cliente.id, PERIODO));

  const avisoDe = async (
    comprobante: string,
    lista: string | null,
  ): Promise<void> => {
    await elegir(page, comprobante, "Poner en 0.00");
    const d = dialogoCero(page, comprobante);
    await expect(confirmar(d)).toBeEnabled();
    if (lista === null) await expect(d).not.toContainText("notas vigentes");
    else await expect(d).toContainText(notas(lista));
    await d.getByRole("button", { name: "Cancelar" }).click();
    await expect(d).toHaveCount(0);
  };

  await test.step("venta del SIRE con nota del SIRE, venta del SIRE y a mano con nota a mano", async () => {
    await avisoDe("F001-11", "FC01-1");
    await avisoDe("F001-12", "FC02-2");
    await avisoDe("F001-50", "FC02-1");
    await avisoDe("F001-10", null);
  });

  await test.step("una nota en 0.00 ya no avisa; el aviso no bloquea", async () => {
    await ponerEnCero(page, "FC02-1");
    await avisoDe("F001-50", null);
    await elegir(page, "F001-11", "Poner en 0.00");
    await confirmar(dialogoCero(page, "F001-11")).click();
    await expect(estado(page, "Venta puesta en 0.00.")).toHaveCount(1);
    await montos(page, "F001-11", CERO);
    await montos(page, "FC01-1", simple("-200.00", "-36.00", "-236.00"));
  });

  await test.step("factura, boleta y nota en positivo: avisan y dejan guardar", async () => {
    await elegir(page, "B001-20", "Corregir montos");
    const b = dialogoCorregir(page, "B001-20");
    await escribir(b, { Exonerada: "-300.00" });
    await expect(b.getByText(EN_NEGATIVO)).toBeVisible();
    await b.getByRole("button", { name: "Cancelar" }).click();

    await elegir(page, "FC01-1", "Corregir montos");
    const nc = dialogoCorregir(page, "FC01-1");
    await escribir(nc, { "Base gravada": "-100.00", IGV: "-18.00" });
    await expect(totalNuevo(nc)).toHaveText("-118.00");
    await expect(nc.getByText(EN_NEGATIVO)).toHaveCount(0);
    await expect(nc.getByText(EN_POSITIVO)).toHaveCount(0);
    await escribir(nc, { "Base gravada": "100.00", IGV: "18.00" });
    await expect(nc.getByText(EN_POSITIVO)).toBeVisible();
    await nc.getByRole("button", { name: "Cancelar" }).click();

    await elegir(page, "F001-10", "Corregir montos");
    const f = dialogoCorregir(page, "F001-10");
    await escribir(f, { "Base gravada": "-1000.00", IGV: "-180.00" });
    await expect(totalNuevo(f)).toHaveText("-1,180.00");
    await expect(f.getByText(EN_NEGATIVO)).toBeVisible();
    await guardar(f).click();
    await expect(estado(page, "Venta corregida.")).toHaveCount(1);
    await montos(page, "F001-10", simple("-1000.00", "-180.00", "-1180.00"));
  });
});

test("«Aceptar propuesta» no se ofrece con una venta corregida y vuelve con el original; CA-11: enviado, reabrir y archivo nuevo", async ({
  siembra,
  sesiones,
  api,
}) => {
  const estudio = await siembra.estudio();
  await siembra.escrituraSire(estudio.tenantId, true);
  const cliente = await siembra.cliente(estudio.tenantId, {
    ruc: RUCS.contribuyente,
  });
  await sembrarVentas(cliente, PERIODO, ventasCA1);
  const { page, sesion } = await sesiones.paginaDe(estudio.dueno);
  const llamadas = api(sesion);
  await llamadas.cargarCredenciales(cliente.id);
  await llamadas.generarArchivo(cliente.id, PERIODO, "ventas");
  await page.goto(rutaVentas(cliente.id, PERIODO));
  await abrirPanel(page).click();
  const panel = panelGenerar(page);
  const aceptar = seccionEnvio(panel).getByRole("button", {
    name: "Aceptar propuesta en SUNAT",
    exact: true,
  });
  const enviar = seccionEnvio(panel).getByRole("button", {
    name: "Enviar a SUNAT",
    exact: true,
  });
  await expect(aceptar).toBeVisible();

  await test.step("con F001-12 corregida y generada no se ofrece", async () => {
    await cerrarPanel(page);
    await reabrir(page);
    await corregir(page, "F001-12", { "Base gravada": "550.00", IGV: "99.00" });
    await llamadas.generarArchivo(cliente.id, PERIODO, "ventas");
    await page.reload();
    await abrirPanel(page).click();
    await expect(enviar).toBeVisible();
    await expect(resumenDelPrevio(page)).toContainText(/Modificadas\s*1(?!\d)/);
    await expect(aceptar).toHaveCount(0);
  });

  await test.step("al volver al original y generar, vuelve", async () => {
    await cerrarPanel(page);
    await reabrir(page);
    await volver(page, "F001-12");
    await llamadas.generarArchivo(cliente.id, PERIODO, "ventas");
    await page.reload();
    await abrirPanel(page).click();
    await expect(resumenDelPrevio(page)).toContainText(/Modificadas\s*0(?!\d)/);
    await expect(aceptar).toBeVisible();
  });

  const versiones = await llamadas.versionesArchivo(
    cliente.id,
    PERIODO,
    "ventas",
  );
  expect(versiones.map((v) => v.version).sort()).toEqual([1, 2, 3]);
  const enviada = versiones.find((v) => v.version === 3)!;
  const zipAntes = await llamadas.descargarZip(
    cliente.id,
    PERIODO,
    enviada.id,
    "ventas",
  );
  expect(sha256(zipAntes)).toBe(enviada.sha256Zip);

  await test.step("CA-11: enviado", async () => {
    await aceptar.click();
    const modal = page.getByRole("dialog", {
      name: "Confirmar aceptación de la propuesta",
    });
    await modal
      .getByLabel("Escribe el periodo para confirmar (AAAAMM)")
      .fill(PERIODO);
    await modal
      .getByRole("button", { name: "Confirmar aceptación", exact: true })
      .click();
    await expect(estadoEnvio(panel)).toHaveAttribute(
      "data-estado",
      "sin_errores",
      { timeout: 60_000 },
    );
    await cerrarPanel(page);
    await expect(
      page.getByText(
        "El periodo ya se envió a SUNAT: reábrelo para modificar las ventas.",
      ),
    ).toBeVisible();
    await botonMas(page, "F001-12").click();
    await expect(opcion(page, "Corregir montos")).toBeDisabled();
    await expect(opcion(page, "Historial")).toBeEnabled();
    await page.keyboard.press("Escape");
    const v = await venta(llamadas, cliente, "F001-12");
    const r = await llamadas.pedir("POST", `${base(cliente)}/${v.id}/cero`, {
      versionBase: v.version,
    });
    expect(r.status).toBe(409);
  });

  await test.step("CA-11: reabrir, corregir y generar otra versión; la enviada no cambia", async () => {
    await reabrir(page);
    await corregir(page, "F001-12", { "Base gravada": "550.00", IGV: "99.00" });
    const nueva = await llamadas.generarArchivo(cliente.id, PERIODO, "ventas");
    expect(nueva.version).toBe(4);
    const despues = await llamadas.versionesArchivo(
      cliente.id,
      PERIODO,
      "ventas",
    );
    expect(despues.find((v) => v.version === 3)!.sha256Zip).toBe(
      enviada.sha256Zip,
    );
    const zipDespues = await llamadas.descargarZip(
      cliente.id,
      PERIODO,
      enviada.id,
      "ventas",
    );
    expect(sha256(zipDespues)).toBe(sha256(zipAntes));
    const linea = (zip: Buffer): string =>
      lineaDe(
        primeraEntradaZip(zip).bytes.toString("utf8").split(/\r?\n/),
        "F001",
        12,
      );
    expect(importes(linea(zipDespues))).toContain("590.00");
    const zipNuevo = await llamadas.descargarZip(
      cliente.id,
      PERIODO,
      nueva.id,
      "ventas",
    );
    expect(importes(linea(zipNuevo))).toContain("649.00");
  });
});

test("boleta 291 anulada: en 0.00 la serie sigue completa, va en el archivo y SOL no la da por faltante", async ({
  siembra,
  sesiones,
  api,
}, testInfo) => {
  const estudio = await siembra.estudio();
  const cliente = await siembra.cliente(estudio.tenantId, {
    ruc: RUCS.contribuyente,
  });
  await sembrarVentas(cliente, PERIODO, [
    boleta("B001", 290),
    boleta("B001", 291),
    boleta("B001", 292),
  ]);
  const { page, sesion } = await sesiones.paginaDe(estudio.dueno);
  await api(sesion).cargarCredenciales(cliente.id);
  await page.goto(rutaVentas(cliente.id, PERIODO));
  await ponerEnCero(page, "B001-291");
  await montos(page, "B001-291", CERO);
  await expect(totalDelResumen(page)).toHaveText(
    cifras("3", "200.00", "36.00", "0.00", "236.00"),
  );
  const serie = serieDe(page, "03", "B001");
  await expect(serie.getByText("Numeración completa")).toBeVisible();
  await expect(serie.getByText(/Falta|excluida/)).toHaveCount(0);

  const tarjeta = tarjetaSol(page);
  await tarjeta.getByRole("button", { name: "Cruzar con SOL" }).click();
  const faltan = tarjeta.getByRole("list", {
    name: "Emitidos en SOL que faltan en la propuesta",
  });
  await expect(faltan).toBeVisible({ timeout: 30_000 });
  await expect(
    faltan.getByRole("listitem").filter({ hasText: "291" }),
  ).toHaveCount(0);
  await expect(tarjeta.getByText("Emitidas y excluidas por ti")).toHaveCount(0);

  await abrirPanel(page).click();
  await botonGenerar(page).click();
  await expect(estado(page, "Archivo generado.")).toHaveCount(1, {
    timeout: 30_000,
  });
  const lineas = await lineasDeLaVersion(page, testInfo, 1);
  expect(lineas).toHaveLength(3);
  const cero = importes(lineaDe(lineas, "B001", 291));
  expect(new Set(cero)).toEqual(new Set(["0.00"]));
});

test("390 y 1366 px, solo con teclado: menú, corregir, 0.00, historial y volver, sin desplazar la página", async ({
  siembra,
  sesiones,
}) => {
  const estudio = await siembra.estudio();
  const cliente = await siembra.cliente(estudio.tenantId, {
    ruc: RUCS.generico,
  });
  await sembrarVentas(cliente, PERIODO, ventasCA1);
  const { page } = await sesiones.paginaDe(estudio.dueno);

  const sinDesplazamiento = async (): Promise<void> => {
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);
  };
  const cabe = async (dialogo: Locator, ancho: number, alto: number) => {
    const caja = await dialogo.boundingBox();
    expect(caja).not.toBeNull();
    expect(caja!.x).toBeGreaterThanOrEqual(0);
    expect(caja!.y).toBeGreaterThanOrEqual(0);
    expect(caja!.x + caja!.width).toBeLessThanOrEqual(ancho + 0.5);
    expect(caja!.y + caja!.height).toBeLessThanOrEqual(alto + 0.5);
  };
  const conTeclado = async (comprobante: string, accion: string) => {
    await botonMas(page, comprobante).focus();
    await page.keyboard.press("Enter");
    const item = opcion(page, accion);
    await expect(item).toBeVisible();
    // Radix mueve el foco del menú en diferido: antes de decidir otra flecha, se espera a que haya cambiado.
    const enfocada = page.locator('[role="menuitem"]:focus');
    await expect(enfocada).toHaveCount(1);
    for (let i = 0; i < 6; i += 1) {
      if (await item.evaluate((e) => e === document.activeElement)) break;
      const anterior = await enfocada.elementHandle();
      await page.keyboard.press("ArrowDown");
      await page.waitForFunction((e) => document.activeElement !== e, anterior);
    }
    await expect(item).toBeFocused();
    await page.keyboard.press("Enter");
  };
  const tabHasta = async (destino: Locator) => {
    for (let i = 0; i < 20; i += 1) {
      if (await destino.evaluate((e) => e === document.activeElement)) break;
      await page.keyboard.press("Tab");
    }
    await expect(destino).toBeFocused();
  };

  for (const vista of [ESCRITORIO, MOVIL]) {
    await test.step(`${vista.width} px`, async () => {
      await page.setViewportSize(vista);
      await page.goto(rutaVentas(cliente.id, PERIODO));
      await expect(fila(page, "F001-12")).toBeVisible();
      await sinDesplazamiento();
      expect((await fila(page, "F001-12").boundingBox())!.height).toBeCloseTo(
        36,
        0,
      );

      await conTeclado("F001-12", "Corregir montos");
      const d = dialogoCorregir(page, "F001-12");
      await expect(campo(d, "Base gravada")).toBeFocused();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.type("550.00");
      await page.keyboard.press("Tab");
      await expect(campo(d, "IGV")).toBeFocused();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.type("99.00");
      await expect(totalNuevo(d)).toHaveText("649.00");
      await cabe(d, vista.width, vista.height);
      await sinDesplazamiento();
      // El foco no sale del diálogo.
      for (let i = 0; i < 12; i += 1) {
        await page.keyboard.press("Tab");
        expect(
          await d.evaluate((e) => e.contains(document.activeElement)),
        ).toBe(true);
      }
      await campo(d, "IGV").focus();
      await page.keyboard.press("Enter");
      await expect(d).toHaveCount(0);
      await expect(estado(page, "Venta corregida.")).toHaveCount(1);
      await expect(botonMas(page, "F001-12")).toBeFocused();

      await conTeclado("F001-12", "Historial");
      const h = historial(page, "F001-12");
      await expect(h.getByText("Total: 590.00 → 649.00").last()).toBeVisible();
      await cabe(h, vista.width, vista.height);
      await page.keyboard.press("Escape");
      await expect(h).toHaveCount(0);
      await expect(botonMas(page, "F001-12")).toBeFocused();

      await conTeclado("F001-12", "Poner en 0.00");
      const c = dialogoCero(page, "F001-12");
      await expect(c.getByRole("button", { name: "Cancelar" })).toBeFocused();
      await expect(c.getByRole("table", { name: "Antes y después" })).toBeVisible();
      await cabe(c, vista.width, vista.height);
      await sinDesplazamiento();
      await page.keyboard.press("Shift+Tab");
      await expect(confirmar(c)).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(c).toHaveCount(0);
      await expect(estado(page, "Venta puesta en 0.00.")).toHaveCount(1);
      await expect(botonMas(page, "F001-12")).toBeFocused();

      await conTeclado("F001-12", "Volver al original");
      const o = dialogoVolver(page, "F001-12");
      await expect(o.getByRole("table", { name: "Antes y después" })).toBeVisible();
      await cabe(o, vista.width, vista.height);
      await tabHasta(confirmar(o));
      await page.keyboard.press("Enter");
      await expect(o).toHaveCount(0);
      await montos(page, "F001-12", simple("500.00", "90.00", "590.00"));
      await expect(botonMas(page, "F001-12")).toBeFocused();
      await sinDesplazamiento();
    });
  }
});
