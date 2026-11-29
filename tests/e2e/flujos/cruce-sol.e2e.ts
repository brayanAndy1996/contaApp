// E-09 Ventas · Cruce con SOL (spec 035, T14; HU-13, RF-050; CA-1, CA-9). Con los mocks de SIRE y de SOL del contribuyente de
// prueba (`fixtures/sire/20700000002-ventas-202610.json` trae B001-290 y B001-292; `fixtures/sol/emitidos/20700000002/202610.json`
// trae además B001-291 —también con ceros a la izquierda—, la 07 F001-5 negativa, la USD F002-3 a 3.752 y un anulado F001-20)
// y el worker real:
//  descargar la propuesta → «Falta B001-291» → «Cruzar con SOL» → B001-291 aparece como faltante con «Agregar»
//  (SOL la da con y sin ceros: ambas filas salen y la lista las trata como la misma clave) y el anulado va aparte → «Agregar» abre el formulario de 013 prellenado → guardar → sale de
//  la lista de faltantes y la serie B001 queda «Numeración completa», sin volver a cruzar.
import { PERIODO, alerta, expect, estado, test } from "../soporte/fixtures.js";
import {
  botonDescargar,
  filaDeVenta,
  regionCorrelatividad,
  rutaVentas,
} from "../soporte/selectores/ventas.js";

test.setTimeout(120_000);

test("cruzar con SOL lista B001-291, «Agregar» abre el formulario prellenado y al guardar la serie queda completa", async ({
  siembra,
  sesiones,
  api,
}) => {
  const estudio = await siembra.estudio();
  const cliente = await siembra.cliente(estudio.tenantId);
  const { page, sesion } = await sesiones.paginaDe(estudio.dueno);
  await api(sesion).cargarCredenciales(cliente.id);

  await page.goto(rutaVentas(cliente.id, PERIODO));
  await expect(
    page.getByRole("heading", { name: "Ventas", exact: true }),
  ).toBeVisible();

  // 1. La propuesta del SIRE trae B001-290 y B001-292: la serie B001 tiene el salto 291.
  await botonDescargar(page).click();
  await expect(page.getByText("11 nuevos, 0 difieren")).toBeVisible({
    timeout: 30_000,
  });
  await expect(filaDeVenta(page, "B001-290")).toBeVisible();
  await expect(filaDeVenta(page, "B001-292")).toBeVisible();
  await expect(filaDeVenta(page, "B001-291")).toHaveCount(0);

  const correlatividad = regionCorrelatividad(page);
  const serieB001 = correlatividad.getByRole("group", {
    name: "Tipo 03 · serie B001",
  });
  await expect(serieB001.getByText("Falta B001-291")).toHaveCount(1);

  // 2. Antes de cruzar no hay lista; «Cruzar con SOL» encola el trabajo y la tarjeta recarga sola al terminar.
  const tarjeta = page.getByRole("region", { name: "Cruce con SOL" });
  await expect(
    tarjeta.getByText("Aún no se cruzó este periodo con SOL."),
  ).toBeVisible();
  await tarjeta.getByRole("button", { name: "Cruzar con SOL" }).click();

  const faltantes = tarjeta.getByRole("list", {
    name: "Emitidos en SOL que faltan en la propuesta",
  });
  await expect(faltantes).toBeVisible({ timeout: 30_000 });
  const fila291 = faltantes
    .getByRole("listitem")
    .filter({ hasText: "B001-291" });
  await expect(fila291).toHaveCount(1);
  await expect(fila291).toContainText("2026-10-04");
  await expect(fila291).toContainText("118.00");
  await expect(
    fila291.getByRole("button", { name: "Agregar", exact: true }),
  ).toBeVisible();
  // Lo anulado en SOL se informa aparte y sin «Agregar».
  const anulados = tarjeta.getByRole("list", { name: "Anulados en SOL" });
  await expect(anulados.getByRole("listitem")).toHaveCount(1);
  await expect(anulados).toContainText("F001-20");
  await expect(anulados.getByRole("button")).toHaveCount(0);

  // 3. «Agregar» abre el formulario de 013 prellenado con lo que dio SOL (origen manual).
  await fila291.getByRole("button", { name: "Agregar", exact: true }).click();
  const formulario = page.getByRole("form", { name: "Agregar venta" });
  await expect(formulario).toBeVisible();
  await expect(formulario.getByLabel("Tipo", { exact: true })).toHaveValue(
    "03",
  );
  await expect(formulario.getByLabel("Serie", { exact: true })).toHaveValue(
    "B001",
  );
  await expect(formulario.getByLabel("Número", { exact: true })).toHaveValue(
    "291",
  );
  await expect(
    formulario.getByLabel("Fecha de emisión", { exact: true }),
  ).toHaveValue("2026-10-04");
  // El <Select> va dentro del <Label>: su nombre accesible incluye las opciones («Moneda PEN USD»), por eso sin `exact`.
  await expect(
    formulario.getByRole("combobox", { name: "Moneda" }),
  ).toHaveValue("PEN");
  await expect(
    formulario.getByLabel("Base gravada", { exact: true }),
  ).toHaveValue("100.00");
  await expect(formulario.getByLabel("IGV", { exact: true })).toHaveValue(
    "18.00",
  );
  await expect(formulario.getByLabel("Total", { exact: true })).toHaveValue(
    "118.00",
  );

  // 4. Guardar: la venta entra a la propuesta, sale de la lista de faltantes y la serie queda completa sin volver a cruzar.
  await formulario
    .getByRole("button", { name: "Agregar", exact: true })
    .click();
  await expect(estado(page, "Venta agregada.")).toHaveCount(1);
  await expect(formulario).toHaveCount(0);
  await expect(filaDeVenta(page, "B001-291")).toBeVisible();
  await expect(
    faltantes.getByRole("listitem").filter({ hasText: "B001-291" }),
  ).toHaveCount(0);
  await expect(serieB001.getByText("Numeración completa")).toBeVisible();
  await expect(serieB001.getByText("Falta B001-291")).toHaveCount(0);

  // Sin errores ni avisos duplicados al terminar.
  await expect(alerta(page, /./)).toHaveCount(0);
});
