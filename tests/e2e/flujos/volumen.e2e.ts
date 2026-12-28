// E-06 · Volumen (spec 018, T9; RNF-031, CA-9; P-3, P-5). Etiqueta `@volumen`: la suite normal (`pnpm e2e`) no la
// corre; `pnpm e2e:volumen` corre solo esta. Mide con tope (primeras filas < 2 s; Ctrl+Z de la masiva ≤ 3 s, spec 022) y
// deja los tiempos como anotaciones del reporte (`tiempo-primeras-filas` y, del Ctrl+Z de la masiva, por separado,
// `tiempo-deshacer-llamada`, `tiempo-deshacer-recarga` y `tiempo-deshacer-total`; spec 022, T1).
// Acelerar el Ctrl+Z de la masiva (recarga el listado entero) queda para una spec de rendimiento (P-3).
import type { Page, TestInfo } from "@playwright/test";
import { Pool } from "pg";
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
  apiCompras,
  celda,
  filasDeCompras,
  grilla,
  rutaCompras,
} from "../soporte/selectores/compras.js";
import {
  botonExportar,
  rutaVentas,
  totalDelResumen,
  grilla as grillaVentas,
} from "../soporte/selectores/ventas.js";
import type { Siembra } from "../soporte/siembra.js";
import { sembrarVolumen } from "../soporte/siembra-grilla.js";
import { factura, sembrarVentas } from "../soporte/siembra-ventas.js";

const TOTAL = 5_000;
const EXCLUIDAS = 150;
const MASIVA = TOTAL - EXCLUIDAS; // 4.850, como en 015 T11
const TOPE_PRIMERAS_FILAS_MS = 2_000;
const TOPE_DESHACER_MS = 3_000;
/** Spec 058a (CA-13): carga, totales al pie y ordenar, con 5.000 filas. */
const TOPE_TOTALES_MS = 1_000;
const TOPE_ORDENAR_MS = 500;
/** Carga completa del listado y la masiva de 4.850 filas, con holgura: no es la medida, es el tope de la espera. */
const ESPERA_TRABAJO_MS = 30_000;

interface FilaListada {
  readonly id: string;
  readonly serie: string;
  readonly numero: string;
  readonly version: number;
}

const comprobante = (f: FilaListada): string => `${f.serie}-${f.numero}`;

const barraMasiva = (page: Page) =>
  page.getByRole("toolbar", { name: "Acciones sobre la selección" });

const milisegundos = (desde: number): number => Math.round(performance.now() - desde);

function anotar(testInfo: TestInfo, tipo: string, ms: number): void {
  testInfo.annotations.push({ type: tipo, description: `${ms} ms` });
}

interface Entorno {
  siembra: Siembra;
  sesiones: Sesiones;
  api: (sesion: Sesion) => Api;
}

/** Un estudio, un cliente y `n` compras del 202610 sembradas por SQL, con el Dueño dentro del navegador. */
async function conCompras({ siembra, sesiones, api }: Entorno, n: number) {
  const estudio: Estudio = await siembra.estudio();
  const cliente: Cliente = await siembra.cliente(estudio.tenantId);
  await siembra.comprasPorSql(cliente.id, PERIODO, n);
  const abierta = await sesiones.paginaDe(estudio.dueno);
  return { cliente, page: abierta.page, apiDueno: api(abierta.sesion) };
}

test.describe("E-06 volumen", { tag: "@volumen" }, () => {
  test("5.000 compras: primeras filas < 2 s, desplazamiento, masiva sobre 4.850 y Ctrl+Z ≤ 10 s", async ({
    siembra,
    sesiones,
    api,
  }, testInfo) => {
    test.setTimeout(180_000);
    const { cliente, page, apiDueno } = await conCompras(
      { siembra, sesiones, api },
      TOTAL,
    );

    // 150 compras excluidas por la API dejan 4.850 en «Con IGV», como la medición de 015 T11.
    const listado = await apiDueno.exigir<{ filas: FilaListada[] }>(
      "GET",
      `${apiCompras(cliente.id, PERIODO)}?vista=con_igv&limite=${TOTAL}`,
    );
    expect(listado.filas).toHaveLength(TOTAL);
    const informeApi = await apiDueno.exigir<{ aplicadas: number }>(
      "POST",
      `${apiCompras(cliente.id, PERIODO)}/masivas/excluir`,
      {
        items: listado.filas
          .slice(0, EXCLUIDAS)
          .map((f) => ({ compraId: f.id, versionBase: f.version })),
        motivo: "Volumen: filas fuera de la masiva",
      },
    );
    expect(informeApi.aplicadas).toBe(EXCLUIDAS);
    const primera = listado.filas[EXCLUIDAS];
    const ultima = listado.filas[TOTAL - 1];
    if (primera === undefined || ultima === undefined) throw new Error("Listado incompleto.");

    // Primeras filas: desde pedir la página hasta la primera fila pintada (RNF-031, CA-9).
    const inicio = performance.now();
    await page.goto(rutaCompras(cliente.id, PERIODO));
    await expect(filasDeCompras(page).first()).toBeVisible({
      timeout: TOPE_PRIMERAS_FILAS_MS,
    });
    const primerasFilasMs = milisegundos(inicio);
    anotar(testInfo, "tiempo-primeras-filas", primerasFilasMs);
    expect(primerasFilasMs).toBeLessThan(TOPE_PRIMERAS_FILAS_MS);

    // La carga por cursor termina: el botón del filtro cuenta las 4.850.
    const seleccionarTodas = page.getByRole("button", {
      name: `Seleccionar las ${MASIVA} del filtro`,
    });
    await expect(seleccionarTodas).toBeEnabled({ timeout: ESPERA_TRABAJO_MS });

    // Virtualizada: el DOM solo lleva las filas visibles más un margen, no las 4.850.
    expect(await filasDeCompras(page).count()).toBeLessThan(100);

    // Desplazamiento: Ctrl+Fin lleva al final y la última fila aparece; Ctrl+Inicio vuelve a la primera.
    await celda(page, comprobante(primera), "comprobante").focus();
    await page.keyboard.press("Control+End");
    await expect(celda(page, comprobante(ultima), "comprobante")).toBeVisible();
    await expect(celda(page, comprobante(primera), "comprobante")).toHaveCount(0);
    expect(await filasDeCompras(page).count()).toBeLessThan(100);
    await page.keyboard.press("Control+Home");
    await expect(celda(page, comprobante(primera), "comprobante")).toBeVisible();

    // Masiva sobre las 4.850: una sola petición, informe sin rechazadas.
    const masivas: number[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().endsWith("/masivas/clasificar")) {
        masivas.push((r.postDataJSON() as { items: unknown[] }).items.length);
      }
    });
    await seleccionarTodas.click();
    await expect(barraMasiva(page).getByText(`${MASIVA} seleccionadas`)).toBeVisible();
    await barraMasiva(page).getByRole("button", { name: "Clasificar como DNG" }).click();
    const informe = page.getByRole("dialog", { name: "Resultado de la acción masiva" });
    await expect(informe).toContainText(`${MASIVA} aplicadas`, {
      timeout: ESPERA_TRABAJO_MS,
    });
    expect(masivas).toEqual([MASIVA]);
    await expect(estado(page, `${MASIVA} aplicadas · 0 rechazadas`)).toHaveCount(1);
    await informe.getByRole("button", { name: "Cerrar" }).click();
    await expect(informe).toHaveCount(0);
    await expect(celda(page, comprobante(primera), "destino")).toContainText("DNG");

    // Ctrl+Z con el foco en la grilla: desde la tecla hasta el aviso y la fila ya revertida.
    await celda(page, comprobante(primera), "comprobante").focus();
    // Fases del Ctrl+Z (spec 022, T1): la llamada `POST …/deshacer` y la recarga del listado que la sigue.
    const marcas = { llamadaInicio: 0, llamadaFin: 0, listadoFin: 0 };
    const rutaApi = apiCompras(cliente.id, PERIODO);
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().endsWith(`${rutaApi}/deshacer`)) {
        marcas.llamadaInicio = performance.now();
      }
    });
    page.on("requestfinished", (r) => {
      if (r.method() === "POST" && r.url().endsWith(`${rutaApi}/deshacer`)) {
        marcas.llamadaFin = performance.now();
      } else if (
        marcas.llamadaFin > 0 &&
        r.method() === "GET" &&
        r.url().includes(`${rutaApi}?`)
      ) {
        marcas.listadoFin = performance.now();
      }
    });
    const antesDeDeshacer = performance.now();
    await page.keyboard.press("Control+z");
    await expect(estado(page, `Se deshizo la operación (${MASIVA} compras).`)).toHaveCount(1, {
      timeout: TOPE_DESHACER_MS,
    });
    await expect(celda(page, comprobante(primera), "destino")).toContainText(
      "Por clasificar",
      { timeout: TOPE_DESHACER_MS },
    );
    const deshacerMs = milisegundos(antesDeDeshacer);
    anotar(testInfo, "tiempo-deshacer-llamada", Math.round(marcas.llamadaFin - marcas.llamadaInicio));
    anotar(testInfo, "tiempo-deshacer-recarga", Math.round(marcas.listadoFin - marcas.llamadaFin));
    anotar(testInfo, "tiempo-deshacer-total", deshacerMs);
    expect(deshacerMs).toBeLessThanOrEqual(TOPE_DESHACER_MS);
    await expect(grilla(page)).toBeVisible();
  });

  test("CA-13 (058a): con 5.000 filas y XML, carga < 2 s, totales < 1 s y ordenar < 500 ms", async ({
    siembra,
    sesiones,
    api,
  }, testInfo) => {
    test.setTimeout(240_000);
    const estudio: Estudio = await siembra.estudio();
    const cliente: Cliente = await siembra.cliente(estudio.tenantId);
    await sembrarVolumen(cliente, PERIODO, TOTAL, { conXml: true });
    const abierta = await sesiones.paginaDe(estudio.dueno);
    const page = abierta.page;
    const llamadas = api(abierta.sesion);
    const ruta = apiCompras(cliente.id, PERIODO);
    // La base de la compra `i` va de 100.00 a 149.99 en céntimos, sin repetirse (`sembrarVolumen`).
    const suma = Array.from({ length: TOTAL }, (_, k) => 10_000 + k).reduce((s, b) => s + b + Math.round((b * 18) / 100), 0);
    const sumaTexto = (suma / 100).toLocaleString("en-US", { minimumFractionDigits: 2 });

    const mediana = (ms: number[]) => [...ms].sort((a, b) => a - b)[Math.floor(ms.length / 2)]!;
    const informar = (tipo: string, ms: number) => {
      anotar(testInfo, tipo, ms);
      console.log(`CA-13 ${tipo}: ${ms} ms`);
    };
    const http = async (tipo: string, camino: string): Promise<number> => {
      const tiempos: number[] = [];
      for (let i = 0; i < 3; i += 1) {
        const desde = performance.now();
        await llamadas.exigir("GET", camino);
        tiempos.push(milisegundos(desde));
      }
      informar(tipo, mediana(tiempos));
      return mediana(tiempos);
    };

    // Por HTTP.
    expect(await http("http-carga-1000", `${ruta}?vista=con_igv&limite=1000`)).toBeLessThan(TOPE_PRIMERAS_FILAS_MS);
    expect(await http("http-carga-5000", `${ruta}?vista=con_igv&limite=${TOTAL}`)).toBeLessThan(TOPE_PRIMERAS_FILAS_MS);
    expect(await http("http-totales", `${ruta}/totales?vista=con_igv`)).toBeLessThan(TOPE_TOTALES_MS);
    const ordenes = [
      "tipo", "comprobante", "proveedor", "fecha", "vencimiento", "tipoCambio", "glosa", "estado", "origen", "moneda",
      "destino", "alertas", "biDg", "igvDg", "biDgng", "igvDgng", "biDng", "igvDng", "noGravado", "isc", "icbper",
      "otrosTributos", "total",
    ];
    const lentos: string[] = [];
    for (const orden of ordenes) {
      const sentido = orden === "fecha" ? "desc" : "asc";
      const ms = await http(`http-orden-${orden}`, `${ruta}?vista=con_igv&limite=1000&orden=${orden}&sentido=${sentido}`);
      if (ms >= TOPE_ORDENAR_MS) lentos.push(`${orden} ${ms}`);
    }
    expect(lentos).toEqual([]);

    // Percibido en el navegador: hasta ver las filas y las cifras.
    const primera = (columna: string, texto: string) =>
      page.waitForFunction(
        ([c, t]) =>
          document.querySelector(`[role="grid"] [data-r="0"][data-col="${c}"]`)?.textContent?.includes(t!) === true,
        [columna, texto],
        { polling: "raf" },
      );
    const pieCon = (texto: string) =>
      page.waitForFunction(
        (t) => document.querySelector('[data-pie] [data-col="total"]')?.textContent === t,
        texto,
        { polling: "raf" },
      );
    const cargas: number[] = [];
    const cargasPie: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      await page.goto("about:blank");
      const desde = performance.now();
      await page.goto(rutaCompras(cliente.id, PERIODO), { waitUntil: "commit" });
      await Promise.all([
        primera("comprobante", "F001-1").then(() => cargas.push(milisegundos(desde))),
        pieCon(sumaTexto).then(() => cargasPie.push(milisegundos(desde))),
      ]);
    }
    informar("navegador-carga-primeras-filas", mediana(cargas));
    informar("navegador-carga-pie", mediana(cargasPie));
    const todas = page.getByRole("button", { name: `Seleccionar las ${TOTAL} del filtro` });
    await expect(todas).toBeEnabled({ timeout: ESPERA_TRABAJO_MS });

    // Totales: al cambiar de vista se vuelven a pedir.
    const totales: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      await page.getByRole("radio", { name: "Sin IGV" }).check();
      await pieCon("0.00");
      const desde = performance.now();
      await page.getByRole("radio", { name: "Con IGV" }).check();
      await pieCon(sumaTexto);
      totales.push(milisegundos(desde));
    }
    informar("navegador-totales", mediana(totales));
    await expect(todas).toBeEnabled({ timeout: ESPERA_TRABAJO_MS });

    // Ordenar: desde pulsar el encabezado hasta ver la primera fila del orden nuevo. El orden de la prueba hace que cada
    // paso cambie la primera fila: antes de pulsar se comprueba que todavía no es la esperada.
    const ordenarPor = async (nombre: string, columna: string, texto: string) => {
      const boton = page.getByRole("button", { name: `Ordenar por ${nombre}`, exact: true });
      await boton.scrollIntoViewIfNeeded();
      const celdaPrimera = page.locator(`[role="grid"] [data-r="0"][data-col="${columna}"]`);
      await expect(celdaPrimera).not.toContainText(texto);
      const desde = performance.now();
      await boton.click();
      await primera(columna, texto);
      const ms = milisegundos(desde);
      informar(`navegador-ordenar-${columna}-${texto}`, ms);
      await expect(todas).toBeEnabled({ timeout: ESPERA_TRABAJO_MS });
      return ms;
    };
    // Primer clic: ascendente, que en «Total» empieza en la misma fila que por fecha; no se mide.
    await page.getByRole("button", { name: "Ordenar por Total", exact: true }).click();
    await expect(todas).toBeEnabled({ timeout: ESPERA_TRABAJO_MS });
    const ordenados = [
      await ordenarPor("Total", "total", "176.99"),
      await ordenarPor("Total", "total", "118.00"),
    ];
    await page.getByRole("button", { name: "Ordenar por Comprobante", exact: true }).click();
    await expect(todas).toBeEnabled({ timeout: ESPERA_TRABAJO_MS });
    ordenados.push(await ordenarPor("Comprobante", "comprobante", `F001-${TOTAL}`));
    ordenados.push(await ordenarPor("Proveedor", "proveedor", "PRUEBA PROVEEDOR 00000"));
    await page.getByRole("button", { name: "Ordenar por Fecha", exact: true }).click();
    await expect(todas).toBeEnabled({ timeout: ESPERA_TRABAJO_MS });
    ordenados.push(await ordenarPor("Fecha", "comprobante", "F001-28"));

    expect.soft(mediana(cargas)).toBeLessThan(TOPE_PRIMERAS_FILAS_MS);
    expect.soft(mediana(cargasPie)).toBeLessThan(TOPE_PRIMERAS_FILAS_MS);
    expect.soft(mediana(totales)).toBeLessThan(TOPE_TOTALES_MS);
    expect.soft(Math.max(...ordenados)).toBeLessThan(TOPE_ORDENAR_MS);
  });

  test("error: con más de 5.000 compras en el filtro no se selecciona todo y pide filtrar", async ({
    siembra,
    sesiones,
    api,
  }) => {
    test.setTimeout(120_000);
    const { cliente, page } = await conCompras({ siembra, sesiones, api }, TOTAL + 250);
    await page.goto(rutaCompras(cliente.id, PERIODO));
    await expect(filasDeCompras(page).first()).toBeVisible();

    await expect(
      page.getByRole("button", { name: `Seleccionar las ${TOTAL + 250} del filtro` }),
    ).toBeDisabled({ timeout: ESPERA_TRABAJO_MS });
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: "Hay más de 5000 compras en el filtro: filtra más para seleccionarlas." }),
    ).toHaveCount(1);
  });
});

test("CA-13 (059b): con 5.000 ventas corregidas, pantalla y Excel < 2 s y recálculo < 100 ms", { tag: "@volumen" }, async ({
  siembra,
  sesiones,
  api,
}, testInfo) => {
  test.setTimeout(180_000);
  const estudio = await siembra.estudio();
  const cliente = await siembra.cliente(estudio.tenantId, { ruc: RUCS.generico });
  await sembrarVentas(
    cliente,
    PERIODO,
    Array.from({ length: TOTAL }, (_, i) => factura(i + 1, "100.00", "18.00", "118.00")),
  );
  // Todas corregidas a 200.00 + 36.00 (la siembra ya comprobó que solo se opera sobre la base de la E2E).
  const pool = new Pool({ connectionString: process.env.MIGRATIONS_DATABASE_URL, max: 1 });
  try {
    await pool.query(
      `insert into venta_version (tenant_id, cliente_id, periodo, venta_id, n, base_gravada, igv, exonerada, inafecta, isc,
                                  icbper, otros, total, accion, usuario_id)
       select tenant_id, cliente_id, periodo, id, 2, 200, 36, 0, 0, 0, 0, 0, 236, 'corregir', $2 from venta where cliente_id = $1`,
      [cliente.id, estudio.dueno.id],
    );
  } finally {
    await pool.end();
  }
  const { page, sesion } = await sesiones.paginaDe(estudio.dueno);
  const llamadas = api(sesion);
  const VIGENTE = ["5000", "1000000.00", "180000.00", "0.00", "0.00", "0.00", "0.00", "0.00", "1180000.00"];

  let desde = performance.now();
  await page.goto(rutaVentas(cliente.id, PERIODO));
  await expect(grillaVentas(page).getByText("Corregida", { exact: true }).first()).toBeVisible();
  await expect(totalDelResumen(page)).toHaveText(VIGENTE);
  const primeras = milisegundos(desde);
  anotar(testInfo, "tiempo-primeras-filas", primeras);

  desde = performance.now();
  // Con 25 por página ya dice 5.000: lo que cambia con «todas» es la respuesta y que «Siguiente» se apaga.
  const respuesta = page.waitForResponse((r) => r.url().includes("tamano=todas"));
  await page.getByLabel("Filas por página").selectOption("todas");
  await (await respuesta).finished();
  await expect(page.getByRole("button", { name: "Siguiente", exact: true })).toBeDisabled();
  await expect(grillaVentas(page).getByText("Corregida", { exact: true }).first()).toBeVisible();
  const todas = milisegundos(desde);
  anotar(testInfo, "tiempo-todas", todas);

  desde = performance.now();
  const descarga = page.waitForEvent("download");
  await botonExportar(page).click();
  await (await descarga).path();
  const excel = milisegundos(desde);
  anotar(testInfo, "tiempo-excel", excel);

  const base = `/clientes/${cliente.id}/periodos/${PERIODO}/ventas`;
  const lista = await llamadas.exigir<{ filas: { id: string }[] }>("GET", `${base}?pagina=1&tamano=10`);
  const vistas: number[] = [];
  for (let i = 0; i < 9; i += 1) {
    const t = performance.now();
    const r = await llamadas.pedir("POST", `${base}/${lista.filas[i]!.id}/corregir/vista`, {
      // Spec 060a (R-6): la vista exige los 12 componentes.
      montos: {
        baseGravada: "300.00", igv: "54.00", exonerada: "0.00", inafecta: "0.00", isc: "0.00", icbper: "0.00", otros: "0.00",
        exportacion: "0.00", descuentoBase: "0.00", descuentoIgv: "0.00", baseIvap: "0.00", ivap: "0.00",
      },
    });
    vistas.push(performance.now() - t);
    expect(r.status).toBe(200);
  }
  const vista = Math.round(vistas.sort((a, b) => a - b)[4]!);
  anotar(testInfo, "tiempo-vista-mediana", vista);

  console.log(`CA-13 (059b): primeras ${primeras} ms · todas ${todas} ms · Excel ${excel} ms · vista (mediana de 9) ${vista} ms`);
  expect(primeras).toBeLessThan(TOPE_PRIMERAS_FILAS_MS);
  expect(todas).toBeLessThan(TOPE_PRIMERAS_FILAS_MS);
  expect(excel).toBeLessThan(TOPE_PRIMERAS_FILAS_MS);
  expect(vista).toBeLessThan(100);
});
