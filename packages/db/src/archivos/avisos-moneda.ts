// Avisos de moneda de los archivos generados antes de la 072 (spec 072, R-7, CA-6). Solo lectura: el archivo y su fila no cambian; el
// aviso se deduce de lo que valía cada compra en dólares cuando se generó. Dentro de withTenant: otro estudio no ve nada (RLS).
import { consultar, type TxConsulta } from "./errores";

export interface AvisosMonedaArchivo {
  /** Llevaba alguna compra agregada en dólares sin confirmar: el TXT pudo declararla en dólares. */
  agregadasEnDolares: boolean;
  /** Alguna compra del SIRE en dólares cambió de IGV o se excluyó: su impacto (ya en soles) se convirtió otra vez. El TXT está bien. */
  impactoInexacto: boolean;
}

// `v` es la versión vigente en `generado_en` y `o` la 1 (el original). Las dos se buscan por la única (tenant_id, compra_id, n). El
// impacto solo pudo salir mal si el IGV de algún destino cambió: sin cambio, la diferencia era 0.00 también convertida.
const SQL_AVISOS = `select a.id,
    coalesce(bool_or(c.origen = 'agregada' and v.moneda_montos is null and not v.excluida), false) as agregadas,
    coalesce(bool_or(c.origen = 'sire' and c.tipo_cambio is not null and case when v.excluida
      then (o.igv_dg, o.igv_dgng, o.igv_dng) is distinct from (0::numeric, 0::numeric, 0::numeric)
      else (v.igv_dg, v.igv_dgng, v.igv_dng) is distinct from (o.igv_dg, o.igv_dgng, o.igv_dng) end), false) as impacto
  from archivo_generado a
    join compra c on c.tenant_id = a.tenant_id and c.cliente_id = a.cliente_id and c.periodo = a.periodo and c.moneda = 'USD'
      and c.creada_en <= a.generado_en and (c.descartada_en is null or c.descartada_en > a.generado_en)
    cross join lateral (select * from compra_version x where x.tenant_id = c.tenant_id and x.compra_id = c.id
      and x.creada_en <= a.generado_en order by x.n desc limit 1) v
    cross join lateral (select * from compra_version x where x.tenant_id = c.tenant_id and x.compra_id = c.id and x.n = 1 offset 0) o
  where a.id = any($1::uuid[]) and a.libro = 'compras' and a.montos_en_soles is null
  group by a.id`;

/**
 * Los avisos de cada archivo de `ids` que tiene alguno. No salen los que no llevan aviso, los de ventas, los generados desde la 072
 * (`montos_en_soles` = true) ni los de otro estudio.
 */
export async function avisosMonedaDeArchivos(
  tx: TxConsulta,
  ids: string[],
): Promise<Map<string, AvisosMonedaArchivo>> {
  const mapa = new Map<string, AvisosMonedaArchivo>();
  if (ids.length === 0) return mapa;
  const r = await consultar(tx, SQL_AVISOS, [ids]);
  for (const f of r.rows)
    if (f.agregadas || f.impacto)
      mapa.set(f.id as string, { agregadasEnDolares: f.agregadas, impactoInexacto: f.impacto });
  return mapa;
}
