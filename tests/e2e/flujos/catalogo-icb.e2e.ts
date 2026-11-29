// E-14 · Catálogo global de proveedores (spec 033, T15; CA-3, CA-9; RF-081, RF-084). Con los adaptadores en `mock`:
//  el super-admin (alta en `admin_plataforma`, TOTP enrolado por la pantalla) marca en `/admin/catalogo` al proveedor de
//  zapatillas (20700000070) como emisor de ISC. Su compra F001-5070 (DG 150.00 con IGV 27.00, que cuadra al 18 %) no
//  dispara R-ISC por sí sola: solo la marca lo hace. Un estudio que descarga DESPUÉS de marcar ve el hallazgo R-ISC del
//  proveedor marcado en la columna de alertas; al desactivar la marca, el estudio que descarga después ya no lo ve (D-6:
//  rige desde la siguiente evaluación). El catálogo es global: la prueba lo deja como lo encontró (borra la fila al
//  terminar, con la conexión de migraciones) y la marca vive el menor tiempo posible.
import type { Locator, Page } from "@playwright/test";
import { Pool } from "pg";
import {
  PERIODO,
  RUCS,
  expect,
  estado,
  test as base,
  type Api,
  type Cliente,
  type Estudio,
  type Sesion,
  type Sesiones,
} from "../soporte/fixtures.js";
import { ingresar } from "../soporte/selectores/acceso.js";
import { celda, fila, rutaCompras } from "../soporte/selectores/compras.js";
import { activarPorPantalla } from "../soporte/selectores/cuenta-segura.js";
import { esperarXmlDescargados } from "../soporte/selectores/lupa.js";
import type { Siembra } from "../soporte/siembra.js";
import { SiembraCuenta } from "../soporte/siembra-cuenta.js";

const COMPROBANTE = "F001-5070";
const RAZON_SOCIAL = "PRUEBA PROVEEDOR ZAPATILLAS S.A.C.";

function urlMigraciones(): string {
  const url = process.env.MIGRATIONS_DATABASE_URL;
  if (url === undefined)
    throw new Error("Falta MIGRATIONS_DATABASE_URL (la fija el globalSetup).");
  return url;
}

/** Borra la marca de prueba del catálogo (y nada más); sin fila no hace nada. El historial cae con el usuario que la creó. */
async function quitarProveedor(ruc: string): Promise<void> {
  const pool = new Pool({ connectionString: urlMigraciones(), max: 1 });
  try {
    const c = await pool.connect();
    try {
      await c.query("begin");
      await c.query("set local session_replication_role = replica");
      await c.query("delete from proveedor_global where ruc = $1", [ruc]);
      await c.query("commit");
    } catch (error) {
      await c.query("rollback").catch(() => undefined);
      throw error;
    } finally {
      c.release();
    }
  } finally {
    await pool.end();
  }
}

/**
 * La fila del proveedor en la tabla del catálogo (aria-label «Proveedores del catálogo»), no en cualquier `row` de la página:
 * el panel «Historial del proveedor» es otra tabla cuya fila «creado» también contiene el RUC (clave `ruc` del JSON).
 */
const filaCatalogo = (page: Page, ruc: string): Locator =>
  page
    .getByRole("table", { name: "Proveedores del catálogo", exact: true })
    .getByRole("row")
    .filter({ hasText: ruc });

const test = base.extend<{ cuentas: SiembraCuenta; proveedor: string }>({
  // La cuenta del super-admin se borra al terminar (junto con su historial del catálogo).
  cuentas: async ({}, use) => {
    const cuentas = new SiembraCuenta(urlMigraciones());
    await use(cuentas);
    await cuentas.limpiar();
  },
  // El RUC del catálogo que usa la prueba: limpio antes (corrida anterior cortada) y después.
  proveedor: async ({ cuentas }, use) => {
    void cuentas;
    await quitarProveedor(RUCS.zapatilla);
    await use(RUCS.zapatilla);
    await quitarProveedor(RUCS.zapatilla);
  },
});

/** Un estudio nuevo con su cliente de fixtures y las compras de 202610 descargadas (XML incluidos), listo en la grilla. */
async function estudioConComprasDescargadas(
  siembra: Siembra,
  sesiones: Sesiones,
  api: (s: Sesion) => Api,
): Promise<{
  estudio: Estudio;
  cliente: Cliente;
  page: Awaited<ReturnType<Sesiones["paginaDe"]>>["page"];
}> {
  const estudio = await siembra.estudio();
  const cliente = await siembra.cliente(estudio.tenantId);
  const { page, sesion } = await sesiones.paginaDe(estudio.dueno);
  const llamadas = api(sesion);
  await llamadas.cargarCredenciales(cliente.id);
  const trabajo = await llamadas.descargar(cliente.id, PERIODO);
  expect(trabajo.estado).toBe("completado");
  await esperarXmlDescargados(llamadas, cliente.id);
  await page.goto(rutaCompras(cliente.id, PERIODO));
  await expect(fila(page, COMPROBANTE)).toBeVisible();
  return { estudio, cliente, page };
}

test.setTimeout(180_000);

test.describe("E-14 · catálogo global de proveedores", () => {
  test("marcar un RUC como emisor de ISC hace que la descarga siguiente muestre R-ISC; al desactivarlo, deja de mostrarlo", async ({
    page,
    cuentas,
    proveedor,
    vigilancia,
    siembra,
    sesiones,
    api,
  }) => {
    // Un super-admin recién enrolado pasa por la pantalla de seguridad antes del panel (403 de «segundo_factor_requerido»).
    vigilancia.permitirError(/40[13]/);
    const admin = await cuentas.superAdmin();

    await test.step("el super-admin entra y enrola el segundo factor (la plataforma lo exige)", async () => {
      await page.goto("/login");
      await ingresar(page, admin.correo, admin.contrasena);
      await expect(page).toHaveURL(/\/cuenta\/seguridad$/);
      await activarPorPantalla(page, admin.contrasena);
    });

    await test.step("marca el RUC como emisor de ISC en el catálogo", async () => {
      await page.goto("/admin/catalogo");
      await expect(
        page.getByRole("heading", { name: "Catálogo de proveedores" }),
      ).toBeVisible();
      await page.getByLabel("RUC", { exact: true }).fill(proveedor);
      await page.getByLabel("Razón social", { exact: true }).fill(RAZON_SOCIAL);
      await page.getByRole("checkbox", { name: "Emisor de ISC" }).check();
      await page.getByRole("button", { name: "Agregar proveedor" }).click();
      await expect(estado(page, "Proveedor agregado al catálogo.")).toHaveCount(
        1,
      );
      const marcada = filaCatalogo(page, proveedor);
      await expect(marcada).toHaveCount(1);
      await expect(marcada).toContainText(RAZON_SOCIAL);
      await expect(marcada).toContainText("ISC");
      await expect(marcada).toContainText("Activa");
    });

    await test.step("un estudio que descarga después ve el hallazgo R-ISC del proveedor marcado", async () => {
      const { page: compras } = await estudioConComprasDescargadas(
        siembra,
        sesiones,
        api,
      );
      await expect(celda(compras, COMPROBANTE, "alertas")).toContainText(
        "R-ISC: Proveedor emisor de ISC",
      );
      // La marca solo toca a ese proveedor: otra compra con IGV que cuadra (F001-3064) no trae R-ISC.
      await expect(fila(compras, "F001-3064")).toBeVisible();
      await expect(celda(compras, "F001-3064", "alertas")).not.toContainText(
        "R-ISC",
      );
    });

    await test.step("el historial del proveedor lo muestra", async () => {
      await page
        .getByRole("button", { name: `Ver historial de ${proveedor}` })
        .click();
      await expect(
        page.getByRole("heading", { name: /^Historial del proveedor/ }),
      ).toContainText(proveedor);
    });

    await test.step("al desactivar la marca, el estudio que descarga después ya no ve R-ISC en ese proveedor", async () => {
      await page
        .getByRole("button", { name: `Desactivar ${proveedor}` })
        .click();
      await expect(estado(page, "Proveedor actualizado.")).toHaveCount(1);
      // El historial sigue abierto: la fila del catálogo se acota a su tabla.
      await expect(filaCatalogo(page, proveedor)).toContainText("Inactiva");

      const { page: compras } = await estudioConComprasDescargadas(
        siembra,
        sesiones,
        api,
      );
      await expect(celda(compras, COMPROBANTE, "alertas")).not.toContainText(
        "R-ISC",
      );
    });
  });
});
