import { sql } from "drizzle-orm";
import {
  boolean,
  char,
  check,
  foreignKey,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { cliente } from "./clientes";
import { compra } from "./compras";
import { id, tenantIdPorDefecto } from "./comun";
import { tenant, usuario } from "./plataforma";

// Spec 033 (D-1, D-3, D-4, D-7; 0090). Catálogo global de proveedores (plataforma, sin tenant_id ni políticas: lo protegen los grants
// por columna; la app lee solo ruc, marcas y activa) y su historial (solo inserción), y las correcciones R-ISC/R-ICB aceptadas por el
// estudio (RLS ENABLE + FORCE, sin grants: escribe solo `correccion_confirmar`). Dueño, RLS, grants, trigger y función en 0090. Va
// aparte del índice del esquema, como 014–028. Ninguna columna termina en `_at` (013: `_en`).

/** Acciones del historial del catálogo global (las escribe solo `auth.catalogo_*`, 0091). */
export const ACCIONES_HISTORIAL_CATALOGO_BD = ["creado", "editado", "activado", "desactivado"] as const;
/** Señales de una corrección aceptada que aportan al catálogo (D-7). */
export const SENALES_CORRECCION_BD = ["R-ISC", "R-ICB"] as const;

const lista = (valores: readonly string[]) => sql.raw(valores.map((v) => `'${v}'`).join(", "));
const RUC_20 = sql.raw(`'^20[0-9]{9}$'`);
/** Controles C0 y C1 (salto de línea incluido); la razón social prohíbe además las marcas bidireccionales (como 025, D-11). */
const CONTROLES = sql.raw(`'[\\u0001-\\u001F\\u007F-\\u009F]'`);
const CONTROLES_O_BIDI = sql.raw(`'[\\u0001-\\u001F\\u007F-\\u009F\\u061C\\u200E\\u200F\\u202A-\\u202E\\u2066-\\u2069]'`);

// 0090. Un proveedor por RUC 20. `version` es el compare-and-set de `auth.catalogo_editar` (0091). Sin borrado: se desactiva.
export const proveedorGlobal = pgTable(
  "proveedor_global",
  {
    ruc: char("ruc", { length: 11 }).primaryKey(),
    razonSocial: text("razon_social"),
    emisorIsc: boolean("emisor_isc").notNull().default(false),
    emisorIcbper: boolean("emisor_icbper").notNull().default(false),
    nota: text("nota"),
    activa: boolean("activa").notNull().default(true),
    version: integer("version").notNull().default(1),
    actualizadaEn: timestamp("actualizada_en", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    check("proveedor_global_ruc_20", sql`${t.ruc} ~ ${RUC_20}`),
    check(
      "proveedor_global_razon_social_valida",
      sql`${t.razonSocial} IS NULL OR (char_length(${t.razonSocial}) BETWEEN 1 AND 200 AND ${t.razonSocial} !~ ${CONTROLES_O_BIDI})`,
    ),
    check(
      "proveedor_global_nota_valida",
      sql`${t.nota} IS NULL OR (char_length(${t.nota}) <= 500 AND ${t.nota} !~ ${CONTROLES})`,
    ),
    check("proveedor_global_version_positiva", sql`${t.version} >= 1`),
  ],
);

// 0090. Historial del catálogo: solo inserción (trigger BEFORE UPDATE OR DELETE -> 42501 salvo superusuario). Sin FK al RUC: la fila
// sobrevive aunque el proveedor no exista (no se borran, pero el historial no depende de ello).
export const proveedorGlobalHistorial = pgTable(
  "proveedor_global_historial",
  {
    id: id(),
    ruc: char("ruc", { length: 11 }).notNull(),
    accion: text("accion").notNull(),
    antes: jsonb("antes"),
    despues: jsonb("despues").notNull(),
    usuarioId: uuid("usuario_id")
      .notNull()
      .references(() => usuario.id),
    ocurridaEn: timestamp("ocurrida_en", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    check("proveedor_global_historial_ruc_20", sql`${t.ruc} ~ ${RUC_20}`),
    check(
      "proveedor_global_historial_accion_valida",
      sql`${t.accion} IN (${lista(ACCIONES_HISTORIAL_CATALOGO_BD)})`,
    ),
  ],
);

// 0090. Corrección R-ISC/R-ICB aceptada (D-7): una por compra y señal; cliente y RUC salen de la compra (`correccion_confirmar`).
// Sin usuario, montos ni razón social. Ningún rol de la app la lee ni la escribe directo.
export const correccionConfirmacion = pgTable(
  "correccion_confirmacion",
  {
    tenantId: uuid("tenant_id")
      .notNull()
      .default(tenantIdPorDefecto)
      .references(() => tenant.id),
    id: id(),
    clienteId: uuid("cliente_id").notNull(),
    compraId: uuid("compra_id").notNull(),
    rucProveedor: text("ruc_proveedor").notNull(),
    senal: text("senal").notNull(),
    creadaEn: timestamp("creada_en", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("correccion_confirmacion_compra_senal_unique").on(t.tenantId, t.compraId, t.senal),
    foreignKey({
      name: "correccion_confirmacion_cliente_fk",
      columns: [t.tenantId, t.clienteId],
      foreignColumns: [cliente.tenantId, cliente.id],
    }),
    foreignKey({
      name: "correccion_confirmacion_compra_fk",
      columns: [t.tenantId, t.compraId],
      foreignColumns: [compra.tenantId, compra.id],
    }),
    check("correccion_confirmacion_ruc_20", sql`${t.rucProveedor} ~ ${RUC_20}`),
    check("correccion_confirmacion_senal_valida", sql`${t.senal} IN (${lista(SENALES_CORRECCION_BD)})`),
  ],
);
