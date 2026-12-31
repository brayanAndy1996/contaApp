// Siembra por SQL de compras en dólares tal como quedan tras migrar a la spec 072: la marca `moneda_montos` vacía. La app
// ya no puede crearlas así. Misma conexión de migraciones que `siembra.ts` y misma regla: solo opera sobre `contapp_e2e`.
import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { BD_E2E } from "./pila/entorno.js";
import type { Cliente } from "./siembra.js";

/** Base DG, IGV DG y total de una versión. */
export type MontosSembrados = readonly [base: string, igv: string, total: string];

export interface CompraAntigua {
  readonly origen: "sire" | "agregada";
  readonly serie: string;
  readonly numero: number;
  readonly tipoCambio: string;
  /** La versión 1 y, si las hay, las ediciones posteriores (todas sin marca). */
  readonly versiones: readonly MontosSembrados[];
  /** RUC del proveedor (por defecto, el de «redondeo USD»). */
  readonly proveedor?: string;
  /** Moneda del comprobante (por defecto, USD). */
  readonly moneda?: "USD" | "PEN";
}

/** Proveedor de las compras sembradas (rol «redondeo USD» de `fixtures/rucs-prueba.json`). */
const PROVEEDOR = "20700000061";

async function conPool<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const url = process.env.MIGRATIONS_DATABASE_URL;
  if (url === undefined || new URL(url).pathname !== `/${BD_E2E}`) {
    throw new Error(`La siembra en dólares solo opera sobre ${BD_E2E}.`);
  }
  const pool = new Pool({ connectionString: url, max: 1 });
  try {
    const c = await pool.connect();
    try {
      await c.query("begin");
      const salida = await fn(c);
      await c.query("commit");
      return salida;
    } catch (e) {
      await c.query("rollback");
      throw e;
    } finally {
      c.release();
    }
  } finally {
    await pool.end();
  }
}

/** Inserta las compras con la fecha de creación dada (por defecto, ahora). */
export async function sembrarComprasAntiguas(
  cliente: Cliente,
  periodo: string,
  compras: readonly CompraAntigua[],
  creadaEn: Date = new Date(),
): Promise<void> {
  await conPool(async (c) => {
    const d = await c.query<{ usuario_id: string }>(
      `select usuario_id from membresia where tenant_id = $1 and rol = 'dueno' limit 1`,
      [cliente.tenantId],
    );
    const usuarioId = d.rows[0]?.usuario_id;
    if (usuarioId === undefined) throw new Error("Estudio sin Dueño.");
    for (const compra of compras) {
      let propuestaId: string | null = null;
      if (compra.origen === "sire") {
        const p = await c.query<{ id: string }>(
          `insert into propuesta (tenant_id, cliente_id, periodo, libro, fuente, hash, filas_recibidas,
                                  filas_nuevas, filas_iguales, filas_distintas, usuario_id)
           values ($1, $2, $3, 'compras', 'api', $4, 1, 1, 0, 0, $5) returning id`,
          [cliente.tenantId, cliente.id, periodo, randomUUID().replaceAll("-", "").repeat(2), usuarioId],
        );
        propuestaId = p.rows[0]!.id;
      }
      const r = await c.query<{ id: string }>(
        `insert into compra (tenant_id, cliente_id, periodo, propuesta_id, clave, tipo_doc, serie, numero,
                             doc_tipo, doc_numero, razon_social, fecha, moneda, tipo_cambio, origen,
                             version_vigente, creada_en)
         values ($1, $2, $3::text, $4, $5, '01', $6, $7, '6', $8, 'PRUEBA PROVEEDOR USD S.A.C.',
                 to_date($3::text || '12', 'YYYYMMDD'), $13, $9, $10, $11, $12) returning id`,
        [
          cliente.tenantId,
          cliente.id,
          periodo,
          propuestaId,
          `01|${compra.serie}|${compra.numero}|6|${compra.proveedor ?? PROVEEDOR}`,
          compra.serie,
          String(compra.numero),
          compra.proveedor ?? PROVEEDOR,
          compra.moneda === "PEN" ? null : compra.tipoCambio,
          compra.origen,
          compra.versiones.length,
          creadaEn,
          compra.moneda ?? "USD",
        ],
      );
      for (const [i, [base, igv, total]] of compra.versiones.entries()) {
        const accion = i > 0 ? "editar" : compra.origen === "sire" ? "original" : "agregada";
        await c.query(
          `insert into compra_version (tenant_id, compra_id, n, bi_dg, igv_dg, bi_dgng, igv_dgng, bi_dng, igv_dng,
                                       no_gravado, isc, icbper, otros_tributos, total, accion, creada_en)
           values ($1, $2, $3, $4, $5, 0, 0, 0, 0, 0, 0, 0, 0, $6, $7, $8)`,
          [cliente.tenantId, r.rows[0]!.id, i + 1, base, igv, total, accion, creadaEn],
        );
      }
    }
  });
}

/**
 * Deja la versión del archivo como la dejó la app anterior (`montos_en_soles` vacío) y devuelve cuándo se generó.
 * La tabla es inmutable: se salta el trigger solo en esta transacción, con el superusuario de la siembra.
 */
export async function envejecerArchivo(archivoId: string): Promise<Date> {
  return conPool(async (c) => {
    await c.query("set local session_replication_role = replica");
    const r = await c.query<{ generado_en: Date }>(
      "update archivo_generado set montos_en_soles = null where id = $1 returning generado_en",
      [archivoId],
    );
    const generado = r.rows[0]?.generado_en;
    if (generado === undefined) throw new Error("No existe el archivo.");
    return generado;
  });
}

/**
 * Deja la sugerencia de una compra como la guardó la versión anterior a la lupa convertida (072, entrega A): sin
 * `conversion` en el jsonb y moviendo toda la base. `compra_hallazgo` es de solo inserción: se salta el trigger solo en esta
 * transacción, con el superusuario de la siembra.
 */
export async function guardarSugerenciaAnterior(
  cliente: Cliente,
  comprobante: { serie: string; numero: number },
  sugerencia: Record<string, unknown>,
): Promise<void> {
  await conPool(async (c) => {
    await c.query("set local session_replication_role = replica");
    const r = await c.query(
      `update compra_hallazgo h set sugerencia = $4
         from compra k
        where k.id = h.compra_id and k.cliente_id = $1 and k.serie = $2 and k.numero = $3 and h.regla = 'R-ISC'`,
      [cliente.id, comprobante.serie, String(comprobante.numero), JSON.stringify(sugerencia)],
    );
    if (r.rowCount === 0) throw new Error("No hay sugerencia R-ISC que envejecer.");
  });
}

export interface VentaAntigua {
  readonly serie: string;
  readonly numero: number;
  readonly tipoCambio: string;
  /** Base gravada, IGV y total, en dólares tal como los guardaba la app anterior a la 072. */
  readonly montos: MontosSembrados;
}

/**
 * Ventas en dólares agregadas a mano antes de la 072: sin `moneda_montos`, o sea «por confirmar» (salvo en 0.00). La app ya no
 * puede crearlas así. Facturas a un cliente del catálogo sintético, del día 12 del periodo.
 */
export async function sembrarVentasAntiguas(
  cliente: Cliente,
  periodo: string,
  ventas: readonly VentaAntigua[],
  creadaEn: Date = new Date(),
): Promise<void> {
  await conPool(async (c) => {
    const d = await c.query<{ usuario_id: string }>(
      `select usuario_id from membresia where tenant_id = $1 and rol = 'dueno' limit 1`,
      [cliente.tenantId],
    );
    const usuarioId = d.rows[0]?.usuario_id;
    if (usuarioId === undefined) throw new Error("Estudio sin Dueño.");
    for (const v of ventas) {
      const [base, igv, total] = v.montos;
      await c.query(
        `insert into venta (tenant_id, cliente_id, periodo, origen, clave, tipo, serie, numero, numero_n, fecha,
                            tipo_doc_contraparte, doc_contraparte, nombre_contraparte, moneda, tipo_cambio, base_gravada, igv,
                            exonerada, inafecta, isc, icbper, otros, total, creada_por, creada_en)
         values ($1, $2, $3::text, 'manual', $4, '01', $5, $6::text, $7, to_date($3::text || '12', 'YYYYMMDD'), '6',
                 '20700000011', 'PRUEBA CLIENTE S.A.C.', 'USD', $8, $9, $10, 0, 0, 0, 0, 0, $11, $12, $13)`,
        [
          cliente.tenantId,
          cliente.id,
          periodo,
          `01|${v.serie}|${v.numero}`,
          v.serie,
          String(v.numero),
          v.numero,
          v.tipoCambio,
          base,
          igv,
          total,
          usuarioId,
          creadaEn,
        ],
      );
    }
  });
}
