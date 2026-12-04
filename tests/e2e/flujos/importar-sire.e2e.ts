// E-13 Importar el archivo real del SIRE (spec 044; HU-12, HU-14; CA-1, CA-2, CA-3). Con los TXT reales de
// `fixtures/sire/http` del contribuyente de prueba (RUC 20700000002, periodo 202610):
//   - ventas: el TXT suelto muestra la vista previa y, al confirmar, se guarda sin pasar por la cola;
//   - compras: el ZIP del TXT muestra la vista previa; al confirmar queda «en cola» y el trabajo
//     `sire.propuesta.importar` deja las compras en la grilla;
//   - un archivo de otro RUC se rechaza entero con un mensaje claro y no guarda nada.
// Los Dueños entran por `sesiones.paginaDe`, que ya resuelve la verificación en dos pasos (029).
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PERIODO, RUCS, alerta, expect, test } from "../soporte/fixtures.js";
import {
  fila as filaDe,
  filasDeCompras,
  rutaCompras,
} from "../soporte/selectores/compras.js";
import { filaDeVenta, rutaVentas } from "../soporte/selectores/ventas.js";

test.setTimeout(90_000);

const carpetaFixtures = fileURLToPath(
  new URL("../../../fixtures/sire/http/", import.meta.url),
);
const rutaFixture = (nombre: string): string => `${carpetaFixtures}${nombre}`;
const bytesDe = (nombre: string): Buffer => readFileSync(rutaFixture(nombre));

const VENTAS_TXT = "ventas-propuesta-202610.txt";
const COMPRAS_TXT = "compras-propuesta-202610.txt";
const COMPRAS_AJENO_TXT = "compras-propuesta-202610-ruc-ajeno.txt";
const FILAS_VENTAS = 8;
const FILAS_COMPRAS = 9;

/** Empaqueta el TXT en un ZIP, como lo baja el portal. */
function empaquetar(dir: string, nombreTxt: string): Buffer {
  mkdirSync(dir, { recursive: true });
  const zip = `${dir}/propuesta.zip`;
  execFileSync("zip", ["-j", "-q", zip, rutaFixture(nombreTxt)]);
  return readFileSync(zip);
}

test("ventas: el TXT real muestra la vista previa y se confirma sin pasar por la cola", async ({
  siembra,
  sesiones,
}) => {
  const estudio = await siembra.estudio();
  const cliente = await siembra.cliente(estudio.tenantId, {
    ruc: RUCS.contribuyente,
  });
  const { page } = await sesiones.paginaDe(estudio.dueno);

  await page.goto(`/clientes/${cliente.id}/ventas/importar?periodo=${PERIODO}`);
  await expect(
    page.getByRole("heading", { name: "Importar propuesta de ventas" }),
  ).toBeVisible();
  await page.getByLabel(/^Archivo/).setInputFiles({
    name: VENTAS_TXT,
    mimeType: "text/plain",
    buffer: bytesDe(VENTAS_TXT),
  });
  await page.getByRole("button", { name: "Revisar archivo" }).click();

  const vista = page.getByLabel("Vista previa");
  await expect(vista.getByText(`Filas válidas: ${FILAS_VENTAS}`)).toBeVisible();
  await expect(vista.getByText("Filas con error: 0")).toBeVisible();
  await expect(vista.getByRole("row")).toHaveCount(FILAS_VENTAS + 1);

  await vista.getByRole("button", { name: "Confirmar importación" }).click();
  const resultado = page.getByLabel("Resultado");
  await expect(
    resultado.getByText(`${FILAS_VENTAS} nuevos, 0 difieren`),
  ).toBeVisible();
  await expect(vista).toHaveCount(0);

  await resultado.getByRole("link", { name: "Ver ventas del periodo" }).click();
  await expect(page).toHaveURL(rutaVentas(cliente.id, PERIODO));
  await expect(filaDeVenta(page, "B001-290")).toBeVisible();
  await expect(filaDeVenta(page, "B001-292")).toBeVisible();
  await expect(filaDeVenta(page, "F001-11")).toBeVisible();
  await expect(alerta(page, /./)).toHaveCount(0);
});

test("compras: el ZIP real se revisa, se confirma, queda en cola y las compras llegan a la grilla", async ({
  siembra,
  sesiones,
}, testInfo) => {
  const estudio = await siembra.estudio();
  const cliente = await siembra.cliente(estudio.tenantId, {
    ruc: RUCS.contribuyente,
  });
  const { page } = await sesiones.paginaDe(estudio.dueno);
  const zip = empaquetar(testInfo.outputPath("zip"), COMPRAS_TXT);

  // Entrada por el enlace «Importar propuesta» de la pantalla de compras.
  await page.goto(rutaCompras(cliente.id, PERIODO));
  await expect(filasDeCompras(page)).toHaveCount(0);
  await page.getByRole("link", { name: "Importar propuesta" }).click();
  await expect(
    page.getByRole("heading", { name: "Importar propuesta de compras" }),
  ).toBeVisible();
  await expect(page).toHaveURL(
    `/clientes/${cliente.id}/compras/importar?periodo=${PERIODO}`,
  );

  await page.getByLabel(/^Archivo del SIRE/).setInputFiles({
    name: "propuesta.zip",
    mimeType: "application/zip",
    buffer: zip,
  });
  await page.getByRole("button", { name: "Revisar archivo" }).click();

  const vista = page.getByLabel("Vista previa");
  await expect(
    vista.getByText(`Filas válidas: ${FILAS_COMPRAS}`),
  ).toBeVisible();
  await expect(vista.getByText("Filas con error: 0")).toBeVisible();

  await vista.getByRole("button", { name: "Confirmar importación" }).click();
  const resultado = page.getByLabel("Resultado");
  await expect(
    resultado.getByText(
      "La importación quedó en cola. Cuando termine verás las compras del periodo.",
    ),
  ).toBeVisible();
  await expect(vista).toHaveCount(0);

  // El trabajo `sire.propuesta.importar` corre en el worker; la grilla se ve al terminar.
  await resultado
    .getByRole("link", { name: "Ver compras del periodo" })
    .click();
  await expect(page).toHaveURL(rutaCompras(cliente.id, PERIODO));
  await expect(async () => {
    await page.reload();
    // La grilla es virtual: solo pinta las filas a la vista, así que el total sale del resumen de la descarga.
    await expect(
      page.getByText(`${FILAS_COMPRAS} nuevas, 0 distintas`),
    ).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 45_000 });
  await expect(filasDeCompras(page).first()).toBeVisible();
  // Las mismas alertas que la descarga del mismo contenido (CA-2): la mixta 21.48 / 1.61 del proveedor nuevo.
  const mixta = filaDe(page, "F001-2056");
  await expect(mixta).toContainText("R-MIX");
  await expect(mixta).toContainText("R-NEW");
  await expect(mixta).toContainText("21.48");
  await expect(mixta).toContainText("1.61");
  await expect(alerta(page, /./)).toHaveCount(0);
});

test("compras: un archivo de otro RUC se rechaza entero, con un mensaje claro y sin guardar nada", async ({
  siembra,
  sesiones,
  vigilancia,
}) => {
  vigilancia.permitirError(/status of 422/);
  const estudio = await siembra.estudio();
  const cliente = await siembra.cliente(estudio.tenantId, {
    ruc: RUCS.contribuyente,
  });
  const { page } = await sesiones.paginaDe(estudio.dueno);

  await page.goto(
    `/clientes/${cliente.id}/compras/importar?periodo=${PERIODO}`,
  );
  await page.getByLabel(/^Archivo del SIRE/).setInputFiles({
    name: COMPRAS_AJENO_TXT,
    mimeType: "text/plain",
    buffer: bytesDe(COMPRAS_AJENO_TXT),
  });
  await page.getByRole("button", { name: "Revisar archivo" }).click();

  await expect(
    alerta(page, "El archivo no corresponde a este cliente o a este periodo."),
  ).toHaveCount(1);
  await expect(page.getByLabel("Vista previa")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Confirmar importación" }),
  ).toHaveCount(0);

  await page.goto(rutaCompras(cliente.id, PERIODO));
  await expect(filasDeCompras(page)).toHaveCount(0);
});
