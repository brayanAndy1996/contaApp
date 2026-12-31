import { sql } from "drizzle-orm";
import {
  char,
  check,
  date,
  foreignKey,
  index,
  integer,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { membresia } from "./acceso";
import { cliente } from "./clientes";
import { id, tenantIdPorDefecto } from "./comun";
import { tenant } from "./plataforma";
import { propuesta } from "./propuestas";

// Monto en soles o en la moneda del comprobante: NUMERIC(14,2), nunca doble precisión (CLAUDE.md).
const monto = (nombre: string) => numeric(nombre, { precision: 14, scale: 2 }).notNull();
// Spec 060a (0116): componente agregado con filas ya guardadas. Nace en 0.00, que en ellas es cierto: el lector rechazaba otro valor.
const montoDesde0116 = (nombre: string) => monto(nombre).default("0.00");

// Spec 013 (D1, D4, D14b, D15, D17). Fila de venta del RVIE. RLS, grants y el trigger que la hace inmutable
// (`venta_inmutable`: ningún UPDATE, DELETE solo de filas `manual`) están en 0030_venta. Va aparte del índice del esquema.
export const venta = pgTable(
  "venta",
  {
    id: id(),
    tenantId: uuid("tenant_id")
      .notNull()
      .default(tenantIdPorDefecto)
      .references(() => tenant.id),
    clienteId: uuid("cliente_id").notNull(),
    periodo: char("periodo", { length: 6 }).notNull(),
    // Nulo si y solo si el origen es `manual`.
    propuestaId: uuid("propuesta_id"),
    origen: text("origen").notNull(),
    // Clave normalizada (D17): `tipo|SERIE|numero sin ceros a la izquierda`.
    clave: text("clave").notNull(),
    tipo: char("tipo", { length: 2 }).notNull(),
    serie: varchar("serie", { length: 4 }).notNull(),
    numero: varchar("numero", { length: 20 }).notNull(),
    // Entero si `numero` tiene de 1 a 8 dígitos; nulo si no es evaluable (correlatividad, D7).
    numeroN: integer("numero_n"),
    fecha: date("fecha", { mode: "string" }).notNull(),
    tipoDocContraparte: text("tipo_doc_contraparte").notNull(),
    docContraparte: text("doc_contraparte").notNull(),
    moneda: text("moneda").notNull(),
    // Escala de TipoCambio (010 D7): hasta 4 enteros y 3 decimales.
    tipoCambio: numeric("tipo_cambio", { precision: 7, scale: 3 }),
    baseGravada: monto("base_gravada"),
    igv: monto("igv"),
    exonerada: monto("exonerada"),
    inafecta: monto("inafecta"),
    isc: monto("isc"),
    icbper: monto("icbper"),
    otros: monto("otros"),
    total: monto("total"),
    creadaPor: uuid("creada_por"),
    creadaEn: timestamp("creada_en", { withTimezone: true }).notNull().defaultNow(),
    // Spec 043 (0100_formato_oficial): datos del formato oficial de importación RVIE (Anexo 3). Todos opcionales (NULL = sin dato);
    // la fila es inmutable, así que se escriben solo al insertar.
    fechaVencimiento: date("fecha_vencimiento", { mode: "string" }),
    modFecha: date("mod_fecha", { mode: "string" }),
    modTipo: char("mod_tipo", { length: 2 }),
    modSerie: varchar("mod_serie", { length: 20 }),
    modNumero: varchar("mod_numero", { length: 20 }),
    // Nombre del cliente (campo 13 del RVIE). El de las compras ya existe: `compra.razon_social`.
    nombreContraparte: varchar("nombre_contraparte", { length: 200 }),
    // Spec 060a (0116): suman al total. FOB y gratuitas solo se ven (NULL = sin dato, nunca 0.00).
    descuentoBase: montoDesde0116("descuento_base"),
    descuentoIgv: montoDesde0116("descuento_igv"),
    exportacion: montoDesde0116("exportacion"),
    baseIvap: montoDesde0116("base_ivap"),
    ivap: montoDesde0116("ivap"),
    valorFob: numeric("valor_fob", { precision: 14, scale: 2 }),
    opGratuitas: numeric("op_gratuitas", { precision: 14, scale: 2 }),
    // Spec 072 (0117): 'PEN' = los montos están en soles. Vacía en las del SIRE y en las agregadas antes de la 0117.
    monedaMontos: text("moneda_montos"),
  },
  (t) => [
    unique("venta_cliente_periodo_clave_unique").on(t.tenantId, t.clienteId, t.periodo, t.clave),
    foreignKey({
      name: "venta_cliente_fk",
      columns: [t.tenantId, t.clienteId],
      foreignColumns: [cliente.tenantId, cliente.id],
    }),
    // 014 reutiliza `propuesta` con la misma FK compuesta desde `compra`.
    foreignKey({
      name: "venta_propuesta_fk",
      columns: [t.tenantId, t.propuestaId],
      foreignColumns: [propuesta.tenantId, propuesta.id],
    }),
    foreignKey({
      name: "venta_creada_por_fk",
      columns: [t.tenantId, t.creadaPor],
      foreignColumns: [membresia.tenantId, membresia.usuarioId],
    }),
    index("venta_lectura_idx").on(t.clienteId, t.periodo, t.tipo, t.serie, t.numeroN),
    // Spec 012b (0039): destino de la FK compuesta de `venta_exclusion`. Índice único, sin tocar las filas.
    uniqueIndex("venta_tenant_id_unique").on(t.tenantId, t.id),
    check("venta_periodo_formato", sql`${t.periodo} ~ '^[0-9]{4}(0[1-9]|1[0-2])$'`),
    check("venta_origen_valido", sql`${t.origen} IN ('sire', 'manual')`),
    check("venta_moneda_valida", sql`${t.moneda} IN ('PEN', 'USD')`),
    check("venta_moneda_montos_valida", sql`${t.monedaMontos} IS NULL OR ${t.monedaMontos} = 'PEN'`),
    // propuesta_id es nulo si y solo si el origen es `manual` (D4).
    check(
      "venta_propuesta_segun_origen",
      sql`(${t.origen} = 'manual' AND ${t.propuestaId} IS NULL) OR (${t.origen} = 'sire' AND ${t.propuestaId} IS NOT NULL)`,
    ),
    // El tipo de cambio solo existe en USD y es positivo (una USD puede llegar sin él: va a `sinConvertir`).
    check(
      "venta_tipo_cambio_valido",
      sql`${t.tipoCambio} IS NULL OR (${t.moneda} = 'USD' AND ${t.tipoCambio} > 0)`,
    ),
    // numero_n coincide con numero cuando este tiene de 1 a 8 dígitos y es nulo en los demás casos.
    check(
      "venta_numero_n_coherente",
      sql`CASE WHEN ${t.numero} ~ '^[0-9]{1,8}$' THEN ${t.numeroN} IS NULL OR ${t.numeroN} = ${t.numero}::integer ELSE ${t.numeroN} IS NULL END`,
    ),
  ],
);

// Spec 013 (D8): salto de numeración justificado por el contador. Revertir solo escribe `revertido_*` (el registro
// se conserva). RLS y grants (UPDATE solo de las columnas `revertido_*`) están en 0031_venta_salto_justificado.
export const ventaSaltoJustificado = pgTable(
  "venta_salto_justificado",
  {
    id: id(),
    tenantId: uuid("tenant_id")
      .notNull()
      .default(tenantIdPorDefecto)
      .references(() => tenant.id),
    clienteId: uuid("cliente_id").notNull(),
    periodo: char("periodo", { length: 6 }).notNull(),
    tipo: char("tipo", { length: 2 }).notNull(),
    serie: varchar("serie", { length: 4 }).notNull(),
    desde: integer("desde").notNull(),
    hasta: integer("hasta").notNull(),
    comentario: text("comentario").notNull(),
    usuarioId: uuid("usuario_id").notNull(),
    creadaEn: timestamp("creada_en", { withTimezone: true }).notNull().defaultNow(),
    revertidoPor: uuid("revertido_por"),
    revertidoEn: timestamp("revertido_en", { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: "venta_salto_justificado_cliente_fk",
      columns: [t.tenantId, t.clienteId],
      foreignColumns: [cliente.tenantId, cliente.id],
    }),
    foreignKey({
      name: "venta_salto_justificado_usuario_fk",
      columns: [t.tenantId, t.usuarioId],
      foreignColumns: [membresia.tenantId, membresia.usuarioId],
    }),
    foreignKey({
      name: "venta_salto_justificado_revertido_por_fk",
      columns: [t.tenantId, t.revertidoPor],
      foreignColumns: [membresia.tenantId, membresia.usuarioId],
    }),
    // Dos justificaciones iguales a la vez dejan una sola vigente; las revertidas se acumulan.
    uniqueIndex("venta_salto_justificado_vigente_unique")
      .on(t.tenantId, t.clienteId, t.periodo, t.tipo, t.serie, t.desde, t.hasta)
      .where(sql`${t.revertidoEn} IS NULL`),
    check("venta_salto_justificado_periodo_formato", sql`${t.periodo} ~ '^[0-9]{4}(0[1-9]|1[0-2])$'`),
    check(
      "venta_salto_justificado_rango_valido",
      sql`${t.desde} BETWEEN 1 AND 99999999 AND ${t.hasta} BETWEEN 1 AND 99999999 AND ${t.desde} <= ${t.hasta}`,
    ),
    check(
      "venta_salto_justificado_comentario_largo",
      sql`char_length(${t.comentario}) BETWEEN 1 AND 500`,
    ),
    // Revertir escribe quien y cuándo juntos.
    check(
      "venta_salto_justificado_reversion_completa",
      sql`(${t.revertidoPor} IS NULL) = (${t.revertidoEn} IS NULL)`,
    ),
  ],
);

// Spec 012b (P-1, P-9, D5): estado del periodo de ventas, igual a `compra_periodo` (sin fila equivale a `abierto`). RLS, grants
// (UPDATE solo de estado y marca) y el trigger `periodo_worker_acotado` del worker están en 0039_venta_periodo_exclusion.
export const ventaPeriodo = pgTable(
  "venta_periodo",
  {
    tenantId: uuid("tenant_id")
      .notNull()
      .default(tenantIdPorDefecto)
      .references(() => tenant.id),
    clienteId: uuid("cliente_id").notNull(),
    periodo: char("periodo", { length: 6 }).notNull(),
    estado: text("estado").notNull(),
    marcadoPor: uuid("marcado_por"),
    marcadoEn: timestamp("marcado_en", { withTimezone: true }),
  },
  (t) => [
    primaryKey({ name: "venta_periodo_pk", columns: [t.tenantId, t.clienteId, t.periodo] }),
    foreignKey({
      name: "venta_periodo_cliente_fk",
      columns: [t.tenantId, t.clienteId],
      foreignColumns: [cliente.tenantId, cliente.id],
    }),
    foreignKey({
      name: "venta_periodo_marcado_por_fk",
      columns: [t.tenantId, t.marcadoPor],
      foreignColumns: [membresia.tenantId, membresia.usuarioId],
    }),
    check("venta_periodo_periodo_formato", sql`${t.periodo} ~ '^[0-9]{4}(0[1-9]|1[0-2])$'`),
    // Spec 032 (P-10, 0106): `enviado`, como en compra_periodo.
    check("venta_periodo_estado_valido", sql`${t.estado} IN ('abierto', 'revisado', 'generado', 'enviado')`),
  ],
);

// Spec 012b (P-8, D12): exclusión de una venta del SIRE con error. Solo inserción; restaurar cierra la vigente escribiendo
// `restaurada_*` (el registro se conserva). Una sola vigente por venta. RLS, grants y triggers en 0039_venta_periodo_exclusion.
export const ventaExclusion = pgTable(
  "venta_exclusion",
  {
    id: id(),
    tenantId: uuid("tenant_id")
      .notNull()
      .default(tenantIdPorDefecto)
      .references(() => tenant.id),
    clienteId: uuid("cliente_id").notNull(),
    periodo: char("periodo", { length: 6 }).notNull(),
    ventaId: uuid("venta_id").notNull(),
    motivo: text("motivo").notNull(),
    excluidaPor: uuid("excluida_por").notNull(),
    excluidaEn: timestamp("excluida_en", { withTimezone: true }).notNull().defaultNow(),
    restauradaPor: uuid("restaurada_por"),
    restauradaEn: timestamp("restaurada_en", { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: "venta_exclusion_cliente_fk",
      columns: [t.tenantId, t.clienteId],
      foreignColumns: [cliente.tenantId, cliente.id],
    }),
    foreignKey({
      name: "venta_exclusion_venta_fk",
      columns: [t.tenantId, t.ventaId],
      foreignColumns: [venta.tenantId, venta.id],
    }),
    foreignKey({
      name: "venta_exclusion_excluida_por_fk",
      columns: [t.tenantId, t.excluidaPor],
      foreignColumns: [membresia.tenantId, membresia.usuarioId],
    }),
    foreignKey({
      name: "venta_exclusion_restaurada_por_fk",
      columns: [t.tenantId, t.restauradaPor],
      foreignColumns: [membresia.tenantId, membresia.usuarioId],
    }),
    // Una sola exclusión vigente por venta (dos a la vez: una entra, la otra 23505 o nada con ON CONFLICT).
    uniqueIndex("venta_exclusion_vigente_unique")
      .on(t.tenantId, t.ventaId)
      .where(sql`${t.restauradaEn} IS NULL`),
    index("venta_exclusion_cliente_periodo_idx").on(t.clienteId, t.periodo),
    check("venta_exclusion_periodo_formato", sql`${t.periodo} ~ '^[0-9]{4}(0[1-9]|1[0-2])$'`),
    check("venta_exclusion_motivo_largo", sql`char_length(${t.motivo}) BETWEEN 1 AND 200`),
    // Restaurar escribe quién y cuándo juntos.
    check(
      "venta_exclusion_restauracion_completa",
      sql`(${t.restauradaPor} IS NULL) = (${t.restauradaEn} IS NULL)`,
    ),
  ],
);

// Spec 059b (R-7 a R-12). Versiones de los montos de una venta: la 1 es la fila de `venta`, que no cambia; corregir, poner en 0.00 y volver
// al original insertan la siguiente con los 13 montos (060a: 12 componentes y el total). Vigente = la de mayor `n`. RLS, grants, triggers (venta del mismo cliente y periodo,
// sin exclusión, `n` = última + 1, reglas de una venta en dólares, original idéntico a `venta`; nadie actualiza) y auditoría en
// 0115_venta_version, 0116 y 0117.
export const ventaVersion = pgTable(
  "venta_version",
  {
    id: id(),
    tenantId: uuid("tenant_id")
      .notNull()
      .default(tenantIdPorDefecto)
      .references(() => tenant.id),
    clienteId: uuid("cliente_id").notNull(),
    periodo: char("periodo", { length: 6 }).notNull(),
    ventaId: uuid("venta_id").notNull(),
    n: integer("n").notNull(),
    baseGravada: monto("base_gravada"),
    igv: monto("igv"),
    exonerada: monto("exonerada"),
    inafecta: monto("inafecta"),
    isc: monto("isc"),
    icbper: monto("icbper"),
    otros: monto("otros"),
    total: monto("total"),
    accion: text("accion").notNull(),
    usuarioId: uuid("usuario_id").notNull(),
    creadaEn: timestamp("creada_en", { withTimezone: true }).notNull().defaultNow(),
    // Spec 060a (0116).
    descuentoBase: montoDesde0116("descuento_base"),
    descuentoIgv: montoDesde0116("descuento_igv"),
    exportacion: montoDesde0116("exportacion"),
    baseIvap: montoDesde0116("base_ivap"),
    ivap: montoDesde0116("ivap"),
    // Spec 072 (0117): la marca de esta versión. Un «cero» sin marca vale 'PEN' (lo escribió la app anterior).
    monedaMontos: text("moneda_montos"),
  },
  (t) => [
    unique("venta_version_venta_n_unique").on(t.tenantId, t.ventaId, t.n),
    foreignKey({
      name: "venta_version_cliente_fk",
      columns: [t.tenantId, t.clienteId],
      foreignColumns: [cliente.tenantId, cliente.id],
    }),
    foreignKey({
      name: "venta_version_venta_fk",
      columns: [t.tenantId, t.ventaId],
      foreignColumns: [venta.tenantId, venta.id],
    }),
    foreignKey({
      name: "venta_version_usuario_fk",
      columns: [t.tenantId, t.usuarioId],
      foreignColumns: [membresia.tenantId, membresia.usuarioId],
    }),
    check("venta_version_periodo_formato", sql`${t.periodo} ~ '^[0-9]{4}(0[1-9]|1[0-2])$'`),
    // La versión 1 es la fila de `venta`.
    check("venta_version_n_desde_dos", sql`${t.n} >= 2`),
    check("venta_version_accion_valida", sql`${t.accion} IN ('corregir', 'cero', 'original', 'convertir', 'confirmar')`),
    check("venta_version_moneda_montos_valida", sql`${t.monedaMontos} IS NULL OR ${t.monedaMontos} = 'PEN'`),
    check(
      "venta_version_cero_en_cero",
      sql`${t.accion} <> 'cero' OR (${t.baseGravada} = 0 AND ${t.igv} = 0 AND ${t.exonerada} = 0 AND ${t.inafecta} = 0 AND ${t.isc} = 0 AND ${t.icbper} = 0 AND ${t.otros} = 0 AND ${t.descuentoBase} = 0 AND ${t.descuentoIgv} = 0 AND ${t.exportacion} = 0 AND ${t.baseIvap} = 0 AND ${t.ivap} = 0 AND ${t.total} = 0)`,
    ),
    // Volver al original admite un total que no cuadra: es el que dio el SIRE. NUMERIC admite NaN y NaN = NaN: con un componente así, el total
    // también lo es (como en 0025).
    check(
      "venta_version_total_es_suma",
      sql`${t.accion} = 'original' OR (${t.total} = ${t.baseGravada} + ${t.igv} + ${t.exonerada} + ${t.inafecta} + ${t.isc} + ${t.icbper} + ${t.otros} + ${t.descuentoBase} + ${t.descuentoIgv} + ${t.exportacion} + ${t.baseIvap} + ${t.ivap} AND ${t.total} <> 'NaN')`,
    ),
  ],
);

// Spec 035 (D-3, D-4, D-9). Cruce de ventas con los comprobantes emitidos en SOL: un encabezado por ejecución del worker (repetir crea
// otro; el último por `ejecutado_en` es el vigente) y una fila por emitido tal como lo dio SOL. Las dos son SOLO DE INSERCIÓN (trigger
// BEFORE UPDATE OR DELETE: 42501 salvo superusuario) y nadie de la app escribe directo: escribe `venta_cruce_registrar` (0089). RLS
// ENABLE + FORCE, tenant_isolation y grants en 0089 (backend SELECT; worker nada). Ninguna columna termina en `_at` (013: `_en`).
const PERIODO_CRUCE = sql.raw(`'^[0-9]{4}(0[1-9]|1[0-2])$'`);
/** Monto que SOL puede no dar: NUMERIC(14,2) NULL (NULL = SOL no lo da; nunca 0.00 inventado). */
const montoSol = (nombre: string) => numeric(nombre, { precision: 14, scale: 2 });

export const ventaCruce = pgTable(
  "venta_cruce",
  {
    id: id(),
    tenantId: uuid("tenant_id")
      .notNull()
      .default(tenantIdPorDefecto)
      .references(() => tenant.id),
    clienteId: uuid("cliente_id").notNull(),
    periodo: char("periodo", { length: 6 }).notNull(),
    trabajoId: uuid("trabajo_id"),
    ejecutadoEn: timestamp("ejecutado_en", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
    emitidos: integer("emitidos").notNull(),
    vigentes: integer("vigentes").notNull(),
    anulados: integer("anulados").notNull(),
  },
  (t) => [
    unique("venta_cruce_tenant_id_unique").on(t.tenantId, t.id),
    index("venta_cruce_cliente_periodo_idx").on(t.tenantId, t.clienteId, t.periodo, t.ejecutadoEn),
    foreignKey({
      name: "venta_cruce_cliente_fk",
      columns: [t.tenantId, t.clienteId],
      foreignColumns: [cliente.tenantId, cliente.id],
    }),
    check("venta_cruce_periodo_formato", sql`${t.periodo} ~ ${PERIODO_CRUCE}`),
    check(
      "venta_cruce_conteos_no_negativos",
      sql`${t.emitidos} >= 0 AND ${t.vigentes} >= 0 AND ${t.anulados} >= 0`,
    ),
  ],
);

export const ventaCruceEmitido = pgTable(
  "venta_cruce_emitido",
  {
    id: id(),
    tenantId: uuid("tenant_id")
      .notNull()
      .default(tenantIdPorDefecto)
      .references(() => tenant.id),
    cruceId: uuid("cruce_id").notNull(),
    tipo: text("tipo").notNull(),
    serie: text("serie").notNull(),
    numero: text("numero").notNull(),
    clave: text("clave").notNull(),
    fechaEmision: date("fecha_emision").notNull(),
    tipoDocReceptor: text("tipo_doc_receptor"),
    docReceptor: text("doc_receptor").notNull(),
    nombreReceptor: text("nombre_receptor"),
    moneda: text("moneda").notNull(),
    tipoCambio: numeric("tipo_cambio", { precision: 7, scale: 3 }),
    baseGravada: montoSol("base_gravada"),
    igv: montoSol("igv"),
    exonerada: montoSol("exonerada"),
    inafecta: montoSol("inafecta"),
    isc: montoSol("isc"),
    icbper: montoSol("icbper"),
    otros: montoSol("otros"),
    total: montoSol("total").notNull(),
    estado: text("estado").notNull(),
    fuente: text("fuente").notNull(),
  },
  (t) => [
    index("venta_cruce_emitido_cruce_idx").on(t.tenantId, t.cruceId),
    foreignKey({
      name: "venta_cruce_emitido_cruce_fk",
      columns: [t.tenantId, t.cruceId],
      foreignColumns: [ventaCruce.tenantId, ventaCruce.id],
    }),
    check("venta_cruce_emitido_estado_valido", sql`${t.estado} IN ('vigente', 'anulado')`),
    check("venta_cruce_emitido_fuente_valida", sql`${t.fuente} IN ('portal', 'sistema_propio')`),
    check("venta_cruce_emitido_moneda_valida", sql`${t.moneda} IN ('PEN', 'USD')`),
  ],
);
