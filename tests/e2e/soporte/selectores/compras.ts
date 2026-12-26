// Selectores de la pantalla de compras (spec 018, D-6, T6). Los controles se buscan por rol, etiqueta y texto de
// `apps/frontend/lib/compras.ts`; aquí solo viven los que no tienen nombre accesible: las celdas de la grilla
// (`role="gridcell"` sin nombre; se ubican por `data-col`) y el orden de columnas para recorrerlas con el teclado.
// T9 (volumen) lee de aquí; cambia solo añadiendo.
import type { Locator, Page } from "@playwright/test";
import type { Api } from "../api.js";

/** Ruta de la pantalla de compras de un cliente en un periodo. */
export const rutaCompras = (clienteId: string, periodo: string): string =>
  `/clientes/${clienteId}/compras?periodo=${periodo}`;

/** Prefijo de la API de compras que ve el navegador (`/api/clientes/:id/periodos/:periodo/compras`). */
export const apiCompras = (clienteId: string, periodo: string): string =>
  `/clientes/${clienteId}/periodos/${periodo}/compras`;

/** La grilla de compras (`role="grid"`). */
export const grilla = (page: Page): Locator =>
  page.getByRole("grid", { name: "Compras del periodo" });

/** La fila de un comprobante («F001-3064») en la grilla. */
export const fila = (page: Page, comprobante: string): Locator =>
  grilla(page).getByRole("row").filter({ hasText: comprobante });

/** Todas las filas de compras (no los separadores de sección ni los encabezados). */
export const filasDeCompras = (page: Page): Locator =>
  grilla(page).locator("[data-fila]");

/** Id de columna (`data-col`) de la grilla. TC, Glosa y Origen están ocultas al inicio (spec 058a, P-6). */
export type ColumnaGrilla =
  | "seleccionar"
  | "tipo"
  | "comprobante"
  | "proveedor"
  | "fecha"
  | "vencimiento"
  | "moneda"
  | "tipoCambio"
  | "glosa"
  | "origen"
  | "destino"
  | "estado"
  | "alertas"
  | "biDg"
  | "igvDg"
  | "biDgng"
  | "igvDgng"
  | "biDng"
  | "igvDng"
  | "noGravado"
  | "isc"
  | "icbper"
  | "otrosTributos"
  | "total"
  | "lupa"
  | "acciones";

/**
 * Orden en pantalla con las columnas visibles al inicio y la ventana de 1440 px o menos (la de la E2E): ahí quedan
 * fijas solo la casilla, el comprobante y el total (spec 058a, «Desvíos»), así que el total va al final.
 */
export const ORDEN_COLUMNAS: readonly ColumnaGrilla[] = [
  "seleccionar",
  "comprobante",
  "tipo",
  "proveedor",
  "fecha",
  "vencimiento",
  "moneda",
  "destino",
  "estado",
  "alertas",
  "biDg",
  "igvDg",
  "biDgng",
  "igvDgng",
  "biDng",
  "igvDng",
  "noGravado",
  "isc",
  "icbper",
  "otrosTributos",
  "lupa",
  "acciones",
  "total",
];

/** Los 11 casilleros del pie y del resumen, con su nombre en pantalla. */
export const CASILLEROS = [
  ["biDg", "Base DG"],
  ["igvDg", "IGV DG"],
  ["biDgng", "Base DGNG"],
  ["igvDgng", "IGV DGNG"],
  ["biDng", "Base DNG"],
  ["igvDng", "IGV DNG"],
  ["noGravado", "No gravado"],
  ["isc", "ISC"],
  ["icbper", "ICBPER"],
  ["otrosTributos", "Otros tributos"],
  ["total", "Total"],
] as const;

/** La fila de totales al pie de la grilla. */
export const pie = (page: Page): Locator => grilla(page).locator("[data-pie]");

/** Una celda del pie por su columna. */
export const celdaPie = (page: Page, columna: ColumnaGrilla): Locator =>
  pie(page).locator(`[data-col="${columna}"]`);

/** Una celda de una fila de la grilla por su columna. */
export const celda = (
  page: Page,
  comprobante: string,
  columna: ColumnaGrilla,
): Locator => fila(page, comprobante).locator(`[data-col="${columna}"]`);

/**
 * Lleva el foco del teclado a una celda: clic en la celda del comprobante y flechas hacia la derecha hasta la
 * columna pedida. Con teclado no hay otra forma de llegar a una columna fuera de la ventana horizontal.
 */
export async function irACelda(
  page: Page,
  comprobante: string,
  columna: ColumnaGrilla,
): Promise<void> {
  const desde = ORDEN_COLUMNAS.indexOf("comprobante");
  const hasta = ORDEN_COLUMNAS.indexOf(columna);
  await celda(page, comprobante, "comprobante").focus();
  for (let i = desde; i < hasta; i += 1) await page.keyboard.press("ArrowRight");
}

/** Los textos de la fila pertenecen a una sección: el separador «Con IGV (n)», «Sin IGV (n)» o «Excluidas (n)». */
export const separador = (page: Page, titulo: RegExp | string): Locator =>
  grilla(page).locator("[data-seccion-titulo]").filter({ hasText: titulo });

/** Una compra tal como la devuelve el listado de la API (solo lo que usan los flujos). */
export interface CompraApi {
  readonly id: string;
  readonly serie: string;
  readonly numero: string;
  readonly version: number;
  readonly excluida: boolean;
}

/**
 * La compra de un comprobante («F001-3064») por la API de una sesión: sirve para que una segunda sesión actúe sobre
 * la misma fila que ve la primera en pantalla. Mira las vigentes y las excluidas.
 */
export async function compraPorComprobante(
  api: Api,
  clienteId: string,
  periodo: string,
  comprobante: string,
): Promise<CompraApi> {
  for (const vista of ["con_igv", "sin_igv", "excluidas"]) {
    const lista = await api.exigir<{ filas: CompraApi[] }>(
      "GET",
      `${apiCompras(clienteId, periodo)}?vista=${vista}&limite=100`,
    );
    const hallada = lista.filas.find(
      (f) => `${f.serie}-${f.numero}` === comprobante,
    );
    if (hallada !== undefined) return hallada;
  }
  throw new Error(`No hay una compra ${comprobante} en el periodo.`);
}

/** Las tres celdas de un casillero del resumen del periodo (original, vigente, diferencia), p. ej. «Base DNG». */
export const casilleroDelResumen = (page: Page, casillero: string): Locator =>
  page
    .getByRole("region", { name: "Resumen del periodo" })
    .getByRole("row", { name: new RegExp(`^${casillero}`) })
    .first()
    .getByRole("cell");

/** Las tres celdas de la fila «Total» del resumen del periodo. */
export const totalDelResumen = (page: Page): Locator =>
  casilleroDelResumen(page, "Total");

/**
 * Lleva a la vista las columnas del final. A 1440 px o menos «Ver comprobante» y «Acciones» van en el centro de la
 * grilla (spec 058a, «Desvíos») y las columnas se virtualizan: hasta desplazarse a ellas no están en el DOM.
 */
export async function mostrarAcciones(page: Page): Promise<void> {
  await filasDeCompras(page).first().waitFor();
  await grilla(page).evaluate(async (g) => {
    g.scrollLeft = g.scrollWidth;
    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  });
}

/** Desplaza la grilla a lo ancho hasta que la columna de ese encabezado quede a la derecha de las fijas. */
export async function desplazarA(page: Page, encabezado: string): Promise<void> {
  await grilla(page).evaluate(async (g, nombre) => {
    const columna = g.querySelector<HTMLElement>(`[role="columnheader"][aria-label="${nombre}"]`);
    if (!columna) throw new Error(`No hay columna ${nombre}.`);
    // 270 px: la casilla y el comprobante, fijos.
    g.scrollLeft += columna.getBoundingClientRect().left - g.getBoundingClientRect().left - 270;
    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  }, encabezado);
}

/** Vuelve a la primera columna del centro. */
export async function irAlInicio(page: Page): Promise<void> {
  await grilla(page).evaluate(async (g) => {
    g.scrollLeft = 0;
    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  });
}

/**
 * Abre el menú «Acciones» de una fila y devuelve el menú. Antes de pulsar se lleva el botón a la vista y se deja
 * pasar un cuadro de animación: el menú se cierra con cualquier evento `scroll`, y el desplazamiento que haría el
 * propio clic de Playwright llegaría justo después de abrirlo (un usuario no desplaza y pulsa en el mismo cuadro).
 */
export async function abrirMenuAcciones(
  page: Page,
  comprobante: string,
): Promise<Locator> {
  const boton = page.getByRole("button", { name: `Acciones ${comprobante}`, exact: true });
  await mostrarAcciones(page);
  await boton.scrollIntoViewIfNeeded();
  await page.evaluate(
    () =>
      new Promise<void>((resolver) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolver())),
      ),
  );
  await boton.click();
  const menu = page.getByRole("menu", { name: `Acciones ${comprobante}`, exact: true });
  await menu.waitFor();
  return menu;
}
