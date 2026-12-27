// Órdenes del listado de compras (spec 058, R-3; plan «Contratos · db»): la lista cerrada de columnas, el SQL fijo de la clave de cada una
// y la validación de la clave que vuelve en el cursor. Lo que llega en la petición solo elige una entrada de `ORDENES_SQL`: nunca entra en el
// texto de una sentencia.
import { ComprasReglaError } from "./errores";
import {
  CORREGIDA,
  ESTADO_MONTOS,
  FECHA_VIGENTE,
  ITEMS_XML_VIGENTE,
  NUMERO_ORDEN,
  POSICION_REGLA,
  TEXTO_GLOSA,
  TIPO_CAMBIO_VIGENTE,
  ULTIMA_EVALUACION,
} from "./fragmentos";

export const ORDENES_LISTADO = [
  "tipo",
  "comprobante",
  "proveedor",
  "fecha",
  "vencimiento",
  "tipoCambio",
  "glosa",
  "estado",
  "origen",
  "moneda",
  "destino",
  "alertas",
  "biDg",
  "igvDg",
  "biDgng",
  "igvDgng",
  "biDng",
  "igvDng",
  "noGravado",
  "isc",
  "icbper",
  "otrosTributos",
  "total",
] as const;
export type OrdenListado = (typeof ORDENES_LISTADO)[number];
export type SentidoListado = "asc" | "desc";

/** Cómo viaja la clave en el cursor: su SQL a texto y de vuelta, y qué textos son de su tipo. */
interface TipoClave {
  aTexto: (clave: string) => string;
  deTexto: (parametro: string) => string;
  valida: (texto: string) => boolean;
}
interface OrdenSql extends TipoClave {
  /** Expresión sobre `compra c` y su versión vigente `v`; NULL = vacío. */
  clave: string;
  /** La clave puede estar vacía (y entonces el cursor puede llevar `null`). */
  vacia: boolean;
}

const MONTO = /^-?[0-9]{1,12}(?:\.[0-9]{1,3})?$/;
const FECHA = /^[0-9]{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01])$/;
const fechaReal = (t: string): boolean => {
  const d = new Date(`${t}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(t);
};

/** Los textos se comparan con su colación; `largo` en caracteres, como `left` en PostgreSQL. */
const texto = (largo: number, colacion: string): TipoClave => ({
  aTexto: (c) => c,
  deTexto: (p) => `${p}::text collate ${colacion}`,
  valida: (t) => t !== "" && [...t].length <= largo && !t.includes("\0"),
});
const NUMERICA: TipoClave = {
  aTexto: (c) => `${c}::text`,
  deTexto: (p) => `${p}::numeric`,
  valida: (t) => MONTO.test(t),
};
const POSICION: TipoClave = {
  aTexto: (c) => `${c}::text`,
  deTexto: (p) => `${p}::int`,
  valida: (t) => /^[1-9]$/.test(t),
};
const DIA: TipoClave = {
  aTexto: (c) => `to_char(${c}, 'YYYY-MM-DD')`,
  deTexto: (p) => `${p}::date`,
  valida: (t) => FECHA.test(t) && fechaReal(t),
};

const BYTES = `"C"`;
/** La misma en cualquier servidor (la exige la 0016): «Álamo» antes de «BETA» y «delta» entre «BETA» y «gamma». */
const ALFABETICA = `pg_catalog."und-x-icu"`;
/** Caracteres por los que se ordenan proveedor y glosa: acota el cursor. */
const LARGO_TEXTO = 60;

const monto = (columna: string): OrdenSql => ({ ...NUMERICA, clave: `v.${columna}`, vacia: false });

const HALLAZGOS_VIGENTES = `from compra_hallazgo z where z.tenant_id = c.tenant_id and z.compra_id = c.id
      and z.version_n = c.version_vigente and z.evaluacion_n = ${ULTIMA_EVALUACION}`;

export const ORDENES_SQL: Readonly<Record<OrdenListado, OrdenSql>> = {
  tipo: { ...texto(2, BYTES), clave: `c.tipo_doc::text collate ${BYTES}`, vacia: false },
  // La serie completa a 4 y el número a 20: «F001-999» antes de «F001-1000».
  comprobante: { ...texto(24, BYTES), clave: `(rpad(c.serie, 4) || ${NUMERO_ORDEN}) collate ${BYTES}`, vacia: false },
  proveedor: {
    ...texto(LARGO_TEXTO, ALFABETICA),
    clave: `left(nullif(btrim(c.razon_social), ''), ${LARGO_TEXTO}) collate ${ALFABETICA}`,
    vacia: true,
  },
  fecha: { ...DIA, clave: FECHA_VIGENTE, vacia: false },
  vencimiento: { ...DIA, clave: `v.fecha_vencimiento`, vacia: true },
  tipoCambio: { ...NUMERICA, clave: TIPO_CAMBIO_VIGENTE, vacia: true },
  glosa: {
    ...texto(LARGO_TEXTO, ALFABETICA),
    clave: `(select left(${TEXTO_GLOSA}, ${LARGO_TEXTO}) from ${ITEMS_XML_VIGENTE} g) collate ${ALFABETICA}`,
    vacia: true,
  },
  // Con observación (hallazgos, o montos por confirmar o por revisar), OK, excluida.
  estado: {
    ...POSICION,
    clave: `(case when v.excluida then 3 when exists (select 1 ${HALLAZGOS_VIGENTES}) or ${ESTADO_MONTOS} <> 'en_soles' then 1
      else 2 end)`,
    vacia: false,
  },
  // A mano, SUNAT, SUNAT · corregida.
  origen: { ...POSICION, clave: `(case when c.origen = 'agregada' then 1 when ${CORREGIDA} then 3 else 2 end)`, vacia: false },
  moneda: { ...texto(3, BYTES), clave: `c.moneda collate ${BYTES}`, vacia: false },
  // El destino que muestra la grilla (015 P-5): DG, DGNG, DNG, Mixta (más de una base distinta de cero), Sin base.
  destino: {
    ...POSICION,
    clave: `(case (v.bi_dg <> 0)::int + (v.bi_dgng <> 0)::int + (v.bi_dng <> 0)::int
      when 0 then 5 when 1 then (case when v.bi_dg <> 0 then 1 when v.bi_dgng <> 0 then 2 else 3 end) else 4 end)`,
    vacia: false,
  },
  // Los códigos de sus reglas, en el orden en que se muestran; sin reglas, vacía.
  alertas: {
    ...texto(200, BYTES),
    clave: `(select string_agg(z.regla::text, ',' order by ${POSICION_REGLA("z.regla")}, z.regla) ${HALLAZGOS_VIGENTES}) collate ${BYTES}`,
    vacia: true,
  },
  biDg: monto("bi_dg"),
  igvDg: monto("igv_dg"),
  biDgng: monto("bi_dgng"),
  igvDgng: monto("igv_dgng"),
  biDng: monto("bi_dng"),
  igvDng: monto("igv_dng"),
  noGravado: monto("no_gravado"),
  isc: monto("isc"),
  icbper: monto("icbper"),
  otrosTributos: monto("otros_tributos"),
  total: monto("total"),
};

/**
 * La clave del cursor, ya comprobada, para la página pedida (`null` = sin cursor, orden por defecto o clave vacía). Un cursor que viene de
 * otro orden o sentido, sin clave o con una que no es del tipo de la columna lanza `cursor_invalido`: el backend lo responde como 400.
 */
export function claveDeCursor(
  cursor: { orden?: string; sentido?: string; clave?: string | null } | undefined,
  porDefecto: boolean,
  orden: OrdenListado,
  sentido: SentidoListado,
): string | null {
  if (cursor === undefined) return null;
  const { clave } = cursor;
  if (porDefecto) {
    if (cursor.orden === undefined && cursor.sentido === undefined && clave === undefined) return null;
    throw new ComprasReglaError("cursor_invalido");
  }
  const o = ORDENES_SQL[orden];
  const deEsteOrden = cursor.orden === orden && cursor.sentido === sentido;
  if (deEsteOrden && clave === null && o.vacia) return null;
  if (deEsteOrden && typeof clave === "string" && o.valida(clave)) return clave;
  throw new ComprasReglaError("cursor_invalido");
}
