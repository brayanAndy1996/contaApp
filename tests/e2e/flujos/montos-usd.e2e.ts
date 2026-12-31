// E-18 · Montos en soles para comprobantes en dólares (spec 072, T14; CA-1, CA-2, CA-5, CA-6, CA-7, CA-9), con el backend y el
// worker reales. Los datos «antiguos» se siembran con la marca de moneda vacía, como quedan tras migrar. Cifras a mano:
// US$ 100.03 + 18.01 con TC 3.750 = 375.1125 y 67.5375, al céntimo 375.11 y 67.54; total = suma = 442.65.
// US$ 100.00 + 18.00 = 375.00 + 67.50 = 442.50. El SIRE de fixture trae F001-4062 (USD, TC 3.300) ya en soles: 0.50 / 0.10 / 0.60.
// Con `E2E_CAPTURAS=<carpeta>` guarda además capturas a 1366 y 390 px.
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
import { RAIZ } from "../soporte/pila/entorno.js";
import {
  abrirPanelArchivo,
  botonGenerar,
  corregirMixtaPorApi,
  desplazarGrilla,
  erroresDe,
  versiones,
} from "../soporte/selectores/archivo.js";
import {
  desplazarA,
  irACelda,
  irAlInicio,
  abrirMenuAcciones,
  apiCompras,
  casilleroDelResumen,
  celda,
  compraPorComprobante,
  fila,
  filasDeCompras,
  rutaCompras,
  totalDelResumen,
} from "../soporte/selectores/compras.js";
import { enviarConfirmando, modalEnvio, seccionEnvio } from "../soporte/selectores/envios.js";
import {
  COLUMNAS,
  abrirLupaConEnter,
  comprobarComparacion,
  esperarXmlDescargados,
  filaComparacion,
} from "../soporte/selectores/lupa.js";
import { dialogoAprender } from "../soporte/selectores/gastos.js";
import {
  filaDeVenta,
  regionResumen,
  rutaVentas,
  totalDelResumen as totalDelResumenDeVentas,
} from "../soporte/selectores/ventas.js";
import { envejecerArchivo, guardarSugerenciaAnterior, sembrarComprasAntiguas, type CompraAntigua } from "../soporte/siembra-usd.js";
import type { Siembra } from "../soporte/siembra.js";
import { lineasDe, primeraEntradaZip } from "../soporte/zip.js";

test.setTimeout(150_000);

const ESCRITORIO = { width: 1366, height: 768 };
const MOVIL = { width: 390, height: 844 };

const AGREGADA: CompraAntigua = {
  origen: "agregada",
  serie: "F009",
  numero: 1,
  tipoCambio: "3.750",
  versiones: [["100.00", "18.00", "118.00"]],
};
/** Del SIRE, en soles, que se editó antes de la 072 y cambió de total e IGV: «por revisar». */
const POR_REVISAR: CompraAntigua = {
  origen: "sire",
  serie: "F008",
  numero: 2,
  tipoCambio: "3.750",
  versiones: [
    ["375.00", "67.50", "442.50"],
    ["400.00", "72.00", "472.00"],
  ],
};

async function capturar(page: Page, nombre: string): Promise<void> {
  const carpeta = process.env.E2E_CAPTURAS;
  if (carpeta) await page.screenshot({ path: `${carpeta}/${nombre}.png` });
}

interface Preparado {
  estudio: Estudio;
  cliente: Cliente;
  llamadas: Api;
}

/** Cliente de fixtures; con `descargado`, además el 202610 del SIRE, sus XML y la mixta ya corregida (previo apto). */
async function preparar(
  siembra: Siembra,
  sesiones: Sesiones,
  api: (s: Sesion) => Api,
  opciones: { descargado?: boolean } = {},
): Promise<Preparado> {
  const estudio = await siembra.estudio();
  const cliente = await siembra.cliente(estudio.tenantId);
  const llamadas = api(await sesiones.entrar(estudio.dueno));
  await llamadas.cargarCredenciales(cliente.id);
  if (opciones.descargado) {
    await llamadas.descargar(cliente.id, PERIODO);
    await esperarXmlDescargados(llamadas, cliente.id);
    await corregirMixtaPorApi(llamadas, cliente.id, PERIODO);
  }
  return { estudio, cliente, llamadas };
}

async function abrirCompras(
  sesiones: Sesiones,
  { estudio, cliente }: Preparado,
  ventana: { width: number; height: number } = ESCRITORIO,
): Promise<Page> {
  const { page } = await sesiones.paginaDe(estudio.dueno);
  await page.setViewportSize(ventana);
  await page.goto(rutaCompras(cliente.id, PERIODO));
  await expect(page.getByRole("grid", { name: "Compras del periodo" })).toBeVisible();
  return page;
}

interface Montos {
  biDg: string;
  igvDg: string;
  total: string;
}
interface Detalle {
  vigente: { montos: Montos; moneda: string; tipoCambio: string | null; estadoMontos: string };
  versiones: { n: number; accion: string; montos: Montos }[];
}

async function detalleDe({ llamadas, cliente }: Preparado, comprobante: string): Promise<Detalle> {
  const { id } = await compraPorComprobante(llamadas, cliente.id, PERIODO, comprobante);
  return llamadas.exigir<Detalle>("GET", `${apiCompras(cliente.id, PERIODO)}/${id}`);
}

const montosDe = (m: Montos): string[] => [m.biDg, m.igvDg, m.total];

async function esperarFila(page: Page, comprobante: string, [base, igv, total]: readonly string[]): Promise<void> {
  // 058a: con las columnas nuevas, los montos quedan fuera de la ventana y las columnas se virtualizan.
  await expect(async () => {
    await desplazarA(page, "Base DG");
    await expect(celda(page, comprobante, "biDg")).toHaveText(base!, { timeout: 1_000 });
    await expect(celda(page, comprobante, "igvDg")).toHaveText(igv!, { timeout: 1_000 });
  }).toPass();
  await expect(celda(page, comprobante, "total")).toContainText(total!);
  await irAlInicio(page);
}

/** La vista «Se guardará en soles» del alta. */
async function esperarVistaSoles(dialogo: Locator, base: string, igv: string, total: string): Promise<void> {
  const vista = dialogo.getByRole("region", { name: "Se guardará en soles" });
  await expect(vista.getByRole("definition")).toHaveText([`S/ ${base}`, `S/ ${igv}`, `S/ ${total}`]);
}

/** Las filas «casillero | antes | después» de la confirmación de una compra. */
async function esperarAntesDespues(
  dialogo: Locator,
  filas: readonly (readonly [casillero: string, antes: string, despues: string])[],
): Promise<void> {
  for (const [casillero, antes, despues] of filas) {
    const linea = dialogo.getByRole("row").filter({
      has: dialogo.page().getByRole("rowheader", { name: casillero, exact: true }),
    });
    await expect(linea.getByRole("cell")).toHaveText([antes, despues]);
  }
}

/** El XML de fixture en dólares con las cifras de CA-2 y otro número (no choca con la F001-4062 del SIRE). */
function xmlEnDolares(): string {
  return readFileSync(`${RAIZ}/fixtures/xml/20700000061-01-F001-4062.xml`, "utf8")
    .replaceAll("F001-4062", "F001-4063")
    .replaceAll(">0.15<", ">100.03<")
    .replaceAll(">0.03<", ">18.01<")
    .replaceAll(">0.18<", ">118.04<")
    .replace(">3.300<", ">3.750<");
}

test.describe("E-18 · compras en dólares con los montos en soles", () => {
  test("alta a mano y desde XML: se ven los soles antes de guardar, se guardan y el archivo los lleva", async ({
    siembra,
    sesiones,
    api,
  }) => {
    const preparado = await preparar(siembra, sesiones, api, { descargado: true });
    const { cliente, llamadas } = preparado;
    const page = await abrirCompras(sesiones, preparado);
    await expect(filasDeCompras(page)).toHaveCount(4);

    // La fila del SIRE en dólares ya viene en soles y se dice (CA-9).
    await esperarFila(page, "F001-4062", ["0.50", "0.10", "0.60"]);
    await expect(celda(page, "F001-4062", "moneda")).toContainText("USD");
    await expect(celda(page, "F001-4062", "moneda")).toContainText("3.300");
    await expect(celda(page, "F001-4062", "moneda")).toContainText("en soles");
    await expect(page.getByText("Los montos están en soles (S/), también en las compras en dólares.")).toBeVisible();

    // 1. A mano (CA-2): se escriben los dólares y se ven los soles antes de guardar.
    await page.getByRole("button", { name: "Agregar compra" }).click();
    const alta = page.getByRole("dialog", { name: "Agregar compra" });
    await alta.getByLabel("Serie").fill("F002");
    await alta.getByLabel("Número").fill("1003");
    await alta.getByLabel("Fecha de emisión").fill("2026-10-20");
    await alta.getByLabel("Moneda").selectOption("USD");
    await alta.getByLabel("Tipo de cambio").fill("3.750");
    await alta.getByLabel("Documento del proveedor", { exact: true }).fill(RUCS.usd);
    await alta.getByLabel("Razón social").fill("PRUEBA PROVEEDOR USD S.A.C.");
    await alta.getByLabel("Base DG", { exact: true }).fill("100.03");
    await alta.getByLabel("IGV DG", { exact: true }).fill("18.01");
    await esperarVistaSoles(alta, "375.11", "67.54", "442.65");
    await capturar(page, "1366-alta-a-mano");
    await alta.getByRole("button", { name: "Agregar", exact: true }).click();
    await expect(estado(page, "Compra agregada.")).toHaveCount(1);
    await esperarFila(page, "F002-1003", ["375.11", "67.54", "442.65"]);
    await expect(celda(page, "F002-1003", "moneda")).toContainText("en soles");
    await expect(fila(page, "F002-1003")).not.toContainText("Por confirmar");

    // 2. Desde XML (CA-2): la tabla del XML sigue en dólares y la vista muestra los soles.
    await page.getByRole("button", { name: "Agregar compra" }).click();
    const conXml = page.getByRole("dialog", { name: "Agregar compra" });
    await conXml
      .getByLabel("Subir XML")
      .setInputFiles({ name: "usd.xml", mimeType: "application/xml", buffer: Buffer.from(xmlEnDolares()) });
    const desdeXml = page.getByRole("dialog", { name: "Agregar desde XML" });
    await expect(desdeXml.getByRole("table", { name: "Montos del XML" })).toContainText("100.03");
    await desdeXml.getByLabel("Destino de la base imponible y el IGV").selectOption("DG");
    await desdeXml.getByLabel("Tipo de cambio").fill("3.750");
    await esperarVistaSoles(desdeXml, "375.11", "67.54", "442.65");
    await capturar(page, "1366-alta-desde-xml");
    await desdeXml.getByRole("button", { name: "Agregar compra" }).click();
    await expect(estado(page, "Compra agregada desde el XML.")).toHaveCount(1);
    await esperarFila(page, "F001-4063", ["375.11", "67.54", "442.65"]);

    // Lo guardado: soles, con la moneda y el TC del documento.
    for (const comprobante of ["F002-1003", "F001-4063"]) {
      const d = await detalleDe(preparado, comprobante);
      expect(montosDe(d.vigente.montos)).toEqual(["375.11", "67.54", "442.65"]);
      expect([d.vigente.moneda, d.vigente.tipoCambio, d.vigente.estadoMontos]).toEqual(["USD", "3.750", "en_soles"]);
    }
    await expect(totalDelResumen(page)).toHaveText(["1,090.19", "1,975.49", "+885.30 (aumenta)"]);

    // 3. La edición dice en qué moneda se escribe (CA-9).
    await irACelda(page, "F002-1003", "biDg");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("region", { name: "Editando F002-1003" })).toContainText("Montos en soles");
    await page.keyboard.press("Escape");

    // 4. Corte 2 (R-11): la lupa compara el XML en dólares convertido a soles; aquí coincide con la fila.
    const lupa = await abrirLupaConEnter(page, "F001-4062");
    await expect(lupa.getByRole("table", { name: "Comparación por columna entre el SIRE y el XML" })).toBeVisible();
    await expect(lupa.getByText(/No se compara/)).toHaveCount(0);
    await expect(
      lupa.getByRole("table", { name: "Comparación por columna entre el SIRE y el XML" }),
    ).not.toContainText("Difiere");
    await capturar(page, "1366-lupa-usd");
    await page.keyboard.press("Escape");
    await expect(lupa).toBeHidden();

    // 5. Volver a descargar lo mismo no trae nada nuevo ni distinto (CA-7).
    await llamadas.descargar(cliente.id, PERIODO);
    const propuestas = await llamadas.exigir<{ filasNuevas: number; filasDistintas: number; creadaEn: string }[]>(
      "GET",
      `${apiCompras(cliente.id, PERIODO)}/propuestas`,
    );
    expect(propuestas).toHaveLength(2);
    const ultima = [...propuestas].sort((a, b) => b.creadaEn.localeCompare(a.creadaEn))[0]!;
    expect([ultima.filasNuevas, ultima.filasDistintas]).toEqual([0, 0]);

    // 6. El archivo: las agregadas van en soles y la fila del SIRE no se convierte otra vez.
    const panel = await abrirPanelArchivo(page);
    await expect(estado(page, "El archivo está listo para generarse.")).toBeVisible();
    await botonGenerar(panel).click();
    await expect(estado(page, "Archivo generado.")).toHaveCount(1);
    const [v1] = await llamadas.versionesArchivo(cliente.id, PERIODO);
    const zip = await llamadas.descargarZip(cliente.id, PERIODO, v1!.id);
    const lineas = lineasDe(primeraEntradaZip(zip).bytes).map((l) => l.toString());
    for (const marca of ["F002||1003|", "F001||4063|"]) {
      const linea = lineas.find((l) => l.includes(marca));
      expect(linea).toContain("|375.11|67.54|");
      expect(linea).toContain("|442.65|USD|3.750|");
    }
    const delSire = lineas.find((l) => l.includes("F001||4062|"));
    expect(delSire).toContain("|0.50|0.10|");
    expect(delSire).toContain("|0.60|USD|3.300|");
    // Generado ya con los montos en soles: la versión no avisa nada.
    await expect(versiones(panel).getByRole("note")).toHaveCount(0);
  });

  test("agregada antigua: «Por confirmar», impide generar, se convierte, se deshace y «Ya están en soles»", async ({
    siembra,
    sesiones,
    api,
  }) => {
    const preparado = await preparar(siembra, sesiones, api, { descargado: true });
    await sembrarComprasAntiguas(preparado.cliente, PERIODO, [AGREGADA]);
    const page = await abrirCompras(sesiones, preparado);

    await expect(fila(page, "F009-1")).toContainText("Por confirmar");
    await expect(celda(page, "F009-1", "moneda")).toContainText("en dólares");
    await expect(celda(page, "F009-1", "total")).toContainText("en US$");
    await expect(page.getByText(/^1 compra en dólares tiene los montos por confirmar\./)).toBeVisible();
    // Mientras tanto el resumen la convierte, como antes.
    await expect(totalDelResumen(page)).toHaveText(["1,090.19", "1,532.69", "+442.50 (aumenta)"]);
    await page.getByRole("checkbox", { name: "Montos por confirmar" }).check();
    await expect(filasDeCompras(page)).toHaveCount(1);
    await page.getByRole("checkbox", { name: "Montos por confirmar" }).uncheck();
    await capturar(page, "1366-por-confirmar");

    const panel = await abrirPanelArchivo(page);
    await expect(estado(page, /^El archivo no se puede generar todavía\./)).toBeVisible();
    await expect(botonGenerar(panel)).toBeDisabled();
    await expect(erroresDe(panel).getByText("F009-1 ·")).toBeVisible();
    await expect(panel).toContainText("Falta confirmar si los montos están en soles");
    await expect(panel).toContainText("Hay compras agregadas en dólares sin confirmar.");
    await capturar(page, "1366-previo-bloqueado");

    // «Convertir a soles»: antes y después, y nada cambia hasta confirmar.
    let menu = await abrirMenuAcciones(page, "F009-1");
    await menu.getByRole("menuitem", { name: "Convertir a soles" }).click();
    const convertir = page.getByRole("dialog", { name: "Convertir a soles" });
    await esperarAntesDespues(convertir, [
      ["Base DG", "US$ 100.00", "S/ 375.00"],
      ["IGV DG", "US$ 18.00", "S/ 67.50"],
      ["Total", "US$ 118.00", "S/ 442.50"],
    ]);
    expect((await detalleDe(preparado, "F009-1")).versiones).toHaveLength(1);
    await capturar(page, "1366-convertir");
    await convertir.getByRole("button", { name: "Sí, convertir a soles" }).click();
    await expect(estado(page, "Montos convertidos a soles.")).toHaveCount(1);
    await esperarFila(page, "F009-1", ["375.00", "67.50", "442.50"]);
    await expect(fila(page, "F009-1")).not.toContainText("Por confirmar");
    await expect(totalDelResumen(page)).toHaveText(["1,090.19", "1,532.69", "+442.50 (aumenta)"]);
    await expect(botonGenerar(panel)).toBeEnabled();
    let d = await detalleDe(preparado, "F009-1");
    expect(d.versiones.map((v) => [v.n, v.accion, ...montosDe(v.montos)])).toEqual(
      expect.arrayContaining([
        [1, "agregada", "100.00", "18.00", "118.00"],
        [2, "convertir_soles", "375.00", "67.50", "442.50"],
      ]),
    );

    // Deshacer la vuelve a marcar y el previo vuelve a bloquear (CA-5).
    await celda(page, "F009-1", "comprobante").focus();
    await page.keyboard.press("Control+z");
    await expect(estado(page, /Se deshizo la operación \(1 compra/)).toHaveCount(1);
    await expect(fila(page, "F009-1")).toContainText("Por confirmar");
    await esperarFila(page, "F009-1", ["100.00", "18.00", "118.00"]);
    await expect(botonGenerar(panel)).toBeDisabled();

    // «Ya están en soles»: las cifras no cambian y dejan de multiplicarse.
    menu = await abrirMenuAcciones(page, "F009-1");
    await menu.getByRole("menuitem", { name: "Ya están en soles" }).click();
    const yaSoles = page.getByRole("dialog", { name: "Ya están en soles" });
    await esperarAntesDespues(yaSoles, [
      ["Base DG", "S/ 375.00", "S/ 100.00"],
      ["Total", "S/ 442.50", "S/ 118.00"],
    ]);
    await yaSoles.getByRole("button", { name: "Sí, ya están en soles" }).click();
    await expect(estado(page, "Montos confirmados en soles.")).toHaveCount(1);
    await esperarFila(page, "F009-1", ["100.00", "18.00", "118.00"]);
    await expect(fila(page, "F009-1")).not.toContainText("Por confirmar");
    await expect(totalDelResumen(page)).toHaveText(["1,090.19", "1,208.19", "+118.00 (aumenta)"]);
    await expect(botonGenerar(panel)).toBeEnabled();
    d = await detalleDe(preparado, "F009-1");
    expect(montosDe(d.versiones.find((v) => v.n === 1)!.montos)).toEqual(["100.00", "18.00", "118.00"]);

    await botonGenerar(panel).click();
    await expect(estado(page, "Archivo generado.")).toHaveCount(1);
    const [v1] = await preparado.llamadas.versionesArchivo(preparado.cliente.id, PERIODO);
    const zip = await preparado.llamadas.descargarZip(preparado.cliente.id, PERIODO, v1!.id);
    const linea = lineasDe(primeraEntradaZip(zip).bytes)
      .map((l) => l.toString())
      .find((l) => l.includes("F009||1|"));
    expect(linea).toContain("|100.00|18.00|");
    expect(linea).toContain("|118.00|USD|3.750|");
  });

  test("filas del SIRE: el ejemplo suma 375.00 + 67.50 y excluirlo resta 67.50; «Por revisar» sale con «Ya están en soles»", async ({
    siembra,
    sesiones,
    api,
    vigilancia,
  }) => {
    // Al excluir, «Aprender estas palabras» (027) pide la compra y sin XML responde 409 `compra_sin_xml`.
    vigilancia.permitirError(/409/);
    const preparado = await preparar(siembra, sesiones, api);
    await sembrarComprasAntiguas(preparado.cliente, PERIODO, [
      { origen: "sire", serie: "F007", numero: 1, tipoCambio: "3.750", versiones: [["375.00", "67.50", "442.50"]] },
    ]);
    const page = await abrirCompras(sesiones, preparado);

    // CA-1: la fila del SIRE no se marca ni se convierte otra vez (antes: IGV 253.13).
    await esperarFila(page, "F007-1", ["375.00", "67.50", "442.50"]);
    await expect(fila(page, "F007-1")).not.toContainText(/Por (confirmar|revisar)/);
    await expect(casilleroDelResumen(page, "Base DG")).toHaveText(["375.00", "375.00", "0.00 (sin cambio)"]);
    await expect(casilleroDelResumen(page, "IGV DG")).toHaveText(["67.50", "67.50", "0.00 (sin cambio)"]);
    await expect(totalDelResumen(page)).toHaveText(["442.50", "442.50", "0.00 (sin cambio)"]);

    const menu = await abrirMenuAcciones(page, "F007-1");
    await menu.getByRole("menuitem", { name: "Excluir", exact: true }).click();
    const excluir = page.getByRole("dialog", { name: "Excluir F007-1" });
    await excluir.getByLabel("Motivo", { exact: true }).fill("Prueba E2E: resta de la suma");
    await excluir.getByRole("button", { name: "Excluir", exact: true }).click();
    const aprender = dialogoAprender(page);
    await expect(aprender.or(estado(page, "Compra excluida.")).first()).toBeVisible();
    if (await aprender.isVisible()) await aprender.getByRole("button", { name: "Ahora no" }).click();
    await expect(casilleroDelResumen(page, "IGV DG")).toHaveText(["67.50", "0.00", "-67.50 (disminuye)"]);
    await expect(totalDelResumen(page)).toHaveText(["442.50", "0.00", "-442.50 (disminuye)"]);

    // Una editada antes de la 072: «Por revisar»; los montos no cambian al confirmarla.
    await sembrarComprasAntiguas(preparado.cliente, PERIODO, [POR_REVISAR]);
    await page.reload();
    await expect(fila(page, "F008-2")).toContainText("Por revisar");
    await expect(celda(page, "F008-2", "moneda")).toContainText("en soles");
    await expect(page.getByText(/^1 compra en dólares está por revisar:/)).toBeVisible();
    await page.getByRole("checkbox", { name: "Montos por revisar" }).check();
    await expect(filasDeCompras(page)).toHaveCount(1);
    await capturar(page, "1366-por-revisar");
    const acciones = await abrirMenuAcciones(page, "F008-2");
    await expect(acciones.getByRole("menuitem", { name: "Convertir a soles" })).toHaveCount(0);
    await acciones.getByRole("menuitem", { name: "Ya están en soles" }).click();
    const confirmar = page.getByRole("dialog", { name: "Ya están en soles" });
    await expect(confirmar).toContainText("Los montos no cambian. La compra deja de estar «Por revisar».");
    await esperarAntesDespues(confirmar, [
      ["Base DG", "S/ 400.00", "S/ 400.00"],
      ["Total", "S/ 472.00", "S/ 472.00"],
    ]);
    await confirmar.getByRole("button", { name: "Sí, ya están en soles" }).click();
    await expect(estado(page, "Montos confirmados en soles.")).toHaveCount(1);
    await expect(fila(page, "F008-2")).not.toContainText("Por revisar");
    // Al volver a filtrar ya no está en la lista.
    await page.getByRole("checkbox", { name: "Montos por revisar" }).uncheck();
    await page.getByRole("checkbox", { name: "Montos por revisar" }).check();
    await expect(filasDeCompras(page)).toHaveCount(0);
    await page.getByRole("checkbox", { name: "Montos por revisar" }).uncheck();
    await esperarFila(page, "F008-2", ["400.00", "72.00", "472.00"]);
    await expect(fila(page, "F008-2")).not.toContainText("Por revisar");
    await expect(page.getByText(/por revisar:/)).toHaveCount(0);
  });

  test("en lote: convierte solo las que lo admiten, se deshace y «Ya están en soles»", async ({
    siembra,
    sesiones,
    api,
  }) => {
    const preparado = await preparar(siembra, sesiones, api);
    await siembra.comprasPorSql(preparado.cliente.id, PERIODO, 1);
    await sembrarComprasAntiguas(preparado.cliente, PERIODO, [
      AGREGADA,
      { origen: "agregada", serie: "F009", numero: 2, tipoCambio: "3.750", versiones: [["100.03", "18.01", "118.04"]] },
    ]);
    const page = await abrirCompras(sesiones, preparado);
    await expect(filasDeCompras(page)).toHaveCount(3);

    const seleccionar = async (): Promise<Locator> => {
      for (const c of ["F001-1", "F009-1", "F009-2"]) {
        await page.getByRole("checkbox", { name: `Seleccionar ${c}` }).check();
      }
      const barra = page.getByRole("toolbar", { name: "Acciones sobre la selección" });
      await expect(barra.getByText("3 seleccionadas")).toBeVisible();
      return barra;
    };
    const informe = page.getByRole("dialog", { name: "Resultado de la acción masiva" });

    let barra = await seleccionar();
    await barra.getByRole("button", { name: "Convertir a soles" }).click();
    const convertir = page.getByRole("dialog", { name: "Convertir a soles" });
    await expect(convertir).toContainText("Se aplica a 2 de las 3 seleccionadas; las demás no cambian.");
    await expect(convertir.getByRole("row", { name: /F009-2/ })).toContainText("US$ 118.04");
    await expect(convertir.getByRole("row", { name: /F009-2/ })).toContainText("S/ 442.65");
    await capturar(page, "1366-lote");
    await convertir.getByRole("button", { name: "Sí, convertir a soles" }).click();
    await expect(informe).toContainText("2 aplicadas");
    await informe.getByRole("button", { name: "Cerrar" }).click();
    await esperarFila(page, "F009-1", ["375.00", "67.50", "442.50"]);
    await esperarFila(page, "F009-2", ["375.11", "67.54", "442.65"]);

    await celda(page, "F001-1", "comprobante").focus();
    await page.keyboard.press("Control+z");
    await expect(estado(page, "Se deshizo la operación (2 compras).")).toHaveCount(1);
    await esperarFila(page, "F009-1", ["100.00", "18.00", "118.00"]);
    await expect(fila(page, "F009-2")).toContainText("Por confirmar");

    barra = page.getByRole("toolbar", { name: "Acciones sobre la selección" });
    if (!(await barra.isVisible())) barra = await seleccionar();
    await barra.getByRole("button", { name: "Ya están en soles" }).click();
    await page
      .getByRole("dialog", { name: "Ya están en soles" })
      .getByRole("button", { name: "Sí, ya están en soles" })
      .click();
    await expect(informe).toContainText("2 aplicadas");
    await informe.getByRole("button", { name: "Cerrar" }).click();
    await esperarFila(page, "F009-2", ["100.03", "18.01", "118.04"]);
    await expect(page.getByText("Por confirmar", { exact: true })).toHaveCount(0);
  });

  test("un archivo anterior a la 072 avisa en la versión, al enviarlo y en el envío; su contenido no cambia", async ({
    siembra,
    sesiones,
    api,
  }) => {
    const preparado = await preparar(siembra, sesiones, api, { descargado: true });
    const { estudio, cliente, llamadas } = preparado;
    await siembra.escrituraSire(estudio.tenantId, true);
    const v1 = await llamadas.generarArchivo(cliente.id, PERIODO);
    const generado = await envejecerArchivo(v1.id);
    await sembrarComprasAntiguas(cliente, PERIODO, [AGREGADA, POR_REVISAR], new Date(generado.getTime() - 60_000));

    const page = await abrirCompras(sesiones, preparado);
    const panel = await abrirPanelArchivo(page);
    const version = versiones(panel).getByRole("note");
    await expect(version).toContainText("Este archivo puede llevar compras que agregaste en dólares sin pasar a soles.");
    await expect(version).toContainText("El impacto en el IGV calculado con este archivo puede estar mal");
    await capturar(page, "1366-aviso-version");

    await seccionEnvio(panel).getByRole("button", { name: "Enviar a SUNAT", exact: true }).click();
    const modal = modalEnvio(page);
    await expect(modal).toContainText("Antes de enviar: este archivo puede llevar compras que agregaste en dólares");
    await expect(modal).toContainText("El impacto en el IGV de este resumen puede estar mal");
    await capturar(page, "1366-aviso-confirmar-envio");
    await modal.getByRole("button", { name: "Cancelar" }).click();
    await expect(modal).toBeHidden();

    await enviarConfirmando(page, panel, "Enviar a SUNAT", PERIODO);
    await expect(seccionEnvio(panel)).toContainText("El archivo de este envío puede llevar compras que agregaste en dólares");
    await expect(seccionEnvio(panel)).toContainText("El impacto en el IGV de este envío puede estar mal");
    await capturar(page, "1366-aviso-envio");

    // El archivo sigue siendo el mismo (CA-6).
    const [despues] = await llamadas.versionesArchivo(cliente.id, PERIODO);
    expect([despues!.sha256Txt, despues!.sha256Zip, despues!.lineas]).toEqual([v1.sha256Txt, v1.sha256Zip, v1.lineas]);
  });

  // Spec 072 (corte 2, R-6): esta prueba esperaba el aviso «sin comprobar», que se quitó. La venta del SIRE en dólares (F002-1,
  // US$ 236.00 a 3.300) ya viene en soles: se suma tal cual, sin aviso y sin multiplicar otra vez. Cifras: guía 07, paso 3.
  test("el resumen de ventas suma la venta del SIRE en dólares en soles, sin aviso de montos", async ({
    siembra,
    sesiones,
    api,
  }) => {
    const preparado = await preparar(siembra, sesiones, api);
    await preparado.llamadas.descargar(preparado.cliente.id, PERIODO, "ventas");
    const { page } = await sesiones.paginaDe(preparado.estudio.dueno);
    await page.setViewportSize(ESCRITORIO);
    await page.goto(rutaVentas(preparado.cliente.id, PERIODO));
    await expect(totalDelResumenDeVentas(page)).toHaveText([
      "10",
      "1385.00",
      "249.30",
      "150.00",
      "0.00",
      "0.00",
      "0.00",
      "0.00",
      "1784.30",
    ]);
    await expect(regionResumen(page)).not.toContainText("sin comprobar");
    await expect(regionResumen(page)).not.toContainText("por confirmar");
    await expect(regionResumen(page)).toContainText(
      "Hay ventas en USD sin tipo de cambio: no se incluyen en el resumen.",
    );
    const f002 = filaDeVenta(page, "F002-1");
    for (const monto of ["660.00", "118.80", "778.80", "en soles"]) await expect(f002).toContainText(monto);
    await capturar(page, "1366-resumen-ventas");
  });

  test("a 390 px: la grilla y el diálogo de convertir caben y funcionan", async ({ siembra, sesiones, api }) => {
    const preparado = await preparar(siembra, sesiones, api);
    await sembrarComprasAntiguas(preparado.cliente, PERIODO, [AGREGADA, POR_REVISAR]);
    const page = await abrirCompras(sesiones, preparado, MOVIL);
    const sinDesborde = async (): Promise<void> => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(MOVIL.width);
    };

    await expect(fila(page, "F009-1")).toContainText("Por confirmar");
    await expect(fila(page, "F008-2")).toContainText("Por revisar");
    await sinDesborde();
    await fila(page, "F009-1").scrollIntoViewIfNeeded();
    await capturar(page, "390-grilla");

    // Las acciones están al final de la grilla: a 390 px se llega desplazándola.
    await desplazarGrilla(page, "fin");
    // Con la grilla desplazada la columna del comprobante no está montada: la fila se ubica por su botón de acciones.
    const total = page
      .getByRole("row")
      .filter({ has: page.getByRole("button", { name: "Acciones F009-1" }) })
      .locator('[data-col="total"]');
    await expect(total).toContainText("en US$");
    const menu = await abrirMenuAcciones(page, "F009-1");
    await menu.getByRole("menuitem", { name: "Convertir a soles" }).click();
    const dialogo = page.getByRole("dialog", { name: "Convertir a soles" });
    await esperarAntesDespues(dialogo, [
      ["Base DG", "US$ 100.00", "S/ 375.00"],
      ["Total", "US$ 118.00", "S/ 442.50"],
    ]);
    const caja = (await dialogo.boundingBox())!;
    expect(caja.x).toBeGreaterThanOrEqual(0);
    expect(caja.x + caja.width).toBeLessThanOrEqual(MOVIL.width);
    // La columna «Después» se ve sin desplazar el diálogo a los lados.
    expect(await dialogo.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    await sinDesborde();
    await capturar(page, "390-convertir");
    await dialogo.getByRole("button", { name: "Sí, convertir a soles" }).click();
    await expect(estado(page, "Montos convertidos a soles.")).toHaveCount(1);
    await desplazarGrilla(page, "fin");
    await expect(total).toHaveText("442.50");
    await desplazarGrilla(page, "inicio");
    await expect(fila(page, "F009-1")).not.toContainText("Por confirmar");
    expect(montosDe((await detalleDe(preparado, "F009-1")).vigente.montos)).toEqual(["375.00", "67.50", "442.50"]);

    // El alta en dólares, también a 390 px.
    await page.getByRole("button", { name: "Agregar compra" }).click();
    const alta = page.getByRole("dialog", { name: "Agregar compra" });
    await alta.getByLabel("Moneda").selectOption("USD");
    await alta.getByLabel("Tipo de cambio").fill("3.750");
    await alta.getByLabel("Base DG", { exact: true }).fill("100.03");
    await alta.getByLabel("IGV DG", { exact: true }).fill("18.01");
    await esperarVistaSoles(alta, "375.11", "67.54", "442.65");
    await alta.getByRole("region", { name: "Se guardará en soles" }).scrollIntoViewIfNeeded();
    await sinDesborde();
    await capturar(page, "390-alta");
  });
});

// Corte 2 · entrega A (CA-15 compras y CA-16): el XML en dólares comparado y aplicado en soles.
const TABLA = "Comparación por columna entre el SIRE y el XML";
const AVISO_VIEJA =
  "La sugerencia quedó desactualizada y no se aplicó. Cierra esta ventana, pulsa «Volver a evaluar» en la pantalla de compras y revisa la sugerencia nueva.";

/** F001-4063 como en la guía 09 (paso 10): solo cambia el número del XML de fixture. */
const xmlDeLaGuia = (): string =>
  readFileSync(`${RAIZ}/fixtures/xml/20700000061-01-F001-4062.xml`, "utf8").replaceAll("F001-4062", "F001-4063");

/** El XML de San Juan en dólares, con ISC de US$ 50.00 (CA-4 / CA-16). */
const xmlIscEnDolares = (numero: string): string =>
  readFileSync(`${RAIZ}/fixtures/xml/20700000011-01-F001-1040.xml`, "utf8")
    .replaceAll("F001-1040", `F001-${numero}`)
    .replaceAll('currencyID="PEN"', 'currencyID="USD"')
    .replace(">PEN</cbc:DocumentCurrencyCode>", ">USD</cbc:DocumentCurrencyCode>")
    .replaceAll(">770.00<", ">50.00<");

/** La fila de CA-4: del SIRE, en soles (1000.00 con IGV 0.00), de un comprobante en dólares con TC 3.750. */
const SAN_JUAN_USD: CompraAntigua = {
  origen: "sire",
  serie: "F001",
  numero: 1040,
  tipoCambio: "3.750",
  proveedor: "20700000011",
  versiones: [["1000.00", "0.00", "1000.00"]],
};

async function agregarDesdeXml(page: Page, xml: string, tipoCambio: string, soles: [string, string, string]): Promise<void> {
  await page.getByRole("button", { name: "Agregar compra" }).click();
  const alta = page.getByRole("dialog", { name: "Agregar compra" });
  await alta
    .getByLabel("Subir XML")
    .setInputFiles({ name: "usd.xml", mimeType: "application/xml", buffer: Buffer.from(xml) });
  const desdeXml = page.getByRole("dialog", { name: "Agregar desde XML" });
  await desdeXml.getByLabel("Destino de la base imponible y el IGV").selectOption("DG");
  await desdeXml.getByLabel("Tipo de cambio").fill(tipoCambio);
  await esperarVistaSoles(desdeXml, ...soles);
  await desdeXml.getByRole("button", { name: "Agregar compra" }).click();
  await expect(estado(page, "Compra agregada desde el XML.")).toHaveCount(1);
}

/** Abre la lupa de una compra y sube su XML. */
async function subirXml(page: Page, comprobante: string, xml: string): Promise<Locator> {
  const lupa = await abrirLupaConEnter(page, comprobante);
  await lupa
    .getByLabel("Subir XML")
    .setInputFiles({ name: "usd.xml", mimeType: "text/xml", buffer: Buffer.from(xml) });
  await expect(lupa.getByText(/^XML subido por /)).toBeVisible();
  return lupa;
}

async function cerrarLupa(page: Page, lupa: Locator): Promise<void> {
  await page.keyboard.press("Escape");
  await expect(lupa).toBeHidden();
}

/** Abre desde la lupa la confirmación de R-ISC. */
async function abrirAceptarIsc(page: Page, lupa: Locator, comprobante: string): Promise<Locator> {
  await lupa.getByRole("button", { name: "Aceptar sugerencias" }).click();
  const dialogo = page.getByRole("dialog", { name: `Aceptar sugerencias ${comprobante}` });
  await dialogo.getByRole("button", { name: "Aceptar R-ISC" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("Esta sugerencia pide tu confirmación antes de aplicarse.");
  return dialogo;
}

const confirmarIsc = (page: Page): Promise<void> =>
  page.getByRole("alertdialog").getByRole("button", { name: "Confirmar" }).click();

/** Acepta R-ISC desde la lupa, pasando por la confirmación. */
async function aceptarIsc(page: Page, lupa: Locator, comprobante: string): Promise<Locator> {
  const dialogo = await abrirAceptarIsc(page, lupa, comprobante);
  await confirmarIsc(page);
  return dialogo;
}

/** Las compras con IGV 0.00 solo salen con el filtro «Sin IGV». */
const verSinIgv = (page: Page): Promise<void> => page.getByRole("radio", { name: "Sin IGV" }).check();

const sinDesborde = async (page: Page, ancho: number): Promise<void> => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(ancho);
};

test.describe("E-18b · lupa y sugerencias con el XML en dólares", () => {
  test.use({ deviceScaleFactor: 2 });

  test("guía 09, paso 11: F001-4063 se compara en soles y «Volver a evaluar» está sobre la grilla", async ({
    siembra,
    sesiones,
    api,
  }) => {
    const preparado = await preparar(siembra, sesiones, api, { descargado: true });
    const page = await abrirCompras(sesiones, preparado);
    await agregarDesdeXml(page, xmlDeLaGuia(), "3.300", ["0.50", "0.10", "0.60"]);
    await esperarFila(page, "F001-4063", ["0.50", "0.10", "0.60"]);
    await expect(celda(page, "F001-4063", "moneda")).toContainText("TC 3.300");
    await expect(celda(page, "F001-4063", "moneda")).toContainText("en soles");

    const lupa = await abrirLupaConEnter(page, "F001-4063");
    await expect(lupa.getByText("Convertido con el tipo de cambio 3.300")).toBeVisible();
    const tabla = lupa.getByRole("table", { name: TABLA });
    await expect(tabla.getByRole("columnheader")).toHaveText(["Columna", "SIRE (S/)", "XML (S/)", "Resultado"]);
    await comprobarComparacion(lupa, COLUMNAS.bi, "0.50", "0.50US$ 0.15", "Coincide");
    await comprobarComparacion(lupa, COLUMNAS.igv, "0.10", "0.10US$ 0.03", "Coincide");
    await comprobarComparacion(lupa, COLUMNAS.total, "0.60", "0.60US$ 0.18", "Coincide");
    await expect(tabla.getByText("Coincide", { exact: true })).toHaveCount(7);
    await expect(lupa.getByText("Los montos de los ítems están en dólares (US$).")).toBeVisible();
    await capturar(page, "1366-guia-paso11");
    await cerrarLupa(page, lupa);

    // El botón de la guía 08: en la pantalla de compras, sobre la grilla y bajo el periodo.
    const boton = page.getByRole("button", { name: "Volver a evaluar", exact: true });
    await expect(boton).toBeVisible();
    const cajaBoton = (await boton.boundingBox())!;
    const cajaGrilla = (await page.getByRole("grid", { name: "Compras del periodo" }).boundingBox())!;
    expect(cajaBoton.y + cajaBoton.height).toBeLessThanOrEqual(cajaGrilla.y);
    await capturar(page, "1366-volver-a-evaluar");
    await boton.click();
    await expect(estado(page, "Compras evaluadas de nuevo.")).toHaveCount(1);
  });

  test("CA-15: 375.11 + 67.54 contra US$ 100.03 + 18.01 no difiere; con 375.12 tampoco; con 375.13 difiere la base", async ({
    siembra,
    sesiones,
    api,
  }) => {
    const preparado = await preparar(siembra, sesiones, api);
    const page = await abrirCompras(sesiones, preparado);
    await agregarDesdeXml(page, xmlEnDolares(), "3.750", ["375.11", "67.54", "442.65"]);

    const revisar = async (base: string, total: string, resultado: "Coincide" | "Difiere"): Promise<void> => {
      const lupa = await abrirLupaConEnter(page, "F001-4063");
      await expect(lupa.getByText("Convertido con el tipo de cambio 3.750")).toBeVisible();
      await comprobarComparacion(lupa, COLUMNAS.bi, base, "375.11US$ 100.03", resultado);
      await comprobarComparacion(lupa, COLUMNAS.igv, "67.54", "67.54US$ 18.01", "Coincide");
      await comprobarComparacion(lupa, COLUMNAS.total, total, "442.65US$ 118.04", "Coincide");
      await expect(lupa.getByRole("table", { name: TABLA }).getByText("Difiere", { exact: true })).toHaveCount(
        resultado === "Difiere" ? 1 : 0,
      );
      await capturar(page, `1366-ca15-${base}`);
      await cerrarLupa(page, lupa);
    };
    const editarBase = async (biDg: string): Promise<void> => {
      const { id, version } = await compraPorComprobante(preparado.llamadas, preparado.cliente.id, PERIODO, "F001-4063");
      await preparado.llamadas.exigir("POST", `${apiCompras(preparado.cliente.id, PERIODO)}/${id}/editar`, {
        versionBase: version,
        cambios: { biDg },
      });
      await page.reload();
      await expect(page.getByRole("grid", { name: "Compras del periodo" })).toBeVisible();
    };

    await revisar("375.11", "442.65", "Coincide");
    await editarBase("375.12");
    await revisar("375.12", "442.66", "Coincide");
    await editarBase("375.13");
    await revisar("375.13", "442.67", "Difiere");
  });

  test("CA-16: R-ISC sugiere mover 187.50 (nunca 50.00) con confirmación; una compra en soles no cambia", async ({
    siembra,
    sesiones,
    api,
  }) => {
    const preparado = await preparar(siembra, sesiones, api);
    await sembrarComprasAntiguas(preparado.cliente, PERIODO, [
      SAN_JUAN_USD,
      { ...SAN_JUAN_USD, numero: 1041, moneda: "PEN" },
    ]);
    const page = await abrirCompras(sesiones, preparado);
    await verSinIgv(page);

    const lupa = await subirXml(page, "F001-1040", xmlIscEnDolares("1040"));
    await comprobarComparacion(lupa, COLUMNAS.isc, "0.00", "187.50US$ 50.00", "Difiere");
    await expect(filaComparacion(lupa, COLUMNAS.isc)).toContainText("R-ISC");
    const hallazgos = lupa.getByRole("region", { name: "Hallazgos y sugerencia" });
    await expect(hallazgos).toContainText("US$ 50.00");
    await expect(hallazgos).toContainText("3.750");
    await expect(hallazgos).toContainText("187.50");
    await capturar(page, "1366-ca16-sugerencia");

    // Sin cerrar la lupa: antes de subir no había hallazgos, el botón aparece, la grilla de detrás ya los muestra y se
    // confirma la sugerencia vigente.
    await expect(fila(page, "F001-1040")).toContainText("R-ISC");
    const dialogo = await abrirAceptarIsc(page, lupa, "F001-1040");
    await expect(page.getByRole("alertdialog")).toContainText("187.50");
    await confirmarIsc(page);
    await expect(dialogo).toBeHidden();
    await expect(estado(page, "Sugerencia aceptada.")).toHaveCount(1);
    await comprobarComparacion(lupa, COLUMNAS.isc, "187.50", "187.50US$ 50.00", "Coincide");
    await cerrarLupa(page, lupa);
    const d = await detalleDe(preparado, "F001-1040");
    expect(d.vigente.montos).toMatchObject({ biDg: "812.50", isc: "187.50", total: "1000.00" });
    expect(d.vigente.estadoMontos).toBe("en_soles");

    // Compra en soles con el mismo XML en dólares: ni se convierte ni se mueven 50.00.
    const enSoles = await subirXml(page, "F001-1041", xmlIscEnDolares("1041"));
    await expect(enSoles.getByText(/Convertido con el tipo de cambio/)).toHaveCount(0);
    const propios = enSoles.getByRole("region", { name: "Hallazgos y sugerencia" });
    await expect(propios).not.toContainText("US$");
    await expect(propios).not.toContainText("187.50");
    await expect(propios).not.toContainText("50.00");
    await capturar(page, "1366-ca16-en-soles");
    await cerrarLupa(page, enSoles);
    expect((await detalleDe(preparado, "F001-1041")).versiones).toHaveLength(1);
  });

  test("sugerencia guardada antes del cambio: no se aplica; con «Volver a evaluar» se acepta en soles", async ({
    siembra,
    sesiones,
    api,
    vigilancia,
  }) => {
    vigilancia.permitirError(/409/);
    const preparado = await preparar(siembra, sesiones, api);
    await sembrarComprasAntiguas(preparado.cliente, PERIODO, [SAN_JUAN_USD]);
    const page = await abrirCompras(sesiones, preparado);
    await verSinIgv(page);
    await cerrarLupa(page, await subirXml(page, "F001-1040", xmlIscEnDolares("1040")));
    // Como la guardaba la versión anterior: toda la base, sin `conversion`.
    await guardarSugerenciaAnterior(
      preparado.cliente,
      { serie: "F001", numero: 1040 },
      { tipo: "mover", origen: "biDg", destino: "isc", monto: "1000.00" },
    );
    await page.reload();
    await verSinIgv(page);

    let lupa = await abrirLupaConEnter(page, "F001-1040");
    const hallazgos = () => lupa.getByRole("region", { name: "Hallazgos y sugerencia" });
    await expect(hallazgos()).toContainText("Base gravada 1000.00 con IGV 0: posible ISC");
    const dialogo = await aceptarIsc(page, lupa, "F001-1040");
    await expect(dialogo.getByText(AVISO_VIEJA)).toBeVisible();
    await capturar(page, "1366-sugerencia-vieja");
    expect((await detalleDe(preparado, "F001-1040")).versiones).toHaveLength(1);
    await page.keyboard.press("Escape");
    await expect(dialogo).toBeHidden();
    await cerrarLupa(page, lupa);

    await page.getByRole("button", { name: "Volver a evaluar", exact: true }).click();
    await expect(estado(page, "Compras evaluadas de nuevo.")).toHaveCount(1);

    lupa = await abrirLupaConEnter(page, "F001-1040");
    await expect(hallazgos()).toContainText("US$ 50.00");
    await expect(hallazgos()).toContainText("187.50");
    await aceptarIsc(page, lupa, "F001-1040");
    await expect(estado(page, "Sugerencia aceptada.")).toHaveCount(1);
    await cerrarLupa(page, lupa);
    expect((await detalleDe(preparado, "F001-1040")).vigente.montos).toMatchObject({
      biDg: "812.50",
      isc: "187.50",
      total: "1000.00",
    });
  });

  test("a 390 px la lupa convertida, con diferencias, se lee sin desbordar la página", async ({
    siembra,
    sesiones,
    api,
  }) => {
    const preparado = await preparar(siembra, sesiones, api);
    await sembrarComprasAntiguas(preparado.cliente, PERIODO, [SAN_JUAN_USD]);
    const page = await abrirCompras(sesiones, preparado, MOVIL);
    await verSinIgv(page);
    const lupa = await subirXml(page, "F001-1040", xmlIscEnDolares("1040"));
    await expect(lupa.getByText("Convertido con el tipo de cambio 3.750")).toBeVisible();
    await expect(filaComparacion(lupa, COLUMNAS.isc)).toContainText("US$ 50.00");
    await filaComparacion(lupa, COLUMNAS.isc).scrollIntoViewIfNeeded();
    await sinDesborde(page, MOVIL.width);
    const caja = (await lupa.boundingBox())!;
    expect(caja.x).toBeGreaterThanOrEqual(0);
    expect(caja.x + caja.width).toBeLessThanOrEqual(MOVIL.width);
    await capturar(page, "390-lupa-comparacion");
    await lupa.getByRole("region", { name: "Hallazgos y sugerencia" }).scrollIntoViewIfNeeded();
    await capturar(page, "390-lupa-hallazgos");
  });
});
