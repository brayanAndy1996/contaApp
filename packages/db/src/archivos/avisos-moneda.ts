// Avisos de moneda de los archivos generados antes de la 072 (spec 072, R-7, CA-6; ventas, corte 2). Solo lectura: el archivo y su fila no
// cambian; el aviso se deduce de lo que valía cada compra o venta en dólares cuando se generó. Dentro de withTenant: otro estudio no ve nada.
import { porIndice } from "../compras/por-indice";
import { MARCA_DE_VERSION } from "../ventas/lectura";
import { MONTOS_VENTA } from "../ventas/montos";
import { consultar, type TxConsulta } from "./errores";

export interface AvisosMonedaArchivo {
  /** Llevaba alguna agregada en dólares que hoy sigue sin confirmarse o cuyos montos cambiaron: el TXT pudo declararla en dólares. */
  agregadasEnDolares: boolean;
  /**
   * El impacto de alguna compra o venta en dólares, ya en soles, se convirtió otra vez; el TXT está bien. Una del SIRE que cambió de IGV o
   * se excluyó, o una agregada con IGV cuyos montos se confirmaron después sin cambiarlos («Ya están en soles»).
   */
  impactoInexacto: boolean;
}

// `v` es la versión vigente en `generado_en`. `r` es la de referencia: en las del SIRE, la 1 (el original); en las agregadas, la vigente
// de hoy. Una sola búsqueda por compra para las dos, por la única (tenant_id, compra_id, n). El impacto solo pudo salir mal si el IGV de
// algún destino cambió: sin cambio, la diferencia era 0.00 también convertida.
// `k.confirmada` (H-072-6): hoy la agregada consta en soles con los mismos montos que llevó el archivo. Al regenerar sale el mismo TXT y,
// por tanto, la misma versión: el aviso tiene que apagarse aquí.
const SQL_COMPRAS = `select a.id,
    coalesce(bool_or(c.origen = 'agregada' and v.moneda_montos is null and not v.excluida and not k.confirmada), false) as agregadas,
    coalesce(bool_or(c.tipo_cambio is not null and case
      when c.origen = 'agregada' then v.moneda_montos is null and not v.excluida and k.confirmada
        and (v.igv_dg, v.igv_dgng, v.igv_dng) is distinct from (0::numeric, 0::numeric, 0::numeric)
      when v.excluida then (r.igv_dg, r.igv_dgng, r.igv_dng) is distinct from (0::numeric, 0::numeric, 0::numeric)
      else (v.igv_dg, v.igv_dgng, v.igv_dng) is distinct from (r.igv_dg, r.igv_dgng, r.igv_dng) end), false) as impacto
  from archivo_generado a
    join compra c on c.tenant_id = a.tenant_id and c.cliente_id = a.cliente_id and c.periodo = a.periodo and c.moneda = 'USD'
      and c.creada_en <= a.generado_en and (c.descartada_en is null or c.descartada_en > a.generado_en)
    cross join lateral (select * from compra_version x where x.tenant_id = c.tenant_id and x.compra_id = c.id
      and x.creada_en <= a.generado_en order by x.n desc limit 1) v
    cross join lateral (select * from compra_version x where x.tenant_id = c.tenant_id and x.compra_id = c.id
      and x.n = case c.origen when 'sire' then 1 else c.version_vigente end offset 0) r
    cross join lateral (select r.moneda_montos is not distinct from 'PEN'
      and (v.bi_dg, v.igv_dg, v.bi_dgng, v.igv_dgng, v.bi_dng, v.igv_dng, v.no_gravado, v.isc, v.icbper, v.otros_tributos, v.total)
        = (r.bi_dg, r.igv_dg, r.bi_dgng, r.igv_dgng, r.bi_dng, r.igv_dng, r.no_gravado, r.isc, r.icbper, r.otros_tributos, r.total)
      as confirmada) k
  where a.id = any($1::uuid[]) and a.libro = 'compras' and a.montos_en_soles is null
  group by a.id`;

// Lo mismo con las ventas. `venta` es la versión 1 y el original; `v`, la vigente en `generado_en`; `h`, la vigente de hoy; cada una, la
// última de `venta_version` o, si no hay, la de `venta` (`n` = 1). Dos diferencias con las compras: una agregada en 0.00 no avisa, porque no hay
// nada que confirmar (R-8), y el IGV que cuenta en el impacto son dos columnas, el IGV y el de los descuentos (060a). Una agregada ya quitada no
// deja rastro: sin aviso.
const MONTOS = MONTOS_VENTA.join(", ");
const montosDe = (alias: string): string => `(${MONTOS_VENTA.map((m) => `${alias}.${m}`).join(", ")})`;
const versionHasta = (hasta: string): string => `(select * from (
      (select n, ${MARCA_DE_VERSION} as marca, ${MONTOS} from venta_version x
        where x.tenant_id = c.tenant_id and x.venta_id = c.id ${hasta} order by x.n desc limit 1)
      union all select 1, c.moneda_montos, ${MONTOS_VENTA.map((m) => `c.${m}`).join(", ")}) t order by t.n desc limit 1)`;
const SIN_IGV = "(0::numeric, 0::numeric)";
const SQL_VENTAS = `select a.id,
    coalesce(bool_or(c.origen = 'manual' and v.marca is null and not k.excluida and not k.confirmada
      and 0 <> any (array[${MONTOS_VENTA.map((m) => `v.${m}`).join(", ")}])), false) as agregadas,
    coalesce(bool_or(c.tipo_cambio is not null and case
      when c.origen = 'manual' then v.marca is null and not k.excluida and k.confirmada
        and (v.igv, v.descuento_igv) is distinct from ${SIN_IGV}
      when k.excluida then (c.igv, c.descuento_igv) is distinct from ${SIN_IGV}
      else (v.igv, v.descuento_igv) is distinct from (c.igv, c.descuento_igv) end), false) as impacto
  from archivo_generado a
    join venta c on c.tenant_id = a.tenant_id and c.cliente_id = a.cliente_id and c.periodo = a.periodo and c.moneda = 'USD'
      and c.creada_en <= a.generado_en
    cross join lateral ${versionHasta("and x.creada_en <= a.generado_en")} v
    cross join lateral ${versionHasta("")} h
    cross join lateral (select h.marca is not distinct from 'PEN' and ${montosDe("v")} = ${montosDe("h")} as confirmada,
      exists (select 1 from venta_exclusion e where e.tenant_id = c.tenant_id and e.venta_id = c.id and e.excluida_en <= a.generado_en
        and (e.restaurada_en is null or e.restaurada_en > a.generado_en)) as excluida) k
  where a.id = any($1::uuid[]) and a.libro = 'ventas' and a.montos_en_soles is null
  group by a.id`;

const SQL_AVISOS = `${SQL_COMPRAS} union all ${SQL_VENTAS}`;

/**
 * Los avisos de cada archivo de `ids` que tiene alguno. Cada libro mira lo suyo. No salen los que no llevan aviso, los generados
 * desde la 072 (`montos_en_soles` = true) ni los de otro estudio.
 */
export async function avisosMonedaDeArchivos(
  tx: TxConsulta,
  ids: string[],
): Promise<Map<string, AvisosMonedaArchivo>> {
  const mapa = new Map<string, AvisosMonedaArchivo>();
  if (ids.length === 0) return mapa;
  const r = await porIndice(tx, () => consultar(tx, SQL_AVISOS, [ids]));
  for (const f of r.rows)
    if (f.agregadas || f.impacto)
      mapa.set(f.id as string, { agregadasEnDolares: f.agregadas, impactoInexacto: f.impacto });
  return mapa;
}
