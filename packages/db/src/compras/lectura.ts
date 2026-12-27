// Lecturas de compras para el backend (spec 014, D-4, D-8, D-13): listado con cursor y filtros, detalle con versiones y
// hallazgos, y lotes del periodo para el resumen. Solo SQL estático y parametrizado: ningún dato (ni `q`) entra en el texto; los
// comodines de `q` se escapan aquí. Los NUMERIC se leen con `::text` (cadenas exactas); nada pasa por `number`.
import { ComprasReglaError, consultar, type Fila, type TxConsulta } from "./errores";
import {
  CORREGIDA,
  ESTADO_MONTOS,
  FECHA_VIGENTE,
  ITEMS_XML_VIGENTE,
  NUMERO_ORDEN,
  POSICION_REGLA,
  SERIE_ORDEN,
  TEXTO_GLOSA,
  ULTIMA_EVALUACION,
  VERSION_UNO_LATERAL,
  VERSION_VIGENTE_LATERAL,
} from "./fragmentos";
import { porIndice } from "./por-indice";
import { claveDeCursor, ORDENES_SQL, type OrdenListado, type SentidoListado } from "./orden";
import {
  aCompraLeida,
  COLUMNAS_LEIDA,
  esUuid,
  montosDe,
  UNION_VIGENTE,
} from "./repositorio";
import type { CompraLeida, EstadoMontos, MarcaMonedaMontos, MontosCompra } from "./tipos";

export type VistaListado = "con_igv" | "sin_igv" | "excluidas";

/**
 * La fila después de la cual sigue la página. En el orden por defecto (fecha ascendente) son solo fecha, serie, número e id; en cualquier
 * otro (spec 058) lleva además el orden, el sentido y la clave de esa fila en texto (`null` = vacía).
 */
export interface CursorListado {
  fecha: string;
  serie: string;
  numero: string;
  id: string;
  orden?: OrdenListado;
  sentido?: SentidoListado;
  clave?: string | null;
}

export interface FiltrosListado {
  cursor?: CursorListado;
  /** 1 a 5.000. */
  limite: number;
  /** Spec 058 (R-3): columna y sentido; por defecto, fecha ascendente. Los vacíos van al final en ambos sentidos. */
  orden?: OrdenListado;
  sentido?: SentidoListado;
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

/** Los filtros que eligen filas, sin página ni orden (spec 058). */
export type FiltrosSeleccion = Omit<FiltrosListado, "cursor" | "limite" | "orden" | "sentido">;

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
 * Regla de la que viene la versión vigente `v` de `c` (021): `regla_aplicacion` tiene una fila por versión `historial` y solo esa,
 * así que una fila corregida después (vigente distinta) o sin aplicación no se marca. Búsqueda por el único
 * `(tenant_id, compra_id, version_n)`; sigue marcada aunque la regla se haya eliminado (P-9).
 *
 * H-021-2-2: si la vigente la escribió `deshacer` o `rehacer` (014) y deja la fila como la dejó la regla (los mismos montos,
 * marca de moneda, fecha y tipo de cambio corregidos, exclusión, motivo y clasificación que la versión `historial`, el
 * mismo criterio por VALOR con el que `revertir` decide que una fila «sigue como la dejó» una operación), vuelve a ser «Según historial» de esa regla. Solo se busca cuando la vigente es de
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
       and h.fecha_corregida is not distinct from v.fecha_corregida
       and h.tipo_cambio_corregido is not distinct from v.tipo_cambio_corregido
     order by a.version_n desc limit 1)
  end)`;

/**
 * El listado calcula los proveedores conocidos UNA vez (el cliente en otros periodos) y los cruza con un anti-join por hash, en
 * lugar de una subconsulta correlacionada por fila, que con 5.000 filas recorre el historial 5.000 veces (CA-15).
 */
const CONOCIDOS = `with conocidos as materialized (
  select distinct doc_tipo, doc_numero from compra where cliente_id = $1 and periodo <> $2 and descartada_en is null
), r_new as materialized (
  select not exists (select 1 from estudio_regla_motor m where m.codigo = 'R-NEW' and not m.activa) as activa
)`;

/** Las compras vivas del periodo que pasan los filtros de `compra`; `clave` es la columna por la que se ordena (spec 058), si no es la fecha. */
const interior = (clave = ""): string => `  select ${COLUMNAS_LEIDA},
    (not v.clasificada and not exists (select 1 from conocidos k where k.doc_tipo = c.doc_tipo and k.doc_numero = c.doc_numero)
      and r.activa) as proveedor_nuevo, ${SERIE_ORDEN} as orden_serie, ${NUMERO_ORDEN} as orden_numero,
    ${FECHA_VIGENTE} as orden_fecha, ${REGLA_HISTORIAL} as regla_historial,
    exists (select 1 from compra_hallazgo z where z.tenant_id = c.tenant_id and z.compra_id = c.id
      and z.version_n = c.version_vigente and z.evaluacion_n = ${ULTIMA_EVALUACION}) as con_hallazgos,
    ($14::text is null or exists (select 1 from compra_hallazgo z where z.tenant_id = c.tenant_id and z.compra_id = c.id
      and z.version_n = c.version_vigente and z.evaluacion_n = ${ULTIMA_EVALUACION} and z.regla::text = $14::text)) as con_regla${clave}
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
    and ($15::uuid[] is null or c.id = any($15::uuid[]))`;

/** Los filtros que se resuelven sobre las columnas calculadas. Junto con `interior` son el `WHERE` común del listado e `idsDelFiltro`. */
const FILTRO = `($4::boolean is null or t.proveedor_nuevo = $4::boolean)
  and ($5::boolean is null or not $5::boolean or t.con_hallazgos)
  and ($13::boolean is null or (t.regla_historial is not null) = $13::boolean)
  and t.con_regla`;

/** La fila va después de la del cursor por fecha, serie, número e id (es un `or`: entre paréntesis al combinarla con un `and`). */
const DESPUES_DE = `t.orden_fecha > $6::date
    or (t.orden_fecha = $6::date and (t.orden_serie > $7::text collate "C"
      or (t.orden_serie = $7::text collate "C" and (t.orden_numero > lpad($8::text, 20, '0') collate "C"
        or (t.orden_numero = lpad($8::text, 20, '0') collate "C" and t.id > $11::uuid)))))`;
const DESEMPATE = `t.orden_fecha, t.orden_serie, t.orden_numero, t.id`;

/** Orden por defecto (fecha ascendente). */
const SQL_LISTADO = `${CONOCIDOS}
select * from (
${interior()}
) t
where ${FILTRO}
  and ($6::date is null or ${DESPUES_DE})
order by ${DESEMPATE}
limit $12`;

/**
 * Spec 058 (R-3): el listado en otro orden, con una sentencia fija por columna y sentido, armadas al cargar el módulo desde
 * `ORDENES_SQL`; lo que llega en la petición solo elige una del mapa. La página sigue a la fila del cursor por la clave (vacíos al final en
 * los dos sentidos) y, si empatan, por fecha, serie, número e id ascendentes, así que ni los empates ni los vacíos repiten o saltan filas.
 */
const sqlListadoPor = (orden: OrdenListado, sentido: SentidoListado): string => {
  const o = ORDENES_SQL[orden];
  const mayor = sentido === "asc" ? ">" : "<";
  return `${CONOCIDOS}
select t.*, ${o.aTexto("t.orden_clave")} as cursor_clave from (
${interior(`,\n    ${o.clave} as orden_clave`)}
) t
where ${FILTRO}
  and ($6::date is null
    or ($16::text is null and t.orden_clave is null and (${DESPUES_DE}))
    or ($16::text is not null and (t.orden_clave is null or t.orden_clave ${mayor} ${o.deTexto("$16")}
      or (t.orden_clave = ${o.deTexto("$16")} and (${DESPUES_DE})))))
order by t.orden_clave ${sentido} nulls last, ${DESEMPATE}
limit $12`;
};
const SQL_LISTADO_POR = new Map<string, string>(
  Object.keys(ORDENES_SQL).flatMap((o) =>
    (["asc", "desc"] as const).map((s): [string, string] => [`${o} ${s}`, sqlListadoPor(o as OrdenListado, s)]),
  ),
);

/** Mismos parámetros que el listado (sin cursor ni límite) para que ninguno de los dos pueda filtrar distinto. */
const SQL_IDS = `${CONOCIDOS}
select t.id from (
${interior()}
) t
where ${FILTRO}
  and ($6::date is null or ${DESPUES_DE})
order by t.id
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
  const r = await porIndice(tx, () => consultar(tx, SQL_ESTADOS_MONTOS, [clienteId, periodo, ids ?? null]));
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

// Los de cada compra, en su propio lateral (`offset 0`): siempre se entra por `compra` una vez con los ids. Como join plano, con
// `compra_hallazgo` sin estadísticas PostgreSQL entraba por los hallazgos y comparaba cada uno con todos los ids (5.000: 3,4 s).
const SQL_HALLAZGOS = `select h.compra_id, h.regla, h.sugerencia, h.lecturas, h.requiere_confirmacion
  from compra c cross join lateral (select * from compra_hallazgo x where x.tenant_id = c.tenant_id and x.compra_id = c.id
    and x.version_n = c.version_vigente and x.evaluacion_n = ${ULTIMA_EVALUACION} offset 0) h
  where c.id = any($1::uuid[])
  order by h.compra_id, ${POSICION_REGLA("h.regla")}`;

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
  const r = await porIndice(tx, () => consultar(tx, SQL_HALLAZGOS, [compraIds]));
  for (const f of r.rows) {
    const h = aHallazgo(f);
    const lista = mapa.get(h.compraId);
    if (lista === undefined) mapa.set(h.compraId, [h]);
    else lista.push(h);
  }
  return mapa;
}

/** Los 15 parámetros comunes de `SQL_LISTADO`, `SQL_LISTADO_POR` y `SQL_IDS`. */
async function parametrosListado(
  tx: TxConsulta,
  clienteId: string,
  periodo: string,
  filtros: FiltrosSeleccion,
  c: CursorListado | undefined,
  limite: number | null,
): Promise<unknown[]> {
  const q = filtros.q === undefined || filtros.q === "" ? null : escaparLike(filtros.q);
  const pedidos =
    filtros.montos === undefined
      ? null
      : [...(await leerEstadosMontos(tx, clienteId, periodo))].filter(([, e]) => e === filtros.montos).map(([id]) => id);
  return [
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
    limite,
    filtros.segunHistorial ?? null,
    filtros.regla ?? null,
    pedidos,
  ];
}

/**
 * Spec 058 (R-2): los ids de TODAS las compras que muestra el listado con esos filtros (mismo `WHERE` y mismos parámetros), por id
 * ascendente y sin tope. Con ellos `leerLoteParaResumen` suma los totales del pie.
 */
export async function idsDelFiltro(
  tx: TxConsulta,
  clienteId: string,
  periodo: string,
  filtros: FiltrosSeleccion,
): Promise<string[]> {
  const r = await porIndice(tx, async () =>
    consultar(tx, SQL_IDS, await parametrosListado(tx, clienteId, periodo, filtros, undefined, null)),
  );
  return r.rows.map((f) => f.id as string);
}

/**
 * Una página del listado: compras vivas del cliente y periodo en la versión vigente, por fecha (la vigente, 058b), serie y número (el
 * número como entero de hasta 15 caracteres, no como texto) y id. La lista principal no trae excluidas; `vista` las separa o divide por IGV.
 * `q` busca por prefijo de RUC, fragmento de razón social o de serie-número, sin distinguir mayúsculas.
 *
 * Spec 058: `orden` y `sentido` cambian la columna. Un orden que no está en la lista (`orden_invalido`), o un cursor de otro orden o con una
 * clave que no es de su tipo (`cursor_invalido`), lanza `ComprasReglaError` sin consultar nada.
 */
export async function listarCompras(
  tx: TxConsulta,
  clienteId: string,
  periodo: string,
  filtros: FiltrosListado,
): Promise<PaginaListado> {
  const { orden = "fecha", sentido = "asc" } = filtros;
  const porDefecto = orden === "fecha" && sentido === "asc";
  const sql = porDefecto ? SQL_LISTADO : SQL_LISTADO_POR.get(`${orden} ${sentido}`);
  if (sql === undefined) throw new ComprasReglaError("orden_invalido");
  const clave = claveDeCursor(filtros.cursor, porDefecto, orden, sentido);
  // Una sola protección para las tres o cuatro sentencias de la página.
  const { hayMas, filas, hallazgos, estados } = await porIndice(tx, async () => {
    const parametros = await parametrosListado(tx, clienteId, periodo, filtros, filtros.cursor, filtros.limite + 1);
    const r = await consultar(tx, sql, porDefecto ? parametros : [...parametros, clave]);
    const hayMas = r.rows.length > filtros.limite;
    const filas = hayMas ? r.rows.slice(0, filtros.limite) : r.rows;
    const hallazgos = await leerHallazgosVigentes(tx, filas.map((f) => f.id as string));
    const enDolares = filas.filter((f) => f.moneda === "USD" && f.moneda_montos === null).map((f) => f.id as string);
    return { hayMas, filas, hallazgos, estados: await leerEstadosMontos(tx, clienteId, periodo, enDolares) };
  });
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
        ? {
            fecha: ultima.compra.fecha,
            serie: ultima.compra.serie,
            numero: ultima.compra.numero,
            id: ultima.compra.id,
            ...(porDefecto ? {} : { orden, sentido, clave: filas[filas.length - 1]!.cursor_clave as string | null }),
          }
        : null,
  };
}

/** Primer ítem del XML y cuántos más hay: «Cerveza 620 ml y 2 más». */
export interface GlosaCompra {
  /** Hasta 200 caracteres. */
  texto: string;
  mas: number;
}

/** Lo que la grilla muestra y no está en la compra ni en su versión vigente (spec 058, R-1). */
export interface ExtrasGrilla {
  corregida: boolean;
  glosa: GlosaCompra | null;
}

const LARGO_GLOSA = 200;

/** Corta a 200 como los cuenta el contrato (`string.length`), sin partir un carácter de dos unidades (un emoji). */
function cortarGlosa(texto: string): string {
  if (texto.length <= LARGO_GLOSA) return texto;
  const ultimo = texto.charCodeAt(LARGO_GLOSA - 1);
  return texto.slice(0, ultimo >= 0xd800 && ultimo <= 0xdbff ? LARGO_GLOSA - 1 : LARGO_GLOSA);
}

const SQL_EXTRAS = `select c.id, ${CORREGIDA} as corregida, left(${TEXTO_GLOSA}, ${LARGO_GLOSA}) as glosa,
    case when jsonb_typeof(g.items) = 'array' then jsonb_array_length(g.items) - 1 end as mas
  from compra c cross join lateral ${VERSION_VIGENTE_LATERAL} v left join lateral ${ITEMS_XML_VIGENTE} g on true
  where c.id = any($1::uuid[]) and c.descartada_en is null`;

/**
 * Spec 058 (R-1): `corregida` y `glosa` de cada compra viva de `ids`, con una entrada por cada una (las que no existen, son de otro estudio
 * por RLS o están descartadas no salen). Va en su propia sentencia, solo por las filas de la página, para no encarecer el listado. Del
 * `detalle` del XML solo salen el texto del primer ítem y cuántos hay; el de un XML simulado no se lee.
 */
export async function leerExtrasGrilla(tx: TxConsulta, ids: string[]): Promise<Map<string, ExtrasGrilla>> {
  const mapa = new Map<string, ExtrasGrilla>();
  const validos = ids.filter(esUuid);
  if (validos.length === 0) return mapa;
  const r = await porIndice(tx, () => consultar(tx, SQL_EXTRAS, [validos]));
  for (const f of r.rows) {
    mapa.set(f.id as string, {
      corregida: f.corregida as boolean,
      glosa: typeof f.glosa === "string" ? { texto: cortarGlosa(f.glosa), mas: (f.mas as number | null) ?? 0 } : null,
    });
  }
  return mapa;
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
  const f = (await porIndice(tx, () => consultar(tx, SQL_CONTAR_MONTOS, [clienteId, periodo]))).rows[0]!;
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
  /** Spec 058b (H-058b-1): en una versión de deshacer o rehacer, la operación que trató; `null` en las demás. */
  operacionTratadaId: string | null;
  /** Spec 058b (R-11): la fecha y el tipo de cambio que tenía en esa versión; en la 1, los del original. */
  fecha: string;
  tipoCambio: string | null;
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
    to_char(v.fecha_corregida, 'YYYY-MM-DD') as fecha_corregida, v.tipo_cambio_corregido::text as tipo_cambio_corregido,
    case when v.accion in ('deshacer', 'rehacer') then
      (select o.referencia_id from compra_operacion o where o.tenant_id = v.tenant_id and o.id = v.operacion_id) end as operacion_tratada_id,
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
  const compra = aCompraLeida(fila);
  return {
    compra,
    proveedorNuevo: fila.proveedor_nuevo as boolean,
    segunHistorial: aSegunHistorial(fila.regla_historial),
    estadoMontos: fila.estado_montos as EstadoMontos,
    versiones: v.rows.map((f) => ({
      n: f.n,
      accion: f.accion,
      operacionId: f.operacion_id,
      operacionTratadaId: f.operacion_tratada_id,
      usuarioId: f.usuario_id,
      creadaEn: f.creada_en,
      excluida: f.excluida,
      motivo: f.motivo,
      clasificada: f.clasificada,
      montos: montosDe(f),
      monedaMontos: f.moneda_montos,
      fecha: f.fecha_corregida ?? compra.fechaOriginal,
      tipoCambio: f.tipo_cambio_corregido ?? compra.tipoCambioOriginal,
    })),
    hallazgos: hallazgos.get(compraId) ?? [],
  };
}

/** Una compra del periodo con su versión 1 y su vigente, para acumular el resumen. */
export interface CompraParaResumen {
  id: string;
  origen: "sire" | "agregada";
  moneda: "PEN" | "USD";
  /** Spec 058b: el vigente; con él se convierte `vigente`. */
  tipoCambio: string | null;
  /** El de `compra`: con él se convierte `original` y se decide su moneda. */
  tipoCambioOriginal: string | null;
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

const sqlLote = (soloIds: string): string => `select c.id, c.origen, c.moneda, coalesce(vv.tipo_cambio_corregido, c.tipo_cambio)::text as tipo_cambio,
    c.tipo_cambio::text as tipo_cambio_original, vv.excluida, vv.moneda_montos,
    ${COLUMNAS_PREFIJO("o_", "v1")}, ${COLUMNAS_PREFIJO("v_", "vv")}
  from compra c
    cross join lateral ${VERSION_UNO_LATERAL} v1
    cross join lateral ${VERSION_VIGENTE_LATERAL} vv
  where c.cliente_id = $1 and c.periodo = $2 and c.descartada_en is null and ($3::uuid is null or c.id > $3::uuid)${soloIds}
  order by c.id limit $4`;
const SQL_LOTE = sqlLote("");
const SQL_LOTE_IDS = sqlLote(" and c.id = any($5::uuid[])");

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

/**
 * Un lote de las compras vivas del periodo, por id ascendente a partir de `despuesDe`: se pide hasta que llegue vacío. Con `ids` (spec 058:
 * los de `idsDelFiltro`), solo esas; las que no son de ese cliente y periodo no salen.
 */
export async function leerLoteParaResumen(
  tx: TxConsulta,
  clienteId: string,
  periodo: string,
  despuesDe: string | null,
  tamano: number,
  ids?: string[],
): Promise<CompraParaResumen[]> {
  const base = [clienteId, periodo, despuesDe, tamano];
  if (ids !== undefined && ids.length === 0) return [];
  const r = await porIndice(tx, () =>
    ids === undefined ? consultar(tx, SQL_LOTE, base) : consultar(tx, SQL_LOTE_IDS, [...base, ids]),
  );
  return r.rows.map((f) => ({
    id: f.id,
    origen: f.origen,
    moneda: f.moneda,
    tipoCambio: f.tipo_cambio,
    tipoCambioOriginal: f.tipo_cambio_original,
    monedaMontos: f.moneda_montos,
    excluida: f.excluida,
    original: conPrefijo(f, "o_"),
    vigente: conPrefijo(f, "v_"),
  }));
}
