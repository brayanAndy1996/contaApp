// Siembra por SQL de la grilla de compras (spec 058a, T12): compras con las cifras de los criterios de aceptación
// (nota de crédito, dólares del SIRE, excluidas antiguas sin motivo o con motivo en blanco) y el volumen de 5.000 con
// montos distintos y XML. Misma conexión de migraciones que `siembra.ts` y misma regla: solo sobre la BD de la E2E.
import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { BD_E2E } from "./pila/entorno.js";
import { RUCS, type Cliente } from "./siembra.js";

async function conPool<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const url = process.env.MIGRATIONS_DATABASE_URL;
  if (url === undefined || new URL(url).pathname !== `/${BD_E2E}`) {
    throw new Error(`La siembra de la grilla solo opera sobre ${BD_E2E}.`);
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

async function duenoDe(c: PoolClient, cliente: Cliente): Promise<string> {
  const d = await c.query<{ usuario_id: string }>(
    "select usuario_id from membresia where tenant_id = $1 and rol = 'dueno' limit 1",
    [cliente.tenantId],
  );
  const id = d.rows[0]?.usuario_id;
  if (id === undefined) throw new Error("Estudio sin Dueño.");
  return id;
}

async function propuesta(c: PoolClient, cliente: Cliente, periodo: string, filas: number): Promise<string> {
  const p = await c.query<{ id: string }>(
    `insert into propuesta (tenant_id, cliente_id, periodo, libro, fuente, hash, filas_recibidas,
                            filas_nuevas, filas_iguales, filas_distintas, usuario_id)
     values ($1, $2, $3, 'compras', 'api', $4, $5, $5, 0, 0, $6) returning id`,
    [
      cliente.tenantId,
      cliente.id,
      periodo,
      randomUUID().replaceAll("-", "").repeat(2),
      filas,
      await duenoDe(c, cliente),
    ],
  );
  return p.rows[0]!.id;
}

export interface CompraSembrada {
  readonly tipo?: "01" | "07";
  readonly serie: string;
  readonly numero: number;
  readonly razonSocial?: string;
  readonly origen?: "sire" | "agregada";
  readonly moneda?: "PEN" | "USD";
  readonly tipoCambio?: string | null;
  /** AAAA-MM-DD; por defecto, el día 12 del periodo. */
  readonly fecha?: string;
  /** Base DG, IGV DG y total. */
  readonly montos: readonly [base: string, igv: string, total: string];
  /** Si viene, la compra queda excluida en la versión 2 con ese motivo (`null` o en blanco: exclusión antigua). */
  readonly excluidaCon?: { readonly motivo: string | null };
}

export async function sembrarCompras(cliente: Cliente, periodo: string, compras: readonly CompraSembrada[]): Promise<void> {
  await conPool(async (c) => {
    const propuestaId = await propuesta(c, cliente, periodo, compras.length);
    for (const compra of compras) {
      const origen = compra.origen ?? "sire";
      const r = await c.query<{ id: string }>(
        `insert into compra (tenant_id, cliente_id, periodo, propuesta_id, clave, tipo_doc, serie, numero,
                             doc_tipo, doc_numero, razon_social, fecha, moneda, tipo_cambio, origen, version_vigente)
         values ($1, $2, $3::text, $4, $5, $6, $7, $8, '6', $9, $10,
                 coalesce($15::date, to_date($3::text || '12', 'YYYYMMDD')), $11, $12, $13, $14) returning id`,
        [
          cliente.tenantId,
          cliente.id,
          periodo,
          origen === "sire" ? propuestaId : null,
          `${compra.tipo ?? "01"}|${compra.serie}|${compra.numero}|6|${RUCS.generico}`,
          compra.tipo ?? "01",
          compra.serie,
          String(compra.numero),
          RUCS.generico,
          compra.razonSocial ?? "PRUEBA PROVEEDOR GRILLA S.A.C.",
          compra.moneda ?? "PEN",
          compra.tipoCambio ?? null,
          origen,
          compra.excluidaCon === undefined ? 1 : 2,
          compra.fecha ?? null,
        ],
      );
      const versiones = compra.excluidaCon === undefined ? 1 : 2;
      for (let n = 1; n <= versiones; n += 1) {
        await c.query(
          `insert into compra_version (tenant_id, compra_id, n, bi_dg, igv_dg, bi_dgng, igv_dgng, bi_dng, igv_dng,
                                       no_gravado, isc, icbper, otros_tributos, total, accion, excluida, motivo)
           values ($1, $2, $3, $4, $5, 0, 0, 0, 0, 0, 0, 0, 0, $6, $7, $8, $9)`,
          [
            cliente.tenantId,
            r.rows[0]!.id,
            n,
            compra.montos[0],
            compra.montos[1],
            compra.montos[2],
            n === 2 ? "excluir" : origen === "sire" ? "original" : "agregada",
            n === 2,
            n === 2 ? compra.excluidaCon!.motivo : null,
          ],
        );
      }
    }
  });
}

/**
 * `n` compras del SIRE con base, proveedor y fecha distintos (para que ordenar sirva de algo) y, si se pide, un XML
 * «real» de un ítem por compra, para que la columna Glosa tenga de dónde leer. La base de la compra `i` (0 a n-1) es
 * `100.00 + ((i * 7919) mod n) / 100`: distinta en cada una y en desorden respecto de la fecha.
 */
export async function sembrarVolumen(
  cliente: Cliente,
  periodo: string,
  n: number,
  opciones: { conXml?: boolean } = {},
): Promise<void> {
  if (n % 7919 === 0) throw new Error("n no puede ser múltiplo de 7919.");
  await conPool(async (c) => {
    const propuestaId = await propuesta(c, cliente, periodo, n);
    await c.query(
      `with g as (
         select i, gen_random_uuid() as id,
                round(100 + ((i::bigint * 7919) % $6::int)::numeric / 100, 2) as base
           from generate_series(0, $6::int - 1) as i
       ), c as (
         insert into compra (id, tenant_id, cliente_id, periodo, propuesta_id, clave, tipo_doc, serie, numero,
                             doc_tipo, doc_numero, razon_social, fecha, moneda, origen, version_vigente)
         select id, $1::uuid, $2::uuid, $3::text, $4::uuid, '01|F001|' || (i + 1) || '|6|' || $5::text,
                '01', 'F001', (i + 1)::text, '6', $5::text,
                'PRUEBA PROVEEDOR ' || lpad((((i::bigint * 104729) % $6::int))::text, 5, '0') || ' S.A.C.',
                (to_date($3::text || '01', 'YYYYMMDD') + (i % 28)), 'PEN', 'sire', 1
           from g
         returning id
       )
       insert into compra_version (tenant_id, compra_id, n, bi_dg, igv_dg, bi_dgng, igv_dgng, bi_dng, igv_dng,
                                   no_gravado, isc, icbper, otros_tributos, total, accion)
       select $1::uuid, g.id, 1, g.base, round(g.base * 0.18, 2), 0, 0, 0, 0, 0, 0, 0, 0,
              g.base + round(g.base * 0.18, 2), 'original'
         from g join c on c.id = g.id`,
      [cliente.tenantId, cliente.id, periodo, propuestaId, RUCS.generico, n],
    );
    if (opciones.conXml === true) {
      await c.query(
        `insert into documento_xml (tenant_id, cliente_id, ruc_emisor, tipo, serie, numero, n, origen, ruta, sha256,
                                    tamano, detalle)
         select $1::uuid, $2::uuid, $3::text, '01', 'F001', (i + 1)::text, 1, 'real',
                'xml/' || $1::uuid || '/' || $2::uuid || '/' || gen_random_uuid() || '.xml',
                decode(repeat('ab', 32), 'hex'), 2048,
                jsonb_build_object('items', jsonb_build_array(jsonb_build_object(
                  'descripcion', 'Artículo de prueba ' || lpad((((i::bigint * 7907) % $4::int))::text, 5, '0'))))
           from generate_series(0, $4::int - 1) as i`,
        [cliente.tenantId, cliente.id, RUCS.generico, n],
      );
    }
    await c.query("analyze compra, compra_version, documento_xml");
  });
}
