// Lectura de ventas (spec 013, D10, D16). SQL estático y parametrizado dentro de withTenant: filtros, orden y
// paginación en el servidor; los montos del rango se comparan como NUMERIC en SQL, nunca como `number`.
import { COLUMNAS_DATOS_VENTA, datosDeFilaVenta } from "../datos-oficiales";
import { MONTOS_VENTA, montosComparables, montosDeFila, type MontoVenta } from "./montos";
import { consultar, leerPorIndice, VentasRepoError, type Fila, type TxConsulta } from "./errores";
import type {
  ExistenteVenta,
  FiltrosVentas,
  PaginaVentas,
  VentaFila,
} from "./tipos";

/** «Todas» entrega como máximo 5.000 filas (D10); el resto se pide paginando. */
export const TOPE_TODAS = 5000;

const columnas = (monto: (m: MontoVenta) => string, marca: string): string => `id, cliente_id, periodo, propuesta_id, origen, clave, tipo, serie,
  numero, numero_n, to_char(fecha, 'YYYY-MM-DD') as fecha, tipo_doc_contraparte, doc_contraparte, moneda,
  tipo_cambio::text as tipo_cambio, ${MONTOS_VENTA.map((m) => `${monto(m)}::text as ${m}`).join(", ")},
  ${marca} as moneda_montos, valor_fob::text as valor_fob, op_gratuitas::text as op_gratuitas, creada_por, creada_en,
  ${COLUMNAS_DATOS_VENTA}`;

/** Columnas de `venta` en la forma de `VentaFila`, con los montos ORIGINALES y su marca: montos y tipo de cambio como cadenas, fecha AAAA-MM-DD. */
export const COLUMNAS_VENTA = columnas((m) => m, "moneda_montos");

/**
 * Spec 072 (0117): la marca de una fila de `venta_version`. Una versión «cero» sin marca vale PEN: así la escribe la versión anterior de la
 * app, y 0.00 no tiene nada que confirmar.
 */
const marcaDeVersion = (accion: string, marca: string): string => `case ${accion} when 'cero' then 'PEN' else ${marca} end`;
export const MARCA_DE_VERSION = marcaDeVersion("accion", "moneda_montos");

/**
 * Spec 059b (R-10): la última versión de los montos de cada `venta` (columnas `vigente_*`, nulas si no tiene ninguna). Es el único sitio que
 * dice cuál es la vigente: grilla, resumen, archivo y prorrata lo comparten. Búsqueda por la única (tenant_id, venta_id, n) recorrida al
 * revés; toda lectura que lo use va dentro de `leerPorIndice` (o `porIndice` con su error). Quien recorre muchas ventas y usa pocos montos
 * pide solo esos.
 */
export const lateralVersionVigente = (montos: readonly MontoVenta[]): string => `left join lateral (
    select y.n as vigente_n, y.accion as vigente_accion, y.moneda_montos as vigente_moneda_montos,
        ${montos.map((m) => `y.${m} as vigente_${m}`).join(", ")}
      from venta_version y where y.tenant_id = venta.tenant_id and y.venta_id = venta.id order by y.n desc limit 1
  ) vv on true`;
export const LATERAL_VERSION_VIGENTE = lateralVersionVigente(MONTOS_VENTA);

/** El monto vigente de `venta` en una consulta que une `lateralVersionVigente`. */
export const montoVigente = (m: MontoVenta): string => `coalesce(vigente_${m}, venta.${m})`;

/**
 * La marca de los montos vigentes, igual que `montoVigente`. No es un `coalesce`: la vigente puede estar sin marca. Se resuelve fuera del
 * lateral para que solo la pague quien la lee (la prorrata, solo en las ventas en dólares).
 */
export const MARCA_VIGENTE = `case when vigente_n is null then venta.moneda_montos
    else ${marcaDeVersion("vigente_accion", "vigente_moneda_montos")} end`;

// Orden de la grilla (D10): tipo, serie, número numérico y, al final de la serie, los no evaluables por su texto.
const ORDEN = `order by tipo, serie, numero_n nulls last, numero, id`;

export const aVenta = (f: Fila): VentaFila => ({
  id: f.id,
  clienteId: f.cliente_id,
  periodo: f.periodo,
  propuestaId: f.propuesta_id,
  origen: f.origen,
  clave: f.clave,
  tipo: f.tipo,
  serie: f.serie,
  numero: f.numero,
  numeroN: f.numero_n,
  fecha: f.fecha,
  tipoDocContraparte: f.tipo_doc_contraparte,
  docContraparte: f.doc_contraparte,
  moneda: f.moneda,
  tipoCambio: f.tipo_cambio,
  ...montosDeFila(f),
  monedaMontos: f.moneda_montos,
  valorFob: f.valor_fob,
  opGratuitas: f.op_gratuitas,
  creadaPor: f.creada_por,
  creadaEn: f.creada_en,
  ...datosDeFilaVenta(f),
  // Las columnas `exclusion_*` solo vienen en las lecturas que unen la exclusión vigente (no en el RETURNING de las escrituras).
  exclusion:
    f.exclusion_motivo == null
      ? null
      : { motivo: f.exclusion_motivo, por: f.exclusion_por, en: f.exclusion_en },
  // Igual con la versión: sin su lateral, la fila es la de `venta`, o sea, la versión 1.
  version: f.version ?? 1,
  corregida: f.corregida === true,
  puedeVolverAlOriginal: f.puede_volver === true,
});

const montosDe = (prefijo: string): string => `(${MONTOS_VENTA.map((m) => `${prefijo}${m}`).join(", ")})`;
/** Algún monto de la última versión difiere del de `venta`; sin versión no se compara nada. */
const MONTOS_DISTINTOS = `${montosDe("vigente_")} <> ${montosDe("venta.")}`;

/**
 * 072 (R-8): los montos de `venta` son dólares por confirmar: lo mismo que mira el trigger de 0117 (`venta_version_valida`). No supone nada
 * de las del SIRE (P-1): eso es del dominio.
 */
const ORIGINAL_POR_CONFIRMAR = `(venta.moneda <> 'PEN' and venta.origen = 'manual' and venta.moneda_montos is null
    and 0 <> any (array[${MONTOS_VENTA.map((m) => `venta.${m}`).join(", ")}]))`;

/**
 * 072 (H-B9-1): los montos vigentes son los que dejó la última decisión sobre la moneda («convertir» o «confirmar»), si no se deshizo después.
 * Nulo si no hay ninguna.
 */
const COMO_SE_DECIDIO = `(select d.moneda_montos = 'PEN' and ${montosDe("d.")} = ${montosDe("vigente_")}
      from venta_version d where d.tenant_id = venta.tenant_id and d.venta_id = venta.id and d.accion in ('convertir', 'confirmar', 'original')
      order by d.n desc limit 1)`;

/**
 * Los montos vigentes no son los originales. Unos soles no se comparan con los dólares de una agregada por confirmar, aunque los números
 * coincidan, sino con lo que dejó la decisión: convertir o confirmar, por sí solos, no corrigen. `case` para no buscarla en las demás ventas.
 */
const CORREGIDA = `(vigente_n is not null and vigente_accion in ('corregir', 'cero')
    and case when ${ORIGINAL_POR_CONFIRMAR} then ${COMO_SE_DECIDIO} is not true else ${MONTOS_DISTINTOS} end)`;

/**
 * Una venta tal como vale hoy: con sus montos vigentes (059b) y su exclusión vigente (012b D12: `exclusion_motivo`, `exclusion_por`,
 * `exclusion_en`, nulas si no hay). El único parcial de `venta_exclusion` deja a lo sumo una vigente por venta y el `limit 1`, una
 * versión: las uniones no duplican filas. Quien lea con esto va dentro de `leerPorIndice`.
 */
export const DESDE_VENTA_VIGENTE = `venta left join lateral (
    select x.motivo as exclusion_motivo, x.excluida_por as exclusion_por, x.excluida_en as exclusion_en
      from venta_exclusion x where x.tenant_id = venta.tenant_id and x.venta_id = venta.id and x.restaurada_en is null
  ) ex on true
  ${LATERAL_VERSION_VIGENTE}`;
export const COLUMNAS_VENTA_VIGENTE = `${columnas(montoVigente, MARCA_VIGENTE)}, exclusion_motivo, exclusion_por, exclusion_en,
  coalesce(vigente_n, 1) as version,
  ${CORREGIDA} as corregida,
  (vigente_n is not null and ((venta.moneda <> 'PEN' and (${MARCA_VIGENTE}) is distinct from venta.moneda_montos)
    or ${MONTOS_DISTINTOS})) as puede_volver`;

// Filtros opcionales: un parámetro nulo desactiva su condición. `q` ya llega con %, _ y \ escapados (escape '\').
const donde = (total: string): string => `cliente_id = $1 and periodo = $2
    and ($3::text is null or tipo = $3::text)
    and ($4::text is null or serie = $4::text)
    and ($5::numeric is null or ${total} >= $5::numeric)
    and ($6::numeric is null or ${total} <= $6::numeric)
    and ($7::text is null or (serie || '-' || numero) ilike '%' || $7::text || '%' escape '\\'
         or doc_contraparte ilike '%' || $7::text || '%' escape '\\')`;

// Sin filtro por monto no hace falta buscar la versión de cada venta para contarlas.
const SQL_CONTAR = `select count(*)::int as n from venta where ${donde("total")}`;
const SQL_CONTAR_POR_MONTO = `select count(*)::int as n from venta ${LATERAL_VERSION_VIGENTE} where ${donde(montoVigente("total"))}`;

const SQL_PAGINA = `select ${COLUMNAS_VENTA_VIGENTE} from ${DESDE_VENTA_VIGENTE}
  where ${donde(montoVigente("total"))} ${ORDEN} limit $8::int offset $9::int`;

const SQL_TODAS_DEL_PERIODO = `select ${COLUMNAS_VENTA_VIGENTE} from ${DESDE_VENTA_VIGENTE}
  where cliente_id = $1 and periodo = $2 ${ORDEN}`;

// Spec 022 (D-4): la misma fila que `SQL_TODAS_DEL_PERIODO` pero por id (y por cliente y periodo), sin traer el periodo.
const SQL_POR_ID = `select ${COLUMNAS_VENTA_VIGENTE} from ${DESDE_VENTA_VIGENTE}
  where cliente_id = $1 and periodo = $2 and id = $3`;

// Los de `venta`, no los vigentes (059b R-10): lo que vuelve a llegar del SIRE se compara con lo que llegó la primera vez.
const SQL_EXISTENTES = `select clave, origen, to_char(fecha, 'YYYY-MM-DD') as fecha, moneda,
    coalesce(tipo_cambio::text, '') as tipo_cambio, tipo_doc_contraparte, doc_contraparte,
    ${MONTOS_VENTA.map((m) => `${m}::text as ${m}`).join(", ")}, to_char(mod_fecha, 'YYYY-MM-DD') as mod_fecha
  from venta where cliente_id = $1 and periodo = $2 order by clave`;

const DECIMAL = /^-?[0-9]{1,14}(\.[0-9]{1,6})?$/;
const TAMANOS = new Set<unknown>([10, 25, 50, "todas"]);
const PAGINA_MAX = 1_000_000;
// 22023 = invalid_parameter_value: el llamador (HTTP) valida antes con zod; esto es la última barrera.
const ARGUMENTO_INVALIDO = "22023";

/** Escapa los comodines de LIKE (\, % y _) para buscar el texto literal. */
export function escaparLike(q: string): string {
  return q.replace(/[\\%_]/g, "\\$&");
}

function decimalOpcional(v: string | undefined): string | null {
  if (v === undefined) return null;
  if (typeof v !== "string" || !DECIMAL.test(v)) throw new VentasRepoError(ARGUMENTO_INVALIDO);
  return v;
}

function textoOpcional(v: string | undefined): string | null {
  if (v === undefined) return null;
  if (typeof v !== "string") throw new VentasRepoError(ARGUMENTO_INVALIDO);
  return v;
}

/**
 * Página de ventas de un cliente y periodo, filtrada y ordenada en el servidor (D10). `tipo` y `serie` son igualdad
 * exacta; `min` y `max` se comparan con el total vigente como NUMERIC sin redondear el límite; `q` busca una coincidencia
 * parcial, sin distinguir mayúsculas, en `serie-numero` y en el documento de la contraparte. «Todas» entrega como
 * máximo 5.000 filas y agrega `todas_limitada` cuando hay más.
 */
export async function listarVentas(
  tx: TxConsulta,
  clienteId: string,
  periodo: string,
  f: FiltrosVentas,
): Promise<PaginaVentas> {
  if (!Number.isSafeInteger(f.pagina) || f.pagina < 1 || f.pagina > PAGINA_MAX || !TAMANOS.has(f.tamano)) {
    throw new VentasRepoError(ARGUMENTO_INVALIDO);
  }
  const q = textoOpcional(f.q);
  const filtros = [
    clienteId,
    periodo,
    textoOpcional(f.tipo),
    textoOpcional(f.serie),
    decimalOpcional(f.min),
    decimalOpcional(f.max),
    q === null ? null : escaparLike(q),
  ];
  const limite = f.tamano === "todas" ? TOPE_TODAS : f.tamano;
  const desplazamiento = f.tamano === "todas" ? 0 : (f.pagina - 1) * f.tamano;
  const sqlContar = f.min === undefined && f.max === undefined ? SQL_CONTAR : SQL_CONTAR_POR_MONTO;
  const [conteo, pagina] = await leerPorIndice(tx, () =>
    Promise.all([
      consultar(tx, sqlContar, filtros),
      consultar(tx, SQL_PAGINA, [...filtros, limite, desplazamiento]),
    ]),
  );
  const total: number = conteo.rows[0]!.n;
  return {
    filas: pagina.rows.map(aVenta),
    total,
    avisos: f.tamano === "todas" && total > TOPE_TODAS ? ["todas_limitada"] : [],
  };
}

/** Todas las filas del periodo en el orden de la grilla, sin tope de 5.000: base del resumen y de la correlatividad. */
export async function leerFilasVentas(
  tx: TxConsulta,
  clienteId: string,
  periodo: string,
): Promise<VentaFila[]> {
  const r = await leerPorIndice(tx, () => consultar(tx, SQL_TODAS_DEL_PERIODO, [clienteId, periodo]));
  return r.rows.map(aVenta);
}

/**
 * Spec 022 (D-4): UNA venta del cliente y periodo por su id, con su exclusión vigente (misma forma que `leerFilasVentas`);
 * `null` si no existe en ese cliente y periodo (o la RLS no la deja ver). `ventaId` debe ser un UUID: el llamador lo valida.
 */
export async function leerFilaVenta(
  tx: TxConsulta,
  clienteId: string,
  periodo: string,
  ventaId: string,
): Promise<VentaFila | null> {
  const r = await leerPorIndice(tx, () => consultar(tx, SQL_POR_ID, [clienteId, periodo, ventaId]));
  const f = r.rows[0];
  return f === undefined ? null : aVenta(f);
}

/**
 * Lo ya guardado del periodo (sire y manual), con los montos originales, en la forma que consume `planificarComplemento` (D16). FOB y
 * gratuitas no se comparan (060a).
 */
export async function leerExistentes(
  tx: TxConsulta,
  clienteId: string,
  periodo: string,
): Promise<ExistenteVenta[]> {
  const r = await consultar(tx, SQL_EXISTENTES, [clienteId, periodo]);
  return r.rows.map((f) => ({
    clave: f.clave,
    origen: f.origen,
    campos: {
      fecha: f.fecha,
      moneda: f.moneda,
      tipoCambio: f.tipo_cambio,
      tipoDocContraparte: f.tipo_doc_contraparte,
      docContraparte: f.doc_contraparte,
      ...montosComparables(montosDeFila(f)),
    },
    ...(f.mod_fecha == null ? {} : { modFecha: f.mod_fecha as string }),
  }));
}
