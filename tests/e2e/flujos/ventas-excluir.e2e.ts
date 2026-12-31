// Spec 059a (T7): excluir, exportar y aviso de notas de ventas, con backend y worker reales.
//  - CA-1 (con CA-2 y CA-5): excluir F001-11, que no tiene error, desde la grilla → resumen, serie, cruce con SOL, previo,
//    prorrata y TXT de 3 líneas → con el periodo generado no se escribe → Excel con un filtro puesto → reabrir y restaurar.
//  - CA-14: la nota FC01-1 avisa en el diálogo y en el previo; excluir la nota y restaurarla.
//  - CA-4: el Excel trae todo el periodo aunque haya filtro, `=1+1` es texto y una venta en dólares sale sin convertir.
//  - Boleta 291 (CA-2): excluida, la serie sigue completa y SOL no la da por faltante.
import { execFileSync } from "node:child_process";
import type { Page } from "@playwright/test";
import {
  PERIODO,
  RUCS,
  alerta,
  estado,
  expect,
  test,
  type Api,
} from "../soporte/fixtures.js";
import {
  boleta,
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
  botonExcluir,
  botonExportar,
  botonGenerar,
  botonRestaurar,
  campoMotivo,
  confirmar,
  dialogoExcluir,
  filaDeVenta,
  grilla,
  panelGenerar,
  regionCorrelatividad,
  regionResumen,
  rutaVentas,
  serieDe,
  tarjetaSol,
  totalDelResumen,
} from "../soporte/selectores/ventas.js";
import { leerXlsx, porTitulo } from "../soporte/xlsx.js";

test.setTimeout(150_000);

const MOTIVO = "Emitida por error: se dio de baja en facturación";
const AVISO_SALTO =
  "La venta no irá en el archivo y SUNAT puede ver un salto en la numeración. Puedes restaurarla después.";
const AVISO_ANULADA =
  "Si está anulada o de baja, no la excluyas: debe ir en 0.00.";
const MESES_PREVIOS = [
  "202511",
  "202512",
  "202601",
  "202602",
  "202603",
  "202604",
  "202605",
  "202606",
  "202607",
  "202608",
  "202609",
];

/** Los 11 meses anteriores de la ventana de prorrata, en 0.00 a mano. */
async function mesesEnCero(llamadas: Api, clienteId: string): Promise<void> {
  for (const mes of MESES_PREVIOS) {
    await llamadas.exigir(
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

/** Cantidad, base gravada, IGV, exonerada, inafecta, ISC, ICBPER, otros y total. */
const totales = (
  cantidad: string,
  base: string,
  igv: string,
  total: string,
): string[] => [
  cantidad,
  base,
  igv,
  "300.00",
  "0.00",
  "0.00",
  "0.00",
  "0.00",
  total,
];

async function excluir(page: Page, comprobante: string): Promise<void> {
  await botonExcluir(page, comprobante).click();
  const dialogo = dialogoExcluir(page, comprobante);
  await campoMotivo(dialogo).fill(MOTIVO);
  await confirmar(dialogo).click();
  await expect(dialogo).toHaveCount(0);
  await expect(filaDeVenta(page, comprobante)).toContainText("Excluida");
}

async function restaurar(page: Page, comprobante: string): Promise<void> {
  await botonRestaurar(page, comprobante).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Confirmar" })
    .click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(filaDeVenta(page, comprobante)).not.toContainText("Excluida");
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

const excluidasDelPrevio = (page: Page) =>
  panelGenerar(page).getByRole("region", { name: "Ventas excluidas" });
const resumenDelPrevio = (page: Page) =>
  panelGenerar(page).getByRole("region", { name: "Resumen de cambios" });

test("CA-1: excluir F001-11 sin error cambia resumen, serie, SOL, previo, prorrata, TXT y Excel; restaurar lo revierte", async ({
  siembra,
  sesiones,
  api,
}, testInfo) => {
  const estudio = await siembra.estudio();
  // El mock de SOL solo conoce al contribuyente de prueba; SOL trae F001-10, F001-11 y F001-12 como vigentes.
  const cliente = await siembra.cliente(estudio.tenantId, {
    ruc: RUCS.contribuyente,
  });
  await sembrarVentas(cliente, PERIODO, ventasCA1);
  const { page, sesion } = await sesiones.paginaDe(estudio.dueno);
  const llamadas = api(sesion);
  await llamadas.cargarCredenciales(cliente.id);
  await mesesEnCero(llamadas, cliente.id);

  await test.step("antes de excluir: resumen, serie, SOL, previo y prorrata", async () => {
    await coeficiente(page, cliente.id, "85,00 %");
    await page.goto(rutaVentas(cliente.id, PERIODO));
    await expect(totalDelResumen(page)).toHaveText(
      totales("4", "1700.00", "306.00", "2306.00"),
    );
    await expect(serieDe(page, "01", "F001")).toContainText(
      "Numeración completa",
    );
    await expect(serieDe(page, "01", "F001")).not.toContainText("excluida");

    const tarjeta = tarjetaSol(page);
    await tarjeta.getByRole("button", { name: "Cruzar con SOL" }).click();
    await expect(
      tarjeta.getByRole("list", {
        name: "Emitidos en SOL que faltan en la propuesta",
      }),
    ).toBeVisible({ timeout: 30_000 });
    await expect(tarjeta.getByText("Emitidas y excluidas por ti")).toHaveCount(
      0,
    );
  });

  await abrirPanel(page).click();
  const panel = panelGenerar(page);
  await expect(
    panel.getByText("El archivo está listo para generarse."),
  ).toBeVisible();
  await expect(excluidasDelPrevio(page)).toHaveCount(0);

  await test.step("excluir F001-11 desde la grilla, con sus dos avisos", async () => {
    await botonExcluir(page, "F001-11").click();
    const dialogo = dialogoExcluir(page, "F001-11");
    await expect(dialogo).toContainText(AVISO_SALTO);
    await expect(dialogo).toContainText(AVISO_ANULADA);
    await expect(dialogo).not.toContainText("modifica a");
    await campoMotivo(dialogo).fill(MOTIVO);
    await confirmar(dialogo).click();
    await expect(estado(page, "Venta excluida del archivo.")).toHaveCount(1);
    await expect(filaDeVenta(page, "F001-11")).toContainText(
      `Motivo: ${MOTIVO}`,
    );
  });

  await test.step("resumen, serie, SOL y previo sin recargar la página", async () => {
    await expect(totalDelResumen(page)).toHaveText(
      totales("3", "1500.00", "270.00", "2070.00"),
    );
    await expect(
      regionResumen(page).getByText("1 venta excluida del archivo."),
    ).toBeVisible();
    await expect(
      serieDe(page, "01", "F001").getByText(
        "Numeración completa · 1 excluida: F001-11",
      ),
    ).toBeVisible();
    await expect(regionCorrelatividad(page).getByText(/^Falta/)).toHaveCount(0);

    // CA-2 (R-4): SOL la lista como vigente; sale como excluida, nunca como faltante, y sin acciones.
    const tarjeta = tarjetaSol(page);
    const excluidas = tarjeta.getByRole("list", {
      name: "Emitidas y excluidas por ti: 1",
    });
    await expect(excluidas.getByRole("listitem")).toHaveCount(1);
    await expect(excluidas).toContainText("F001-11");
    await expect(excluidas.getByRole("button")).toHaveCount(0);
    await expect(
      tarjeta
        .getByRole("list", {
          name: "Emitidos en SOL que faltan en la propuesta",
        })
        .getByRole("listitem")
        .filter({ hasText: /F001-11(?!\d)/ }),
    ).toHaveCount(0);

    await expect(excluidasDelPrevio(page)).toContainText("F001-11");
    await expect(excluidasDelPrevio(page)).toContainText(MOTIVO);
    await expect(excluidasDelPrevio(page)).toContainText(
      "Estas ventas no irán en el archivo: SUNAT puede ver un salto en la numeración. Restaurarlas las vuelve a validar.",
    );
    await expect(resumenDelPrevio(page)).toContainText("-36.00");
    await expect(
      panel.getByText("El archivo está listo para generarse."),
    ).toBeVisible();
    await expect(panel.getByText("Salto de numeración")).toHaveCount(0);
  });

  await test.step("la prorrata baja de 85,00 % a 83,33 %", async () => {
    await coeficiente(page, cliente.id, "83,33 %");
    await page.goto(rutaVentas(cliente.id, PERIODO));
    await abrirPanel(page).click();
  });

  await test.step("generar: TXT de 3 líneas sin F001-11", async () => {
    await botonGenerar(page).click();
    await expect(estado(page, "Archivo generado.")).toHaveCount(1, {
      timeout: 30_000,
    });
    await expect(panel.getByText("3 líneas")).toBeVisible();
    const descarga = page.waitForEvent("download");
    await panel.getByRole("button", { name: "Descargar la versión 1" }).click();
    const ruta = testInfo.outputPath("ventas.zip");
    await (await descarga).saveAs(ruta);
    const txt = execFileSync("unzip", ["-p", ruta, "*.TXT"]).toString("utf8");
    const lineas = txt.split(/\r?\n/).filter((l) => l !== "");
    expect(lineas).toHaveLength(3);
    for (const presente of [
      /\|F001\|0*10\|/,
      /\|F001\|0*12\|/,
      /\|B001\|0*20\|/,
    ]) {
      expect(lineas.filter((l) => presente.test(l))).toHaveLength(1);
    }
    expect(txt).not.toMatch(/\|F001\|0*11\|/);
  });

  await test.step("CA-5: con el periodo generado no se excluye ni se restaura (409)", async () => {
    await expect(botonExcluir(page, "F001-10")).toBeDisabled();
    await expect(botonRestaurar(page, "F001-11")).toBeDisabled();
    const pagina = await llamadas.exigir<{
      filas: { id: string; numero: string }[];
    }>(
      "GET",
      `/clientes/${cliente.id}/periodos/${PERIODO}/ventas?pagina=1&tamano=50`,
    );
    const id = (numero: string) =>
      pagina.filas.find((f) => f.numero === numero)?.id;
    const base = `/clientes/${cliente.id}/periodos/${PERIODO}/ventas`;
    expect(
      (
        await llamadas.pedir("POST", `${base}/${id("10")}/excluir`, {
          motivo: MOTIVO,
        })
      ).status,
    ).toBe(409);
    expect(
      (await llamadas.pedir("POST", `${base}/${id("11")}/restaurar`, {}))
        .status,
    ).toBe(409);
  });

  await test.step("Excel con un filtro puesto: trae todo el periodo, en dos hojas", async () => {
    // El panel de ventas va fijo a la derecha y tapa los filtros: se cierra.
    await panel.getByRole("button", { name: "Cerrar", exact: true }).click();
    await expect(panel).toHaveCount(0);
    await page.getByLabel("Serie", { exact: true }).fill("B001");
    await page.getByRole("button", { name: "Filtrar", exact: true }).click();
    await expect(filaDeVenta(page, "F001-10")).toHaveCount(0);
    await expect(filaDeVenta(page, "B001-20")).toBeVisible();

    const descarga = page.waitForEvent("download");
    await botonExportar(page).click();
    const archivo = await descarga;
    expect(archivo.suggestedFilename()).toBe(`ventas-${PERIODO}.xlsx`);
    const ruta = testInfo.outputPath("ventas.xlsx");
    await archivo.saveAs(ruta);

    const libro = leerXlsx(ruta);
    expect(libro.hojas).toEqual(["Ventas", "Excluidas"]);
    expect(libro.conFormulas).toBe(false);
    const ventas = porTitulo(libro.filas[0] ?? []);
    const excluidas = porTitulo(libro.filas[1] ?? []);
    expect(ventas.map((f) => `${f["Serie"]}-${f["Número"]}`).sort()).toEqual([
      "B001-20",
      "F001-10",
      "F001-12",
    ]);
    expect(excluidas).toHaveLength(1);
    expect(excluidas[0]).toMatchObject({
      Serie: "F001",
      Número: "11",
      "Base gravada": "200.00",
      IGV: "36.00",
      Total: "236.00",
      "Moneda de los montos": "Soles",
      Origen: "SIRE",
      "Motivo de exclusión": MOTIVO,
    });
    await page.getByLabel("Serie", { exact: true }).fill("");
    await page.getByRole("button", { name: "Filtrar", exact: true }).click();
    await expect(filaDeVenta(page, "F001-11")).toBeVisible();
  });

  await test.step("reabrir y restaurar: todo vuelve", async () => {
    await page.getByRole("button", { name: "Reabrir", exact: true }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Confirmar" })
      .click();
    await expect(estado(page, "Periodo reabierto.")).toHaveCount(1);
    await restaurar(page, "F001-11");
    await expect(estado(page, "Venta restaurada.")).toHaveCount(1);
    await expect(totalDelResumen(page)).toHaveText(
      totales("4", "1700.00", "306.00", "2306.00"),
    );
    await expect(regionResumen(page).getByText(/excluida/)).toHaveCount(0);
    await expect(serieDe(page, "01", "F001")).not.toContainText("excluida");
    await expect(
      tarjetaSol(page).getByText("Emitidas y excluidas por ti"),
    ).toHaveCount(0);
    await abrirPanel(page).click();
    await expect(
      panel.getByText("El archivo está listo para generarse."),
    ).toBeVisible();
    await expect(excluidasDelPrevio(page)).toHaveCount(0);
    await expect(resumenDelPrevio(page)).not.toContainText("-36.00");
    await coeficiente(page, cliente.id, "85,00 %");
  });
  await expect(alerta(page, /./)).toHaveCount(0);
});

test("CA-14: la nota FC01-1 avisa en el diálogo y en el previo; excluirla lo quita y restaurarla lo devuelve", async ({
  siembra,
  sesiones,
}) => {
  const estudio = await siembra.estudio();
  const cliente = await siembra.cliente(estudio.tenantId, {
    ruc: RUCS.generico,
  });
  await sembrarVentas(cliente, PERIODO, [...ventasCA1, notaFC01]);
  const { page } = await sesiones.paginaDe(estudio.dueno);
  const AVISO_DIALOGO =
    "FC01-1 modifica a F001-11, que vas a excluir. Revisa si también va excluida.";
  const AVISO_PREVIO =
    "FC01-1 · Nota de una venta excluida · Modifica a F001-11, que excluiste. Revisa si también va excluida.";

  await page.goto(rutaVentas(cliente.id, PERIODO));
  await expect(totalDelResumen(page)).toHaveText(
    totales("5", "1500.00", "270.00", "2070.00"),
  );
  await abrirPanel(page).click();
  const panel = panelGenerar(page);
  const avisos = panel.getByRole("region", { name: "Avisos" });
  const listo = panel.getByText("El archivo está listo para generarse.");
  await expect(listo).toBeVisible();
  await expect(panel.getByText("Nota de una venta excluida")).toHaveCount(0);

  await botonExcluir(page, "F001-11").click();
  const dialogo = dialogoExcluir(page, "F001-11");
  await expect(dialogo).toContainText(AVISO_DIALOGO);
  await expect(dialogo).toHaveAccessibleDescription(
    new RegExp("FC01-1 modifica a F001-11"),
  );
  await campoMotivo(dialogo).fill(MOTIVO);
  await confirmar(dialogo).click();
  await expect(dialogo).toHaveCount(0);

  await expect(totalDelResumen(page)).toHaveText(
    totales("4", "1300.00", "234.00", "1834.00"),
  );
  await expect(
    avisos.getByRole("listitem").filter({ hasText: "FC01-1" }),
  ).toContainText(AVISO_PREVIO);
  // El aviso no bloquea.
  await expect(listo).toBeVisible();
  await expect(botonGenerar(page)).toBeEnabled();

  await botonExcluir(page, "FC01-1").click();
  const dialogoNota = dialogoExcluir(page, "FC01-1");
  await expect(dialogoNota).not.toContainText("modifica a");
  await campoMotivo(dialogoNota).fill(MOTIVO);
  await confirmar(dialogoNota).click();
  await expect(dialogoNota).toHaveCount(0);
  await expect(totalDelResumen(page)).toHaveText(
    totales("3", "1500.00", "270.00", "2070.00"),
  );
  await expect(panel.getByText("Nota de una venta excluida")).toHaveCount(0);
  await expect(listo).toBeVisible();

  await restaurar(page, "FC01-1");
  await expect(totalDelResumen(page)).toHaveText(
    totales("4", "1300.00", "234.00", "1834.00"),
  );
  await expect(
    avisos.getByRole("listitem").filter({ hasText: "FC01-1" }),
  ).toContainText(AVISO_PREVIO);
  await expect(botonGenerar(page)).toBeEnabled();
  await expect(alerta(page, /./)).toHaveCount(0);
});

test("CA-4: el Excel con un filtro trae todo el periodo; «=1+1» es texto y la venta en dólares va sin convertir", async ({
  siembra,
  sesiones,
}, testInfo) => {
  const estudio = await siembra.estudio();
  const cliente = await siembra.cliente(estudio.tenantId, {
    ruc: RUCS.generico,
  });
  await sembrarVentas(cliente, PERIODO, [
    { ...ventasCA1[0]!, nombreCliente: "=1+1" },
    { ...boleta("B001", 30), moneda: "USD", tipoCambio: "3.752" },
  ]);
  const { page } = await sesiones.paginaDe(estudio.dueno);
  await page.goto(rutaVentas(cliente.id, PERIODO));
  await page.getByLabel("Monto mínimo", { exact: true }).fill("1000.00");
  await page.getByRole("button", { name: "Filtrar", exact: true }).click();
  await expect(filaDeVenta(page, "B001-30")).toHaveCount(0);
  await expect(
    grilla(page).getByRole("row").filter({ hasText: "F001-10" }),
  ).toBeVisible();

  const descarga = page.waitForEvent("download");
  await botonExportar(page).click();
  const ruta = testInfo.outputPath("ventas.xlsx");
  await (await descarga).saveAs(ruta);

  const libro = leerXlsx(ruta);
  expect(libro.hojas).toEqual(["Ventas", "Excluidas"]);
  expect(libro.conFormulas).toBe(false);
  const cabecera = [...(libro.filas[0]?.[0]?.values() ?? [])].map(
    (c) => c.valor,
  );
  // Spec 060a (R-6, CA-8): el Excel suma las 5 columnas que entran al total y las 2 informativas, aunque vayan en 0.00.
  expect(cabecera).toEqual([
    "Fecha",
    "Tipo",
    "Serie",
    "Número",
    "Tipo doc. cliente",
    "N.º doc. cliente",
    "Nombre del cliente",
    "Moneda del comprobante",
    "Tipo de cambio",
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
    "Valor FOB embarcado",
    "Operaciones gratuitas",
    "Moneda de los montos",
    "Origen",
    "Versión", // 059b: el Excel dice cuántas veces cambiaron los montos (1, nunca).
    "Motivo de exclusión",
  ]);
  const ventas = porTitulo(libro.filas[0] ?? []);
  expect(ventas).toHaveLength(2);
  expect(porTitulo(libro.filas[1] ?? [])).toHaveLength(0);
  const formula = ventas.find((f) => f["Serie"] === "F001");
  expect(formula?.["Nombre del cliente"]).toBe("'=1+1");
  expect(libro.filas[0]?.slice(1).map((f) => f.get("G")?.tipo)).toContain(
    "texto",
  );
  expect(ventas.find((f) => f["Serie"] === "B001")).toMatchObject({
    "Moneda del comprobante": "USD",
    "Tipo de cambio": "3.752",
    "Base gravada": "100.00",
    IGV: "18.00",
    Total: "118.00",
    // Spec 072 (corte 2, R-6): decía «Sin comprobar»; la del SIRE con tipo de cambio ya consta en soles.
    "Moneda de los montos": "Soles",
    "Tipo doc. cliente": "",
    "N.º doc. cliente": "",
  });
});

test("boleta 291 excluida: la serie sigue completa y el cruce con SOL no la da por faltante", async ({
  siembra,
  sesiones,
  api,
}) => {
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
  await excluir(page, "B001-291");
  const serie = serieDe(page, "03", "B001");
  await expect(
    serie.getByText("Numeración completa · 1 excluida: B001-291"),
  ).toBeVisible();
  await expect(serie.getByText(/Falta/)).toHaveCount(0);

  const tarjeta = tarjetaSol(page);
  await tarjeta.getByRole("button", { name: "Cruzar con SOL" }).click();
  // SOL trae la 291 con y sin ceros: una sola entrada, en excluidas y no en faltantes.
  const excluidas = tarjeta.getByRole("list", {
    name: "Emitidas y excluidas por ti: 1",
  });
  await expect(excluidas).toBeVisible({ timeout: 30_000 });
  await expect(excluidas.getByRole("listitem")).toHaveCount(1);
  await expect(excluidas).toContainText("291");
  await expect(
    tarjeta
      .getByRole("list", { name: "Emitidos en SOL que faltan en la propuesta" })
      .getByRole("listitem")
      .filter({ hasText: "291" }),
  ).toHaveCount(0);
  await expect(alerta(page, /./)).toHaveCount(0);
});
