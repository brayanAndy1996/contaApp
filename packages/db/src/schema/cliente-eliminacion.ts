import { sql } from "drizzle-orm";
import { check, pgTable, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { id, tenantIdPorDefecto } from "./comun";
import { tenant } from "./plataforma";

// Spec 037 (D-3, D-5, plan: Contratos BD): solicitud de eliminación definitiva de un cliente archivado. Se CONSERVA tras la purga:
// `cliente_id` sin FK (la fila sobrevive al borrado del cliente) y sin RUC ni razón social. Una sola pendiente (no cancelada) por
// cliente. RLS FORCE `tenant_isolation`; backend y worker solo SELECT; la escriben las funciones de 0095 (parte 2). Va aparte del
// índice del esquema, como 012b–033.
export const clienteEliminacion = pgTable(
  "cliente_eliminacion",
  {
    id: id(),
    tenantId: uuid("tenant_id")
      .notNull()
      .default(tenantIdPorDefecto)
      .references(() => tenant.id),
    clienteId: uuid("cliente_id").notNull(),
    solicitadaEn: timestamp("solicitada_en", { withTimezone: true })
      .notNull()
      .default(sql`date_trunc('milliseconds', clock_timestamp())`),
    solicitadaPor: uuid("solicitada_por").notNull(),
    purgaEn: timestamp("purga_en", { withTimezone: true }).notNull(),
    canceladaEn: timestamp("cancelada_en", { withTimezone: true }),
    canceladaPor: uuid("cancelada_por"),
    purgadaEn: timestamp("purgada_en", { withTimezone: true }),
    archivosPurgadosEn: timestamp("archivos_purgados_en", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("cliente_eliminacion_pendiente_unique")
      .on(t.tenantId, t.clienteId)
      .where(sql`${t.canceladaEn} is null`),
    check("cliente_eliminacion_plazo", sql`${t.purgaEn} > ${t.solicitadaEn}`),
    check("cliente_eliminacion_cancelada_coherente", sql`(${t.canceladaEn} is null) = (${t.canceladaPor} is null)`),
    check("cliente_eliminacion_cancelada_o_purgada", sql`${t.canceladaEn} is null or ${t.purgadaEn} is null`),
    check("cliente_eliminacion_archivos_tras_purga", sql`${t.archivosPurgadosEn} is null or ${t.purgadaEn} is not null`),
  ],
);
