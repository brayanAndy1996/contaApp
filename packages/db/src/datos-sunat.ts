// Escrituras de los «Datos para SUNAT» (spec 043, R-8, H-043-1; migración 0101). SQL estático y parametrizado dentro de withTenant.
//  - `completarDatosVentas` / `completarDatosCompras`: al volver a descargar o importar la propuesta, en las filas «iguales» se llenan
//    los datos que están en NULL, sin pisar los que ya tienen valor. Los montos y la comparación D-16/D-18 no cambian. En compras se
//    escribe sobre la versión vigente sin crear una versión nueva, con la función `completar_datos_compras` de 0101 (el trigger
//    `compra_version_datos_completar` lo acota además en la BD).
//    El documento modificado va completo o no va: se escribe solo si TODAS sus columnas están en NULL (nunca mezcla dos documentos).
//  - `comprasQueGananModificado`: antes de completar, las compras a las que les llega la fecha del documento modificado (053): esa
//    fecha decide las tasas de IGV de una nota, así que quien completa las vuelve a evaluar.
//  - `editarDatosVenta`: la edición R-8 de una venta (backend); escribe las 6 columnas tal como vienen (la mezcla la arma el servicio).
// Nunca registran ni devuelven en un error los valores.
import { porIndice } from "./compras/por-indice";
import { columnasDeCompra, columnasDeVenta, type ColumnasDatosVenta, type DatosOficialesDb } from "./datos-oficiales";
import { consultar, type TxConsulta } from "./ventas/errores";

/** Una fila recibida e «igual» a la guardada: su clave normalizada y sus datos ya validados. */
export interface FilaDatosSunat {
  clave: string;
  datosOficiales?: DatosOficialesDb;
}

/** Filas por sentencia (como `insertarVentas`): acota el parámetro jsonb. */
const LOTE = 2000;

const MOD_V_NULO = "v.mod_fecha is null and v.mod_tipo is null and v.mod_serie is null and v.mod_numero is null";

const SQL_COMPLETAR_VENTAS = `update venta v set
    fecha_vencimiento = coalesce(v.fecha_vencimiento, x.fecha_vencimiento::date),
    nombre_contraparte = coalesce(v.nombre_contraparte, x.nombre_contraparte),
    mod_fecha = case when ${MOD_V_NULO} then x.mod_fecha::date else v.mod_fecha end,
    mod_tipo = case when ${MOD_V_NULO} then x.mod_tipo else v.mod_tipo end,
    mod_serie = case when ${MOD_V_NULO} then x.mod_serie else v.mod_serie end,
    mod_numero = case when ${MOD_V_NULO} then x.mod_numero else v.mod_numero end
  from jsonb_to_recordset($3::jsonb) as x(clave text, fecha_vencimiento text, mod_fecha text, mod_tipo text, mod_serie text,
    mod_numero text, nombre_contraparte text)
  where v.cliente_id = $1 and v.periodo = $2 and v.clave = x.clave
    and ((v.fecha_vencimiento is null and x.fecha_vencimiento is not null)
      or (v.nombre_contraparte is null and x.nombre_contraparte is not null)
      or (${MOD_V_NULO}
          and (x.mod_fecha is not null or x.mod_tipo is not null or x.mod_serie is not null or x.mod_numero is not null)))`;

/** Compras: por la función acotada de 0101 (el worker no tiene UPDATE de ninguna columna de `compra_version`, RNF-052). */
const SQL_COMPLETAR_COMPRAS = "select public.completar_datos_compras($1::uuid, $2, $3::jsonb) as n";

// La versión vigente con el lateral de `SQL_EXISTENTES` (022 RP-2: sin estadísticas, un join plano podía degenerar en O(n²)). La
// condición es la de `completar_datos_compras`: el documento modificado se escribe solo si todas sus columnas están en NULL.
const SQL_GANAN_MODIFICADO = `select c.id
  from compra c
  join lateral (select v.mod_fecha, v.mod_tipo, v.mod_serie, v.mod_numero, v.mod_dam from compra_version v
    where v.tenant_id = c.tenant_id and v.compra_id = c.id and v.n = c.version_vigente offset 0) v on true
  where c.cliente_id = $1 and c.periodo = $2 and c.descartada_en is null and c.clave = any($3::text[])
    and ${MOD_V_NULO} and v.mod_dam is null
  order by c.id`;

const SQL_EDITAR_VENTA = `update venta set fecha_vencimiento = $2::date, mod_fecha = $3::date, mod_tipo = $4, mod_serie = $5,
    mod_numero = $6, nombre_contraparte = $7
  where id = $1`;

const SQL_AUDITAR = "select public.venta_datos_sunat_auditar($1::uuid, $2::text[])";

/** Solo las filas con algún dato (las demás no tienen nada que completar). */
const conDatos = (filas: readonly FilaDatosSunat[]): FilaDatosSunat[] => filas.filter((f) => f.datosOficiales !== undefined);

/** Ventas «iguales» de una descarga o importación: completa los datos en NULL. Devuelve cuántas filas cambió. */
export async function completarDatosVentas(
  tx: TxConsulta,
  ctx: { clienteId: string; periodo: string },
  filas: readonly FilaDatosSunat[],
): Promise<number> {
  const utiles = conDatos(filas);
  let n = 0;
  for (let i = 0; i < utiles.length; i += LOTE) {
    const lote = utiles.slice(i, i + LOTE).map((f) => ({ clave: f.clave, ...columnasDeVenta(f.datosOficiales) }));
    n += (await consultar(tx, SQL_COMPLETAR_VENTAS, [ctx.clienteId, ctx.periodo, JSON.stringify(lote)])).rowCount;
  }
  return n;
}

/**
 * Ids (ascendentes) de las compras vivas a las que `completarDatosCompras(tx, ctx, filas)` les va a llenar la fecha del documento
 * modificado. Se llama ANTES de completar: después ya no se distinguen de las que la tenían.
 */
export async function comprasQueGananModificado(
  tx: TxConsulta,
  ctx: { clienteId: string; periodo: string },
  filas: readonly FilaDatosSunat[],
): Promise<string[]> {
  const claves = filas.filter((f) => columnasDeCompra(f.datosOficiales).mod_fecha !== null).map((f) => f.clave);
  if (claves.length === 0) return [];
  const r = await porIndice(tx, () => consultar(tx, SQL_GANAN_MODIFICADO, [ctx.clienteId, ctx.periodo, claves]));
  return r.rows.map((x) => x.id as string);
}

/** Compras «iguales» de una descarga o importación: completa los datos en NULL de la versión vigente. Devuelve cuántas cambió. */
export async function completarDatosCompras(
  tx: TxConsulta,
  ctx: { clienteId: string; periodo: string },
  filas: readonly FilaDatosSunat[],
): Promise<number> {
  const utiles = conDatos(filas);
  let n = 0;
  for (let i = 0; i < utiles.length; i += LOTE) {
    const lote = utiles.slice(i, i + LOTE).map((f) => ({ clave: f.clave, ...columnasDeCompra(f.datosOficiales) }));
    const r = await consultar(tx, SQL_COMPLETAR_COMPRAS, [ctx.clienteId, ctx.periodo, JSON.stringify(lote)]);
    n += Number(r.rows[0]?.n ?? 0);
  }
  return n;
}

/**
 * Edición R-8: escribe las 6 columnas de la venta `ventaId` (ya del cliente y periodo: lo comprueba quien llama, que relee la venta) y
 * audita los NOMBRES de los datos cambiados (`campos`, nunca los valores) en la misma transacción. `false` si la venta no existe para el
 * estudio.
 */
export async function editarDatosVenta(
  tx: TxConsulta,
  ventaId: string,
  columnas: ColumnasDatosVenta,
  campos: readonly string[],
): Promise<boolean> {
  const r = await consultar(tx, SQL_EDITAR_VENTA, [
    ventaId,
    columnas.fecha_vencimiento,
    columnas.mod_fecha,
    columnas.mod_tipo,
    columnas.mod_serie,
    columnas.mod_numero,
    columnas.nombre_contraparte,
  ]);
  if (r.rowCount === 0) return false;
  await consultar(tx, SQL_AUDITAR, [ventaId, [...campos]]);
  return true;
}
