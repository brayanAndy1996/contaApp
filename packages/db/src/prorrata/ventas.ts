// Totales de ventas por periodo para la prorrata (spec 026, R-2, R-5, R-7; CA-3, CA-5, CA-11). Una sola consulta agregada sobre los
// periodos pedidos: las filas que cuentan son las de `leerFilasVentas` (013) sin exclusión vigente, de cualquier origen, con sus montos
// vigentes (059b R-10: el mismo lateral que la grilla y el archivo). Las PEN se suman exactas en SQL (NUMERIC); las USD salen una por una
// con su tipo de cambio, su origen y la marca de sus montos (072): en qué moneda están lo decide el dominio, no el SQL. Spec 060a (R-7): los
// descuentos de base y de IGV salen aparte y los suma el dominio; exportación e IVAP no salen (R-2b sigue hasta la 060b).
import type { TxConsulta } from "../compras/errores";
import { porIndice } from "../compras/por-indice";
import { lateralVersionVigente, MARCA_VIGENTE, montoVigente } from "../ventas/lectura";
import type { MontoVenta } from "../ventas/montos";
import type { MarcaMonedaVenta, OrigenVenta } from "../ventas/tipos";
import { consultarProrrata, esUuidProrrata, exigirPeriodos, ProrrataRepoError } from "./errores";

/** Los montos que cuentan para la prorrata; los descuentos, «0.00» si no hay. */
export interface MontosVentasProrrata {
  baseGravada: string;
  igv: string;
  exonerada: string;
  inafecta: string;
  descuentoBase: string;
  descuentoIgv: string;
}

/** Una venta cuyo documento es en dólares; sus montos pueden estar en soles (`monedaDeMontosVenta` del dominio). */
export interface FilaUsdProrrata extends MontosVentasProrrata {
  moneda: "USD";
  origen: OrigenVenta;
  /** Spec 072 (0117): la marca de los montos vigentes. */
  monedaMontos: MarcaMonedaVenta;
  /** «3.750» o `null` si la fila USD no trae tipo de cambio. */
  tipoCambio: string | null;
}

export interface TotalesVentasPeriodo {
  periodo: string;
  cargado: boolean;
  pen: MontosVentasProrrata;
  usd: FilaUsdProrrata[];
}

/** Los que se piden de la versión vigente: con todo lo demás, la consulta pasa de su tiempo (CA-11). */
const MONTOS: readonly MontoVenta[] = ["base_gravada", "igv", "exonerada", "inafecta", "descuento_base", "descuento_igv"];

const sumaPen = (m: MontoVenta): string =>
  `coalesce(sum(${montoVigente(m)}) filter (where venta.moneda = 'PEN' and x.venta_id is null), 0.00)::text as ${m}`;

// Una fila por periodo pedido (en su orden). «cargado»: hay propuesta de ventas del periodo o alguna venta (también excluida). Las
// sumas y las USD solo de las filas sin exclusión vigente (la única parcial (tenant, venta) con restaurada_en nulo: a lo sumo una por
// venta, la unión no duplica). Las sumas parten de 0.00 (escala 2: «0.00» sin filas).
const SQL_TOTALES = `with pedidos as (
    select distinct on (t.p) t.p::bpchar as periodo from unnest($2::text[]) as t(p) order by t.p
  )
  select pe.periodo::text as periodo,
    (s.filas > 0 or exists (select 1 from propuesta pr
                             where pr.cliente_id = $1 and pr.periodo = pe.periodo and pr.libro = 'ventas')) as cargado,
    s.base_gravada, s.igv, s.exonerada, s.inafecta, s.descuento_base, s.descuento_igv, s.usd
  from pedidos pe
  cross join lateral (
    select count(*) as filas,
      ${MONTOS.map(sumaPen).join(",\n      ")},
      coalesce(json_agg(json_build_object('baseGravada', ${montoVigente("base_gravada")}::text, 'igv', ${montoVigente("igv")}::text,
        'exonerada', ${montoVigente("exonerada")}::text, 'inafecta', ${montoVigente("inafecta")}::text,
        'descuentoBase', ${montoVigente("descuento_base")}::text, 'descuentoIgv', ${montoVigente("descuento_igv")}::text,
        'moneda', venta.moneda, 'origen', venta.origen, 'monedaMontos', ${MARCA_VIGENTE},
        'tipoCambio', venta.tipo_cambio::text)) filter (where venta.moneda = 'USD' and x.venta_id is null), '[]'::json) as usd
    from venta
    left join venta_exclusion x on x.tenant_id = venta.tenant_id and x.venta_id = venta.id and x.restaurada_en is null
    ${lateralVersionVigente(MONTOS)}
    where venta.cliente_id = $1 and venta.periodo = pe.periodo
  ) s`;

/** Una entrada por periodo pedido, en el mismo orden (los no cargados también, en cero). */
export async function leerTotalesVentasProrrata(
  tx: TxConsulta,
  clienteId: string,
  periodos: string[],
): Promise<TotalesVentasPeriodo[]> {
  const lista = exigirPeriodos(periodos);
  if (lista.length === 0) return [];
  const filas = esUuidProrrata(clienteId)
    ? await porIndice(tx, () => consultarProrrata(tx, SQL_TOTALES, [clienteId, lista]), (e) => ProrrataRepoError.desde(e))
    : [];
  const porPeriodo = new Map(filas.map((f) => [f.periodo as string, f]));
  return lista.map((periodo) => {
    const f = porPeriodo.get(periodo);
    return {
      periodo,
      cargado: f?.cargado === true,
      pen: {
        baseGravada: f?.base_gravada ?? "0.00",
        igv: f?.igv ?? "0.00",
        exonerada: f?.exonerada ?? "0.00",
        inafecta: f?.inafecta ?? "0.00",
        descuentoBase: f?.descuento_base ?? "0.00",
        descuentoIgv: f?.descuento_igv ?? "0.00",
      },
      usd: f?.usd ?? [],
    };
  });
}
