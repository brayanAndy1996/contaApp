import { sql } from "drizzle-orm";
import {
  char,
  check,
  customType,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { membresia } from "./acceso";
import { archivoGenerado } from "./archivos";
import { cliente } from "./clientes";
import { id, tenantIdPorDefecto } from "./comun";
import { tenant } from "./plataforma";

// bytea <-> Buffer (pg ya devuelve Buffer para bytea).
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

/** P-11: estados no finales (ocupan el único parcial de R-2 y activan R-7) y finales. */
export const ESTADOS_ENVIO_SIRE_NO_FINALES_BD = [
  "pendiente",
  "subiendo",
  "en_proceso",
  "incierto",
  "sin_respuesta",
  "estado_desconocido",
] as const;
export const ESTADOS_ENVIO_SIRE_FINALES_BD = [
  "con_errores",
  "sin_errores",
  "rechazado",
  "cancelado",
  "requiere_no_domiciliados",
] as const;
export const ESTADOS_ENVIO_SIRE_BD = [...ESTADOS_ENVIO_SIRE_NO_FINALES_BD, ...ESTADOS_ENVIO_SIRE_FINALES_BD] as const;
export const OPERACIONES_ENVIO_SIRE_BD = ["reemplazar", "aceptar", "preliminar"] as const;

const lista = (valores: readonly string[]) => sql.raw(valores.map((v) => `'${v}'`).join(", "));
const PERIODO = sql.raw(`'^[0-9]{4}(0[1-9]|1[0-2])$'`);
// El nombre oficial del ZIP (043), con la gramática de archivo_generado_nombre_zip_formato.
const NOMBRE_ZIP = sql.raw(`'^[A-Za-z0-9][A-Za-z0-9._-]{0,95}\\.zip$'`);

// Spec 032 (plan «Tabla envio_sire», P-11, D-3, D-4): un envío a SUNAT (reemplazo, aceptar propuesta o registrar preliminar) de un
// (cliente, periodo, libro). Ningún rol de la app escribe directo: las transiciones pasan por las funciones acotadas de 0102
// (`envio_sire_confirmar` crea el `pendiente`; `envio_sire_transicionar` es la única vía de `estado`). RLS ENABLE + FORCE
// `tenant_isolation`; backend y worker solo SELECT. Sin secretos, cabeceras ni cuerpos crudos (R-8). Va aparte del índice del esquema.
export const envioSire = pgTable(
  "envio_sire",
  {
    id: id(),
    tenantId: uuid("tenant_id")
      .notNull()
      .default(tenantIdPorDefecto)
      .references(() => tenant.id),
    clienteId: uuid("cliente_id").notNull(),
    periodo: char("periodo", { length: 6 }).notNull(),
    libro: text("libro").notNull(),
    operacion: text("operacion").notNull(),
    // Solo `reemplazar` lleva archivo: la versión enviada, su SHA-256 y su nombre oficial (043).
    archivoId: uuid("archivo_id"),
    sha256Zip: bytea("sha256_zip"),
    nomArchivo: text("nom_archivo"),
    estado: text("estado").notNull().default("pendiente"),
    numTicket: text("num_ticket"),
    codEstadoSunat: text("cod_estado_sunat"),
    proximaConsulta: timestamp("proxima_consulta", { withTimezone: true }),
    // D-4: un `incierto` verificado en SUNAT sin coincidencia (permite «Reenviar»).
    sinCoincidenciaEn: timestamp("sin_coincidencia_en", { withTimezone: true }),
    creadoPor: uuid("creado_por").notNull(),
    creadoEn: timestamp("creado_en", { withTimezone: true }).notNull().defaultNow(),
    actualizadoEn: timestamp("actualizado_en", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Destino de la FK compuesta de envio_sire_error y envio_confirmacion.
    unique("envio_sire_tenant_id_unique").on(t.tenantId, t.id),
    // R-2 (P-11): un solo envío no final por (cliente, periodo, libro).
    uniqueIndex("envio_sire_en_curso_unique")
      .on(t.tenantId, t.clienteId, t.periodo, t.libro)
      .where(sql`${t.estado} IN (${lista(ESTADOS_ENVIO_SIRE_NO_FINALES_BD)})`),
    index("envio_sire_cliente_idx").on(t.tenantId, t.clienteId, t.periodo, t.libro, t.creadoEn),
    foreignKey({
      name: "envio_sire_cliente_fk",
      columns: [t.tenantId, t.clienteId],
      foreignColumns: [cliente.tenantId, cliente.id],
    }),
    foreignKey({
      name: "envio_sire_creado_por_fk",
      columns: [t.tenantId, t.creadoPor],
      foreignColumns: [membresia.tenantId, membresia.usuarioId],
    }),
    foreignKey({
      name: "envio_sire_archivo_fk",
      columns: [t.archivoId],
      foreignColumns: [archivoGenerado.id],
    }),
    check("envio_sire_libro_valido", sql`${t.libro} IN ('compras', 'ventas')`),
    check("envio_sire_periodo_formato", sql`${t.periodo} ~ ${PERIODO}`),
    check("envio_sire_operacion_valida", sql`${t.operacion} IN (${lista(OPERACIONES_ENVIO_SIRE_BD)})`),
    check("envio_sire_estado_valido", sql`${t.estado} IN (${lista(ESTADOS_ENVIO_SIRE_BD)})`),
    check("envio_sire_sha256_zip_largo", sql`${t.sha256Zip} IS NULL OR octet_length(${t.sha256Zip}) = 32`),
    check(
      "envio_sire_operacion_reemplazar_completa",
      sql`${t.operacion} <> 'reemplazar' OR (${t.archivoId} IS NOT NULL AND ${t.sha256Zip} IS NOT NULL AND ${t.nomArchivo} IS NOT NULL)`,
    ),
    check(
      "envio_sire_nom_archivo_formato",
      sql`${t.nomArchivo} IS NULL OR (${t.nomArchivo} ~ ${NOMBRE_ZIP} AND position('..' in ${t.nomArchivo}) = 0)`,
    ),
    check("envio_sire_num_ticket_formato", sql`${t.numTicket} IS NULL OR ${t.numTicket} ~ '^[0-9A-Za-z-]{1,64}$'`),
    check(
      "envio_sire_cod_estado_formato",
      sql`${t.codEstadoSunat} IS NULL OR ${t.codEstadoSunat} ~ '^[0-9A-Za-z]{1,8}$'`,
    ),
  ],
);

// Spec 032 (R-8): errores de SUNAT de un envío (422 del reemplazo o reporte de errores del ticket). Hasta 200 por envío (trigger de
// 0102) y mensaje de 1 a 500. De solo inserción (D-5: la purga del cliente de 037 la borra por su envío).
export const envioSireError = pgTable(
  "envio_sire_error",
  {
    id: id(),
    tenantId: uuid("tenant_id")
      .notNull()
      .default(tenantIdPorDefecto)
      .references(() => tenant.id),
    envioId: uuid("envio_id").notNull(),
    cod: text("cod").notNull(),
    mensaje: text("mensaje").notNull(),
    linea: integer("linea"),
    creadoEn: timestamp("creado_en", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("envio_sire_error_envio_idx").on(t.tenantId, t.envioId),
    foreignKey({
      name: "envio_sire_error_envio_fk",
      columns: [t.tenantId, t.envioId],
      foreignColumns: [envioSire.tenantId, envioSire.id],
    }),
    check("envio_sire_error_cod_largo", sql`char_length(${t.cod}) BETWEEN 1 AND 32`),
    check("envio_sire_error_mensaje_largo", sql`char_length(${t.mensaje}) BETWEEN 1 AND 500`),
    check("envio_sire_error_linea_valida", sql`${t.linea} IS NULL OR ${t.linea} >= 0`),
  ],
);

// Spec 032 (R-5): primera confirmación de un envío. De un solo uso, válida 5 min, ligada al usuario, a la versión y a su SHA-256.
// La crea `envio_sire_preparar` y la consume `envio_sire_confirmar` (usada_en y envio_id a la vez). Backend solo SELECT.
export const envioConfirmacion = pgTable(
  "envio_confirmacion",
  {
    id: id(),
    tenantId: uuid("tenant_id")
      .notNull()
      .default(tenantIdPorDefecto)
      .references(() => tenant.id),
    clienteId: uuid("cliente_id").notNull(),
    periodo: char("periodo", { length: 6 }).notNull(),
    libro: text("libro").notNull(),
    operacion: text("operacion").notNull(),
    archivoId: uuid("archivo_id"),
    sha256Zip: bytea("sha256_zip"),
    usuarioId: uuid("usuario_id").notNull(),
    creadaEn: timestamp("creada_en", { withTimezone: true }).notNull().defaultNow(),
    expiraEn: timestamp("expira_en", { withTimezone: true }).notNull(),
    usadaEn: timestamp("usada_en", { withTimezone: true }),
    envioId: uuid("envio_id"),
  },
  (t) => [
    index("envio_confirmacion_cliente_idx").on(t.tenantId, t.clienteId, t.periodo, t.libro),
    foreignKey({
      name: "envio_confirmacion_cliente_fk",
      columns: [t.tenantId, t.clienteId],
      foreignColumns: [cliente.tenantId, cliente.id],
    }),
    foreignKey({
      name: "envio_confirmacion_usuario_fk",
      columns: [t.tenantId, t.usuarioId],
      foreignColumns: [membresia.tenantId, membresia.usuarioId],
    }),
    foreignKey({
      name: "envio_confirmacion_archivo_fk",
      columns: [t.archivoId],
      foreignColumns: [archivoGenerado.id],
    }),
    foreignKey({
      name: "envio_confirmacion_envio_fk",
      columns: [t.tenantId, t.envioId],
      foreignColumns: [envioSire.tenantId, envioSire.id],
    }),
    check("envio_confirmacion_libro_valido", sql`${t.libro} IN ('compras', 'ventas')`),
    check("envio_confirmacion_periodo_formato", sql`${t.periodo} ~ ${PERIODO}`),
    check("envio_confirmacion_operacion_valida", sql`${t.operacion} IN (${lista(OPERACIONES_ENVIO_SIRE_BD)})`),
    check(
      "envio_confirmacion_sha256_zip_largo",
      sql`${t.sha256Zip} IS NULL OR octet_length(${t.sha256Zip}) = 32`,
    ),
    check(
      "envio_confirmacion_reemplazar_completa",
      sql`${t.operacion} <> 'reemplazar' OR (${t.archivoId} IS NOT NULL AND ${t.sha256Zip} IS NOT NULL)`,
    ),
    check("envio_confirmacion_plazo", sql`${t.expiraEn} > ${t.creadaEn}`),
    check("envio_confirmacion_uso_coherente", sql`(${t.usadaEn} IS NULL) = (${t.envioId} IS NULL)`),
  ],
);
