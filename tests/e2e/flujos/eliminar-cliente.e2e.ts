// E-03 · Eliminar un cliente (spec 037, CA-12): el Dueño archiva un cliente, pide «Eliminar definitivamente» escribiendo
// el RUC, ve el banner de «Eliminación programada» con la fecha de purga y el aviso en la campana, y «Cancelar
// eliminación» lo deja archivado (vuelven «Reactivar» y «Eliminar definitivamente»). Cada prueba siembra su propio
// estudio; no hay limpieza: la BD de la E2E se borra entera al terminar y la fila de `cliente_eliminacion` es de solo
// inserción (la cancelación solo la marca).
import { RUCS, estado, expect, test } from "../soporte/fixtures.js";
import {
  campana,
  notificacion,
  panel,
} from "../soporte/selectores/notificaciones.js";

const RAZON = "CLIENTE A ELIMINAR S.A.C.";
const MS_DIA = 24 * 60 * 60 * 1000;
const LIMA_UTC_MENOS_5 = 5 * 60 * 60 * 1000;

/** Día de Lima de un instante ISO como lo muestra la pantalla (`fechaCorta`: «6/12/2026», sin ceros). */
function diaDeLima(iso: string): string {
  const lima = new Date(new Date(iso).getTime() - LIMA_UTC_MENOS_5);
  return `${lima.getUTCDate()}/${lima.getUTCMonth() + 1}/${lima.getUTCFullYear()}`;
}

test.describe("eliminar un cliente archivado", () => {
  test("el Dueño pide la eliminación con el RUC, la ve en el banner y la campana, y la cancela", async ({
    siembra,
    sesiones,
  }) => {
    const estudio = await siembra.estudio();
    const cliente = await siembra.cliente(estudio.tenantId, {
      ruc: RUCS.sanJuan,
      razonSocial: RAZON,
    });
    const { page } = await sesiones.paginaDe(estudio.dueno);

    // Un cliente activo solo se puede archivar: todavía no hay «Eliminar definitivamente».
    await page.goto(`/clientes/${cliente.id}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(RAZON);
    await expect(
      page.getByRole("button", {
        name: "Eliminar definitivamente",
        exact: true,
      }),
    ).toHaveCount(0);

    // Archivar (confirmación del modal de la ficha).
    await page.getByRole("button", { name: "Archivar", exact: true }).click();
    const confirmarArchivo = page.getByRole("alertdialog", {
      name: "¿Archivar este cliente?",
    });
    await confirmarArchivo
      .getByRole("button", { name: "Confirmar", exact: true })
      .click();
    await expect(
      estado(page, "El cliente está archivado y es de solo lectura."),
    ).toBeVisible();
    const reactivar = page.getByRole("button", {
      name: "Reactivar",
      exact: true,
    });
    const eliminar = page.getByRole("button", {
      name: "Eliminar definitivamente",
      exact: true,
    });
    await expect(reactivar).toBeVisible();
    await expect(eliminar).toBeVisible();

    // El modal exige el RUC exacto: sin él (o con otro) «Confirmar eliminación» sigue deshabilitado.
    await eliminar.click();
    const modal = page.getByRole("alertdialog", {
      name: "¿Eliminar definitivamente este cliente?",
    });
    const campoRuc = modal.getByLabel(
      "Escribe el RUC del cliente para confirmar",
      { exact: true },
    );
    const confirmar = modal.getByRole("button", {
      name: "Confirmar eliminación",
      exact: true,
    });
    await expect(modal).toContainText(RAZON);
    await expect(confirmar).toBeDisabled();
    await campoRuc.fill(RUCS.contribuyente);
    await expect(confirmar).toBeDisabled();
    await campoRuc.fill(RUCS.sanJuan);
    await expect(confirmar).toBeEnabled();

    const [respuesta] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.request().method() === "POST" &&
          new URL(r.url()).pathname.endsWith(
            `/clientes/${cliente.id}/eliminacion`,
          ),
      ),
      confirmar.click(),
    ]);
    expect(respuesta.status()).toBe(200);
    const { solicitadaEn, purgaEn } = (await respuesta.json()) as {
      solicitadaEn: string;
      purgaEn: string;
    };
    // La fecha de purga la calcula el backend: solicitud + 7 días (con una hora de holgura por el reloj de la BD).
    const plazo =
      new Date(purgaEn).getTime() - new Date(solicitadaEn).getTime();
    expect(Math.abs(plazo - 7 * MS_DIA)).toBeLessThan(60 * 60 * 1000);

    // Banner de «Eliminación programada» con el día de Lima de la purga; ya no hay Reactivar ni Eliminar.
    await expect(modal).toHaveCount(0);
    const banner = estado(page, "Eliminación programada");
    await expect(banner).toBeVisible();
    await expect(banner).toContainText(
      `Este cliente se eliminará definitivamente el ${diaDeLima(purgaEn)} salvo que se cancele.`,
    );
    await expect(banner).toContainText(/el \d{1,2}\/\d{1,2}\/\d{4} salvo/);
    await expect(reactivar).toHaveCount(0);
    await expect(eliminar).toHaveCount(0);

    // La eliminación pendiente sobrevive a recargar (GET /clientes/:id trae `eliminacion`) y avisa en la campana.
    await page.reload();
    await expect(estado(page, "Eliminación programada")).toContainText(
      diaDeLima(purgaEn),
    );
    await expect(campana(page)).toHaveAccessibleName(
      "Notificaciones, 1 sin leer",
    );
    await campana(page).click();
    await expect(
      notificacion(
        panel(page),
        `Se solicitó eliminar definitivamente a ${RAZON}. Se borrará el ${diaDeLima(purgaEn)} salvo que se cancele.`,
      ),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel(page)).toHaveCount(0);

    // Cancelar la eliminación: el cliente sigue archivado, sin banner, y vuelven las dos acciones.
    const cancelar = page.getByRole("button", {
      name: "Cancelar eliminación",
      exact: true,
    });
    const [cancelada] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.request().method() === "DELETE" &&
          new URL(r.url()).pathname.endsWith(
            `/clientes/${cliente.id}/eliminacion`,
          ),
      ),
      cancelar.click(),
    ]);
    expect(cancelada.status()).toBe(200);
    await expect(estado(page, "Eliminación programada")).toHaveCount(0);
    await expect(cancelar).toHaveCount(0);
    await expect(
      estado(page, "El cliente está archivado y es de solo lectura."),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Reactivar", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", {
        name: "Eliminar definitivamente",
        exact: true,
      }),
    ).toBeVisible();

    // Tras recargar sigue archivado y sin eliminación pendiente; la campana suma el aviso de la cancelación.
    await page.reload();
    await expect(
      estado(page, "El cliente está archivado y es de solo lectura."),
    ).toBeVisible();
    await expect(estado(page, "Eliminación programada")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Reactivar", exact: true }),
    ).toBeVisible();
    await expect(campana(page)).toHaveAccessibleName(/sin leer/);
    await campana(page).click();
    await expect(
      notificacion(
        panel(page),
        `Se canceló la eliminación de ${RAZON}. El cliente sigue archivado.`,
      ),
    ).toBeVisible();
  });
});
