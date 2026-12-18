// Selectores del envío a SUNAT (spec 032, T19) dentro del panel «Generar archivo» de compras. Solo roles y textos de
// `apps/frontend/lib/envios.ts` (`MENSAJES_ENVIO`).
import { type Locator, type Page } from "@playwright/test";

/** La sección «Envío a SUNAT» del panel. */
export const seccionEnvio = (panel: Locator): Locator =>
  panel.getByRole("region", { name: "Envío a SUNAT", exact: true });

/** El estado visible del envío (el `Badge` lleva `data-estado`). */
export const estadoEnvio = (panel: Locator): Locator =>
  seccionEnvio(panel).locator("[data-estado]");

/** Los errores que devolvió SUNAT (con el botón del reporte). */
export const erroresSunat = (panel: Locator): Locator =>
  panel.getByRole("region", { name: "Errores de SUNAT", exact: true });

/** El modal de la segunda confirmación (se abre tras «Enviar» o «Reenviar»). */
export const modalEnvio = (page: Page): Locator =>
  page.getByRole("dialog", { name: "Confirmar envío a SUNAT" });

/** Abre el modal con «Enviar a SUNAT» / «Reenviar a SUNAT», escribe el periodo y confirma el envío. */
export async function enviarConfirmando(
  page: Page,
  panel: Locator,
  boton: "Enviar a SUNAT" | "Reenviar a SUNAT",
  periodo: string,
): Promise<void> {
  await seccionEnvio(panel)
    .getByRole("button", { name: boton, exact: true })
    .click();
  const modal = modalEnvio(page);
  const confirmar = modal.getByRole("button", {
    name: "Confirmar envío",
    exact: true,
  });
  // Doble confirmación: sin escribir el periodo no se puede confirmar.
  await modal.waitFor();
  if (await confirmar.isEnabled()) {
    throw new Error(
      "«Confirmar envío» debería estar bloqueado sin el periodo.",
    );
  }
  await modal
    .getByLabel("Escribe el periodo para confirmar (AAAAMM)")
    .fill(periodo);
  await confirmar.click();
  await modal.waitFor({ state: "hidden" });
}
