// Escritura de ventas (spec 013, D3, D9, D16). SQL estático y parametrizado dentro de withTenant. Las filas del SIRE se
// insertan y nunca se actualizan (trigger `venta_inmutable` de 0030); las agregadas a mano son lo único que se quita.
import { columnasDeVenta } from "../datos-oficiales";
import { consultar, type TxConsulta } from "./errores";
import { aVenta, COLUMNAS_VENTA } from "./lectura";
import { columnasDeMontos, MONTOS_VENTA, valoresDeMontos } from "./montos";
import type { ContextoInsercionVentas, VentaFila, VentaNueva } from "./tipos";

// El lote viaja como un solo json de cadenas: el texto SQL no depende de la cantidad de filas ni de los datos, y el
// destino aplica las conversiones y los límites de columna (serie varchar(4), NUMERIC(14,2), fecha) con error, no con
// truncamiento. json y no jsonb: se recorre una sola vez y armar el binario costaba un 10 % de la inserción (060a).
// No nombra `moneda_montos` (072): lo del SIRE se guarda sin marca, y el dominio decide en qué moneda está.
// 20.000 filas no caben en un solo INSERT parametrizado (65.535 parámetros): se parte en lotes.
const SQL_INSERTAR = `insert into venta (cliente_id, periodo, propuesta_id, origen, clave, tipo, serie, numero, numero_n,
    fecha, tipo_doc_contraparte, doc_contraparte, moneda, tipo_cambio, ${MONTOS_VENTA.join(", ")}, valor_fob, op_gratuitas,
    fecha_vencimiento, mod_fecha, mod_tipo, mod_serie, mod_numero, nombre_contraparte)
  select $1::uuid, $2, $3::uuid, 'sire', x.clave, x.tipo, x.serie, x.numero,
         case when x.numero ~ '^[0-9]{1,8}$' then x.numero::integer end,
         x.fecha::date, x.tipo_doc_contraparte, x.doc_contraparte, x.moneda, x.tipo_cambio::numeric,
         ${MONTOS_VENTA.map((m) => `x.${m}::numeric`).join(", ")}, x.valor_fob::numeric, x.op_gratuitas::numeric,
         x.fecha_vencimiento::date, x.mod_fecha::date, x.mod_tipo, x.mod_serie, x.mod_numero, x.nombre_contraparte
    from json_to_recordset($4::json) as x(clave text, tipo text, serie text, numero text, fecha text,
      tipo_doc_contraparte text, doc_contraparte text, moneda text, tipo_cambio text,
      ${MONTOS_VENTA.map((m) => `${m} text`).join(", ")}, valor_fob text, op_gratuitas text, fecha_vencimiento text, mod_fecha text,
      mod_tipo text, mod_serie text, mod_numero text, nombre_contraparte text)`;

// `moneda_montos` siempre 'PEN' (072, R-1): quien agrega ya convirtió los montos a soles.
// numero_n se deriva igual que en el lote: entero si `numero` tiene de 1 a 8 dígitos (D7).
const SQL_CREAR_MANUAL = `insert into venta (cliente_id, periodo, propuesta_id, origen, clave, tipo, serie, numero,
    numero_n, fecha, tipo_doc_contraparte, doc_contraparte, moneda, tipo_cambio, creada_por, fecha_vencimiento, mod_fecha, mod_tipo,
    mod_serie, mod_numero, nombre_contraparte, valor_fob, op_gratuitas, moneda_montos, ${MONTOS_VENTA.join(", ")})
  values ($1, $2, null, 'manual', $3, $4, $5, $6::text,
    case when $6::text ~ '^[0-9]{1,8}$' then $6::text::integer end,
    $7, $8, $9, $10, $11, $12, $13::date, $14::date, $15, $16, $17, $18, $19, $20, 'PEN',
    ${MONTOS_VENTA.map((_, i) => `$${i + 21}`).join(", ")})
  returning ${COLUMNAS_VENTA}`;

// Solo borra una fila `manual`: la del SIRE no entra al DELETE (el trigger la rechazaría con error).
// Antes se van sus versiones (059b), con la misma condición: las de una venta del SIRE quedan.
const SQL_QUITAR_VERSIONES = `delete from venta_version
  where venta_id = $1 and exists (select 1 from venta v where v.id = $1 and v.origen = 'manual')`;
const SQL_QUITAR_MANUAL = `delete from venta where id = $1 and origen = 'manual'`;

/** Filas por sentencia: acota el tamaño del parámetro json (el tope de una propuesta es 20.000 filas). */
const LOTE_VENTAS = 2000;

/**
 * Inserta las filas nuevas del SIRE o de una importación (origen `sire`), todo o nada con la transacción. Calcula
 * `numero_n`. Una clave repetida (en el lote o ya guardada) lanza `23505`. Nunca actualiza.
 */
export async function insertarVentas(
  tx: TxConsulta,
  ctx: ContextoInsercionVentas,
  ventas: VentaNueva[],
): Promise<void> {
  for (let i = 0; i < ventas.length; i += LOTE_VENTAS) {
    const lote = ventas.slice(i, i + LOTE_VENTAS).map((v) => ({
      clave: v.clave,
      tipo: v.tipo,
      serie: v.serie,
      numero: v.numero,
      fecha: v.fecha,
      tipo_doc_contraparte: v.tipoDocContraparte,
      doc_contraparte: v.docContraparte,
      moneda: v.moneda,
      tipo_cambio: v.tipoCambio,
      ...columnasDeMontos(v),
      valor_fob: v.valorFob ?? null,
      op_gratuitas: v.opGratuitas ?? null,
      ...columnasDeVenta(v.datosOficiales),
    }));
    await consultar(tx, SQL_INSERTAR, [ctx.clienteId, ctx.periodo, ctx.propuestaId, JSON.stringify(lote)]);
  }
}

/**
 * Agrega una venta a mano (origen `manual`, sin propuesta), con la marca PEN: los montos de `nueva` YA están en soles, también en una en
 * dólares (`ventaEnSoles` del dominio). Una clave repetida, también contra el SIRE, lanza `23505`.
 */
export async function crearVentaManual(
  tx: TxConsulta,
  nueva: VentaNueva & { clienteId: string; periodo: string; creadaPor: string },
): Promise<VentaFila> {
  const r = await consultar(tx, SQL_CREAR_MANUAL, [
    nueva.clienteId,
    nueva.periodo,
    nueva.clave,
    nueva.tipo,
    nueva.serie,
    nueva.numero,
    nueva.fecha,
    nueva.tipoDocContraparte,
    nueva.docContraparte,
    nueva.moneda,
    nueva.tipoCambio,
    nueva.creadaPor,
    ...(() => {
      const d = columnasDeVenta(nueva.datosOficiales);
      return [d.fecha_vencimiento, d.mod_fecha, d.mod_tipo, d.mod_serie, d.mod_numero, d.nombre_contraparte];
    })(),
    nueva.valorFob ?? null,
    nueva.opGratuitas ?? null,
    ...valoresDeMontos(nueva),
  ]);
  return aVenta(r.rows[0]!);
}

/**
 * `true` solo si borró una fila `manual` del estudio, con las versiones de sus montos; una del SIRE, inexistente o de otro estudio da
 * `false` y no pierde nada.
 */
export async function quitarVentaManual(tx: TxConsulta, ventaId: string): Promise<boolean> {
  await consultar(tx, SQL_QUITAR_VERSIONES, [ventaId]);
  const r = await consultar(tx, SQL_QUITAR_MANUAL, [ventaId]);
  return r.rowCount > 0;
}
