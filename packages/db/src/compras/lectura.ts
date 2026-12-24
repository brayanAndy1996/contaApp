// Lecturas de compras para el backend (spec 014, D-4, D-8, D-13): listado con cursor y filtros, detalle con versiones y
// hallazgos, y lotes del periodo para el resumen. Solo SQL estático y parametrizado: ningún dato (ni `q`) entra en el texto; los
// comodines de `q` se escapan aquí. Los NUMERIC se leen con `::text` (cadenas exactas); nada pasa por `number`.
import { consultar, type Fila, type TxConsulta } from "./errores";
import {
  aCompraLeida,
  COLUMNAS_LEIDA,
  esUuid,
  montosDe,
  UNION_VIGENTE,
} from "./repositorio";
import type { CompraLeida, EstadoMontos, MarcaMonedaMontos, MontosCompra } from "./tipos";

export type VistaListado = "con_igv" | "sin_igv" | "excluidas";

/** Posición en el orden fecha, serie, número, id: la fila después de la cual sigue la página. */
export interface CursorListado {
  fecha: string;
  serie: string;
  numero: string;
  id: string;
}

export interface FiltrosListado {
  cursor?: CursorListado;
  /** 1 a 5.000. */
  limite: number;
  vista?: VistaListado;
  alertas?: boolean;
  proveedorNuevo?: boolean;
  /** Spec 021: solo las filas cuya versión vigente es la que dejó una regla aprendida (`true`) o las demás (`false`). */
  segunHistorial?: boolean;
  /** Spec 025: solo las filas cuyo hallazgo vigente incluye esta regla (p. ej. `R-STD`). */
  regla?: string;
  /** Spec 072: solo las compras en dólares cuyos montos faltan confirmar o conviene revisar. */
  montos?: Exclude<EstadoMontos, "en_soles">;
  q?: string;
}

/** Hallazgo guardado de la versión vigente de una compra. */
export interface HallazgoGuardadoFila {
  compraId: string;
  regla: string;
  sugerencia: unknown;
  lecturas: Record<string, string>;
  requiereConfirmacion: boolean;
}

/** La regla aprendida de la que viene la versión vigente («Según historial»); solo viaja su id (spec 021, D-1). */
export interface SegunHistorialLeido {
  reglaId: string;
}

export interface CompraListada {
  compra: CompraLeida;
  proveedorNuevo: boolean;
  segunHistorial: SegunHistorialLeido | null;
  /** Spec 072 (R-7). */
  estadoMontos: EstadoMontos;
  hallazgos: HallazgoGuardadoFila[];
}

export interface PaginaListado {
  filas: CompraListada[];
  siguiente: CursorListado | null;
}

/**
 * R-NEW encendida en el estudio de `c` (021, RF-089, H-021-2-3): sin fila en `estudio_regla_motor` está encendida. Apagada, ninguna
 * fila es «Proveedor nuevo» (listado, detalle y filtro). Búsqueda por la clave `(tenant_id, codigo)`; backend y worker tienen SELECT.
 */
const R_NEW_ACTIVA = `not exists (select 1 from estudio_regla_motor m where m.tenant_id = c.tenant_id and m.codigo = 'R-NEW'
    and not m.activa)`;

/**
 * La compra tiene proveedor nuevo si no está clasificada y el mismo cliente no tiene compras vivas o excluidas (las descartadas
 * no) del mismo proveedor en OTROS periodos (D-4, DU-7). Una agregada viva de otro periodo también cuenta. Con R-NEW apagada
 * en el estudio, nunca (021).
 */
const PROVEEDOR_NUEVO = `(not v.clasificada and not exists (
    select 1 from compra h where h.cliente_id = c.cliente_id and h.periodo <> c.periodo and h.descartada_en is null
      and h.doc_tipo = c.doc_tipo and h.doc_numero = c.doc_numero) and ${R_NEW_ACTIVA})`;

/** Suma de los tres IGV de la versión vigente distinta de 0.00. */
const CON_IGV = `(v.igv_dg + v.igv_dgng + v.igv_dng) <> 0`;

/**
 * La versión vigente de `c` por búsqueda de índice `(tenant_id, compra_id, n)`. `offset 0` impide que el planificador aplane la
 * subconsulta y, con estadísticas todavía viejas (la descarga acaba de insertar miles de filas), elija recorrer el índice
 * entero por cada compra: con 5.000 filas eran 12 millones de comparaciones.
 */
const VERSION_VIGENTE_LATERAL = `(select * from compra_version x where x.tenant_id = c.tenant_id and x.compra_id = c.id
    and x.n = c.version_vigente offset 0)`;
const VERSION_UNO_LATERAL = `(select * from compra_version x where x.tenant_id = c.tenant_id and x.compra_id = c.id
    and x.n = 1 offset 0)`;

/**
 * Número de la última evaluación de la versión vigente de `c` (016 D-5): los hallazgos vigentes son los suyos. Búsqueda por el
 * índice único `(tenant_id, compra_id, version_n, n)` recorrido al revés.
 */
const ULTIMA_EVALUACION = `(select max(e.n) from compra_evaluacion e where e.tenant_id = c.tenant_id and e.compra_id = c.id
    and e.version_n = c.version_vigente)`;

/**
 * Regla de la que viene la versión vigente `v` de `c` (021): `regla_aplicacion` tiene una fila por versión `historial` y solo esa,
 * así que una fila corregida después (vigente distinta) o sin aplicación no se marca. Búsqueda por el único
 * `(tenant_id, compra_id, version_n)`; sigue marcada aunque la regla se haya eliminado (P-9).
 *
 * H-021-2-2: si la vigente la escribió `deshacer` o `rehacer` (014) y deja la fila como la dejó la regla (los mismos montos,
 * marca de moneda, exclusión, motivo y clasificación que la versión `historial`, el mismo criterio por VALOR con el que `revertir` decide que una
 * fila «sigue como la dejó» una operación), vuelve a ser «Según historial» de esa regla. Solo se busca cuando la vigente es de
 * deshacer/rehacer, por el mismo único de `regla_aplicacion` (a lo sumo una fila por compra).
 */
const REGLA_HISTORIAL = `coalesce(
  (select a.regla_id from regla_aplicacion a where a.tenant_id = c.tenant_id and a.compra_id = c.id
    and a.version_n = c.version_vigente),
  case when v.accion in ('deshacer', 'rehacer') then (
    select a.regla_id from regla_aplicacion a
      join compra_version h on h.tenant_id = a.tenant_id and h.compra_id = a.compra_id and h.n = a.version_n
     where a.tenant_id = c.tenant_id and a.compra_id = c.id and a.version_n < v.n and h.accion = 'historial'
       and h.bi_dg = v.bi_dg and h.igv_dg = v.igv_dg and h.bi_dgng = v.bi_dgng and h.igv_dgng = v.igv_dgng
       and h.bi_dng = v.bi_dng and h.igv_dng = v.igv_dng and h.no_gravado = v.no_gravado and h.isc = v.isc
       and h.icbper = v.icbper and h.otros_tributos = v.otros_tributos and h.total = v.total
       and h.excluida = v.excluida and h.motivo is not distinct from v.motivo and h.clasificada = v.clasificada
       and h.moneda_montos is not distinct from v.moneda_montos
     order by a.version_n desc limit 1)
  end)`;

/**
 * Spec 072 (R-7): `EstadoMontos` de la versión vigente `v` de `c`. Solo una compra en dólares sin marca puede no estar en soles:
 *   por_confirmar  agregada a mano antes de la 072 (o sin tipo de cambio): sus montos pueden estar en dólares.
 *   por_revisar    del SIRE (sus montos ya venían en soles) con tipo de cambio, cuyo total ya no es el de la versión 1 o que aceptó una
 *                  sugerencia evaluada con un XML no simulado: alguien pudo escribir o mover dólares. Solo cuenta la sugerencia cuya
 *                  versión tampoco tiene marca: con `PEN` se aceptó desde la 072, con los montos en soles, y deshacerla no deja nada
 *                  que revisar (H-072-1). Una fila ya por revisar que acepta otra sigue sin marca y en la lista (R-3).
 * Las ramas van de lo barato a lo caro: en soles (casi todas las filas) no se busca ninguna otra versión.
 */
const ESTADO_MONTOS = `(case
    when c.moneda <> 'USD' or v.moneda_montos is not null then 'en_soles'
    when c.origen = 'agregada' then 'por_confirmar'
    when c.tipo_cambio is null or v.n = 1 then 'en_soles'
    when v.total <> (select o.total from compra_version o where o.tenant_id = c.tenant_id and o.compra_id = c.id and o.n = 1)
      or exists (select 1 from compra_version s
        join compra_evaluacion e on e.tenant_id = s.tenant_id and e.compra_id = s.compra_id and e.version_n = s.n - 1
        join documento_xml d on d.tenant_id = e.tenant_id and d.id = e.documento_xml_id
        where s.tenant_id = c.tenant_id and s.compra_id = c.id and s.accion = 'sugerencia'
          and s.moneda_montos is null and d.origen <> 'simulado')
      then 'por_revisar'
    else 'en_soles' end)`;

/** Número con ceros a la izquierda para ordenar «999» antes de «1000» (el número tiene hasta 15 caracteres). */
const NUMERO_ORDEN = `lpad(c.numero, 20, '0') collate "C"`;
const SERIE_ORDEN = `c.serie collate "C"`;

/**
 * El listado calcula los proveedores conocidos UNA vez (el cliente en otros periodos) y los cruza con un anti-join por hash, en
 * lugar de una subconsulta correlacionada por fila, que con 5.000 filas recorre el historial 5.000 veces (CA-15).
 */
const SQL_LISTADO = `with conocidos as materialized (
  select distinct doc_tipo, doc_numero from compra where cliente_id = $1 and periodo <> $2 and descartada_en is null
), r_new as materialized (
  select not exists (select 1 from estudio_regla_motor m where m.codigo = 'R-NEW' and not m.activa) as activa
)
select * from (
  select ${COLUMNAS_LEIDA},
    (not v.clasificada and not exists (select 1 from conocidos k where k.doc_tipo = c.doc_tipo and k.doc_numero = c.doc_numero)
      and r.activa) as proveedor_nuevo, ${SERIE_ORDEN} as orden_serie, ${NUMERO_ORDEN} as orden_numero,
    c.fecha as orden_fecha, ${REGLA_HISTORIAL} as regla_historial,
    exists (select 1 from compra_hallazgo z where z.tenant_id = c.tenant_id and z.compra_id = c.id
      and z.version_n = c.version_vigente and z.evaluacion_n = ${ULTIMA_EVALUACION}) as con_hallazgos,
    ($14::text is null or exists (select 1 from compra_hallazgo z where z.tenant_id = c.tenant_id and z.compra_id = c.id
      and z.version_n = c.version_vigente and z.evaluacion_n = ${ULTIMA_EVALUACION} and z.regla::text = $14::text)) as con_regla
  from compra c cross join lateral ${VERSION_VIGENTE_LATERAL} v cross join r_new r
  where c.cliente_id = $1 and c.periodo = $2 and c.descartada_en is null
    and (case when $3::text = 'excluidas' then v.excluida else not v.excluida end)
    and (coalesce($3::text, '') not in ('con_igv', 'sin_igv') or (${CON_IGV}) = ($3::text = 'con_igv'))
    and (
      $9::text is null
      or c.doc_numero like $9::text escape '\\'
      or c.razon_social ilike $10::text escape '\\'
      or (c.serie || '-' || c.numero) ilike $10::text escape '\\'
    )
    and ($15::uuid[] is null or c.id = any($15::uuid[]))
) t
where ($4::boolean is null or t.proveedor_nuevo = $4::boolean)
  and ($5::boolean is null or not $5::boolean or t.con_hallazgos)
  and ($13::boolean is null or (t.regla_historial is not null) = $13::boolean)
  and t.con_regla
  and ($6::date is null or t.orden_fecha > $6::date
    or (t.orden_fecha = $6::date and (t.orden_serie > $7::text collate "C"
      or (t.orden_serie = $7::text collate "C" and (t.orden_numero > lpad($8::text, 20, '0') collate "C"
        or (t.orden_numero = lpad($8::text, 20, '0') collate "C" and t.id > $11::uuid))))))
order by t.orden_fecha, t.orden_serie, t.orden_numero, t.id
limit $12`;

const SQL_ESTADOS_MONTOS = `select c.id, ${ESTADO_MONTOS} as estado from compra c cross join lateral ${VERSION_VIGENTE_LATERAL} v
  where c.cliente_id = $1 and c.periodo = $2 and c.descartada_en is null and c.moneda = 'USD' and v.moneda_montos is null
    and ($3::uuid[] is null or c.id = any($3::uuid[]))`;

/**
 * Spec 072 (R-7): las compras vivas del cliente y periodo (todas o solo las de `ids`) cuyos montos no constan en soles; la que no sale
 * está `en_soles`. Va en su propia sentencia y no en `SQL_LISTADO`: allí sumaba 0,05 s por página aunque no hubiera dólares (más
 * expresiones que compilar con JIT); aquí solo se paga por las filas en dólares sin marca.
 */
export async function leerEstadosMontos(
  tx: TxConsulta,
  clienteId: string,
  periodo: string,
  ids?: string[],
): Promise<Map<string, Exclude<EstadoMontos, "en_soles">>> {
  const mapa = new Map<string, Exclude<EstadoMontos, "en_soles">>();
  if (ids !== undefined && ids.length === 0) return mapa;
  const r = await consultar(tx, SQL_ESTADOS_MONTOS, [clienteId, periodo, ids ?? null]);
  for (const f of r.rows) if (f.estado !== "en_soles") mapa.set(f.id as string, f.estado);
  return mapa;
}

const SQL_ORIGENES = `select id, origen from compra
  where id = any($1::uuid[]) and cliente_id = $2 and periodo = $3 and descartada_en is null`;

/**
 * Origen (`sire` | `agregada`) de las compras vivas de ESE cliente y periodo entre `ids`; las que no existen, son de otro cliente,
 * periodo o estudio (RLS) o están descartadas no salen. Lo usa excluir en masa, donde una agregada se descarta (DU-16).
 */
export async function leerOrigenesCompras(
  tx: TxConsulta,
  clienteId: string,
  periodo: string,
  ids: string[],
): Promise<Map<string, "sire" | "agregada">> {
  const mapa = new Map<string, "sire" | "agregada">();
  const validos = ids.filter(esUuid);
  if (validos.length === 0) return mapa;
  const r = await consultar(tx, SQL_ORIGENES, [validos, clienteId, periodo]);
  for (const f of r.rows) mapa.set(f.id as string, f.origen as "sire" | "agregada");
  return mapa;
}

/** `%`, `_` y `\` como texto literal en un LIKE. */
export const escaparLike = (q: string): string => q.replace(/[\\%_]/g, (c) => `\\${c}`);

const SQL_HALLAZGOS = `select h.compra_id, h.regla, h.sugerencia, h.lecturas, h.requiere_confirmacion
  from compra c join compra_hallazgo h on h.tenant_id = c.tenant_id and h.compra_id = c.id and h.version_n = c.version_vigente
    and h.evaluacion_n = ${ULTIMA_EVALUACION}
  where c.id = any($1::uuid[])
  order by h.compra_id, array_position(array['R-ISC','R-MIX','R-RED','R-NEW','R-GP','R-STD'], h.regla::text)`;

const aSegunHistorial = (reglaId: unknown): SegunHistorialLeido | null =>
  typeof reglaId === "string" ? { reglaId } : null;

const aHallazgo = (f: Fila): HallazgoGuardadoFila => ({
  compraId: f.compra_id,
  regla: f.regla,
  sugerencia: f.sugerencia ?? null,
  lecturas: f.lecturas ?? {},
  requiereConfirmacion: f.requiere_confirmacion,
});

/** Los hallazgos vigentes de cada compra (los de la última evaluación de su versión vigente), en el orden de las reglas de 011. */
export async function leerHallazgosVigentes(
  tx: TxConsulta,
  compraIds: string[],
): Promise<Map<string, HallazgoGuardadoFila[]>> {
  const mapa = new Map<string, HallazgoGuardadoFila[]>();
  if (compraIds.length === 0) return mapa;
  const r = await consultar(tx, SQL_HALLAZGOS, [compraIds]);
  for (const f of r.rows) {
    const h = aHallazgo(f);
    const lista = mapa.get(h.compraId);
    if (lista === undefined) mapa.set(h.compraId, [h]);
    else lista.push(h);
  }
  return mapa;
}

/**
 * Una página del listado: compras vivas del cliente y periodo en la versión vigente, por fecha, serie y número (el número como
 * entero de hasta 15 caracteres, no como texto) y id. La lista principal no trae excluidas; `vista` las separa o divide por IGV.
 * `q` busca por prefijo de RUC, fragmento de razón social o de serie-número, sin distinguir mayúsculas.
 */
export async function listarCompras(
  tx: TxConsulta,
  clienteId: string,
  periodo: string,
  filtros: FiltrosListado,
): Promise<PaginaListado> {
  const q = filtros.q === undefined || filtros.q === "" ? null : escaparLike(filtros.q);
  const c = filtros.cursor;
  const pedidos =
    filtros.montos === undefined
      ? null
      : [...(await leerEstadosMontos(tx, clienteId, periodo))].filter(([, e]) => e === filtros.montos).map(([id]) => id);
  const r = await consultar(tx, SQL_LISTADO, [
    clienteId,
    periodo,
    filtros.vista ?? null,
    filtros.proveedorNuevo ?? null,
    filtros.alertas ?? null,
    c?.fecha ?? null,
    c?.serie ?? null,
    c?.numero ?? null,
    q === null ? null : `${q}%`,
    q === null ? null : `%${q}%`,
    c?.id ?? null,
    filtros.limite + 1,
    filtros.segunHistorial ?? null,
    filtros.regla ?? null,
    pedidos,
  ]);
  const hayMas = r.rows.length > filtros.limite;
  const filas = hayMas ? r.rows.slice(0, filtros.limite) : r.rows;
  const hallazgos = await leerHallazgosVigentes(tx, filas.map((f) => f.id as string));
  const enDolares = filas.filter((f) => f.moneda === "USD" && f.moneda_montos === null).map((f) => f.id as string);
  const estados = await leerEstadosMontos(tx, clienteId, periodo, enDolares);
  const salida = filas.map((f): CompraListada => ({
    compra: aCompraLeida(f),
    proveedorNuevo: f.proveedor_nuevo as boolean,
    segunHistorial: aSegunHistorial(f.regla_historial),
    estadoMontos: estados.get(f.id as string) ?? "en_soles",
    hallazgos: hallazgos.get(f.id) ?? [],
  }));
  const ultima = salida[salida.length - 1];
  return {
    filas: salida,
    siguiente:
      hayMas && ultima !== undefined
        ? { fecha: ultima.compra.fecha, serie: ultima.compra.serie, numero: ultima.compra.numero, id: ultima.compra.id }
        : null,
  };
}

const SQL_CONTAR_MONTOS = `select count(*) filter (where t.estado = 'por_confirmar')::int as por_confirmar,
    count(*) filter (where t.estado = 'por_revisar')::int as por_revisar
  from (select ${ESTADO_MONTOS} as estado from compra c cross join lateral ${VERSION_VIGENTE_LATERAL} v
    where c.cliente_id = $1 and c.periodo = $2 and c.descartada_en is null and c.moneda = 'USD' and not v.excluida) t`;

/**
 * Spec 072 (R-7): cuántas compras en dólares del periodo faltan confirmar y cuántas conviene revisar. Cuenta lo mismo que
 * `listarCompras` con `montos` en su lista principal: sin descartadas ni excluidas (una excluida no admite acciones hasta restaurarla).
 */
export async function contarMontosUsd(
  tx: TxConsulta,
  clienteId: string,
  periodo: string,
): Promise<{ porConfirmar: number; porRevisar: number }> {
  const f = (await consultar(tx, SQL_CONTAR_MONTOS, [clienteId, periodo])).rows[0]!;
  return { porConfirmar: f.por_confirmar, porRevisar: f.por_revisar };
}

/** Una versión de la compra con sus montos y quién la hizo (historial). */
export interface VersionHistorial {
  n: number;
  accion: string;
  operacionId: string | null;
  usuarioId: string | null;
  creadaEn: Date;
  excluida: boolean;
  motivo: string | null;
  clasificada: boolean;
  montos: MontosCompra;
  /** Spec 072 (R-1): la marca de esa versión; el worker la necesita de la versión 1. */
  monedaMontos: MarcaMonedaMontos;
}

export interface DetalleLeido {
  compra: CompraLeida;
  proveedorNuevo: boolean;
  segunHistorial: SegunHistorialLeido | null;
  /** Spec 072 (R-7). */
  estadoMontos: EstadoMontos;
  versiones: VersionHistorial[];
  hallazgos: HallazgoGuardadoFila[];
}

const sqlDetalle = (conHistorial: boolean): string =>
  `select ${COLUMNAS_LEIDA}, ${PROVEEDOR_NUEVO} as proveedor_nuevo, ${conHistorial ? REGLA_HISTORIAL : "null::uuid"} as regla_historial,
    ${ESTADO_MONTOS} as estado_montos from ${UNION_VIGENTE}
  where c.id = $1 and c.cliente_id = $2 and c.periodo = $3 and c.descartada_en is null`;
const SQL_DETALLE = sqlDetalle(true);
const SQL_DETALLE_SIN_HISTORIAL = sqlDetalle(false);

export interface OpcionesDetalle {
  /**
   * Resuelve `segunHistorial` desde `regla_aplicacion` (por defecto, sí: es lo que usa el backend). El worker pasa `false`: su rol
   * no tiene SELECT sobre esa tabla (mínimo privilegio) y no necesita el dato; entonces `segunHistorial` queda en `null`.
   */
  conHistorial?: boolean;
}
const SQL_VERSIONES = `select v.n, v.accion, v.operacion_id, v.usuario_id, v.creada_en, v.excluida, v.motivo, v.clasificada, v.moneda_montos,
    v.bi_dg::text as bi_dg, v.igv_dg::text as igv_dg, v.bi_dgng::text as bi_dgng, v.igv_dgng::text as igv_dgng,
    v.bi_dng::text as bi_dng, v.igv_dng::text as igv_dng, v.no_gravado::text as no_gravado, v.isc::text as isc,
    v.icbper::text as icbper, v.otros_tributos::text as otros_tributos, v.total::text as total
  from compra_version v where v.compra_id = $1 order by v.n`;

/**
 * La compra viva con su historial de versiones y los hallazgos de la vigente, o `null` si no existe, es de otro cliente, periodo
 * o estudio (RLS), está descartada o el id está mal formado.
 */
export async function leerDetalleCompra(
  tx: TxConsulta,
  clienteId: string,
  periodo: string,
  compraId: string,
  opciones: OpcionesDetalle = {},
): Promise<DetalleLeido | null> {
  if (!esUuid(compraId)) return null;
  const sql = opciones.conHistorial === false ? SQL_DETALLE_SIN_HISTORIAL : SQL_DETALLE;
  const c = await consultar(tx, sql, [compraId, clienteId, periodo]);
  const fila = c.rows[0];
  if (fila === undefined) return null;
  const v = await consultar(tx, SQL_VERSIONES, [compraId]);
  const hallazgos = await leerHallazgosVigentes(tx, [compraId]);
  return {
    compra: aCompraLeida(fila),
    proveedorNuevo: fila.proveedor_nuevo as boolean,
    segunHistorial: aSegunHistorial(fila.regla_historial),
    estadoMontos: fila.estado_montos as EstadoMontos,
    versiones: v.rows.map((f) => ({
      n: f.n,
      accion: f.accion,
      operacionId: f.operacion_id,
      usuarioId: f.usuario_id,
      creadaEn: f.creada_en,
      excluida: f.excluida,
      motivo: f.motivo,
      clasificada: f.clasificada,
      montos: montosDe(f),
      monedaMontos: f.moneda_montos,
    })),
    hallazgos: hallazgos.get(compraId) ?? [],
  };
}

/** Una compra del periodo con su versión 1 y su vigente, para acumular el resumen. */
export interface CompraParaResumen {
  id: string;
  origen: "sire" | "agregada";
  moneda: "PEN" | "USD";
  tipoCambio: string | null;
  /** Spec 072: la marca de la versión vigente. */
  monedaMontos: MarcaMonedaMontos;
  excluida: boolean;
  original: MontosCompra;
  vigente: MontosCompra;
}

const COLUMNAS_PREFIJO = (p: string, alias: string): string =>
  ["bi_dg", "igv_dg", "bi_dgng", "igv_dgng", "bi_dng", "igv_dng", "no_gravado", "isc", "icbper", "otros_tributos", "total"]
    .map((k) => `${alias}.${k}::text as ${p}${k}`)
    .join(", ");

const SQL_LOTE = `select c.id, c.origen, c.moneda, c.tipo_cambio::text as tipo_cambio, vv.excluida, vv.moneda_montos,
    ${COLUMNAS_PREFIJO("o_", "v1")}, ${COLUMNAS_PREFIJO("v_", "vv")}
  from compra c
    cross join lateral ${VERSION_UNO_LATERAL} v1
    cross join lateral ${VERSION_VIGENTE_LATERAL} vv
  where c.cliente_id = $1 and c.periodo = $2 and c.descartada_en is null and ($3::uuid is null or c.id > $3::uuid)
  order by c.id limit $4`;

const conPrefijo = (f: Fila, p: string): MontosCompra =>
  montosDe({
    bi_dg: f[`${p}bi_dg`],
    igv_dg: f[`${p}igv_dg`],
    bi_dgng: f[`${p}bi_dgng`],
    igv_dgng: f[`${p}igv_dgng`],
    bi_dng: f[`${p}bi_dng`],
    igv_dng: f[`${p}igv_dng`],
    no_gravado: f[`${p}no_gravado`],
    isc: f[`${p}isc`],
    icbper: f[`${p}icbper`],
    otros_tributos: f[`${p}otros_tributos`],
    total: f[`${p}total`],
  });

/** Un lote de las compras vivas del periodo, por id ascendente a partir de `despuesDe`: se pide hasta que llegue vacío. */
export async function leerLoteParaResumen(
  tx: TxConsulta,
  clienteId: string,
  periodo: string,
  despuesDe: string | null,
  tamano: number,
): Promise<CompraParaResumen[]> {
  const r = await consultar(tx, SQL_LOTE, [clienteId, periodo, despuesDe, tamano]);
  return r.rows.map((f) => ({
    id: f.id,
    origen: f.origen,
    moneda: f.moneda,
    tipoCambio: f.tipo_cambio,
    monedaMontos: f.moneda_montos,
    excluida: f.excluida,
    original: conPrefijo(f, "o_"),
    vigente: conPrefijo(f, "v_"),
  }));
}
