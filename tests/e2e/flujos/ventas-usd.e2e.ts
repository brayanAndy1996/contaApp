// E-18c · Ventas en dólares con los montos en soles (spec 072, corte 2, B11; CA-10 a CA-15 y CA-17), con el backend y el worker
// reales. Entre paso y paso no se recarga la página salvo que el usuario lo haría. Las ventas «antiguas» se siembran sin la
// marca de moneda, como quedan tras migrar. Datos inventados; RUC del catálogo sintético. Cifras a mano:
//   US$ 100.03 + 18.01 a 3.750 = 375.1125 y 67.5375 → 375.11 + 67.54 = 442.65.   US$ 100.00 + 18.00 → 375.00 + 67.50 = 442.50.
//   F002-3 (guía 07, paso 13): US$ 100.00 + 18.00 a 3.752 → 375.20 + 67.54 = 442.74.
//   F002-1 del SIRE de prueba: ya en soles, 660.00 + 118.80 = 778.80, TC 3.300.
// Con `E2E_CAPTURAS=<carpeta>` guarda además capturas a 1366 y 390 px.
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
import { abrirPanelArchivo, botonGenerar, erroresDe, versiones } from "../soporte/selectores/archivo.js";
import { enviarConfirmando, modalEnvio, seccionEnvio } from "../soporte/selectores/envios.js";
import { apiProrrata, filaMes, rutaProrrata, selectorMes, tarjetaCoeficiente, tarjetaIgv, valorIgv } from "../soporte/selectores/prorrata.js";
import {
  botonDescargar,
  botonExcluir,
  botonExportar,
  botonRestaurar,
  campoMotivo,
  confirmar,
  dialogoExcluir,
  filaDeVenta,
  rutaVentas,
  tarjetaSol,
  totalDelResumen,
} from "../soporte/selectores/ventas.js";
import { envejecerArchivo, sembrarVentasAntiguas, type VentaAntigua } from "../soporte/siembra-usd.js";
import { boleta, factura, sembrarVentas, type FilaVentaSql } from "../soporte/siembra-ventas.js";
import { RAIZ } from "../soporte/pila/entorno.js";
import type { Siembra } from "../soporte/siembra.js";
import { leerXlsx, porTitulo } from "../soporte/xlsx.js";
import { lineasDe, primeraEntradaZip } from "../soporte/zip.js";

test.setTimeout(150_000);

const ESCRITORIO = { width: 1366, height: 768 };
const MOVIL = { width: 390, height: 844 };

const AVISO_POR_CONFIRMAR =
  "1 venta en dólares tiene los montos por confirmar. Mientras tanto, el resumen los convierte con el tipo de cambio y no podrás generar el archivo. Búscalas por la marca «Por confirmar» y elige en «Más» «Convertir a soles» o «Ya están en soles».";
const AYUDA_POR_CONFIRMAR =
  "Hay ventas agregadas en dólares sin confirmar. En Ventas, busca las marcadas «Por confirmar» y abre «Más» en cada una: si sus montos están en dólares, elige «Convertir a soles»; si ya están en soles, elige «Ya están en soles». Después vuelve a generar el archivo.";
const AVISO_PRORRATA =
  "Hay ventas en dólares con los montos por confirmar: se muestran convertidas. Confírmalas en Ventas antes de usar el coeficiente.";
const AVISO_IGV =
  "Hay ventas en dólares con los montos por confirmar: se incluyen convertidas. Confírmalas en Ventas antes de declarar.";

const ANTIGUA: VentaAntigua = { serie: "F009", numero: 1, tipoCambio: "3.750", montos: ["100.00", "18.00", "118.00"] };
/** En 0.00 no hay nada que confirmar (R-8). */
const EN_CERO: VentaAntigua = { serie: "F009", numero: 2, tipoCambio: "3.750", montos: ["0.00", "0.00", "0.00"] };

/** La venta del SIRE en dólares de CA-10 y CA-13: llega en soles. */
const sireUsd = (numero: number, base = "375.00", igv = "67.50", total = "442.50"): FilaVentaSql => ({
  ...factura(numero, base, igv, total),
  moneda: "USD",
  tipoCambio: "3.750",
});

const XML_VENTA_USD = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
         xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
         xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:ID>F004-1</cbc:ID>
  <cbc:IssueDate>2026-10-20</cbc:IssueDate>
  <cbc:InvoiceTypeCode listID="0101">01</cbc:InvoiceTypeCode>
  <cbc:DocumentCurrencyCode>USD</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty><cac:Party><cac:PartyIdentification>
    <cbc:ID schemeID="6">20700000002</cbc:ID>
  </cac:PartyIdentification></cac:Party></cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty><cac:Party><cac:PartyIdentification>
    <cbc:ID schemeID="6">20700000011</cbc:ID>
  </cac:PartyIdentification></cac:Party></cac:AccountingCustomerParty>
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="USD">18.01</cbc:TaxAmount>
    <cac:TaxSubtotal>
      <cbc:TaxableAmount currencyID="USD">100.03</cbc:TaxableAmount>
      <cbc:TaxAmount currencyID="USD">18.01</cbc:TaxAmount>
      <cac:TaxCategory>
        <cbc:ID>S</cbc:ID>
        <cbc:Percent>18.00</cbc:Percent>
        <cbc:TaxExemptionReasonCode>10</cbc:TaxExemptionReasonCode>
        <cac:TaxScheme><cbc:ID>1000</cbc:ID><cbc:Name>IGV</cbc:Name><cbc:TaxTypeCode>VAT</cbc:TaxTypeCode></cac:TaxScheme>
      </cac:TaxCategory>
    </cac:TaxSubtotal>
  </cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="USD">100.03</cbc:LineExtensionAmount>
    <cbc:TaxInclusiveAmount currencyID="USD">118.04</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="USD">118.04</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
  <cac:InvoiceLine>
    <cbc:ID>1</cbc:ID>
    <cbc:InvoicedQuantity unitCode="NIU">1</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="USD">100.03</cbc:LineExtensionAmount>
    <cac:TaxTotal>
      <cbc:TaxAmount currencyID="USD">18.01</cbc:TaxAmount>
      <cac:TaxSubtotal>
        <cbc:TaxableAmount currencyID="USD">100.03</cbc:TaxableAmount>
        <cbc:TaxAmount currencyID="USD">18.01</cbc:TaxAmount>
        <cac:TaxCategory>
          <cbc:ID>S</cbc:ID>
          <cbc:Percent>18.00</cbc:Percent>
          <cbc:TaxExemptionReasonCode>10</cbc:TaxExemptionReasonCode>
          <cac:TaxScheme><cbc:ID>1000</cbc:ID><cbc:Name>IGV</cbc:Name><cbc:TaxTypeCode>VAT</cbc:TaxTypeCode></cac:TaxScheme>
        </cac:TaxCategory>
      </cac:TaxSubtotal>
    </cac:TaxTotal>
    <cac:Item><cbc:Description>Venta de prueba (PRUEBA)</cbc:Description></cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="USD">100.03</cbc:PriceAmount></cac:Price>
  </cac:InvoiceLine>
</Invoice>
`;

/** Guía 07, paso 14 (formato provisional, solo en desarrollo). */
const CSV_DE_LA_GUIA = `tipo,serie,numero,tipoDocContraparte,docContraparte,fechaEmision,moneda,tipoCambio,baseGravada,igv,exonerada,inafecta,isc,icbper,otros,total
03,B001,293,,-,2026-10-21,PEN,,40.00,7.20,0.00,0.00,0.00,0.00,0.00,47.20
03,B001,294,,-,2026-10-22,PEN,,10.00,1.80,0.00,0.00,0.00,0.00,0.00,12.00
01,F002,3,6,20700000096,2026-10-23,USD,,100.00,18.00,0.00,0.00,0.00,0.00,0.00,118.00
`;

async function capturar(page: Page, nombre: string, entera = false): Promise<void> {
  const carpeta = process.env.E2E_CAPTURAS;
  if (carpeta) await page.screenshot({ path: `${carpeta}/${nombre}.png`, fullPage: entera });
}

interface Preparado {
  estudio: Estudio;
  cliente: Cliente;
  llamadas: Api;
}

async function preparar(
  siembra: Siembra,
  sesiones: Sesiones,
  api: (s: Sesion) => Api,
  ruc: string = RUCS.contribuyente,
): Promise<Preparado> {
  const estudio = await siembra.estudio();
  const cliente = await siembra.cliente(estudio.tenantId, { ruc });
  const llamadas = api(await sesiones.entrar(estudio.dueno));
  await llamadas.cargarCredenciales(cliente.id);
  return { estudio, cliente, llamadas };
}

async function abrirVentas(
  sesiones: Sesiones,
  { estudio, cliente }: Preparado,
  ventana: { width: number; height: number } = ESCRITORIO,
): Promise<Page> {
  const { page } = await sesiones.paginaDe(estudio.dueno);
  await page.setViewportSize(ventana);
  await page.goto(rutaVentas(cliente.id, PERIODO));
  await expect(page.getByRole("table", { name: "Ventas del periodo" })).toBeVisible();
  return page;
}

const apiVentas = (cliente: Cliente): string => `/clientes/${cliente.id}/periodos/${PERIODO}/ventas`;

interface VentaLeida {
  id: string;
  serie: string;
  numero: string;
  moneda: string;
  tipoCambio: string | null;
  baseGravada: string;
  igv: string;
  total: string;
  estadoMontos: string;
  version: number;
}

async function ventaDe({ llamadas, cliente }: Preparado, comprobante: string): Promise<VentaLeida> {
  const r = await llamadas.exigir<{ filas: VentaLeida[] }>("GET", `${apiVentas(cliente)}?pagina=1&tamano=50`);
  const v = r.filas.find((f) => `${f.serie}-${f.numero}` === comprobante);
  if (v === undefined) throw new Error(`No está la venta ${comprobante}.`);
  return v;
}

const guardada = (v: VentaLeida): (string | null)[] => [v.baseGravada, v.igv, v.total, v.moneda, v.tipoCambio, v.estadoMontos];

/** La tarjeta «Resumen» (con el panel abierto hay además «Resumen de cambios del archivo»). */
const regionResumen = (page: Page): Locator => page.getByRole("region", { name: "Resumen", exact: true });

/** La fila del comprobante exacto. */
const fila = (page: Page, comprobante: string): Locator =>
  filaDeVenta(page, comprobante).filter({ hasText: new RegExp(`${comprobante}(?!\\d)`) });

/** Base gravada, IGV y total de la fila, con sus rótulos (la columna 6 en adelante son los montos). */
async function esperarMontos(page: Page, comprobante: string, base: string, igv: string, total: string): Promise<void> {
  const celdas = fila(page, comprobante).getByRole("cell");
  await expect(celdas.nth(6)).toHaveText(base);
  await expect(celdas.nth(7)).toHaveText(igv);
  await expect(celdas.last()).toContainText(total);
}

const botonMas = (page: Page, comprobante: string): Locator =>
  fila(page, comprobante).getByRole("button", { name: `Más acciones de ${comprobante}`, exact: true });

async function elegir(page: Page, comprobante: string, accion: string): Promise<void> {
  await botonMas(page, comprobante).click();
  await page.getByRole("menuitem", { name: accion, exact: true }).click();
}

async function opciones(page: Page, comprobante: string): Promise<string[]> {
  await botonMas(page, comprobante).click();
  await expect(page.getByRole("menu")).toBeVisible();
  const nombres = await page.getByRole("menuitem").allTextContents();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  return nombres;
}

/** Las filas «casillero | antes | después» de la confirmación. */
async function esperarAntesDespues(
  dialogo: Locator,
  filas: readonly (readonly [string, string, string])[],
): Promise<void> {
  for (const [casillero, antes, despues] of filas) {
    const linea = dialogo
      .getByRole("row")
      .filter({ has: dialogo.page().getByRole("rowheader", { name: casillero, exact: true }) });
    await expect(linea.getByRole("cell")).toHaveText([antes, despues]);
  }
}

async function esperarVistaSoles(form: Locator, montos: readonly string[]): Promise<void> {
  const vista = form.getByRole("region", { name: "Se guardará en soles" });
  await expect(vista.getByRole("definition")).toHaveText(montos.map((m) => `S/ ${m}`));
}

interface Alta {
  tipo: string;
  serie: string;
  numero: string;
  tipoCambio: string;
  base: string;
  igv: string;
  total: string;
  exportacion?: string;
  /** La factura y la nota llevan cliente (guía 10); la exportación, no. */
  conCliente?: boolean;
}

async function llenarCliente(form: Locator): Promise<void> {
  await form.getByLabel("Tipo de documento", { exact: true }).fill("6");
  await form.getByLabel("Documento", { exact: true }).fill("20700000011");
  await form.getByLabel("Nombre o razón social del cliente").fill("PRUEBA CLIENTE S.A.C.");
}

/** Llena «Agregar venta» en dólares (sin guardar). */
async function llenarAlta(page: Page, v: Alta): Promise<Locator> {
  await page.getByRole("button", { name: "Agregar venta manual" }).click();
  const form = page.getByRole("form", { name: "Agregar venta" });
  await form.getByLabel("Tipo", { exact: true }).fill(v.tipo);
  await form.getByLabel("Serie", { exact: true }).fill(v.serie);
  await form.getByLabel("Número", { exact: true }).fill(v.numero);
  await form.getByLabel("Fecha de emisión", { exact: true }).fill("2026-10-20");
  await form.getByRole("combobox", { name: "Moneda" }).selectOption("USD");
  await form.getByLabel("Tipo de cambio", { exact: true }).fill(v.tipoCambio);
  await form.getByLabel("Base gravada", { exact: true }).fill(v.base);
  await form.getByLabel("IGV", { exact: true }).fill(v.igv);
  if (v.exportacion !== undefined) {
    await form.getByRole("button", { name: "Exportación, IVAP y descuentos" }).click();
    await form.getByLabel("Exportación", { exact: true }).fill(v.exportacion);
  }
  await form.getByLabel("Total", { exact: true }).fill(v.total);
  if (v.conCliente) await llenarCliente(form);
  return form;
}

const guardarAlta = async (page: Page, form: Locator): Promise<void> => {
  await form.getByRole("button", { name: "Agregar", exact: true }).click();
  await expect(form).toHaveCount(0);
  await expect(estado(page, "Venta agregada.").first()).toBeVisible();
};

/** Las líneas del TXT de la última versión de ventas. */
async function lineasDelArchivo({ llamadas, cliente }: Preparado): Promise<string[]> {
  const lista = await llamadas.versionesArchivo(cliente.id, PERIODO, "ventas");
  const ultima = [...lista].sort((a, b) => b.version - a.version)[0]!;
  const zip = await llamadas.descargarZip(cliente.id, PERIODO, ultima.id, "ventas");
  return lineasDe(primeraEntradaZip(zip).bytes).map((l) => l.toString());
}

/** Los montos con dos decimales de la línea de un comprobante. */
function lineaDe(lineas: readonly string[], serie: string, numero: number): string {
  // Campos 8 y 9 del RVIE: serie y número (el comprobante que modifica una nota va al final y no cuenta).
  const halladas = lineas.filter((l) => {
    const campos = l.split("|");
    return campos[7] === serie && Number(campos[8]) === numero;
  });
  expect(halladas, `${serie}-${numero}`).toHaveLength(1);
  return halladas[0]!;
}

async function generar(page: Page, panel: Locator): Promise<void> {
  await expect(panel.getByText("El archivo está listo para generarse.")).toBeVisible();
  await botonGenerar(panel).click();
  await expect(estado(page, "Archivo generado.")).toHaveCount(1, { timeout: 30_000 });
}

async function reabrir(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Reabrir", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Confirmar" }).click();
  await expect(estado(page, "Periodo reabierto.")).toHaveCount(1);
}

const sinDesborde = async (page: Page, ancho: number): Promise<void> => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(ancho);
};

/** Los 11 meses anteriores de la ventana, en 0.00 a mano. */
async function mesesEnCero(llamadas: Api, clienteId: string): Promise<void> {
  const meses = ["202511", "202512", ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((m) => `20260${m}`)];
  for (const mes of meses) {
    await llamadas.exigir("PUT", `${apiProrrata(clienteId)}/meses/${mes}`, {
      gravadas: "0.00",
      exportaciones: "0.00",
      noGravadas: "0.00",
      motivo: "Sin operaciones",
      version: 0,
    });
  }
}

test.describe("E-18c · ventas en dólares con los montos en soles", () => {
  test("CA-11: alta desde el cruce SOL y a mano, con la vista en soles; resumen y TXT", async ({
    siembra,
    sesiones,
    api,
    vigilancia,
  }) => {
    vigilancia.permitirError(/400/);
    const preparado = await preparar(siembra, sesiones, api);
    await preparado.llamadas.descargar(preparado.cliente.id, PERIODO, "ventas");
    const page = await abrirVentas(sesiones, preparado);
    const tarjeta = tarjetaSol(page);
    await tarjeta.getByRole("button", { name: "Cruzar con SOL" }).click();
    const faltantes = tarjeta.getByRole("list", { name: "Emitidos en SOL que faltan en la propuesta" });
    const f0023 = faltantes.getByRole("listitem").filter({ hasText: "F002-3" });
    await expect(f0023).toHaveCount(1, { timeout: 30_000 });

    // 1. Guía 07, paso 13: desde el cruce el formulario trae los dólares de SOL y muestra los soles antes de guardar.
    await f0023.getByRole("button", { name: "Agregar", exact: true }).click();
    let form = page.getByRole("form", { name: "Agregar venta" });
    await expect(form.getByRole("combobox", { name: "Moneda" })).toHaveValue("USD");
    await expect(form.getByLabel("Tipo de cambio", { exact: true })).toHaveValue("3.752");
    await expect(form.getByLabel("Base gravada", { exact: true })).toHaveValue("100.00");
    await expect(form.getByLabel("IGV", { exact: true })).toHaveValue("18.00");
    await expect(form.getByLabel("Total", { exact: true })).toHaveValue("118.00");
    await expect(form).toContainText(
      "Escribe los montos en dólares, tal como figuran en el comprobante. Se guardarán en soles.",
    );
    await esperarVistaSoles(form, ["375.20", "67.54", "442.74"]);
    // El cruce (035) no prellena el nombre del cliente aunque SOL lo da: se escribe, como pide el formulario.
    await expect(form.getByLabel("Nombre o razón social del cliente")).toHaveValue("");
    await form.getByLabel("Nombre o razón social del cliente").fill("PRUEBA PROVEEDOR MIXTO S.A.C.");
    await capturar(page, "1366-alta-cruce", true);
    await guardarAlta(page, form);
    await esperarMontos(page, "F002-3", "375.20", "67.54", "442.74");
    await expect(fila(page, "F002-3")).toContainText("en soles");
    await expect(fila(page, "F002-3")).not.toContainText("Por confirmar");
    expect(guardada(await ventaDe(preparado, "F002-3"))).toEqual(["375.20", "67.54", "442.74", "USD", "3.752", "en_soles"]);
    await expect(faltantes.getByRole("listitem").filter({ hasText: "F002-3" })).toHaveCount(0);

    // 2. CA-11 desde el cruce: con US$ 100.03 + 18.01 a 3.750. Antes se quita la anterior y vuelve a la lista de faltantes.
    await fila(page, "F002-3").getByRole("button", { name: "Quitar" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Confirmar" }).click();
    await expect(estado(page, "Venta quitada.")).toHaveCount(1);
    await f0023.getByRole("button", { name: "Agregar", exact: true }).click();
    form = page.getByRole("form", { name: "Agregar venta" });
    await form.getByLabel("Tipo de cambio", { exact: true }).fill("3.750");
    await form.getByLabel("Base gravada", { exact: true }).fill("100.03");
    await form.getByLabel("IGV", { exact: true }).fill("18.01");
    await form.getByLabel("Total", { exact: true }).fill("118.04");
    await form.getByLabel("Nombre o razón social del cliente").fill("PRUEBA PROVEEDOR MIXTO S.A.C.");
    await esperarVistaSoles(form, ["375.11", "67.54", "442.65"]);
    await guardarAlta(page, form);
    await esperarMontos(page, "F002-3", "375.11", "67.54", "442.65");
    expect(guardada(await ventaDe(preparado, "F002-3"))).toEqual(["375.11", "67.54", "442.65", "USD", "3.750", "en_soles"]);

    // 3. A mano. Sin tipo de cambio no se guarda (y el servidor responde 400).
    const alta: Alta = {
      tipo: "01",
      serie: "F004",
      numero: "1",
      tipoCambio: "",
      base: "100.03",
      igv: "18.01",
      total: "118.04",
      conCliente: true,
    };
    form = await llenarAlta(page, alta);
    await form.getByRole("button", { name: "Agregar", exact: true }).click();
    await expect(form.getByText("Ingresa el tipo de cambio: es obligatorio en una venta en USD.")).toBeVisible();
    const sinTc = await preparado.llamadas.pedir("POST", apiVentas(preparado.cliente), {
      tipo: "01",
      serie: "F004",
      numero: "1",
      fechaEmision: "2026-10-20",
      moneda: "USD",
      docContraparte: "-",
      baseGravada: "100.03",
      igv: "18.01",
      exonerada: "0.00",
      inafecta: "0.00",
      isc: "0.00",
      icbper: "0.00",
      otros: "0.00",
      total: "118.04",
    });
    expect(sinTc.status).toBe(400);
    await form.getByLabel("Tipo de cambio", { exact: true }).fill("3.750");
    await esperarVistaSoles(form, ["375.11", "67.54", "442.65"]);
    await guardarAlta(page, form);
    await esperarMontos(page, "F004-1", "375.11", "67.54", "442.65");

    // Exportación de US$ 533.33 → 1999.99.
    form = await llenarAlta(page, {
      tipo: "01",
      serie: "F004",
      numero: "2",
      tipoCambio: "3.750",
      base: "0.00",
      igv: "0.00",
      exportacion: "533.33",
      total: "533.33",
    });
    await esperarVistaSoles(form, ["1,999.99", "1,999.99"]);
    await guardarAlta(page, form);
    expect((await ventaDe(preparado, "F004-2")).total).toBe("1999.99");

    // Nota de −20.00 − 3.60 → −75.00 − 13.50.
    form = await llenarAlta(page, {
      tipo: "07",
      serie: "FC04",
      numero: "1",
      tipoCambio: "3.750",
      base: "-20.00",
      igv: "-3.60",
      total: "-23.60",
      conCliente: true,
    });
    await form.getByLabel("Fecha del documento modificado").fill("2026-10-20");
    await form.getByLabel("Tipo del documento modificado").fill("01");
    await form.getByLabel("Serie del documento modificado").fill("F004");
    await form.getByLabel("Número del documento modificado").fill("1");
    await esperarVistaSoles(form, ["-75.00", "-13.50", "-88.50"]);
    await guardarAlta(page, form);
    expect(guardada(await ventaDe(preparado, "FC04-1"))).toEqual(["-75.00", "-13.50", "-88.50", "USD", "3.750", "en_soles"]);

    // 4. El resumen suma los soles: 1385.00 + 375.11 + 375.11 − 75.00 de base; 249.30 + 67.54 + 67.54 − 13.50 de IGV.
    const total = totalDelResumen(page);
    await expect(total.nth(0)).toHaveText("14");
    await expect(total).toContainText(["14", "2060.22", "370.88"]);
    await expect(regionResumen(page)).toContainText("1999.99");
    await expect(total.last()).toHaveText("4581.09");
    await expect(regionResumen(page)).not.toContainText("por confirmar");
    await capturar(page, "1366-ca11-resumen", true);

    // 5. TXT: la F002-2 (sin tipo de cambio) se excluye desde el previo y las agregadas van en soles.
    const panel = await abrirPanelArchivo(page);
    await expect(erroresDe(panel).getByText("F002-2 ·")).toHaveCount(1);
    await panel.getByRole("button", { name: "Excluir la venta F002-2" }).click();
    const excluir = dialogoExcluir(page, "F002-2");
    await campoMotivo(excluir).fill("Sin tipo de cambio: se corrige en facturación");
    await confirmar(excluir).click();
    await capturar(page, "1366-ca11-previo");
    await generar(page, panel);
    const lineas = await lineasDelArchivo(preparado);
    for (const [serie, numero] of [["F002", 3], ["F004", 1]] as const) {
      const l = lineaDe(lineas, serie, numero);
      expect(l).toContain("|375.11|");
      expect(l).toContain("|67.54|");
      expect(l).toContain("|442.65|USD|3.750|");
    }
    expect(lineaDe(lineas, "F004", 2)).toContain("|1999.99|USD|3.750|");
    const nota = lineaDe(lineas, "FC04", 1);
    for (const cifra of ["|-75.00|", "|-13.50|", "|-88.50|USD|3.750|"]) expect(nota).toContain(cifra);
  });

  test("CA-12: antigua «Por confirmar» bloquea; convertir, volver al original y «Ya están en soles», sin recargar", async ({
    siembra,
    sesiones,
    api,
  }, testInfo) => {
    const preparado = await preparar(siembra, sesiones, api, RUCS.generico);
    await sembrarVentas(preparado.cliente, PERIODO, [boleta("B001", 290)]);
    await sembrarVentasAntiguas(preparado.cliente, PERIODO, [ANTIGUA, EN_CERO]);
    const page = await abrirVentas(sesiones, preparado);

    const porConfirmar = async (): Promise<void> => {
      await expect(fila(page, "F009-1")).toContainText("Por confirmar");
      await expect(fila(page, "F009-1")).toContainText("en dólares");
      await expect(fila(page, "F009-1")).toContainText("en US$");
      await esperarMontos(page, "F009-1", "100.00", "18.00", "118.00");
      await expect(regionResumen(page)).toContainText(AVISO_POR_CONFIRMAR);
      // Mientras tanto el resumen la convierte: 100.00 + 375.00.
      await expect(totalDelResumen(page).nth(1)).toHaveText("475.00");
      await expect(totalDelResumen(page).last()).toHaveText("560.50");
    };
    const confirmada = async (base: string, igv: string, total: string, resumen: string): Promise<void> => {
      await expect(fila(page, "F009-1")).not.toContainText("Por confirmar");
      await esperarMontos(page, "F009-1", base, igv, total);
      await expect(fila(page, "F009-1")).toContainText("en soles");
      await expect(regionResumen(page)).not.toContainText("por confirmar");
      await expect(totalDelResumen(page).last()).toHaveText(resumen);
      await expect(fila(page, "F009-1").getByText("Corregida", { exact: true })).toHaveCount(0);
    };

    await porConfirmar();
    // En 0.00 no hay nada que confirmar.
    await expect(fila(page, "F009-2")).not.toContainText("Por confirmar");
    expect(await opciones(page, "F009-1")).toEqual(["Convertir a soles", "Ya están en soles", "Poner en 0.00", "Historial"]);
    await capturar(page, "1366-ca12-por-confirmar", true);

    const descarga = page.waitForEvent("download");
    await botonExportar(page).click();
    const xlsx = testInfo.outputPath("ventas.xlsx");
    await (await descarga).saveAs(xlsx);
    const hoja = porTitulo(leerXlsx(xlsx).filas[0] ?? []);
    expect(hoja.find((f) => f["Serie"] === "F009" && f["Número"] === "1")).toMatchObject({
      "Base gravada": "100.00",
      Total: "118.00",
      "Moneda de los montos": "Por confirmar",
    });
    await fila(page, "F009-1").getByRole("button", { name: "Ver comprobante F009-1" }).click();
    const lupa = page.getByRole("dialog", { name: "Comprobante de venta F009-1" });
    await expect(lupa).toContainText("Montos en dólares, por confirmar");
    await page.keyboard.press("Escape");
    await expect(lupa).toBeHidden();

    const panel = await abrirPanelArchivo(page);
    const bloqueado = async (): Promise<void> => {
      await expect(panel.getByText("El archivo no se puede generar todavía.")).toBeVisible();
      await expect(botonGenerar(panel)).toBeDisabled();
      await expect(erroresDe(panel)).toContainText("Falta confirmar si los montos están en soles");
      await expect(erroresDe(panel).getByText("F009-1 ·")).toHaveCount(1);
      await expect(erroresDe(panel).getByText("F009-2 ·")).toHaveCount(0);
    };
    const apto = async (): Promise<void> => {
      await expect(panel.getByText("El archivo está listo para generarse.")).toBeVisible();
      await expect(botonGenerar(panel)).toBeEnabled();
    };
    await bloqueado();
    await expect(panel).toContainText(AYUDA_POR_CONFIRMAR);
    await capturar(page, "1366-ca12-previo-bloqueado");

    // «Convertir a soles»: antes → después y nada cambia hasta confirmar.
    await elegir(page, "F009-1", "Convertir a soles");
    const convertir = page.getByRole("alertdialog", { name: "Convertir a soles" });
    await esperarAntesDespues(convertir, [
      ["Base gravada", "US$ 100.00", "S/ 375.00"],
      ["IGV", "US$ 18.00", "S/ 67.50"],
      ["Total", "US$ 118.00", "S/ 442.50"],
    ]);
    expect((await ventaDe(preparado, "F009-1")).version).toBe(1);
    await capturar(page, "1366-ca12-convertir");
    await convertir.getByRole("button", { name: "Sí, convertir a soles" }).click();
    await expect(estado(page, "Montos convertidos a soles.")).toHaveCount(1);
    await confirmada("375.00", "67.50", "442.50", "560.50");
    await apto();

    // «Volver al original» se ofrece sin ser «Corregida», y la deja otra vez por confirmar.
    expect(await opciones(page, "F009-1")).toContain("Volver al original");
    await elegir(page, "F009-1", "Volver al original");
    const volver = page.getByRole("alertdialog", { name: "Volver al original F009-1" });
    await expect(volver).toContainText("El original tiene los montos en dólares: la venta vuelve a esos montos.");
    await expect(volver).toContainText("Quedará «Por confirmar» y no podrás generar el archivo hasta confirmarla.");
    await capturar(page, "1366-ca12-volver");
    await volver.getByRole("button", { name: "Confirmar" }).click();
    await expect(estado(page, "Venta devuelta al original.")).toHaveCount(1);
    await porConfirmar();
    await bloqueado();

    // «Ya están en soles»: las cifras no cambian y dejan de multiplicarse.
    await elegir(page, "F009-1", "Ya están en soles");
    const yaSoles = page.getByRole("alertdialog", { name: "Ya están en soles" });
    await esperarAntesDespues(yaSoles, [
      ["Base gravada", "S/ 375.00", "S/ 100.00"],
      ["Total", "S/ 442.50", "S/ 118.00"],
    ]);
    await yaSoles.getByRole("button", { name: "Sí, ya están en soles" }).click();
    await expect(estado(page, "Montos confirmados en soles.")).toHaveCount(1);
    await confirmada("100.00", "18.00", "118.00", "236.00");
    await apto();

    expect(await opciones(page, "F009-1")).toContain("Volver al original");
    await elegir(page, "F009-1", "Volver al original");
    await page.getByRole("alertdialog", { name: "Volver al original F009-1" }).getByRole("button", { name: "Confirmar" }).click();
    await porConfirmar();
    await bloqueado();

    // Confirmada de nuevo, el archivo la lleva en soles.
    await elegir(page, "F009-1", "Convertir a soles");
    await page
      .getByRole("alertdialog", { name: "Convertir a soles" })
      .getByRole("button", { name: "Sí, convertir a soles" })
      .click();
    await confirmada("375.00", "67.50", "442.50", "560.50");
    await elegir(page, "F009-1", "Historial");
    const historial = page.getByRole("dialog", { name: "Historial de F009-1" });
    await expect(historial.getByRole("listitem")).toHaveCount(6);
    for (const texto of ["Convertida a soles", "Vuelta al original", "Confirmada en soles", "US$ 100.00", "S/ 375.00"]) {
      await expect(historial).toContainText(texto);
    }
    await capturar(page, "1366-ca12-historial");
    await historial.getByRole("button", { name: "Cerrar" }).first().click();
    await generar(page, panel);
    const linea = lineaDe(await lineasDelArchivo(preparado), "F009", 1);
    expect(linea).toContain("|375.00|");
    expect(linea).toContain("|67.50|");
    expect(linea).toContain("|442.50|USD|3.750|");
  });

  test("CA-13 y CA-14: la del SIRE se corrige en soles y vuelve; «por confirmar» y sin TC dan 409", async ({
    siembra,
    sesiones,
    api,
    vigilancia,
  }) => {
    vigilancia.permitirError(/409/);
    const preparado = await preparar(siembra, sesiones, api, RUCS.generico);
    await sembrarVentas(preparado.cliente, PERIODO, [sireUsd(70), { ...factura(71, "100.00", "18.00", "118.00"), moneda: "USD" }]);
    const page = await abrirVentas(sesiones, preparado);
    await esperarMontos(page, "F001-70", "375.00", "67.50", "442.50");

    const panel = await abrirPanelArchivo(page);
    // La F001-71 (sin tipo de cambio) bloquea: se excluye para ver las cifras de la F001-70.
    await panel.getByRole("button", { name: "Excluir la venta F001-71" }).click();
    const excluir = dialogoExcluir(page, "F001-71");
    await campoMotivo(excluir).fill("Sin tipo de cambio");
    await confirmar(excluir).click();
    await expect(panel.getByText("El archivo está listo para generarse.")).toBeVisible();

    await elegir(page, "F001-70", "Corregir montos");
    const d = page.getByRole("dialog", { name: "Corregir montos F001-70" });
    await expect(d).toContainText(
      "Escribe los montos en soles (S/), como los declara el archivo. El comprobante está en dólares, tipo de cambio 3.750: la moneda y el tipo de cambio no cambian.",
    );
    await d.getByLabel("Base gravada", { exact: true }).fill("370.00");
    await d.getByLabel("IGV", { exact: true }).fill("66.60");
    await expect(d.locator("dt", { hasText: "Total nuevo" }).locator("+ dd")).toHaveText("436.60");
    await capturar(page, "1366-ca13-corregir");
    await d.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(estado(page, "Venta corregida.")).toHaveCount(1);
    await esperarMontos(page, "F001-70", "370.00", "66.60", "436.60");
    expect(guardada(await ventaDe(preparado, "F001-70"))).toEqual(["370.00", "66.60", "436.60", "USD", "3.750", "en_soles"]);
    await expect(totalDelResumen(page).last()).toHaveText("436.60");
    const cambios = panel.getByRole("region", { name: "Resumen de cambios" });
    await expect(cambios).toContainText("-0.90");
    await expect(cambios.locator("dt", { hasText: "Modificadas" }).locator("+ dd")).toHaveText("1");
    await capturar(page, "1366-ca13-impacto");
    await generar(page, panel);
    expect(lineaDe(await lineasDelArchivo(preparado), "F001", 70)).toContain("|436.60|USD|3.750|");

    await reabrir(page);
    await elegir(page, "F001-70", "Volver al original");
    await page.getByRole("alertdialog", { name: "Volver al original F001-70" }).getByRole("button", { name: "Confirmar" }).click();
    await expect(estado(page, "Venta devuelta al original.")).toHaveCount(1);
    await esperarMontos(page, "F001-70", "375.00", "67.50", "442.50");

    // «Por confirmar» y sin tipo de cambio: ni se ofrece ni se escribe.
    await sembrarVentasAntiguas(preparado.cliente, PERIODO, [ANTIGUA]);
    await page.reload();
    await expect(fila(page, "F009-1")).toContainText("Por confirmar");
    expect(await opciones(page, "F009-1")).not.toContain("Corregir montos");
    await botonRestaurar(page, "F001-71").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Confirmar" }).click();
    await expect(estado(page, "Venta restaurada.")).toHaveCount(1);
    expect(await opciones(page, "F001-71")).not.toContain("Corregir montos");
    const montos = {
      baseGravada: "90.00",
      igv: "16.20",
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
    };
    for (const [comprobante, codigo] of [
      ["F009-1", "montos_sin_confirmar"],
      ["F001-71", "venta_sin_tipo_cambio"],
    ] as const) {
      const v = await ventaDe(preparado, comprobante);
      const ruta = `${apiVentas(preparado.cliente)}/${v.id}/corregir`;
      for (const [url, cuerpo] of [
        [ruta, { versionBase: v.version, montos }],
        [`${ruta}/vista`, { montos }],
      ] as const) {
        const r = await preparado.llamadas.pedir("POST", url, cuerpo);
        expect(r.status, url).toBe(409);
        expect(r.cuerpo).toMatchObject({ codigo });
      }
      expect((await ventaDe(preparado, comprobante)).version).toBe(v.version);
    }
  });

  test("CA-14: IGV de 67.45 a 67.59 sobre 375.11 pasa y 67.44 o 67.60 no; 0.50 + 0.10 = 0.59 se corrige a 0.60", async ({
    siembra,
    sesiones,
    api,
  }) => {
    const preparado = await preparar(siembra, sesiones, api, RUCS.generico);
    await sembrarVentas(preparado.cliente, PERIODO, [
      sireUsd(81, "375.11", "67.45", "442.56"),
      sireUsd(82, "375.11", "67.59", "442.70"),
      sireUsd(83, "375.11", "67.44", "442.55"),
      sireUsd(84, "375.11", "67.60", "442.71"),
      sireUsd(85, "0.50", "0.10", "0.59"),
    ]);
    const page = await abrirVentas(sesiones, preparado);
    await expect(fila(page, "F001-85")).toContainText("No cuadra");
    const panel = await abrirPanelArchivo(page);
    const errores = erroresDe(panel);
    for (const malo of ["F001-83", "F001-84", "F001-85"]) await expect(errores.getByText(`${malo} ·`)).toHaveCount(1);
    for (const bueno of ["F001-81", "F001-82"]) await expect(errores.getByText(`${bueno} ·`)).toHaveCount(0);

    // Con los mismos montos, «Guardar» deja el total en la suma.
    await elegir(page, "F001-85", "Corregir montos");
    const d = page.getByRole("dialog", { name: "Corregir montos F001-85" });
    await expect(d.locator("dt", { hasText: "Total nuevo" }).locator("+ dd")).toHaveText("0.60");
    await d.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(estado(page, "Venta corregida.")).toHaveCount(1);
    await esperarMontos(page, "F001-85", "0.50", "0.10", "0.60");
    await expect(fila(page, "F001-85")).not.toContainText("No cuadra");
    await expect(errores.getByText("F001-85 ·")).toHaveCount(0);
    await expect(errores.getByText("F001-83 ·")).toHaveCount(1);
  });

  test("CA-10: la venta del SIRE suma en soles; prorrata 75,00 %, IGV 67.50, impacto −67.50 y la misma línea", async ({
    siembra,
    sesiones,
    api,
  }) => {
    const preparado = await preparar(siembra, sesiones, api, RUCS.generico);
    const { cliente, llamadas } = preparado;
    await siembra.comprasPorSql(cliente.id, PERIODO, 1);
    await sembrarVentas(cliente, PERIODO, [
      sireUsd(70),
      { ...boleta("B001", 1), baseGravada: "0.00", igv: "0.00", exonerada: "125.00", total: "125.00" },
    ]);
    await mesesEnCero(llamadas, cliente.id);
    const page = await abrirVentas(sesiones, preparado);

    const fila01 = regionResumen(page)
      .getByRole("row")
      .filter({ has: page.getByRole("rowheader", { name: "01", exact: true }) })
      .getByRole("cell");
    await expect(fila01).toHaveText(["1", "375.00", "67.50", "0.00", "0.00", "0.00", "0.00", "0.00", "442.50"]);
    await expect(totalDelResumen(page).last()).toHaveText("567.50");

    const panel = await abrirPanelArchivo(page);
    await generar(page, panel);
    const antes = lineaDe(await lineasDelArchivo(preparado), "F001", 70);
    for (const cifra of ["|375.00|", "|67.50|", "|442.50|USD|3.750|"]) expect(antes).toContain(cifra);
    await reabrir(page);

    await botonExcluir(page, "F001-70").click();
    const excluir = dialogoExcluir(page, "F001-70");
    await campoMotivo(excluir).fill("Prueba del impacto");
    await confirmar(excluir).click();
    await expect(estado(page, "Venta excluida del archivo.")).toHaveCount(1);
    const cambios = panel.getByRole("region", { name: "Resumen de cambios" });
    await expect(cambios).toContainText("-67.50");
    await expect(cambios).not.toContainText("253.13");
    await capturar(page, "1366-ca10-impacto");
    await botonRestaurar(page, "F001-70").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Confirmar" }).click();
    await expect(estado(page, "Venta restaurada.")).toHaveCount(1);

    // La prorrata, navegando desde el cliente como lo haría el contador.
    await page.goto(rutaProrrata(cliente.id));
    await selectorMes(page).selectOption(PERIODO);
    await expect(tarjetaCoeficiente(page)).toContainText("75,00 %");
    await expect(valorIgv(page, "IGV de ventas")).toHaveText("67.50");
    await expect(filaMes(page, PERIODO)).toContainText("375.00");
    await expect(filaMes(page, PERIODO)).toContainText("125.00");
    await expect(tarjetaIgv(page)).not.toContainText("por confirmar");
    await capturar(page, "1366-ca10-prorrata", true);
  });

  test("CA-10: boletas USD de 442.50 y 699.99 no exigen cliente; la de 700.00, sí", async ({ siembra, sesiones, api }) => {
    const preparado = await preparar(siembra, sesiones, api, RUCS.generico);
    const usd = (numero: number, base: string, igv: string, total: string): FilaVentaSql => ({
      ...boleta("B005", numero),
      baseGravada: base,
      igv,
      total,
      moneda: "USD",
      tipoCambio: "3.750",
    });
    await sembrarVentas(preparado.cliente, PERIODO, [
      usd(1, "375.00", "67.50", "442.50"),
      usd(2, "593.21", "106.78", "699.99"),
      usd(3, "593.22", "106.78", "700.00"),
    ]);
    const page = await abrirVentas(sesiones, preparado);
    const panel = await abrirPanelArchivo(page);
    const errores = erroresDe(panel);
    // La de 700.00 pide nombre, tipo y número de documento (guía 10); las otras dos, nada.
    await expect(errores.getByText("B005-3 ·")).toHaveCount(3);
    await expect(errores).toContainText("nombreContraparte es obligatorio");
    await expect(errores).not.toContainText("B005-1");
    await expect(errores).not.toContainText("B005-2");

    // En el alta, el umbral se mira sobre los soles: US$ 100.00 (375.00) no marca el nombre; US$ 200.00 (750.00), sí.
    const form = await llenarAlta(page, {
      tipo: "03",
      serie: "B006",
      numero: "1",
      tipoCambio: "3.750",
      base: "100.00",
      igv: "0.00",
      total: "100.00",
    });
    await esperarVistaSoles(form, ["375.00", "375.00"]);
    const ayuda = form.getByText("Obligatorio en facturas y en boletas de S/ 700.00 o más, salvo en exportaciones.");
    const faltante = form.getByText(/^Falta el nombre del cliente: este comprobante lo exige/);
    const marcado = form.locator("label", { hasText: "Nombre o razón social del cliente" });
    await expect(marcado).not.toContainText("*");
    await expect(ayuda).toBeVisible();
    await form.getByLabel("Base gravada", { exact: true }).fill("200.00");
    await form.getByLabel("Total", { exact: true }).fill("200.00");
    await esperarVistaSoles(form, ["750.00", "750.00"]);
    await expect(marcado).toContainText("*");
    await expect(faltante).toBeVisible();
  });

  test("CA-15: lupa de ventas con el XML en dólares, corrigiendo sin recargar", async ({ siembra, sesiones, api }) => {
    const preparado = await preparar(siembra, sesiones, api);
    await preparado.llamadas.exigir("POST", apiVentas(preparado.cliente), {
      tipo: "01",
      serie: "F004",
      numero: "1",
      fechaEmision: "2026-10-20",
      moneda: "USD",
      tipoCambio: "3.750",
      tipoDocContraparte: "6",
      docContraparte: "20700000011",
      baseGravada: "100.03",
      igv: "18.01",
      exonerada: "0.00",
      inafecta: "0.00",
      isc: "0.00",
      icbper: "0.00",
      otros: "0.00",
      total: "118.04",
    });
    const page = await abrirVentas(sesiones, preparado);
    await esperarMontos(page, "F004-1", "375.11", "67.54", "442.65");

    const abrirLupa = async (): Promise<Locator> => {
      await fila(page, "F004-1").getByRole("button", { name: "Ver comprobante F004-1" }).click();
      const lupa = page.getByRole("dialog", { name: "Comprobante de venta F004-1" });
      await expect(lupa).toBeVisible();
      return lupa;
    };
    const tabla = (lupa: Locator): Locator => lupa.getByRole("table", { name: "Comparación por columna entre el SIRE y el XML" });
    const columna = (lupa: Locator, nombre: string): Locator =>
      tabla(lupa)
        .getByRole("row")
        .filter({ has: page.getByRole("rowheader", { name: nombre, exact: true }) })
        .getByRole("cell");

    let lupa = await abrirLupa();
    await lupa
      .getByLabel("Subir XML")
      .setInputFiles({ name: "usd.xml", mimeType: "text/xml", buffer: Buffer.from(XML_VENTA_USD) });
    await expect(lupa.getByText("XML subido.", { exact: true })).toBeVisible();
    await expect(lupa.getByText("Convertido con el tipo de cambio 3.750")).toBeVisible();
    await expect(columna(lupa, "Base gravada (DG)")).toHaveText(["375.11", "375.11US$ 100.03", "Coincide"]);
    await expect(columna(lupa, "IGV")).toHaveText(["67.54", "67.54US$ 18.01", "Coincide"]);
    await expect(columna(lupa, "Total")).toHaveText(["442.65", "442.65US$ 118.04", "Coincide"]);
    await expect(tabla(lupa).getByText("Difiere", { exact: true })).toHaveCount(0);
    await expect(lupa.getByText("Los montos de los ítems están en dólares (US$).")).toBeVisible();
    await expect(lupa).toContainText("Montos en soles");
    await capturar(page, "1366-ca15-lupa");
    await page.keyboard.press("Escape");
    await expect(lupa).toBeHidden();

    for (const [base, total, difiere] of [
      ["375.12", "442.66", 0],
      ["375.13", "442.67", 1],
    ] as const) {
      await elegir(page, "F004-1", "Corregir montos");
      const d = page.getByRole("dialog", { name: "Corregir montos F004-1" });
      await d.getByLabel("Base gravada", { exact: true }).fill(base);
      await expect(d.locator("dt", { hasText: "Total nuevo" }).locator("+ dd")).toHaveText(total);
      await d.getByRole("button", { name: "Guardar", exact: true }).click();
      await expect(d).toHaveCount(0);
      await esperarMontos(page, "F004-1", base, "67.54", total);
      lupa = await abrirLupa();
      await expect(columna(lupa, "Base gravada (DG)")).toHaveText([base, "375.11US$ 100.03", difiere ? "Difiere" : "Coincide"]);
      await expect(columna(lupa, "Total")).toHaveText([total, "442.65US$ 118.04", "Coincide"]);
      await expect(tabla(lupa).getByText("Difiere", { exact: true })).toHaveCount(difiere);
      await capturar(page, `1366-ca15-${base}`);
      await page.keyboard.press("Escape");
      await expect(lupa).toBeHidden();
    }

    await page.setViewportSize(MOVIL);
    lupa = await abrirLupa();
    await columna(lupa, "Base gravada (DG)").first().scrollIntoViewIfNeeded();
    await sinDesborde(page, MOVIL.width);
    const caja = (await lupa.boundingBox())!;
    expect(caja.x).toBeGreaterThanOrEqual(0);
    expect(caja.x + caja.width).toBeLessThanOrEqual(MOVIL.width);
    await capturar(page, "390-ca15-lupa");
  });

  test("prorrata e IGV estimado avisan «por confirmar» y dejan de avisar al confirmar en Ventas, sin recargar", async ({
    siembra,
    sesiones,
    api,
  }) => {
    const preparado = await preparar(siembra, sesiones, api, RUCS.generico);
    const { cliente, llamadas, estudio } = preparado;
    await siembra.comprasPorSql(cliente.id, PERIODO, 1);
    await sembrarVentas(cliente, PERIODO, [boleta("B001", 290)]);
    await sembrarVentasAntiguas(cliente, PERIODO, [ANTIGUA]);
    await mesesEnCero(llamadas, cliente.id);
    const { page } = await sesiones.paginaDe(estudio.dueno);
    await page.setViewportSize(ESCRITORIO);
    await page.goto(rutaProrrata(cliente.id));
    await selectorMes(page).selectOption(PERIODO);

    // Se suman convertidas: 100.00 + 375.00 de gravadas; 18.00 + 67.50 de IGV.
    await expect(filaMes(page, PERIODO)).toContainText("475.00");
    await expect(filaMes(page, PERIODO)).toContainText(AVISO_PRORRATA);
    await expect(tarjetaIgv(page)).toContainText(AVISO_IGV);
    await expect(valorIgv(page, "IGV de ventas")).toHaveText("85.50");
    await capturar(page, "1366-prorrata-por-confirmar", true);
    await page.setViewportSize(MOVIL);
    await sinDesborde(page, MOVIL.width);
    await capturar(page, "390-prorrata-por-confirmar", true);
    await tarjetaIgv(page).scrollIntoViewIfNeeded();
    await capturar(page, "390-igv-por-confirmar");
    await page.setViewportSize(ESCRITORIO);

    await page.getByRole("link", { name: "Volver al cliente" }).click();
    await page.getByRole("link", { name: "Ventas", exact: true }).click();
    await page.getByLabel("Periodo (AAAAMM)").fill(PERIODO);
    await expect(fila(page, "F009-1")).toContainText("Por confirmar");
    await elegir(page, "F009-1", "Ya están en soles");
    await page
      .getByRole("alertdialog", { name: "Ya están en soles" })
      .getByRole("button", { name: "Sí, ya están en soles" })
      .click();
    await expect(estado(page, "Montos confirmados en soles.")).toHaveCount(1);

    // De vuelta por el historial del navegador, sin recargar: la pantalla no muestra lo anterior.
    await page.goBack();
    await page.goBack();
    await expect(page.getByRole("heading", { level: 1, name: "Prorrata e IGV estimado" })).toBeVisible();
    await selectorMes(page).selectOption(PERIODO);
    await expect(filaMes(page, PERIODO)).toContainText("200.00");
    await expect(valorIgv(page, "IGV de ventas")).toHaveText("36.00");
    await expect(filaMes(page, PERIODO)).not.toContainText("por confirmar");
    await expect(tarjetaIgv(page)).not.toContainText("por confirmar");
  });

  test("guía 07: F002-1 con 660.00 + 118.80 en resumen, grilla, Excel y archivo; la importación avisa", async ({
    siembra,
    sesiones,
    api,
  }, testInfo) => {
    const preparado = await preparar(siembra, sesiones, api);
    const page = await abrirVentas(sesiones, preparado);
    await botonDescargar(page).click();
    await expect(page.getByText("11 nuevos, 0 difieren")).toBeVisible({ timeout: 30_000 });
    // CA-17: volver a descargar lo mismo no trae nada nuevo ni distinto, también las de dólares.
    await botonDescargar(page).click();
    await expect(page.getByText("0 nuevos, 0 difieren")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("La última descarga no trajo diferencias.")).toBeVisible();

    await esperarMontos(page, "F002-1", "660.00", "118.80", "778.80");
    await expect(fila(page, "F002-1")).toContainText("USD");
    await expect(fila(page, "F002-1")).toContainText("3.300");
    await expect(fila(page, "F002-1")).toContainText("en soles");
    await expect(fila(page, "F002-2")).not.toContainText("en soles");
    await expect(page.getByText("Los montos están en soles (S/), también en las ventas en dólares.")).toBeVisible();
    // Guía 07, paso 3.
    const filaTipo = (tipo: string): Locator =>
      regionResumen(page)
        .getByRole("row")
        .filter({ has: page.getByRole("rowheader", { name: tipo, exact: true }) })
        .getByRole("cell");
    const cifras = (celdas: string[]): string[] => [celdas[0]!, celdas[1]!, celdas[2]!, celdas[3]!, "0.00", "0.00", "0.00", "0.00", celdas[4]!];
    await expect(filaTipo("01")).toHaveText(cifras(["4", "1160.00", "208.80", "150.00", "1518.80"]));
    await expect(filaTipo("03")).toHaveText(cifras(["5", "275.00", "49.50", "0.00", "324.50"]));
    await expect(filaTipo("07")).toHaveText(cifras(["1", "-50.00", "-9.00", "0.00", "-59.00"]));
    await expect(totalDelResumen(page)).toHaveText(cifras(["10", "1385.00", "249.30", "150.00", "1784.30"]));
    await capturar(page, "1366-f002-resumen-grilla", true);

    const descarga = page.waitForEvent("download");
    await botonExportar(page).click();
    const ruta = testInfo.outputPath("ventas.xlsx");
    await (await descarga).saveAs(ruta);
    const hoja = porTitulo(leerXlsx(ruta).filas[0] ?? []);
    const delExcel = (numero: string) => hoja.find((f) => f["Serie"] === "F002" && f["Número"] === numero);
    expect(delExcel("1")).toMatchObject({
      "Moneda del comprobante": "USD",
      "Tipo de cambio": "3.300",
      "Base gravada": "660.00",
      IGV: "118.80",
      Total: "778.80",
      "Moneda de los montos": "Soles",
    });
    expect(delExcel("2")).toMatchObject({ "Moneda de los montos": "Dólares (sin tipo de cambio)" });

    const panel = await abrirPanelArchivo(page);
    await panel.getByRole("button", { name: "Excluir la venta F002-2" }).click();
    const excluir = dialogoExcluir(page, "F002-2");
    await campoMotivo(excluir).fill("Sin tipo de cambio");
    await confirmar(excluir).click();
    await generar(page, panel);
    const linea = lineaDe(await lineasDelArchivo(preparado), "F002", 1);
    for (const cifra of ["|660.00|", "|118.80|", "|778.80|USD|3.300|"]) expect(linea).toContain(cifra);

    // Guía 07, pasos «Importar»: la vista previa avisa de que los montos se toman en soles. Otro periodo ya generado no sirve:
    // otro cliente del mismo estudio no puede repetir el RUC, así que se reabre este y se revisa el archivo del portal.
    await reabrir(page);
    await panel.getByRole("button", { name: "Cerrar", exact: true }).click();
    await page.getByRole("link", { name: "Importar propuesta" }).click();
    await page
      .getByLabel("Archivo (.xlsx, .csv o .txt)")
      .setInputFiles(`${RAIZ}/fixtures/sire/http/ventas-propuesta-202610.txt`);
    await page.getByRole("button", { name: "Revisar archivo" }).click();
    await expect(
      page.getByText(
        "Los montos del archivo se toman en soles, también en las ventas en dólares (así los entrega el SIRE). Si tu archivo las trae en dólares, no lo importes.",
      ),
    ).toBeVisible();
    await capturar(page, "1366-importar-aviso", true);
    await page.setViewportSize(MOVIL);
    await sinDesborde(page, MOVIL.width);
    await capturar(page, "390-importar-aviso", true);

    // Guía 07, paso 14: el CSV con una venta en dólares sin tipo de cambio.
    await page.setViewportSize(ESCRITORIO);
    await page.getByLabel("Archivo (.xlsx, .csv o .txt)").setInputFiles({
      name: "ventas.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(CSV_DE_LA_GUIA),
    });
    await page.getByRole("button", { name: "Revisar archivo" }).click();
    for (const texto of [
      "Filas válidas: 3",
      "Filas con error: 0",
      "Filas con advertencia: 2",
      "El total no cuadra con la suma de los componentes; se guardará tal cual.",
      "Falta el tipo de cambio de la venta en USD; no se incluirá en el resumen.",
    ]) {
      await expect(page.getByText(texto)).toBeVisible();
    }
    await page.getByRole("button", { name: "Confirmar importación" }).click();
    await expect(page.getByText("3 nuevos, 0 difieren")).toBeVisible();
    await page.getByRole("link", { name: "Ver ventas del periodo" }).click();
    await expect(fila(page, "B001-294")).toContainText("No cuadra");
  });

  test("un archivo de ventas anterior a la 072 avisa en la versión, al enviarlo y en el envío; no cambia", async ({
    siembra,
    sesiones,
    api,
  }) => {
    const preparado = await preparar(siembra, sesiones, api, RUCS.generico);
    const { estudio, cliente, llamadas } = preparado;
    await siembra.escrituraSire(estudio.tenantId, true);
    await sembrarVentas(cliente, PERIODO, [boleta("B001", 290), sireUsd(70)]);
    // La excluida del SIRE en dólares con IGV: aquel impacto se convirtió otra vez.
    const excluida = await ventaDe(preparado, "F001-70");
    await llamadas.exigir("POST", `${apiVentas(cliente)}/${excluida.id}/excluir`, { motivo: "Prueba del aviso" });
    const v1 = await llamadas.generarArchivo(cliente.id, PERIODO, "ventas");
    const generado = await envejecerArchivo(v1.id);
    await sembrarVentasAntiguas(cliente, PERIODO, [ANTIGUA], new Date(generado.getTime() - 60_000));

    const page = await abrirVentas(sesiones, preparado);
    const panel = await abrirPanelArchivo(page);
    const nota = versiones(panel).getByRole("note");
    await expect(nota).toContainText(
      "Este archivo puede llevar ventas que agregaste en dólares sin pasar a soles. Confirma los montos en Ventas y genera el archivo de nuevo. Si ya lo subiste a SUNAT, revisa ese periodo.",
    );
    await expect(nota).toContainText(
      "El impacto en el IGV calculado con este archivo puede estar mal por las ventas en dólares. Antes de declarar, revisa el IGV en el resumen de Ventas.",
    );
    await nota.scrollIntoViewIfNeeded();
    await capturar(page, "1366-aviso-version");

    await seccionEnvio(panel).getByRole("button", { name: "Enviar a SUNAT", exact: true }).click();
    const modal = modalEnvio(page);
    await expect(modal).toContainText(
      "Antes de enviar: este archivo puede llevar ventas que agregaste en dólares sin pasar a soles. Cancela, confirma los montos en Ventas y genera el archivo de nuevo.",
    );
    await expect(modal).toContainText(
      "El impacto en el IGV de este resumen puede estar mal por las ventas en dólares. Antes de enviar, compáralo con el resumen de Ventas.",
    );
    await capturar(page, "1366-aviso-confirmar-envio");
    await page.setViewportSize(MOVIL);
    await sinDesborde(page, MOVIL.width);
    await capturar(page, "390-aviso-confirmar-envio");
    await page.setViewportSize(ESCRITORIO);
    await modal.getByRole("button", { name: "Cancelar" }).click();
    await expect(modal).toBeHidden();

    await enviarConfirmando(page, panel, "Enviar a SUNAT", PERIODO);
    await expect(seccionEnvio(panel)).toContainText(
      "El archivo de este envío puede llevar ventas que agregaste en dólares sin pasar a soles. Confirma los montos en Ventas; si estaban mal, genera y envía el archivo de nuevo.",
    );
    await expect(seccionEnvio(panel)).toContainText(
      "El impacto en el IGV de este envío puede estar mal por las ventas en dólares. Antes de declarar, revisa el IGV en el resumen de Ventas.",
    );
    await seccionEnvio(panel).scrollIntoViewIfNeeded();
    await capturar(page, "1366-aviso-envio");
    await page.setViewportSize(MOVIL);
    await seccionEnvio(panel).scrollIntoViewIfNeeded();
    await sinDesborde(page, MOVIL.width);
    await capturar(page, "390-aviso-envio");
    await versiones(panel).getByRole("note").scrollIntoViewIfNeeded();
    await capturar(page, "390-aviso-version");

    const [despues] = await llamadas.versionesArchivo(cliente.id, PERIODO, "ventas");
    expect([despues!.sha256Txt, despues!.sha256Zip, despues!.lineas]).toEqual([v1.sha256Txt, v1.sha256Zip, v1.lineas]);
  });

  test("a 390 px: grilla, por confirmar, convertir y alta en dólares caben; Lectura solo mira", async ({
    siembra,
    sesiones,
    api,
  }) => {
    const preparado = await preparar(siembra, sesiones, api, RUCS.generico);
    await sembrarVentasAntiguas(preparado.cliente, PERIODO, [ANTIGUA]);
    const page = await abrirVentas(sesiones, preparado, MOVIL);
    await expect(fila(page, "F009-1")).toContainText("Por confirmar");
    await sinDesborde(page, MOVIL.width);
    await capturar(page, "390-ventas", true);
    await fila(page, "F009-1").scrollIntoViewIfNeeded();
    await capturar(page, "390-grilla");

    await elegir(page, "F009-1", "Convertir a soles");
    const dialogo = page.getByRole("alertdialog", { name: "Convertir a soles" });
    await esperarAntesDespues(dialogo, [
      ["Base gravada", "US$ 100.00", "S/ 375.00"],
      ["Total", "US$ 118.00", "S/ 442.50"],
    ]);
    const caja = (await dialogo.boundingBox())!;
    expect(caja.x).toBeGreaterThanOrEqual(0);
    expect(caja.x + caja.width).toBeLessThanOrEqual(MOVIL.width);
    expect(await dialogo.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    await capturar(page, "390-convertir");
    await dialogo.getByRole("button", { name: "Cancelar" }).click();

    const form = await llenarAlta(page, {
      tipo: "01",
      serie: "F004",
      numero: "1",
      tipoCambio: "3.750",
      base: "100.03",
      igv: "18.01",
      total: "118.04",
    });
    await esperarVistaSoles(form, ["375.11", "67.54", "442.65"]);
    await form.getByRole("region", { name: "Se guardará en soles" }).scrollIntoViewIfNeeded();
    await sinDesborde(page, MOVIL.width);
    await capturar(page, "390-alta");

    const lectura = await siembra.miembro(preparado.estudio.tenantId, "lectura");
    await siembra.asignar(preparado.cliente, lectura);
    const solo = await sesiones.paginaDe(lectura);
    await solo.page.goto(rutaVentas(preparado.cliente.id, PERIODO));
    await expect(fila(solo.page, "F009-1")).toContainText("Por confirmar");
    expect(await opciones(solo.page, "F009-1")).toEqual(["Historial"]);
  });
});
