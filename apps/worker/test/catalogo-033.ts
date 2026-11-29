// Soporte de las pruebas del worker de la spec 033 (T4, rojo). No es código de producción ni una prueba.
// Siembra y limpia `proveedor_global` (catálogo global de ContApp: sin `tenant_id`) con el rol administrativo, y siembra compras con un
// proveedor distinto cada una para medir la lectura de marcas. Los nombres de tabla y columna son los de `plan.md` (BD 0090). Hasta
// T9 la tabla no existe: toda siembra falla por ausencia (42P01), que es el rojo esperado.
import type { ContappDb } from "@contapp/db";
import { sembrarPropuestaCompras, type MundoVentas } from "./compras.js";

export interface OpcionesMarca {
  isc?: boolean;
  icbper?: boolean;
  activa?: boolean;
  razonSocial?: string | null;
  nota?: string | null;
}

/** Proveedores sintéticos (RUC 20… con dígito verificador módulo 11 válido) que solo usa esta spec; ningún otro fixture los toca. */
export const RUC_ISC = "20330330016";
export const RUC_ICB = "20330330024";
export const RUC_AMBOS = "20330330032";
export const RUC_LIBRE = "20330330041";
export const RUC_INACTIVO = "20330330059";
export const RUC_OTRO_MARCADO = "20330330067";
export const RUCS_033 = [RUC_ISC, RUC_ICB, RUC_AMBOS, RUC_LIBRE, RUC_INACTIVO, RUC_OTRO_MARCADO];

/** San Juan (F001-1040) y el emisor de ICBPER (F001-3064) de los fixtures de XML. */
export const RUC_SAN_JUAN = "20700000011";
export const RUC_ICBPER_FIXTURE = "20700000053";

/** Alta o cambio de una marca del catálogo (rol administrativo: no pasa por las funciones de plataforma ni deja historial). */
export async function sembrarMarca(admin: ContappDb, ruc: string, o: OpcionesMarca = {}): Promise<void> {
  await admin.pool.query(
    `insert into proveedor_global (ruc, razon_social, emisor_isc, emisor_icbper, nota, activa, version, actualizada_en)
     values ($1, $2, $3, $4, $5, $6, 1, now())
     on conflict (ruc) do update set razon_social = excluded.razon_social, emisor_isc = excluded.emisor_isc,
       emisor_icbper = excluded.emisor_icbper, nota = excluded.nota, activa = excluded.activa, version = proveedor_global.version + 1,
       actualizada_en = now()`,
    [ruc, o.razonSocial ?? null, o.isc ?? false, o.icbper ?? false, o.nota ?? null, o.activa ?? true],
  );
}

/** Cambia solo las columnas dadas de una marca ya sembrada (como la «siguiente edición» del catálogo). */
export async function cambiarMarca(admin: ContappDb, ruc: string, o: Pick<OpcionesMarca, "isc" | "icbper" | "activa">): Promise<void> {
  await admin.pool.query(
    `update proveedor_global set emisor_isc = coalesce($2, emisor_isc), emisor_icbper = coalesce($3, emisor_icbper),
       activa = coalesce($4, activa), version = version + 1, actualizada_en = now() where ruc = $1`,
    [ruc, o.isc ?? null, o.icbper ?? null, o.activa ?? null],
  );
}

/** Borra las marcas dadas (y su historial, si lo hubiera). No falla si la tabla aún no existe (rojo). */
export async function limpiarMarcas(admin: ContappDb, rucs: readonly string[]): Promise<void> {
  const c = await admin.pool.connect();
  try {
    await c.query("SET session_replication_role = replica");
    await c.query("delete from proveedor_global_historial where ruc = any($1::text[])", [[...rucs]]).catch(() => undefined);
    await c.query("delete from proveedor_global where ruc = any($1::text[])", [[...rucs]]).catch(() => undefined);
  } finally {
    await c.query("SET session_replication_role = DEFAULT").catch(() => undefined);
    c.release();
  }
}

/** RUC sintético número `g` (1..): `20` + 9 dígitos, distinto por compra. */
export const rucNumero = (g: number): string => `20${String(g).padStart(9, "0")}`;

/**
 * `n` compras `sire` (serie F900, números 1..n; tipo 01, S/ 118.00 que cuadra) con un proveedor DISTINTO cada una (`rucNumero(g)`),
 * en una sola sentencia: el volumen de CA-10 con una consulta de marcas real por compra. Cuelga de una propuesta sembrada.
 */
export async function sembrarComprasConRucs(
  admin: ContappDb,
  m: Pick<MundoVentas, "T" | "u" | "c">,
  n: number,
  o: { periodo?: string } = {},
): Promise<void> {
  const periodo = o.periodo ?? "202610";
  const propuestaId = await sembrarPropuestaCompras(admin, m, { periodo, filas: n });
  const cx = await admin.pool.connect();
  try {
    await cx.query("BEGIN");
    await cx.query(
      `with c as (
         insert into compra (tenant_id, cliente_id, periodo, propuesta_id, clave, tipo_doc, serie, numero, doc_tipo,
                             doc_numero, razon_social, fecha, moneda, tipo_cambio, origen, version_vigente)
         select $1, $2, $3, $4, '01|F900|' || g || '|6|20' || lpad(g::text, 9, '0'), '01', 'F900', g::text, '6',
                '20' || lpad(g::text, 9, '0'), 'PROVEEDOR SEMBRADO', '2026-10-05', 'PEN', null, 'sire', 1
           from generate_series(1, $5::int) g
         returning tenant_id, id)
       insert into compra_version (tenant_id, compra_id, n, bi_dg, igv_dg, bi_dgng, igv_dgng, bi_dng, igv_dng, no_gravado,
                                   isc, icbper, otros_tributos, total, excluida, motivo, clasificada, accion)
       select tenant_id, id, 1, 100, 18, 0, 0, 0, 0, 0, 0, 0, 0, 118, false, null, false, 'original' from c`,
      [m.T, m.c.id, periodo, propuestaId, n],
    );
    await cx.query("COMMIT");
  } catch (e) {
    await cx.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    cx.release();
  }
}

/**
 * `total` entradas del catálogo con RUC `rucNumero(1..total)`: las `coincidentes` primeras son proveedores de las compras sembradas
 * (todas activas, con las marcas `isc`/`icbper` dadas); el resto no coincide con ninguna compra.
 */
export async function sembrarCatalogoMasivo(
  admin: ContappDb,
  total: number,
  o: { coincidentes: number; isc?: boolean; icbper?: boolean },
): Promise<void> {
  await admin.pool.query(
    `insert into proveedor_global (ruc, razon_social, emisor_isc, emisor_icbper, nota, activa, version, actualizada_en)
     select '20' || lpad(g::text, 9, '0'), null, g <= $2::int and $3::boolean, g <= $2::int and $4::boolean, null, true, 1, now()
       from generate_series(1, $1::int) g
     on conflict (ruc) do update set emisor_isc = excluded.emisor_isc, emisor_icbper = excluded.emisor_icbper, activa = true,
       version = proveedor_global.version + 1, actualizada_en = now()`,
    [total, o.coincidentes, o.isc ?? false, o.icbper ?? false],
  );
}

/** Pone ISC (o ICBPER) a las `coincidentes` primeras entradas masivas: lo que cambia el hallazgo de esas compras. */
export async function marcarMasivo(
  admin: ContappDb,
  coincidentes: number,
  o: { isc?: boolean; icbper?: boolean },
): Promise<void> {
  await admin.pool.query(
    `update proveedor_global set emisor_isc = coalesce($2, emisor_isc), emisor_icbper = coalesce($3, emisor_icbper),
       version = version + 1, actualizada_en = now()
      where ruc between '20' || lpad('1', 9, '0') and '20' || lpad($1::text, 9, '0')`,
    [coincidentes, o.isc ?? null, o.icbper ?? null],
  );
}

/** Borra las entradas masivas (`rucNumero(1..total)`). No falla si la tabla aún no existe (rojo). */
export async function limpiarCatalogoMasivo(admin: ContappDb, total: number): Promise<void> {
  const c = await admin.pool.connect();
  try {
    await c.query("SET session_replication_role = replica");
    await c.query(
      "delete from proveedor_global where ruc between '20' || lpad('1', 9, '0') and '20' || lpad($1::text, 9, '0')",
      [total],
    ).catch(() => undefined);
  } finally {
    await c.query("SET session_replication_role = DEFAULT").catch(() => undefined);
    c.release();
  }
}
