// E-16 · Envío a SUNAT con `SIRE_ESCRITURA=mock` (spec 032, T19; CA-14, y de paso CA-1, CA-5/CA-6 en lo visible, CA-8). Caso feliz:
// el estudio con la escritura encendida genera la versión oficial (012b) -> «Enviar a SUNAT» pide escribir el periodo -> el ticket
// avanza solo hasta «Procesado con errores» con 2 errores (guion del mock: `soporte/pila/guion-sire-escritura.mjs`) -> se baja el
// reporte -> mientras hay un envío en curso reabrir se bloquea (R-7) -> se reabre, se corrige, se regenera (versión 2) ->
// «Reenviar a SUNAT» -> «Procesado por SUNAT». Con la escritura apagada no hay botón.
// Nada habla con SUNAT: el mock vive dentro del worker. El segundo envío tarda ~20 s por la cadencia de consulta (5 s, 15 s).
import { readFileSync } from "node:fs";
import {
  PERIODO,
  alerta,
  estado,
  expect,
  test,
  type Api,
  type Cliente,
  type Estudio,
  type Sesion,
  type Sesiones,
} from "../soporte/fixtures.js";
import type { Siembra } from "../soporte/siembra.js";
import { primeraEntradaZip } from "../soporte/zip.js";
import {
  abrirPanelArchivo,
  botonGenerar,
  corregirMixtaPorApi,
  versiones,
} from "../soporte/selectores/archivo.js";
import {
  enviarConfirmando,
  erroresSunat,
  estadoEnvio,
  seccionEnvio,
} from "../soporte/selectores/envios.js";
import {
  abrirLupaConEnter,
  abrirMenuAcciones,
  esperarXmlDescargados,
  filaDe,
  rutaCompras,
} from "../soporte/selectores/lupa.js";

test.setTimeout(180_000);

interface EnvioApi {
  readonly id: string;
  readonly estado: string;
  readonly numTicket: string | null;
}

/** Cliente de fixtures con las compras de 202610 descargadas, la mixta corregida y la versión 1 generada. */
async function prepararGenerado(
  siembra: Siembra,
  sesiones: Sesiones,
  api: (s: Sesion) => Api,
  opciones: { escritura: boolean },
): Promise<{ estudio: Estudio; cliente: Cliente; llamadas: Api }> {
  const estudio = await siembra.estudio();
  if (opciones.escritura) await siembra.escrituraSire(estudio.tenantId, true);
  const cliente = await siembra.cliente(estudio.tenantId);
  const llamadas = api(await sesiones.entrar(estudio.dueno));
  await llamadas.cargarCredenciales(cliente.id);
  await llamadas.descargar(cliente.id, PERIODO);
  await esperarXmlDescargados(llamadas, cliente.id);
  await corregirMixtaPorApi(llamadas, cliente.id, PERIODO);
  await llamadas.generarArchivo(cliente.id, PERIODO);
  return { estudio, cliente, llamadas };
}

test.describe("E-16 · envío a SUNAT (mock)", () => {
  test("generar -> enviar -> Procesado con errores (2) -> reporte -> reabrir bloqueado en curso -> regenerar -> reenviar -> Procesado", async ({
    siembra,
    sesiones,
    api,
    vigilancia,
  }) => {
    // El 409 `envio_en_curso` de reabrir es el comportamiento que se prueba.
    vigilancia.permitirError(/409/);
    const { estudio, cliente, llamadas } = await prepararGenerado(
      siembra,
      sesiones,
      api,
      { escritura: true },
    );
    const { page } = await sesiones.paginaDe(estudio.dueno);
    await page.goto(rutaCompras(cliente.id, PERIODO));
    await expect(filaDe(page, "F001-2056")).toBeVisible();
    const panel = await abrirPanelArchivo(page);
    await expect(
      versiones(panel).getByText("Versión 1", { exact: true }),
    ).toBeVisible();

    // 1. Doble confirmación: «Enviar a SUNAT» abre el resumen; solo confirma quien escribe el periodo.
    await enviarConfirmando(page, panel, "Enviar a SUNAT", PERIODO);

    // 2. El envío arranca y se ve el ticket del mock (CA-1); mientras tanto no se puede reabrir (R-7, CA-8).
    await expect(estadoEnvio(panel)).toHaveAttribute(
      "data-estado",
      "en_proceso",
    );
    await expect(
      seccionEnvio(panel).getByText(/^Ticket MOCK\d+$/),
    ).toBeVisible();
    await page.getByRole("button", { name: "Reabrir", exact: true }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Confirmar" })
      .click();
    await expect(
      alerta(
        page,
        "Hay un envío a SUNAT en curso de este periodo: espera a que termine.",
      ),
    ).toBeVisible();
    // El periodo sigue generado: no se reabrió.
    expect(
      (await llamadas.previoArchivo(cliente.id, PERIODO)).estado.estado,
    ).toBe("generado");

    // 3. El ticket avanza solo (consulta a los 5 s y 20 s) y termina «Procesado con errores» con la lista de errores (CA-6, CA-14).
    await expect(estadoEnvio(panel)).toHaveAttribute(
      "data-estado",
      "con_errores",
      { timeout: 60_000 },
    );
    await expect(estadoEnvio(panel)).toHaveText("Procesado con errores");
    const errores = erroresSunat(panel);
    await expect(
      errores.getByText("1044 · Error de prueba del mock"),
    ).toHaveCount(2);

    // 4. El reporte se baja como adjunto y trae el texto del mock.
    const [descarga] = await Promise.all([
      page.waitForEvent("download"),
      errores
        .getByRole("button", { name: "Descargar reporte de errores" })
        .click(),
    ]);
    expect(descarga.suggestedFilename()).toMatch(/\.zip$/i);
    const reporte = primeraEntradaZip(readFileSync(await descarga.path()));
    expect(reporte.bytes.toString("utf8")).toContain(
      "Error de prueba del mock",
    );

    // 5. Con el envío ya final, reabrir procede; se corrige (3064 como DNG) y se regenera: versión 2.
    await page.getByRole("button", { name: "Reabrir", exact: true }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Confirmar" })
      .click();
    await expect(estado(page, "Periodo reabierto.")).toHaveCount(1);
    const lupa = await abrirLupaConEnter(page, "F001-3064");
    await abrirMenuAcciones(lupa, "F001-3064");
    await page.getByRole("menuitem", { name: "Clasificar como DNG" }).click();
    await expect(estado(page, "Compra clasificada.")).toHaveCount(1);
    await lupa.getByRole("button", { name: "Cerrar comprobante" }).click();
    await expect(lupa).toBeHidden();
    await expect(botonGenerar(panel)).toBeEnabled();
    await botonGenerar(panel).click();
    await expect(
      versiones(panel).getByText("Versión 2", { exact: true }),
    ).toBeVisible();
    await expect(estado(page, "Archivo generado.")).toHaveCount(1);

    // 6. «Reenviar a SUNAT» (nueva doble confirmación) y el segundo ticket termina «Procesado».
    await enviarConfirmando(page, panel, "Reenviar a SUNAT", PERIODO);
    await expect(estadoEnvio(panel)).toHaveAttribute(
      "data-estado",
      "sin_errores",
      { timeout: 60_000 },
    );
    await expect(estadoEnvio(panel)).toHaveText("Procesado por SUNAT");

    // 7. El historial del servidor: dos envíos, con ticket y en ese orden; ningún secreto (la vigilancia lo revisa).
    const envios = await llamadas.exigir<EnvioApi[]>(
      "GET",
      `/clientes/${cliente.id}/periodos/${PERIODO}/compras/envios`,
    );
    expect(envios.map((e) => e.estado).sort()).toEqual([
      "con_errores",
      "sin_errores",
    ]);
    expect(envios.every((e) => e.numTicket !== null)).toBe(true);
  });

  test("con la escritura apagada (por defecto) el estudio no ve «Enviar a SUNAT»", async ({
    siembra,
    sesiones,
    api,
  }) => {
    const { estudio, cliente } = await prepararGenerado(
      siembra,
      sesiones,
      api,
      { escritura: false },
    );
    const { page } = await sesiones.paginaDe(estudio.dueno);
    await page.goto(rutaCompras(cliente.id, PERIODO));
    await expect(filaDe(page, "F001-2056")).toBeVisible();
    const panel = await abrirPanelArchivo(page);
    await expect(
      versiones(panel).getByText("Versión 1", { exact: true }),
    ).toBeVisible();
    await expect(
      panel.getByRole("button", { name: /Enviar a SUNAT|Reenviar a SUNAT/ }),
    ).toHaveCount(0);
  });
});
