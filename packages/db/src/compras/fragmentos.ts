// Fragmentos SQL fijos que comparten las lecturas de la grilla de compras (`lectura.ts`) y sus órdenes (`orden.ts`). En todos, `c` es la
// `compra` y `v` su versión vigente. Ningún dato entra en el texto.

/**
 * La versión vigente de `c` por búsqueda de índice `(tenant_id, compra_id, n)`. `offset 0` impide que el planificador aplane la
 * subconsulta y, con estadísticas todavía viejas (la descarga acaba de insertar miles de filas), elija recorrer el índice
 * entero por cada compra: con 5.000 filas eran 12 millones de comparaciones. No impide que recorra la TABLA por cada compra: toda lectura
 * que use estos lateral va dentro de `porIndice` (`por-indice.ts`).
 */
export const VERSION_VIGENTE_LATERAL = `(select * from compra_version x where x.tenant_id = c.tenant_id and x.compra_id = c.id
    and x.n = c.version_vigente offset 0)`;
export const VERSION_UNO_LATERAL = `(select * from compra_version x where x.tenant_id = c.tenant_id and x.compra_id = c.id
    and x.n = 1 offset 0)`;

/**
 * Número de la última evaluación de la versión vigente de `c` (016 D-5): los hallazgos vigentes son los suyos. Búsqueda por el
 * índice único `(tenant_id, compra_id, version_n, n)` recorrido al revés.
 */
export const ULTIMA_EVALUACION = `(select max(e.n) from compra_evaluacion e where e.tenant_id = c.tenant_id and e.compra_id = c.id
    and e.version_n = c.version_vigente)`;

/**
 * Spec 072 (R-7): `EstadoMontos` de la versión vigente `v` de `c`. Solo una compra en dólares sin marca puede no estar en soles:
 *   por_confirmar  agregada a mano antes de la 072 (o sin tipo de cambio): sus montos pueden estar en dólares.
 *   por_revisar    del SIRE (sus montos ya venían en soles) con tipo de cambio, cuyo total ya no es el de la versión 1 o que aceptó una
 *                  sugerencia evaluada con un XML no simulado: alguien pudo escribir o mover dólares. Solo cuenta la sugerencia cuya
 *                  versión tampoco tiene marca: con `PEN` se aceptó desde la 072, con los montos en soles, y deshacerla no deja nada
 *                  que revisar (H-072-1). Una fila ya por revisar que acepta otra sigue sin marca y en la lista (R-3).
 * `c.tipo_cambio` es el original a propósito (058 R-8): sin marca no puede haber uno corregido.
 * Las ramas van de lo barato a lo caro: en soles (casi todas las filas) no se busca ninguna otra versión.
 */
export const ESTADO_MONTOS = `(case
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

/** Spec 058b (R-10): fecha y tipo de cambio de la versión `v` de `c`: los corregidos o, si no los tiene, los de `compra`. */
export const FECHA_VIGENTE = `coalesce(v.fecha_corregida, c.fecha)`;
export const TIPO_CAMBIO_VIGENTE = `coalesce(v.tipo_cambio_corregido, c.tipo_cambio)`;

/** Número con ceros a la izquierda para ordenar «999» antes de «1000» (el número tiene hasta 15 caracteres). */
export const NUMERO_ORDEN = `lpad(c.numero, 20, '0') collate "C"`;
export const SERIE_ORDEN = `c.serie collate "C"`;

/**
 * Spec 058 (R-1): fila del SIRE cuyos montos vigentes (los 10 o el total) no valen lo mismo que en la versión 1 o, desde la 058b, con la
 * fecha o el tipo de cambio corregidos (nunca se guardan si son los del original). Se compara por valor, no por número de versión: excluir,
 * reclasificar sin mover montos o deshacer no la dejan «corregida». Con `v.n = 1` o la fecha o el TC corregidos no se busca nada.
 */
export const CORREGIDA = `(c.origen = 'sire' and v.n > 1 and (v.fecha_corregida is not null or v.tipo_cambio_corregido is not null
  or exists (select 1 from compra_version o
    where o.tenant_id = c.tenant_id and o.compra_id = c.id and o.n = 1
      and (o.bi_dg, o.igv_dg, o.bi_dgng, o.igv_dgng, o.bi_dng, o.igv_dng, o.no_gravado, o.isc, o.icbper, o.otros_tributos, o.total)
        <> (v.bi_dg, v.igv_dg, v.bi_dgng, v.igv_dgng, v.bi_dng, v.igv_dng, v.no_gravado, v.isc, v.icbper, v.otros_tributos, v.total))))`;

/**
 * Spec 058 (R-1, P-5): los ítems del XML vigente (mayor `n`) del comprobante de `c`, o NULL si no tiene XML o es simulado (de ese no se
 * lee el contenido). Misma identidad que `normalizarIdentidadXml`: serie en mayúsculas y número sin ceros a la izquierda. Búsqueda por el
 * único `(tenant_id, cliente_id, ruc_emisor, tipo, serie, numero, n)`; el `limit` impide aplanarla: el jsonb se abre una sola vez.
 *
 * La identidad se normaliza antes, en su propia subconsulta con `offset 0`: con RLS, PostgreSQL no usa en el índice una comparación que
 * lleve funciones no «leakproof» (`btrim`, `upper`) y recorría todos los XML del cliente por cada compra (9 s con 5.000).
 */
export const ITEMS_XML_VIGENTE = `(select x.items from (select btrim(c.doc_numero) as ruc, upper(btrim(c.serie)) as serie,
      coalesce(nullif(ltrim(btrim(c.numero), '0'), ''), '0') as numero offset 0) i
    cross join lateral (select case when y.origen <> 'simulado' then y.detalle -> 'items' end as items
      from documento_xml y where y.tenant_id = c.tenant_id and y.cliente_id = c.cliente_id and y.ruc_emisor = i.ruc
        and y.tipo = c.tipo_doc and y.serie = i.serie and y.numero = i.numero
      order by y.n desc limit 1) x)`;

/**
 * Un carácter que se ve, como expresión regular de PostgreSQL: ninguno de los que descarta `conAlgoVisible` de `packages/shared` (controles,
 * separadores, invisibles de formato, rellenos en blanco, U+FFFE y U+FFFF; los sustitutos sueltos no caben en un `text`). PostgreSQL no
 * tiene esas clases de Unicode, así que van sus rangos;
 * `fragmentos.spec.ts` comprueba, carácter por carácter, que las dos listas son la misma.
 */
export const CARACTER_VISIBLE =
  "[^\\u0001-\\u0020\\u007F-\\u00A0\\u00AD\\u034F\\u0600-\\u0605\\u061C\\u06DD\\u070F\\u0890-\\u0891\\u08E2\\u115F-\\u1160\\u1680\\u17B4-\\u17B5\\u180B-\\u180F\\u2000-\\u200F\\u2028-\\u202F" +
  "\\u205F-\\u206F\\u2800\\u3000\\u3164\\uFE00-\\uFE0F\\uFEFF\\uFFA0\\uFFF0-\\uFFFB\\uFFFE-\\uFFFF\\U000110BD\\U000110CD" +
  "\\U00013430-\\U0001343F\\U0001BCA0-\\U0001BCA3\\U0001D173-\\U0001D17A\\U000E0000-\\U000E0FFF]";

/** Texto del primer ítem de `ITEMS_XML_VIGENTE` (alias `g`), o NULL si no hay ítems o su descripción no tiene nada que se vea (H-058-5). */
export const TEXTO_GLOSA = `(case when g.items -> 0 ->> 'descripcion' ~ '${CARACTER_VISIBLE}' then btrim(g.items -> 0 ->> 'descripcion') end)`;

/** Orden en el que se muestran las reglas de 011. */
export const POSICION_REGLA = (regla: string): string =>
  `array_position(array['R-ISC','R-MIX','R-RED','R-NEW','R-GP','R-STD'], ${regla}::text)`;
