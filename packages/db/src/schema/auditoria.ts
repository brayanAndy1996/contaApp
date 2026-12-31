import { sql } from "drizzle-orm";
import { check, index, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { id, tenantIdPorDefecto } from "./comun";
import { tenant } from "./plataforma";

/**
 * Catálogo cerrado de acciones (D-3), las 4 de la ronda adversarial R1 (0045: H-017-1 y H-017-2), `credencial.descifrada` (solo la
 * vista, D-6), `sunat.envio` (reservada, R2) las 8 de la spec 021 (0049) las 5 del buzón de la spec 023 (0054) y las 2 de la atención de la spec 024 (0059), las 2 de la 025 (0061) y las 4 de la prorrata de la 026 (0065) y las 8 de gastos no deducibles de la 027 (0069) y la de preferencias de correo de la 028 (0073) y las 3 de roles propios de la 030 (0082).
 */
export const ACCIONES_AUDITORIA_BD = [
  "sesion.ingreso",
  "invitacion.creada",
  "invitacion.revocada",
  "invitacion.modificada",
  "miembro.alta",
  "miembro.rol_cambiado",
  "miembro.desactivado",
  "miembro.reactivado",
  "miembro.eliminado",
  "asignacion.agregada",
  "asignacion.quitada",
  "asignacion.tipo_cambiado",
  "cliente.creado",
  "cliente.editado",
  "cliente.archivado",
  "cliente.reactivado",
  "cliente.eliminado",
  "credencial.guardada",
  "credencial.verificada",
  "credencial.invalidada",
  "credencial.descifrada",
  "propuesta.cargada",
  "compra.operacion",
  "venta.agregada",
  "venta.excluida",
  "venta.restaurada",
  "venta.salto_justificado",
  "xml.subido",
  "periodo.estado_cambiado",
  "archivo.generado",
  "sunat.envio",
  // Spec 021 (0049): reglas aprendidas, interruptores del motor, aporte al catálogo y la versión `historial`.
  "regla.creada",
  "regla.editada",
  "regla.activada",
  "regla.desactivada",
  "regla.eliminada",
  "estudio.regla_motor",
  "estudio.aporte_catalogo",
  "compra.historial",
  // Spec 023 (0054): buzón SOL. `contenido_obtenido` por trigger (actor trabajo); las otras cuatro por buzon_auditar (backend).
  "buzon.captura_solicitada",
  "buzon.apertura_solicitada",
  "buzon.contenido_visto",
  "buzon.adjunto_descargado",
  "buzon.contenido_obtenido",
  // Spec 024 (0059): atención de mensajes, por la función acotada buzon_atencion_aplicar (actor usuario).
  "buzon.atendido",
  "buzon.atencion_deshecha",
  // Spec 025 (0061): importación del historial y candidata descartada, por las funciones acotadas de 0062 (actor usuario).
  "regla.historial_importado",
  "regla.candidata_descartada",
  // Spec 026 (0065): prorrata, por las funciones acotadas de 0066 (`declaraciones_obtenidas` con actor trabajo; las otras tres, usuario).
  "prorrata.declaraciones_obtenidas",
  "prorrata.mes_manual_guardado",
  "prorrata.mes_manual_eliminado",
  "prorrata.usada_guardada",
  // Spec 027 (0069): gastos no deducibles, por las funciones acotadas de 0070 (actor usuario). Los cambios del super-admin quedan en
  // `gnd_global_historial`, no en la auditoría del estudio.
  "gnd.palabra_agregada",
  "gnd.palabra_desactivada",
  "gnd.palabra_reactivada",
  "gnd.palabra_aprendida",
  "gnd.global_desactivada",
  "gnd.global_reactivada",
  "gnd.umbral_cambiado",
  "gnd.categorias_cliente",
  // Spec 028 (0073): preferencias de correo, por `correo_preferencias_fijar` (origen app) y `auth.correo_baja_aplicar` (origen enlace).
  "correo.preferencia_cambiada",
  // Spec 030 (0082): roles propios, por `acceso.rol_guardar` y `acceso.rol_eliminar` (actor usuario; permisos y alcance antes/después).
  "rol.creado",
  "rol.editado",
  "rol.eliminado",
  // Spec 035 (0089): cruce de ventas con los emitidos en SOL. Solicitado por el backend (actor usuario); ejecutado por
  // `venta_cruce_registrar` (actor trabajo; datos solo conteos).
  "ventas.cruce_solicitado",
  "ventas.cruce_ejecutado",
  // Spec 033 (0093, H-6): palancas del super-admin sobre el plan de un estudio, por `auth.suscripcion_asignar` y `auth.plan_editar`
  // (actor usuario de plataforma; datos solo ids y códigos de plan).
  "plataforma.suscripcion_asignada",
  "plataforma.plan_editado",
  // Spec 037 (0095): eliminación definitiva de un cliente archivado, por `cliente_eliminacion_solicitar` y `_cancelar` (actor
  // usuario; datos = {purgaEn}). `cliente.eliminado` (ya estaba) la registra la purga.
  "cliente.eliminacion_solicitada",
  "cliente.eliminacion_cancelada",
  // Spec 044 (0098): «Importar propuesta» de compras con el archivo real del SIRE, por `compras_importacion_auditar` (actor usuario;
  // datos = {periodo, trabajoId}: sin montos, sin RUC de proveedores ni contenido del archivo).
  "compras.propuesta_importada",
  // Spec 043 (0101, R-8): edición de los «Datos para SUNAT» de una venta, por `venta_datos_sunat_auditar` (actor usuario; datos =
  // {periodo, campos}: los NOMBRES de los datos cambiados, nunca sus valores).
  "venta.datos_sunat_editados",
  // Spec 032 (0106, D-1): envío a SUNAT, auditado DENTRO de las funciones acotadas (`envio_sire_preparar`, `_confirmar`,
  // `_transicionar`) y el interruptor de escritura del super-admin (`auth.estudio_escritura_sire_fijar`). Datos sin RUC, SHA-256
  // completo, token ni texto de SUNAT.
  "envio.preparado",
  "envio.confirmado",
  "envio.ticket_recibido",
  "envio.finalizado",
  "envio.incierto",
  "envio.verificado",
  "envio.propuesta_aceptada",
  "envio.preliminar_registrado",
  "plataforma.escritura_cambiada",
  // Spec 059b (0115): corregir los montos de una venta, ponerla en 0.00 o volver al original, por trigger sobre `venta_version` (actor
  // usuario; entidad venta; datos = {periodo, accion}, sin montos).
  "venta.corregida",
  // Spec 075 (0117, CA-3): casilla «Activar buzón» del cliente, por rama de auditoria_capturar_cliente (actor usuario; entidad
  // cliente; datos = {antes, despues}).
  "buzon.lectura_activada",
  "buzon.lectura_desactivada",
] as const;

const lista = (valores: readonly string[]) => sql.raw(valores.map((v) => `'${v}'`).join(", "));

// Spec 017 (D-1, D-2): registro de auditoría de solo agregado. Sin FK a usuario, cliente ni trabajo (un registro no bloquea
// nada). `ocurrida_en` en milisegundos: el cursor de la consulta viaja como Date. RLS (solo FOR SELECT), grants, triggers de
// inmutabilidad y `auditoria_registrar` en 0041; las capturas en 0042. Va aparte del índice del esquema, como 012b–016.
export const auditoria = pgTable(
  "auditoria",
  {
    id: id(),
    tenantId: uuid("tenant_id")
      .notNull()
      .default(tenantIdPorDefecto)
      .references(() => tenant.id),
    ocurridaEn: timestamp("ocurrida_en", { withTimezone: true })
      .notNull()
      .default(sql`date_trunc('milliseconds', clock_timestamp())`),
    actorTipo: text("actor_tipo").notNull(),
    usuarioId: uuid("usuario_id"),
    trabajoId: uuid("trabajo_id"),
    accion: text("accion").notNull(),
    clienteId: uuid("cliente_id"),
    entidad: text("entidad").notNull(),
    entidadId: uuid("entidad_id"),
    datos: jsonb("datos").notNull().default(sql`'{}'::jsonb`),
  },
  (t) => [
    index("auditoria_fecha_idx").on(t.tenantId, t.ocurridaEn.desc(), t.id.desc()),
    index("auditoria_cliente_idx").on(t.tenantId, t.clienteId, t.ocurridaEn.desc(), t.id.desc()),
    // Spec 031 (D-7, 0088): filtros de usuario y de acción de la consulta.
    index("auditoria_usuario_idx").on(t.tenantId, t.usuarioId, t.ocurridaEn.desc(), t.id.desc()),
    index("auditoria_accion_idx").on(t.tenantId, t.accion, t.ocurridaEn.desc(), t.id.desc()),
    check(
      "auditoria_actor_coherente",
      sql`(${t.actorTipo} = 'usuario' AND ${t.usuarioId} IS NOT NULL AND ${t.trabajoId} IS NULL) OR (${t.actorTipo} = 'trabajo' AND ${t.trabajoId} IS NOT NULL) OR (${t.actorTipo} = 'sistema' AND ${t.usuarioId} IS NULL AND ${t.trabajoId} IS NULL)`,
    ),
    // En la BD es NOT VALID desde 0115: solo se añaden acciones, así que las filas anteriores ya la cumplen y no se recorren.
    check("auditoria_accion_valida", sql`${t.accion} IN (${lista(ACCIONES_AUDITORIA_BD)})`),
    check("auditoria_entidad_formato", sql`${t.entidad} ~ '^[a-z][a-z_]{0,62}$'`),
    check("auditoria_ocurrida_en_ms", sql`${t.ocurridaEn} = date_trunc('milliseconds', ${t.ocurridaEn})`),
    check(
      "auditoria_datos_objeto",
      sql`jsonb_typeof(${t.datos}) = 'object' AND pg_column_size(${t.datos}) <= 4096`,
    ),
  ],
);
