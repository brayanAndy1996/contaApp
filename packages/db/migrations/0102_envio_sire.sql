-- 0102_envio_sire (spec 032, T8; plan «Tabla envio_sire», D-1 a D-6; spec P-5, P-6, P-10, P-11, R-2, R-5, R-7). 0001–0101 no se
-- editan. DDL de drizzle-kit (tablas, FK, índices, CHECK de periodos, de permisos y de acciones, tenant.escritura_sire); el resto
-- es a mano y repetible (CREATE OR REPLACE con la misma firma, DROP ... IF EXISTS antes de cada POLICY/TRIGGER, GRANT/REVOKE).
--
--   envio_sire, envio_sire_error, envio_confirmacion  RLS ENABLE + FORCE, `tenant_isolation` FOR ALL por app.tenant_id, dueño
--       contapp_migrator. backend SELECT en las tres; worker SELECT en envio_sire y envio_sire_error. Nadie INSERT/UPDATE/DELETE
--       directo: todo por las funciones acotadas. contapp_purgador (037, D-5) SELECT y DELETE exactos en las tres.
--       envio_sire: único PARCIAL (tenant, cliente, periodo, libro) sobre los 6 no finales (P-11). envio_sire_error: hasta 200 por
--       envío y de solo inserción (D-5: el purgador borra las del cliente de app.cliente_purga, por su envío).
--   tenant.escritura_sire  interruptor por estudio (P-6), apagado. Solo lo cambia auth.estudio_escritura_sire_fijar (contapp_auth:
--       UPDATE de esa columna y la política `auth_escritura_sire` FOR UPDATE atada a app.tenant_id). contapp_platform pierde el UPDATE
--       de tabla de `tenant` y lo conserva por columna en las cinco de antes (ninguna escribe escritura_sire).
--   compra_periodo / venta_periodo  CHECK con `enviado` (P-10). Solo lo escribe envio_sire_transicionar (sin_errores de un
--       reemplazo); periodo_worker_acotado sigue impidiéndoselo al worker.
--   R-7 en BD (D-2): `envio_sire_reabrir` (BEFORE UPDATE OF estado de los dos periodos, de generado|enviado a abierto|revisado) y
--       `archivo_generado_sin_envio_en_curso` (BEFORE INSERT en archivo_generado, tras archivo_generado_insertar, que ya tomó el
--       periodo FOR SHARE) -> CA409 'envio_sire: envio_en_curso' si hay un no final del (cliente, periodo, libro). confirmar toma el
--       periodo FOR UPDATE antes de mirar los envíos (mismo orden: periodo, luego envío): cierra la carrera confirmar ∥ reabrir.
--   Funciones (SECURITY DEFINER, search_path fijo, sin EXECUTE para PUBLIC, mensajes fijos sin RUC, SHA-256, ids ni texto del
--       usuario; auditoría con public.auditoria_registrar en la misma transacción, D-1):
--     public.envio_sire_preparar(uuid, char(6), text, text, uuid) -> uuid        contapp_backend   envio.preparado
--       (las tres operaciones ligadas a la versión vigente y su SHA-256; precondiciones del plan D-17, que confirmar repite)
--     public.envio_sire_confirmar(uuid, bytea, char(6)) -> uuid                  contapp_backend   envio.confirmado (+ finalizado
--                                                                                                  {cancelado, reenvio}, D-4)
--     public.envio_sire_transicionar(uuid, text, text, text, timestamptz, jsonb) contapp_worker    máquina de estados D-3
--     auth.estudio_escritura_sire_fijar(bytea, uuid, boolean) -> boolean        contapp_backend   plataforma.escritura_cambiada
--       (dueño contapp_auth, como auth.estudios_listar de 0094: sesión viva de super-admin con factor <> 'pendiente').
--     Triggers R-7 (dueño contapp_migrator, sin EXECUTE para nadie): public.envio_sire_reabrir() y public.envio_sire_archivo_nuevo().
--       Fijan app.tenant_id al estudio de la fila solo para la consulta (la RLS forzada se aplica igual) y lo restauran.
--     interno.envio_sire_error_solo_insercion() (SECURITY INVOKER, como los de solo inserción de 037: current_user es quien escribe;
--       dueño contapp_migrator; en `interno`, sin USAGE para la app; dispara sin EXECUTE de quien escribe).
--   Permiso `sire.enviar` (P-5, D-6): rol_permiso_catalogo, acceso.permisos_asignables (24: Dueño 25 con plan.gestionar, Administrador
--       24) y acceso.combinacion_valida (exige clientes.ver: 24 reglas U3).
--   auditoria_accion_valida suma las 9 acciones de 032 (D-1).
--   interno.cliente_purgar (037) borra envio_sire_error, envio_confirmacion y envio_sire antes de archivo_generado (D-5).
--   El reporte de errores (P-8) va a `{tenant}/envios/{envioId}/reporte.zip` del almacenamiento: sin columna nueva.

CREATE TABLE "envio_confirmacion" (
	"id" uuid PRIMARY KEY DEFAULT uuid_v7() NOT NULL,
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"cliente_id" uuid NOT NULL,
	"periodo" char(6) NOT NULL,
	"libro" text NOT NULL,
	"operacion" text NOT NULL,
	"archivo_id" uuid,
	"sha256_zip" "bytea",
	"usuario_id" uuid NOT NULL,
	"creada_en" timestamp with time zone DEFAULT now() NOT NULL,
	"expira_en" timestamp with time zone NOT NULL,
	"usada_en" timestamp with time zone,
	"envio_id" uuid,
	CONSTRAINT "envio_confirmacion_libro_valido" CHECK ("envio_confirmacion"."libro" IN ('compras', 'ventas')),
	CONSTRAINT "envio_confirmacion_periodo_formato" CHECK ("envio_confirmacion"."periodo" ~ '^[0-9]{4}(0[1-9]|1[0-2])$'),
	CONSTRAINT "envio_confirmacion_operacion_valida" CHECK ("envio_confirmacion"."operacion" IN ('reemplazar', 'aceptar', 'preliminar')),
	CONSTRAINT "envio_confirmacion_sha256_zip_largo" CHECK ("envio_confirmacion"."sha256_zip" IS NULL OR octet_length("envio_confirmacion"."sha256_zip") = 32),
	CONSTRAINT "envio_confirmacion_reemplazar_completa" CHECK ("envio_confirmacion"."operacion" <> 'reemplazar' OR ("envio_confirmacion"."archivo_id" IS NOT NULL AND "envio_confirmacion"."sha256_zip" IS NOT NULL)),
	CONSTRAINT "envio_confirmacion_plazo" CHECK ("envio_confirmacion"."expira_en" > "envio_confirmacion"."creada_en"),
	CONSTRAINT "envio_confirmacion_uso_coherente" CHECK (("envio_confirmacion"."usada_en" IS NULL) = ("envio_confirmacion"."envio_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "envio_sire" (
	"id" uuid PRIMARY KEY DEFAULT uuid_v7() NOT NULL,
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"cliente_id" uuid NOT NULL,
	"periodo" char(6) NOT NULL,
	"libro" text NOT NULL,
	"operacion" text NOT NULL,
	"archivo_id" uuid,
	"sha256_zip" "bytea",
	"nom_archivo" text,
	"estado" text DEFAULT 'pendiente' NOT NULL,
	"num_ticket" text,
	"cod_estado_sunat" text,
	"proxima_consulta" timestamp with time zone,
	"sin_coincidencia_en" timestamp with time zone,
	"creado_por" uuid NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "envio_sire_tenant_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "envio_sire_libro_valido" CHECK ("envio_sire"."libro" IN ('compras', 'ventas')),
	CONSTRAINT "envio_sire_periodo_formato" CHECK ("envio_sire"."periodo" ~ '^[0-9]{4}(0[1-9]|1[0-2])$'),
	CONSTRAINT "envio_sire_operacion_valida" CHECK ("envio_sire"."operacion" IN ('reemplazar', 'aceptar', 'preliminar')),
	CONSTRAINT "envio_sire_estado_valido" CHECK ("envio_sire"."estado" IN ('pendiente', 'subiendo', 'en_proceso', 'incierto', 'sin_respuesta', 'estado_desconocido', 'con_errores', 'sin_errores', 'rechazado', 'cancelado', 'requiere_no_domiciliados')),
	CONSTRAINT "envio_sire_sha256_zip_largo" CHECK ("envio_sire"."sha256_zip" IS NULL OR octet_length("envio_sire"."sha256_zip") = 32),
	CONSTRAINT "envio_sire_operacion_reemplazar_completa" CHECK ("envio_sire"."operacion" <> 'reemplazar' OR ("envio_sire"."archivo_id" IS NOT NULL AND "envio_sire"."sha256_zip" IS NOT NULL AND "envio_sire"."nom_archivo" IS NOT NULL)),
	CONSTRAINT "envio_sire_nom_archivo_formato" CHECK ("envio_sire"."nom_archivo" IS NULL OR ("envio_sire"."nom_archivo" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,95}\.zip$' AND position('..' in "envio_sire"."nom_archivo") = 0)),
	CONSTRAINT "envio_sire_num_ticket_formato" CHECK ("envio_sire"."num_ticket" IS NULL OR "envio_sire"."num_ticket" ~ '^[0-9A-Za-z-]{1,64}$'),
	CONSTRAINT "envio_sire_cod_estado_formato" CHECK ("envio_sire"."cod_estado_sunat" IS NULL OR "envio_sire"."cod_estado_sunat" ~ '^[0-9A-Za-z]{1,8}$')
);
--> statement-breakpoint
CREATE TABLE "envio_sire_error" (
	"id" uuid PRIMARY KEY DEFAULT uuid_v7() NOT NULL,
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"envio_id" uuid NOT NULL,
	"cod" text NOT NULL,
	"mensaje" text NOT NULL,
	"linea" integer,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "envio_sire_error_cod_largo" CHECK (char_length("envio_sire_error"."cod") BETWEEN 1 AND 32),
	CONSTRAINT "envio_sire_error_mensaje_largo" CHECK (char_length("envio_sire_error"."mensaje") BETWEEN 1 AND 500),
	CONSTRAINT "envio_sire_error_linea_valida" CHECK ("envio_sire_error"."linea" IS NULL OR "envio_sire_error"."linea" >= 0)
);
--> statement-breakpoint
ALTER TABLE "rol_permiso" DROP CONSTRAINT "rol_permiso_catalogo";--> statement-breakpoint
ALTER TABLE "venta_periodo" DROP CONSTRAINT "venta_periodo_estado_valido";--> statement-breakpoint
ALTER TABLE "compra_periodo" DROP CONSTRAINT "compra_periodo_estado_valido";--> statement-breakpoint
ALTER TABLE "auditoria" DROP CONSTRAINT "auditoria_accion_valida";--> statement-breakpoint
ALTER TABLE "tenant" ADD COLUMN "escritura_sire" boolean NOT NULL DEFAULT false;--> statement-breakpoint
ALTER TABLE "envio_confirmacion" ADD CONSTRAINT "envio_confirmacion_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "envio_confirmacion" ADD CONSTRAINT "envio_confirmacion_cliente_fk" FOREIGN KEY ("tenant_id","cliente_id") REFERENCES "public"."cliente"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "envio_confirmacion" ADD CONSTRAINT "envio_confirmacion_usuario_fk" FOREIGN KEY ("tenant_id","usuario_id") REFERENCES "public"."membresia"("tenant_id","usuario_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "envio_confirmacion" ADD CONSTRAINT "envio_confirmacion_archivo_fk" FOREIGN KEY ("archivo_id") REFERENCES "public"."archivo_generado"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "envio_confirmacion" ADD CONSTRAINT "envio_confirmacion_envio_fk" FOREIGN KEY ("tenant_id","envio_id") REFERENCES "public"."envio_sire"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "envio_sire" ADD CONSTRAINT "envio_sire_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "envio_sire" ADD CONSTRAINT "envio_sire_cliente_fk" FOREIGN KEY ("tenant_id","cliente_id") REFERENCES "public"."cliente"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "envio_sire" ADD CONSTRAINT "envio_sire_creado_por_fk" FOREIGN KEY ("tenant_id","creado_por") REFERENCES "public"."membresia"("tenant_id","usuario_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "envio_sire" ADD CONSTRAINT "envio_sire_archivo_fk" FOREIGN KEY ("archivo_id") REFERENCES "public"."archivo_generado"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "envio_sire_error" ADD CONSTRAINT "envio_sire_error_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "envio_sire_error" ADD CONSTRAINT "envio_sire_error_envio_fk" FOREIGN KEY ("tenant_id","envio_id") REFERENCES "public"."envio_sire"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "envio_confirmacion_cliente_idx" ON "envio_confirmacion" USING btree ("tenant_id","cliente_id","periodo","libro");--> statement-breakpoint
CREATE UNIQUE INDEX "envio_sire_en_curso_unique" ON "envio_sire" USING btree ("tenant_id","cliente_id","periodo","libro") WHERE "envio_sire"."estado" IN ('pendiente', 'subiendo', 'en_proceso', 'incierto', 'sin_respuesta', 'estado_desconocido');--> statement-breakpoint
CREATE INDEX "envio_sire_cliente_idx" ON "envio_sire" USING btree ("tenant_id","cliente_id","periodo","libro","creado_en");--> statement-breakpoint
CREATE INDEX "envio_sire_error_envio_idx" ON "envio_sire_error" USING btree ("tenant_id","envio_id");--> statement-breakpoint
ALTER TABLE "rol_permiso" ADD CONSTRAINT "rol_permiso_catalogo" CHECK ("rol_permiso"."permiso" IN ('estudio.configurar', 'usuarios.ver', 'usuarios.gestionar', 'roles.gestionar', 'clientes.ver', 'clientes.crear', 'clientes.editar', 'clientes.archivar', 'clientes.asignar', 'credenciales.editar', 'sire.descargar', 'sire.clasificar', 'sire.aprobar_generar', 'sire.enviar', 'ajustes.crear', 'ajustes.generar', 'buzon.ver', 'buzon.marcar_leido', 'buzon.atender', 'reglas.ver', 'reglas.gestionar', 'prorrata.ver', 'prorrata.gestionar', 'auditoria.ver'));--> statement-breakpoint
ALTER TABLE "venta_periodo" ADD CONSTRAINT "venta_periodo_estado_valido" CHECK ("venta_periodo"."estado" IN ('abierto', 'revisado', 'generado', 'enviado'));--> statement-breakpoint
ALTER TABLE "compra_periodo" ADD CONSTRAINT "compra_periodo_estado_valido" CHECK ("compra_periodo"."estado" IN ('abierto', 'revisado', 'generado', 'enviado'));--> statement-breakpoint
ALTER TABLE "auditoria" ADD CONSTRAINT "auditoria_accion_valida" CHECK ("auditoria"."accion" IN ('sesion.ingreso', 'invitacion.creada', 'invitacion.revocada', 'invitacion.modificada', 'miembro.alta', 'miembro.rol_cambiado', 'miembro.desactivado', 'miembro.reactivado', 'miembro.eliminado', 'asignacion.agregada', 'asignacion.quitada', 'asignacion.tipo_cambiado', 'cliente.creado', 'cliente.editado', 'cliente.archivado', 'cliente.reactivado', 'cliente.eliminado', 'credencial.guardada', 'credencial.verificada', 'credencial.invalidada', 'credencial.descifrada', 'propuesta.cargada', 'compra.operacion', 'venta.agregada', 'venta.excluida', 'venta.restaurada', 'venta.salto_justificado', 'xml.subido', 'periodo.estado_cambiado', 'archivo.generado', 'sunat.envio', 'regla.creada', 'regla.editada', 'regla.activada', 'regla.desactivada', 'regla.eliminada', 'estudio.regla_motor', 'estudio.aporte_catalogo', 'compra.historial', 'buzon.captura_solicitada', 'buzon.apertura_solicitada', 'buzon.contenido_visto', 'buzon.adjunto_descargado', 'buzon.contenido_obtenido', 'buzon.atendido', 'buzon.atencion_deshecha', 'regla.historial_importado', 'regla.candidata_descartada', 'prorrata.declaraciones_obtenidas', 'prorrata.mes_manual_guardado', 'prorrata.mes_manual_eliminado', 'prorrata.usada_guardada', 'gnd.palabra_agregada', 'gnd.palabra_desactivada', 'gnd.palabra_reactivada', 'gnd.palabra_aprendida', 'gnd.global_desactivada', 'gnd.global_reactivada', 'gnd.umbral_cambiado', 'gnd.categorias_cliente', 'correo.preferencia_cambiada', 'rol.creado', 'rol.editado', 'rol.eliminado', 'ventas.cruce_solicitado', 'ventas.cruce_ejecutado', 'plataforma.suscripcion_asignada', 'plataforma.plan_editado', 'cliente.eliminacion_solicitada', 'cliente.eliminacion_cancelada', 'compras.propuesta_importada', 'venta.datos_sunat_editados', 'envio.preparado', 'envio.confirmado', 'envio.ticket_recibido', 'envio.finalizado', 'envio.incierto', 'envio.verificado', 'envio.propuesta_aceptada', 'envio.preliminar_registrado', 'plataforma.escritura_cambiada'));--> statement-breakpoint

-- =================================================================================================================================
-- A mano (repetible)
-- =================================================================================================================================

-- ---- RLS, dueño y grants de las tres tablas -------------------------------------------------------------------------------------
ALTER TABLE public.envio_sire OWNER TO contapp_migrator;--> statement-breakpoint
ALTER TABLE public.envio_sire ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.envio_sire FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON public.envio_sire;--> statement-breakpoint
CREATE POLICY tenant_isolation ON public.envio_sire FOR ALL
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE public.envio_sire_error OWNER TO contapp_migrator;--> statement-breakpoint
ALTER TABLE public.envio_sire_error ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.envio_sire_error FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON public.envio_sire_error;--> statement-breakpoint
CREATE POLICY tenant_isolation ON public.envio_sire_error FOR ALL
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
ALTER TABLE public.envio_confirmacion OWNER TO contapp_migrator;--> statement-breakpoint
ALTER TABLE public.envio_confirmacion ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.envio_confirmacion FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON public.envio_confirmacion;--> statement-breakpoint
CREATE POLICY tenant_isolation ON public.envio_confirmacion FOR ALL
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
REVOKE ALL ON public.envio_sire, public.envio_sire_error, public.envio_confirmacion
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador,
       contapp_purgador;--> statement-breakpoint
GRANT SELECT ON public.envio_sire, public.envio_sire_error, public.envio_confirmacion TO contapp_backend;--> statement-breakpoint
GRANT SELECT ON public.envio_sire, public.envio_sire_error TO contapp_worker;--> statement-breakpoint
-- D-5: la purga del cliente (037) borra las tres.
GRANT SELECT, DELETE ON public.envio_sire, public.envio_sire_error, public.envio_confirmacion TO contapp_purgador;--> statement-breakpoint

-- ---- tenant.escritura_sire: solo el super-admin, por auth.estudio_escritura_sire_fijar ------------------------------------------
-- contapp_platform tenía UPDATE de tabla (que alcanza a toda columna nueva): pasa a UPDATE por columna en las cinco de antes.
REVOKE UPDATE ON public.tenant FROM contapp_platform;--> statement-breakpoint
GRANT UPDATE (id, nombre, created_at, updated_at, ruc_estudio) ON public.tenant TO contapp_platform;--> statement-breakpoint
REVOKE UPDATE ON public.tenant FROM contapp_backend, contapp_worker, contapp_app;--> statement-breakpoint
GRANT UPDATE (escritura_sire) ON public.tenant TO contapp_auth;--> statement-breakpoint
DROP POLICY IF EXISTS auth_escritura_sire ON public.tenant;--> statement-breakpoint
CREATE POLICY auth_escritura_sire ON public.tenant FOR UPDATE TO contapp_auth
  USING (id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint

-- ---- envio_sire_error: hasta 200 por envío y de solo inserción (D-5) ------------------------------------------------------------
-- SECURITY INVOKER (current_user es quien escribe). Al insertar: a lo sumo 200 por envío (23514), para todos. UPDATE, DELETE y
-- TRUNCATE: 42501 salvo al superusuario (mantenimiento) y el DELETE por fila de contapp_purgador de las filas del estudio de
-- app.tenant_id cuyo envío es del cliente de app.cliente_purga (comparación de texto: un valor mal formado no coincide).
CREATE OR REPLACE FUNCTION interno.envio_sire_error_solo_insercion() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_LEVEL = 'ROW' AND TG_OP = 'INSERT' THEN
    IF (SELECT count(*) FROM public.envio_sire_error e WHERE e.tenant_id = NEW.tenant_id AND e.envio_id = NEW.envio_id) >= 200 THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'envio_sire_error: maximo 200 por envio';
    END IF;
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = current_user AND r.rolsuper) THEN
    IF TG_LEVEL = 'STATEMENT' THEN
      RETURN NULL;
    END IF;
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;
  IF TG_LEVEL = 'ROW' AND TG_OP = 'DELETE' AND current_user = 'contapp_purgador'
     AND OLD.tenant_id::text = lower(nullif(current_setting('app.tenant_id', true), '')) THEN
    IF EXISTS (
      SELECT 1 FROM public.envio_sire s
       WHERE s.tenant_id = OLD.tenant_id AND s.id = OLD.envio_id
         AND s.cliente_id::text = lower(nullif(current_setting('app.cliente_purga', true), ''))
    ) THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'envio_sire_error: las filas no se modifican ni se borran';
END
$$;--> statement-breakpoint
ALTER FUNCTION interno.envio_sire_error_solo_insercion() OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION interno.envio_sire_error_solo_insercion() FROM PUBLIC;--> statement-breakpoint
DROP TRIGGER IF EXISTS envio_sire_error_solo_insercion ON public.envio_sire_error;--> statement-breakpoint
CREATE TRIGGER envio_sire_error_solo_insercion BEFORE INSERT OR UPDATE OR DELETE ON public.envio_sire_error
  FOR EACH ROW EXECUTE FUNCTION interno.envio_sire_error_solo_insercion();--> statement-breakpoint
DROP TRIGGER IF EXISTS envio_sire_error_sin_truncate ON public.envio_sire_error;--> statement-breakpoint
CREATE TRIGGER envio_sire_error_sin_truncate BEFORE TRUNCATE ON public.envio_sire_error
  FOR EACH STATEMENT EXECUTE FUNCTION interno.envio_sire_error_solo_insercion();--> statement-breakpoint

-- ---- R-7 en BD (D-2) ------------------------------------------------------------------------------------------------------------
-- Reabrir (generado|enviado -> abierto|revisado) con un envío no final del (cliente, periodo, libro): CA409. La fila del periodo ya
-- está bloqueada por el UPDATE (orden: periodo, luego envío). Un `incierto` verificado sin coincidencia también bloquea: solo
-- `envio_sire_confirmar` del reenvío lo suelta (D-4).
CREATE OR REPLACE FUNCTION public.envio_sire_reabrir() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_previo text := current_setting('app.tenant_id', true);
  v_en_curso boolean;
BEGIN
  PERFORM pg_catalog.set_config('app.tenant_id', NEW.tenant_id::text, true);
  SELECT EXISTS (
    SELECT 1 FROM public.envio_sire s
     WHERE s.tenant_id = NEW.tenant_id AND s.cliente_id = NEW.cliente_id AND s.periodo = NEW.periodo
       AND s.libro = CASE TG_TABLE_NAME WHEN 'compra_periodo' THEN 'compras' ELSE 'ventas' END
       AND s.estado IN ('pendiente', 'subiendo', 'en_proceso', 'incierto', 'sin_respuesta', 'estado_desconocido')
  ) INTO v_en_curso;
  PERFORM pg_catalog.set_config('app.tenant_id', coalesce(v_previo, ''), true);
  IF v_en_curso THEN
    RAISE EXCEPTION USING ERRCODE = 'CA409', MESSAGE = 'envio_sire: envio_en_curso';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
ALTER FUNCTION public.envio_sire_reabrir() OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.envio_sire_reabrir()
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador,
       contapp_purgador;--> statement-breakpoint
DROP TRIGGER IF EXISTS envio_sire_reabrir ON public.compra_periodo;--> statement-breakpoint
CREATE TRIGGER envio_sire_reabrir BEFORE UPDATE OF estado ON public.compra_periodo
  FOR EACH ROW WHEN (OLD.estado IN ('generado', 'enviado') AND NEW.estado IN ('abierto', 'revisado'))
  EXECUTE FUNCTION public.envio_sire_reabrir();--> statement-breakpoint
DROP TRIGGER IF EXISTS envio_sire_reabrir ON public.venta_periodo;--> statement-breakpoint
CREATE TRIGGER envio_sire_reabrir BEFORE UPDATE OF estado ON public.venta_periodo
  FOR EACH ROW WHEN (OLD.estado IN ('generado', 'enviado') AND NEW.estado IN ('abierto', 'revisado'))
  EXECUTE FUNCTION public.envio_sire_reabrir();--> statement-breakpoint

-- Otra versión (INSERT en archivo_generado) con un envío no final: CA409. Corre después de archivo_generado_insertar (orden por
-- nombre), que ya tomó el periodo FOR SHARE; lo vuelve a tomar aquí para no depender del orden de los triggers.
CREATE OR REPLACE FUNCTION public.envio_sire_archivo_nuevo() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_previo text := current_setting('app.tenant_id', true);
  v_en_curso boolean;
BEGIN
  PERFORM pg_catalog.set_config('app.tenant_id', NEW.tenant_id::text, true);
  IF NEW.libro = 'compras' THEN
    PERFORM 1 FROM public.compra_periodo p
     WHERE p.tenant_id = NEW.tenant_id AND p.cliente_id = NEW.cliente_id AND p.periodo = NEW.periodo FOR SHARE;
  ELSE
    PERFORM 1 FROM public.venta_periodo p
     WHERE p.tenant_id = NEW.tenant_id AND p.cliente_id = NEW.cliente_id AND p.periodo = NEW.periodo FOR SHARE;
  END IF;
  SELECT EXISTS (
    SELECT 1 FROM public.envio_sire s
     WHERE s.tenant_id = NEW.tenant_id AND s.cliente_id = NEW.cliente_id AND s.periodo = NEW.periodo AND s.libro = NEW.libro
       AND s.estado IN ('pendiente', 'subiendo', 'en_proceso', 'incierto', 'sin_respuesta', 'estado_desconocido')
  ) INTO v_en_curso;
  PERFORM pg_catalog.set_config('app.tenant_id', coalesce(v_previo, ''), true);
  IF v_en_curso THEN
    RAISE EXCEPTION USING ERRCODE = 'CA409', MESSAGE = 'envio_sire: envio_en_curso';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
ALTER FUNCTION public.envio_sire_archivo_nuevo() OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.envio_sire_archivo_nuevo()
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador,
       contapp_purgador;--> statement-breakpoint
DROP TRIGGER IF EXISTS archivo_generado_sin_envio_en_curso ON public.archivo_generado;--> statement-breakpoint
CREATE TRIGGER archivo_generado_sin_envio_en_curso BEFORE INSERT ON public.archivo_generado
  FOR EACH ROW EXECUTE FUNCTION public.envio_sire_archivo_nuevo();--> statement-breakpoint

-- ---- preparar (backend): la primera confirmación (R-5) --------------------------------------------------------------------------
-- Orden: 42501 (estudio, usuario, membresía activa) -> P0002 cliente / 55000 archivado -> 22023 entradas -> P0002 versión (de esa
-- serie) -> CA409 escritura_apagada | envio_en_curso | version_no_vigente | formato_no_oficial (solo reemplazar; D-15: provisional) |
-- periodo_no_generado | hay_cambios_pendientes | sin_ticket_sin_errores. Las tres operaciones van ligadas a la versión vigente y a su
-- SHA-256 (R-5). Precondiciones (plan D-17): reemplazar y aceptar -> periodo `generado`; aceptar además 0 cambios en el resumen de la
-- versión (modificadas, excluidas, agregadas); preliminar -> periodo `generado` o `enviado` y el último envío final de reemplazar o
-- aceptar del (cliente, periodo, libro) es `sin_errores` y posterior a la versión vigente.
CREATE OR REPLACE FUNCTION public.envio_sire_preparar(p_cliente uuid, p_periodo character, p_libro text, p_operacion text,
                                                      p_archivo uuid) RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_uuid CONSTANT text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_tenant_txt text := nullif(current_setting('app.tenant_id', true), '');
  v_usuario_txt text := nullif(current_setting('app.user_id', true), '');
  v_tenant uuid;
  v_usuario uuid;
  v_archivado timestamptz;
  v_periodo text;
  v_archivo_id uuid;
  v_version integer;
  v_provisional boolean;
  v_sha bytea;
  v_cambios integer;
  v_generado_en timestamptz;
  v_estado_periodo text;
  v_ultimo record;
  v_ahora timestamptz := now();
  v_id uuid;
BEGIN
  IF v_tenant_txt IS NULL OR v_usuario_txt IS NULL OR v_tenant_txt !~ v_uuid OR v_usuario_txt !~ v_uuid THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'envio_sire: sesion sin estudio o sin usuario';
  END IF;
  v_tenant := v_tenant_txt::uuid;
  v_usuario := v_usuario_txt::uuid;
  IF NOT EXISTS (
    SELECT 1 FROM public.membresia mb WHERE mb.tenant_id = v_tenant AND mb.usuario_id = v_usuario AND mb.desactivada_en IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'envio_sire: sin membresia activa';
  END IF;

  IF p_cliente IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'envio_sire: cliente no encontrado';
  END IF;
  SELECT k.archivado_at INTO v_archivado FROM public.cliente k WHERE k.tenant_id = v_tenant AND k.id = p_cliente FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'envio_sire: cliente no encontrado';
  END IF;
  IF v_archivado IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'envio_sire: cliente archivado';
  END IF;

  v_periodo := p_periodo::text;
  IF v_periodo IS NULL OR v_periodo !~ '^[0-9]{4}(0[1-9]|1[0-2])$' OR p_libro IS NULL OR p_libro NOT IN ('compras', 'ventas')
     OR p_operacion IS NULL OR p_operacion NOT IN ('reemplazar', 'aceptar', 'preliminar') OR p_archivo IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'envio_sire: entradas invalidas';
  END IF;
  SELECT a.id, a.version, a.provisional, a.sha256_zip, a.modificadas + a.excluidas + a.agregadas, a.generado_en
    INTO v_archivo_id, v_version, v_provisional, v_sha, v_cambios, v_generado_en
    FROM public.archivo_generado a
   WHERE a.tenant_id = v_tenant AND a.id = p_archivo AND a.cliente_id = p_cliente AND a.periodo = p_periodo AND a.libro = p_libro;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'envio_sire: version no encontrada';
  END IF;

  IF NOT coalesce((SELECT t.escritura_sire FROM public.tenant t WHERE t.id = v_tenant), false) THEN
    RAISE EXCEPTION USING ERRCODE = 'CA409', MESSAGE = 'envio_sire: escritura_apagada';
  END IF;
  -- R-2 (P-11): un no final ocupa el lugar, salvo un `incierto` ya verificado sin coincidencia (D-4: se prepara el reenvío).
  IF EXISTS (
    SELECT 1 FROM public.envio_sire s
     WHERE s.tenant_id = v_tenant AND s.cliente_id = p_cliente AND s.periodo = p_periodo AND s.libro = p_libro
       AND s.estado IN ('pendiente', 'subiendo', 'en_proceso', 'incierto', 'sin_respuesta', 'estado_desconocido')
       AND NOT (s.estado = 'incierto' AND s.sin_coincidencia_en IS NOT NULL)
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'CA409', MESSAGE = 'envio_sire: envio_en_curso';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.archivo_generado a
     WHERE a.tenant_id = v_tenant AND a.cliente_id = p_cliente AND a.periodo = p_periodo AND a.libro = p_libro
       AND a.version > v_version
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'CA409', MESSAGE = 'envio_sire: version_no_vigente';
  END IF;
  IF p_operacion = 'reemplazar' AND v_provisional THEN
    RAISE EXCEPTION USING ERRCODE = 'CA409', MESSAGE = 'envio_sire: formato_no_oficial';
  END IF;
  IF p_libro = 'compras' THEN
    SELECT p.estado INTO v_estado_periodo FROM public.compra_periodo p
     WHERE p.tenant_id = v_tenant AND p.cliente_id = p_cliente AND p.periodo = p_periodo;
  ELSE
    SELECT p.estado INTO v_estado_periodo FROM public.venta_periodo p
     WHERE p.tenant_id = v_tenant AND p.cliente_id = p_cliente AND p.periodo = p_periodo;
  END IF;
  IF v_estado_periodo IS DISTINCT FROM 'generado' AND NOT (p_operacion = 'preliminar' AND v_estado_periodo = 'enviado') THEN
    RAISE EXCEPTION USING ERRCODE = 'CA409', MESSAGE = 'envio_sire: periodo_no_generado';
  END IF;
  IF p_operacion = 'aceptar' AND v_cambios <> 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'CA409', MESSAGE = 'envio_sire: hay_cambios_pendientes';
  END IF;
  IF p_operacion = 'preliminar' THEN
    SELECT s.estado, s.creado_en INTO v_ultimo FROM public.envio_sire s
     WHERE s.tenant_id = v_tenant AND s.cliente_id = p_cliente AND s.periodo = p_periodo AND s.libro = p_libro
       AND s.operacion IN ('reemplazar', 'aceptar')
       AND s.estado IN ('con_errores', 'sin_errores', 'rechazado', 'cancelado', 'requiere_no_domiciliados')
     ORDER BY s.creado_en DESC, s.id DESC
     LIMIT 1;
    IF NOT FOUND OR v_ultimo.estado <> 'sin_errores' OR v_ultimo.creado_en <= v_generado_en THEN
      RAISE EXCEPTION USING ERRCODE = 'CA409', MESSAGE = 'envio_sire: sin_ticket_sin_errores';
    END IF;
  END IF;

  INSERT INTO public.envio_confirmacion (tenant_id, cliente_id, periodo, libro, operacion, archivo_id, sha256_zip, usuario_id,
                                         creada_en, expira_en)
  VALUES (v_tenant, p_cliente, p_periodo, p_libro, p_operacion,
          v_archivo_id, v_sha,
          v_usuario, v_ahora, v_ahora + interval '5 minutes')
  RETURNING id INTO v_id;
  PERFORM public.auditoria_registrar(v_tenant, 'envio.preparado', p_cliente, 'envio_confirmacion', v_id,
    jsonb_build_object('periodo', v_periodo, 'libro', p_libro, 'operacion', p_operacion,
                       'version', v_version));
  RETURN v_id;
END
$$;--> statement-breakpoint
ALTER FUNCTION public.envio_sire_preparar(uuid, character, text, text, uuid) OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.envio_sire_preparar(uuid, character, text, text, uuid)
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador,
       contapp_purgador;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.envio_sire_preparar(uuid, character, text, text, uuid) TO contapp_backend;--> statement-breakpoint

-- ---- confirmar (backend): consume la confirmación y crea el envío `pendiente` (R-5, R-2, D-4) -----------------------------------
-- Orden: 42501 -> P0002 confirmación (FOR UPDATE: el doble clic espera y ve `usada`) -> CA409 confirmacion_ajena | _usada | _vencida
-- -> CA422 sha256_distinto | periodo_escrito_distinto -> 55000 cliente archivado -> periodo FOR UPDATE (antes de mirar los envíos,
-- como los triggers R-7) -> CA409 escritura_apagada | version_no_vigente | periodo_no_generado | hay_cambios_pendientes |
-- sin_ticket_sin_errores (repite las precondiciones de preparar, D-17) | envio_en_curso. Un fallo no consume la confirmación. Reenvío (D-4): el único no final es un `incierto` con sin_coincidencia_en -> pasa a `cancelado` (FOR UPDATE) y se
-- crea el nuevo, en la misma transacción.
CREATE OR REPLACE FUNCTION public.envio_sire_confirmar(p_confirmacion uuid, p_sha256 bytea, p_periodo_escrito character)
  RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_uuid CONSTANT text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_tenant_txt text := nullif(current_setting('app.tenant_id', true), '');
  v_usuario_txt text := nullif(current_setting('app.user_id', true), '');
  v_tenant uuid;
  v_usuario uuid;
  c public.envio_confirmacion%ROWTYPE;
  v_archivado timestamptz;
  v_estado_periodo text;
  v_hay_periodo boolean;
  v_version integer;
  v_nombre_zip text;
  v_cambios integer;
  v_generado_en timestamptz;
  v_ultimo record;
  v_previo record;
  v_viejo uuid;
  v_id uuid;
BEGIN
  IF v_tenant_txt IS NULL OR v_usuario_txt IS NULL OR v_tenant_txt !~ v_uuid OR v_usuario_txt !~ v_uuid THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'envio_sire: sesion sin estudio o sin usuario';
  END IF;
  v_tenant := v_tenant_txt::uuid;
  v_usuario := v_usuario_txt::uuid;
  IF NOT EXISTS (
    SELECT 1 FROM public.membresia mb WHERE mb.tenant_id = v_tenant AND mb.usuario_id = v_usuario AND mb.desactivada_en IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'envio_sire: sin membresia activa';
  END IF;

  IF p_confirmacion IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'envio_sire: confirmacion no encontrada';
  END IF;
  SELECT * INTO c FROM public.envio_confirmacion x WHERE x.tenant_id = v_tenant AND x.id = p_confirmacion FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'envio_sire: confirmacion no encontrada';
  END IF;
  IF c.usuario_id IS DISTINCT FROM v_usuario THEN
    RAISE EXCEPTION USING ERRCODE = 'CA409', MESSAGE = 'envio_sire: confirmacion_ajena';
  END IF;
  IF c.usada_en IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'CA409', MESSAGE = 'envio_sire: confirmacion_usada';
  END IF;
  IF c.expira_en <= now() THEN
    RAISE EXCEPTION USING ERRCODE = 'CA409', MESSAGE = 'envio_sire: confirmacion_vencida';
  END IF;
  IF p_sha256 IS DISTINCT FROM c.sha256_zip THEN
    RAISE EXCEPTION USING ERRCODE = 'CA422', MESSAGE = 'envio_sire: sha256_distinto';
  END IF;
  IF p_periodo_escrito IS NULL OR p_periodo_escrito::text IS DISTINCT FROM c.periodo::text THEN
    RAISE EXCEPTION USING ERRCODE = 'CA422', MESSAGE = 'envio_sire: periodo_escrito_distinto';
  END IF;

  SELECT k.archivado_at INTO v_archivado FROM public.cliente k WHERE k.tenant_id = v_tenant AND k.id = c.cliente_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'envio_sire: cliente no encontrado';
  END IF;
  IF v_archivado IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'envio_sire: cliente archivado';
  END IF;

  -- D-2: el periodo primero (FOR UPDATE), luego los envíos: un reabrir o una versión nueva a la vez espera o ve el envío.
  IF c.libro = 'compras' THEN
    SELECT p.estado INTO v_estado_periodo FROM public.compra_periodo p
     WHERE p.tenant_id = v_tenant AND p.cliente_id = c.cliente_id AND p.periodo = c.periodo FOR UPDATE;
  ELSE
    SELECT p.estado INTO v_estado_periodo FROM public.venta_periodo p
     WHERE p.tenant_id = v_tenant AND p.cliente_id = c.cliente_id AND p.periodo = c.periodo FOR UPDATE;
  END IF;
  v_hay_periodo := FOUND;

  IF NOT coalesce((SELECT t.escritura_sire FROM public.tenant t WHERE t.id = v_tenant), false) THEN
    RAISE EXCEPTION USING ERRCODE = 'CA409', MESSAGE = 'envio_sire: escritura_apagada';
  END IF;
  SELECT a.version, a.nombre_zip, a.modificadas + a.excluidas + a.agregadas, a.generado_en
    INTO v_version, v_nombre_zip, v_cambios, v_generado_en
    FROM public.archivo_generado a
   WHERE a.tenant_id = v_tenant AND a.id = c.archivo_id;
  IF NOT FOUND OR EXISTS (
    SELECT 1 FROM public.archivo_generado a
     WHERE a.tenant_id = v_tenant AND a.cliente_id = c.cliente_id AND a.periodo = c.periodo AND a.libro = c.libro
       AND a.version > v_version
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'CA409', MESSAGE = 'envio_sire: version_no_vigente';
  END IF;
  IF NOT v_hay_periodo OR (v_estado_periodo IS DISTINCT FROM 'generado'
                           AND NOT (c.operacion = 'preliminar' AND v_estado_periodo = 'enviado')) THEN
    RAISE EXCEPTION USING ERRCODE = 'CA409', MESSAGE = 'envio_sire: periodo_no_generado';
  END IF;
  IF c.operacion = 'aceptar' AND v_cambios <> 0 THEN
    RAISE EXCEPTION USING ERRCODE = 'CA409', MESSAGE = 'envio_sire: hay_cambios_pendientes';
  END IF;
  IF c.operacion = 'preliminar' THEN
    SELECT s.estado, s.creado_en INTO v_ultimo FROM public.envio_sire s
     WHERE s.tenant_id = v_tenant AND s.cliente_id = c.cliente_id AND s.periodo = c.periodo AND s.libro = c.libro
       AND s.operacion IN ('reemplazar', 'aceptar')
       AND s.estado IN ('con_errores', 'sin_errores', 'rechazado', 'cancelado', 'requiere_no_domiciliados')
     ORDER BY s.creado_en DESC, s.id DESC
     LIMIT 1;
    IF NOT FOUND OR v_ultimo.estado <> 'sin_errores' OR v_ultimo.creado_en <= v_generado_en THEN
      RAISE EXCEPTION USING ERRCODE = 'CA409', MESSAGE = 'envio_sire: sin_ticket_sin_errores';
    END IF;
  END IF;
  IF c.operacion <> 'reemplazar' THEN
    v_nombre_zip := NULL;
  END IF;

  -- R-2: los no finales del (cliente, periodo, libro), bloqueados. Solo se admite uno: un `incierto` verificado sin coincidencia.
  FOR v_previo IN
    SELECT s.id, s.estado, s.sin_coincidencia_en FROM public.envio_sire s
     WHERE s.tenant_id = v_tenant AND s.cliente_id = c.cliente_id AND s.periodo = c.periodo AND s.libro = c.libro
       AND s.estado IN ('pendiente', 'subiendo', 'en_proceso', 'incierto', 'sin_respuesta', 'estado_desconocido')
     ORDER BY s.id
     FOR UPDATE
  LOOP
    IF v_previo.estado <> 'incierto' OR v_previo.sin_coincidencia_en IS NULL OR v_viejo IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'CA409', MESSAGE = 'envio_sire: envio_en_curso';
    END IF;
    v_viejo := v_previo.id;
  END LOOP;

  IF v_viejo IS NOT NULL THEN
    UPDATE public.envio_sire s SET estado = 'cancelado', proxima_consulta = NULL, actualizado_en = now()
     WHERE s.tenant_id = v_tenant AND s.id = v_viejo;
    PERFORM public.auditoria_registrar(v_tenant, 'envio.finalizado', c.cliente_id, 'envio_sire', v_viejo,
      jsonb_build_object('estado', 'cancelado', 'motivo', 'reenvio'));
  END IF;

  INSERT INTO public.envio_sire (tenant_id, cliente_id, periodo, libro, operacion, archivo_id, sha256_zip, nom_archivo, estado,
                                 creado_por)
  VALUES (v_tenant, c.cliente_id, c.periodo, c.libro, c.operacion, c.archivo_id, c.sha256_zip,
          v_nombre_zip, 'pendiente', v_usuario)
  RETURNING id INTO v_id;
  UPDATE public.envio_confirmacion x SET usada_en = now(), envio_id = v_id WHERE x.tenant_id = v_tenant AND x.id = c.id;
  PERFORM public.auditoria_registrar(v_tenant, 'envio.confirmado', c.cliente_id, 'envio_sire', v_id,
    jsonb_build_object('periodo', c.periodo::text, 'libro', c.libro, 'operacion', c.operacion,
                       'version', v_version, 'reenvio', v_viejo IS NOT NULL));
  RETURN v_id;
END
$$;--> statement-breakpoint
ALTER FUNCTION public.envio_sire_confirmar(uuid, bytea, character) OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.envio_sire_confirmar(uuid, bytea, character)
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador,
       contapp_purgador;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.envio_sire_confirmar(uuid, bytea, character) TO contapp_backend;--> statement-breakpoint

-- ---- transicionar (worker): la única vía de `estado` (D-3) ----------------------------------------------------------------------
-- Orden: 42501 sin estudio -> 22023 entradas (destino, ticket, código, errores; errores solo y siempre para con_errores|rechazado)
-- -> P0002 envío -> [sin_errores de un reemplazo: periodo FOR UPDATE] -> envío FOR UPDATE -> CA409 transicion_invalida -> 22023
-- ticket (en_proceso exige uno: el que ya tiene o el que llega; un ticket distinto del guardado no se acepta).
--   pendiente -> subiendo | cancelado
--   subiendo -> en_proceso | incierto | rechazado | requiere_no_domiciliados (solo `preliminar`)
--   en_proceso, estado_desconocido -> en_proceso | con_errores | sin_errores | estado_desconocido | sin_respuesta
--   sin_respuesta -> en_proceso | con_errores | sin_errores | estado_desconocido
--   incierto -> en_proceso (con ticket: coincidencia) | incierto (sin ticket: verificado sin coincidencia, fija sin_coincidencia_en)
-- `sin_errores` de un reemplazo deja el periodo del libro en `enviado` (si estaba `generado`) en la misma transacción.
CREATE OR REPLACE FUNCTION public.envio_sire_transicionar(p_envio uuid, p_hacia text, p_cod text, p_ticket text,
                                                          p_proxima timestamptz, p_errores jsonb) RETURNS text
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_uuid CONSTANT text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_finales CONSTANT text[] := ARRAY['con_errores', 'sin_errores', 'rechazado', 'cancelado', 'requiere_no_domiciliados'];
  v_tenant_txt text := nullif(current_setting('app.tenant_id', true), '');
  v_tenant uuid;
  v_e public.envio_sire%ROWTYPE;
  v_desde text;
  v_permitida boolean;
  v_ticket text;
  v_ahora timestamptz := clock_timestamp();
  v_final boolean;
BEGIN
  IF v_tenant_txt IS NULL OR v_tenant_txt !~ v_uuid THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'envio_sire: sesion sin estudio';
  END IF;
  v_tenant := v_tenant_txt::uuid;

  IF p_hacia IS NULL OR p_hacia NOT IN ('pendiente', 'subiendo', 'en_proceso', 'incierto', 'sin_respuesta', 'estado_desconocido',
                                        'con_errores', 'sin_errores', 'rechazado', 'cancelado', 'requiere_no_domiciliados')
     OR (p_ticket IS NOT NULL AND p_ticket !~ '^[0-9A-Za-z-]{1,64}$')
     OR (p_cod IS NOT NULL AND p_cod !~ '^[0-9A-Za-z]{1,8}$')
     OR ((p_errores IS NOT NULL) <> (p_hacia IN ('con_errores', 'rechazado'))) THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'envio_sire: entradas invalidas';
  END IF;
  IF p_errores IS NOT NULL AND (
       jsonb_typeof(p_errores) <> 'array' OR jsonb_array_length(p_errores) > 200
       OR EXISTS (
         SELECT 1 FROM jsonb_array_elements(p_errores) AS x(e)
          WHERE jsonb_typeof(x.e) <> 'object'
             OR jsonb_typeof(x.e -> 'cod') IS DISTINCT FROM 'string'
             OR char_length(x.e ->> 'cod') NOT BETWEEN 1 AND 32
             OR jsonb_typeof(x.e -> 'mensaje') IS DISTINCT FROM 'string'
             OR char_length(x.e ->> 'mensaje') NOT BETWEEN 1 AND 500
             OR (x.e ? 'linea' AND jsonb_typeof(x.e -> 'linea') <> 'null'
                 AND (jsonb_typeof(x.e -> 'linea') <> 'number' OR (x.e ->> 'linea') !~ '^[0-9]{1,9}$'))
       )) THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'envio_sire: errores invalidos';
  END IF;

  IF p_envio IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'envio_sire: envio no encontrado';
  END IF;
  SELECT * INTO v_e FROM public.envio_sire s WHERE s.tenant_id = v_tenant AND s.id = p_envio;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'envio_sire: envio no encontrado';
  END IF;
  -- D-2: el periodo antes que el envío (mismo orden que confirmar y los triggers R-7).
  IF p_hacia = 'sin_errores' AND v_e.operacion = 'reemplazar' THEN
    IF v_e.libro = 'compras' THEN
      PERFORM 1 FROM public.compra_periodo p
       WHERE p.tenant_id = v_tenant AND p.cliente_id = v_e.cliente_id AND p.periodo = v_e.periodo FOR UPDATE;
    ELSE
      PERFORM 1 FROM public.venta_periodo p
       WHERE p.tenant_id = v_tenant AND p.cliente_id = v_e.cliente_id AND p.periodo = v_e.periodo FOR UPDATE;
    END IF;
  END IF;
  SELECT * INTO v_e FROM public.envio_sire s WHERE s.tenant_id = v_tenant AND s.id = p_envio FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'envio_sire: envio no encontrado';
  END IF;
  v_desde := v_e.estado;

  v_permitida := CASE v_desde
    WHEN 'pendiente' THEN p_hacia IN ('subiendo', 'cancelado')
    WHEN 'subiendo' THEN p_hacia IN ('en_proceso', 'incierto', 'rechazado')
                         OR (p_hacia = 'requiere_no_domiciliados' AND v_e.operacion = 'preliminar')
    WHEN 'en_proceso' THEN p_hacia IN ('en_proceso', 'con_errores', 'sin_errores', 'estado_desconocido', 'sin_respuesta')
    WHEN 'estado_desconocido' THEN p_hacia IN ('en_proceso', 'con_errores', 'sin_errores', 'estado_desconocido', 'sin_respuesta')
    WHEN 'sin_respuesta' THEN p_hacia IN ('en_proceso', 'con_errores', 'sin_errores', 'estado_desconocido')
    WHEN 'incierto' THEN p_hacia IN ('en_proceso', 'incierto')
    ELSE false
  END;
  IF NOT v_permitida THEN
    RAISE EXCEPTION USING ERRCODE = 'CA409', MESSAGE = 'envio_sire: transicion_invalida';
  END IF;

  -- El ticket: quien ya lo tiene lo conserva; en_proceso exige uno; nadie lo cambia por otro.
  IF p_ticket IS NOT NULL AND v_e.num_ticket IS NOT NULL AND p_ticket IS DISTINCT FROM v_e.num_ticket THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'envio_sire: ticket distinto';
  END IF;
  v_ticket := coalesce(v_e.num_ticket, CASE WHEN p_hacia = 'en_proceso' THEN p_ticket END);
  IF (p_hacia = 'en_proceso' AND v_ticket IS NULL) OR (p_ticket IS NOT NULL AND p_hacia <> 'en_proceso' AND v_e.num_ticket IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'envio_sire: ticket invalido';
  END IF;

  v_final := p_hacia = ANY (v_finales);
  UPDATE public.envio_sire s SET
      estado = p_hacia,
      num_ticket = v_ticket,
      cod_estado_sunat = coalesce(p_cod, s.cod_estado_sunat),
      proxima_consulta = CASE WHEN v_final THEN NULL ELSE p_proxima END,
      sin_coincidencia_en = CASE WHEN v_desde = 'incierto' AND p_hacia = 'incierto' THEN now()
                                 WHEN p_hacia = 'en_proceso' THEN NULL
                                 ELSE s.sin_coincidencia_en END,
      actualizado_en = now()
   WHERE s.tenant_id = v_tenant AND s.id = p_envio;

  IF p_errores IS NOT NULL THEN
    INSERT INTO public.envio_sire_error (tenant_id, envio_id, cod, mensaje, linea, creado_en)
    SELECT v_tenant, p_envio, x.e ->> 'cod', x.e ->> 'mensaje',
           CASE WHEN jsonb_typeof(x.e -> 'linea') = 'number' THEN (x.e ->> 'linea')::integer END,
           v_ahora + (x.n - 1) * interval '1 microsecond'
      FROM jsonb_array_elements(p_errores) WITH ORDINALITY AS x(e, n)
     ORDER BY x.n;
  END IF;

  IF p_hacia = 'sin_errores' AND v_e.operacion = 'reemplazar' THEN
    IF v_e.libro = 'compras' THEN
      UPDATE public.compra_periodo p SET estado = 'enviado', marcado_por = v_e.creado_por, marcado_en = now()
       WHERE p.tenant_id = v_tenant AND p.cliente_id = v_e.cliente_id AND p.periodo = v_e.periodo AND p.estado = 'generado';
    ELSE
      UPDATE public.venta_periodo p SET estado = 'enviado', marcado_por = v_e.creado_por, marcado_en = now()
       WHERE p.tenant_id = v_tenant AND p.cliente_id = v_e.cliente_id AND p.periodo = v_e.periodo AND p.estado = 'generado';
    END IF;
  END IF;

  -- D-1: auditoría (sin RUC, SHA-256, ticket ni texto de SUNAT).
  IF p_hacia = 'en_proceso' AND v_e.num_ticket IS NULL THEN
    PERFORM public.auditoria_registrar(v_tenant,
      CASE v_e.operacion WHEN 'reemplazar' THEN 'envio.ticket_recibido' WHEN 'aceptar' THEN 'envio.propuesta_aceptada'
                         ELSE 'envio.preliminar_registrado' END,
      v_e.cliente_id, 'envio_sire', p_envio, jsonb_build_object('operacion', v_e.operacion));
  END IF;
  IF v_desde = 'subiendo' AND p_hacia = 'incierto' THEN
    PERFORM public.auditoria_registrar(v_tenant, 'envio.incierto', v_e.cliente_id, 'envio_sire', p_envio,
      jsonb_build_object('operacion', v_e.operacion));
  END IF;
  IF v_desde IN ('incierto', 'sin_respuesta', 'estado_desconocido') AND (p_hacia <> v_desde OR v_desde = 'incierto') THEN
    PERFORM public.auditoria_registrar(v_tenant, 'envio.verificado', v_e.cliente_id, 'envio_sire', p_envio,
      jsonb_build_object('de', v_desde, 'a', p_hacia));
  END IF;
  IF v_final THEN
    PERFORM public.auditoria_registrar(v_tenant, 'envio.finalizado', v_e.cliente_id, 'envio_sire', p_envio,
      jsonb_build_object('estado', p_hacia, 'errores', coalesce(jsonb_array_length(p_errores), 0)));
  END IF;
  RETURN p_hacia;
END
$$;--> statement-breakpoint
ALTER FUNCTION public.envio_sire_transicionar(uuid, text, text, text, timestamptz, jsonb) OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.envio_sire_transicionar(uuid, text, text, text, timestamptz, jsonb)
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador,
       contapp_purgador;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.envio_sire_transicionar(uuid, text, text, text, timestamptz, jsonb) TO contapp_worker;--> statement-breakpoint

-- ---- Interruptor de escritura del super-admin (P-6) -----------------------------------------------------------------------------
-- Sesión como auth.estudios_listar (0094): viva, de un alta en admin_plataforma y con factor <> 'pendiente' (si no, 42501). Nulos
-- 22023; estudio inexistente P0002. Audita plataforma.escritura_cambiada en ese estudio con el usuario de plataforma como actor
-- (fija app.tenant_id y app.user_id LOCAL alrededor del cambio, como 0093, y los restaura).
CREATE OR REPLACE FUNCTION auth.estudio_escritura_sire_fijar(p_token_hash bytea, p_tenant uuid, p_habilitada boolean)
  RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_usuario uuid;
  v_tenant_previo text;
  v_usuario_previo text;
  v_n integer;
BEGIN
  SELECT x.usuario_id INTO v_usuario FROM auth.sesion x JOIN public.admin_plataforma a ON a.usuario_id = x.usuario_id
   WHERE x.token_hash = p_token_hash AND x.revocada_en IS NULL
     AND x.expira_absoluta > now() AND x.ultimo_uso > now() - interval '2 hours'
     AND x.factor <> 'pendiente'
   LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'permiso_denegado';
  END IF;
  IF p_tenant IS NULL OR p_habilitada IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'parametro_invalido';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.tenant t WHERE t.id = p_tenant) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'no_encontrado';
  END IF;
  v_tenant_previo := current_setting('app.tenant_id', true);
  v_usuario_previo := current_setting('app.user_id', true);
  PERFORM set_config('app.tenant_id', p_tenant::text, true);
  PERFORM set_config('app.user_id', v_usuario::text, true);
  UPDATE public.tenant t SET escritura_sire = p_habilitada WHERE t.id = p_tenant;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> 1 THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'no_encontrado';
  END IF;
  PERFORM public.auditoria_registrar(p_tenant, 'plataforma.escritura_cambiada', NULL, 'tenant', p_tenant,
    jsonb_build_object('habilitada', p_habilitada), v_usuario);
  PERFORM set_config('app.tenant_id', coalesce(v_tenant_previo, ''), true);
  PERFORM set_config('app.user_id', coalesce(v_usuario_previo, ''), true);
  RETURN p_habilitada;
END
$$;--> statement-breakpoint
ALTER FUNCTION auth.estudio_escritura_sire_fijar(bytea, uuid, boolean) OWNER TO contapp_auth;--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.estudio_escritura_sire_fijar(bytea, uuid, boolean)
  FROM PUBLIC, contapp_worker, contapp_platform, contapp_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.estudio_escritura_sire_fijar(bytea, uuid, boolean) TO contapp_backend;--> statement-breakpoint

-- ---- Permiso sire.enviar (P-5, D-6) ---------------------------------------------------------------------------------------------
-- Catálogo de roles propios (24, en el orden del catálogo de shared) y la regla U3 sire.enviar -> clientes.ver. Dueño (asignables +
-- plan.gestionar) y Administrador (asignables) lo reciben por acceso.permisos_sistema; Contador, Asistente y Lectura no.
CREATE OR REPLACE FUNCTION acceso.permisos_asignables() RETURNS text[]
  LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT ARRAY['estudio.configurar', 'usuarios.ver', 'usuarios.gestionar', 'roles.gestionar', 'clientes.ver', 'clientes.crear',
               'clientes.editar', 'clientes.archivar', 'clientes.asignar', 'credenciales.editar', 'sire.descargar', 'sire.clasificar',
               'sire.aprobar_generar', 'sire.enviar', 'ajustes.crear', 'ajustes.generar', 'buzon.ver', 'buzon.marcar_leido',
               'buzon.atender', 'reglas.ver', 'reglas.gestionar', 'prorrata.ver', 'prorrata.gestionar', 'auditoria.ver']::text[]
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION acceso.combinacion_valida(p_permisos text[]) RETURNS boolean
  LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT NOT EXISTS (
    SELECT 1
      FROM (VALUES ('usuarios.gestionar', 'usuarios.ver'), ('roles.gestionar', 'usuarios.ver'), ('buzon.marcar_leido', 'buzon.ver'),
                   ('buzon.atender', 'buzon.ver'), ('reglas.gestionar', 'reglas.ver'), ('prorrata.gestionar', 'prorrata.ver'),
                   ('clientes.crear', 'clientes.ver'), ('clientes.editar', 'clientes.ver'), ('clientes.archivar', 'clientes.ver'),
                   ('clientes.asignar', 'clientes.ver'), ('credenciales.editar', 'clientes.ver'), ('sire.descargar', 'clientes.ver'),
                   ('sire.clasificar', 'clientes.ver'), ('sire.aprobar_generar', 'clientes.ver'), ('sire.enviar', 'clientes.ver'),
                   ('ajustes.crear', 'clientes.ver'), ('ajustes.generar', 'clientes.ver'), ('buzon.ver', 'clientes.ver'),
                   ('buzon.marcar_leido', 'clientes.ver'), ('buzon.atender', 'clientes.ver'), ('reglas.ver', 'clientes.ver'),
                   ('reglas.gestionar', 'clientes.ver'), ('prorrata.ver', 'clientes.ver'), ('prorrata.gestionar', 'clientes.ver'))
           AS r (permiso, requiere)
     WHERE r.permiso = ANY (coalesce(p_permisos, '{}'::text[])) AND NOT (r.requiere = ANY (coalesce(p_permisos, '{}'::text[])))
  )
$$;--> statement-breakpoint
ALTER FUNCTION acceso.permisos_asignables() OWNER TO contapp_migrator;--> statement-breakpoint
ALTER FUNCTION acceso.combinacion_valida(text[]) OWNER TO contapp_migrator;--> statement-breakpoint

-- ---- Purga del cliente (037, D-5): interno.cliente_purgar borra los envíos (misma firma, dueño contapp_purgador, search_path fijo,
-- EXECUTE solo contapp_migrator; el resto igual que 0096) ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION interno.cliente_purgar(p_cliente uuid) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_uuid CONSTANT text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_tenant_txt text := nullif(current_setting('app.tenant_id', true), '');
  v_prev_cliente text := coalesce(current_setting('app.cliente_purga', true), '');
  v_prev_modo text := coalesce(current_setting('app.purga_modo', true), '');
  v_tenant uuid;
  v_conteos jsonb := '{}'::jsonb;
  v_n bigint;
  v_compras uuid[];
  v_reglas uuid[];
  v_propuestas uuid[];
  v_cruces uuid[];
  v_envios uuid[];
  v_ruc bpchar;
BEGIN
  IF v_tenant_txt IS NULL OR v_tenant_txt !~ v_uuid THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'cliente_purgar: sesion sin estudio';
  END IF;
  v_tenant := v_tenant_txt::uuid;
  IF p_cliente IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.cliente_eliminacion e
     WHERE e.tenant_id = v_tenant AND e.cliente_id = p_cliente AND e.cancelada_en IS NULL AND e.purgada_en IS NULL
       AND e.purga_en <= now()
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'cliente_purgar: sin eliminacion vencida';
  END IF;
  IF EXISTS (SELECT 1 FROM public.cliente k WHERE k.tenant_id = v_tenant AND k.id = p_cliente AND k.archivado_at IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'cliente_no_archivado';
  END IF;
  IF EXISTS (SELECT 1 FROM public.job_registro j WHERE j.tenant_id = v_tenant AND j.cliente_id = p_cliente AND j.estado = 'ejecutando') THEN
    RETURN jsonb_build_object('estado', 'esperando', 'conteos', '{}'::jsonb);
  END IF;

  -- Padres de las hijas sin cliente_id, leídos ANTES de borrar: las hijas se borran por id (= ANY), así el plan no depende de
  -- las estadísticas de la tabla (medido en T9: 20 000 compras con sus versiones, ~1 s).
  v_compras := ARRAY(SELECT y.id FROM public.compra y WHERE y.tenant_id = v_tenant AND y.cliente_id = p_cliente);
  v_reglas := ARRAY(SELECT y.id FROM public.regla_aprendida y WHERE y.tenant_id = v_tenant AND y.cliente_id = p_cliente);
  v_propuestas := ARRAY(SELECT y.id FROM public.propuesta y WHERE y.tenant_id = v_tenant AND y.cliente_id = p_cliente);
  v_cruces := ARRAY(SELECT y.id FROM public.venta_cruce y WHERE y.tenant_id = v_tenant AND y.cliente_id = p_cliente);
  v_envios := ARRAY(SELECT y.id FROM public.envio_sire y WHERE y.tenant_id = v_tenant AND y.cliente_id = p_cliente);
  -- H-1: el RUC del cliente, leído antes de borrarlo, para la caché de CIIU del estudio (clave RUC, sin cliente_id).
  SELECT k.ruc INTO v_ruc FROM public.cliente k WHERE k.tenant_id = v_tenant AND k.id = p_cliente;

  -- Lo que sigue va en un bloque con EXCEPTION: si algo falla, el bloque se revierte (también los set_config) y se restauran los
  -- dos `app.*` de forma explícita antes de relanzar el mismo error (mismo SQLSTATE y mensaje).
  BEGIN

  PERFORM pg_catalog.set_config('app.cliente_purga', p_cliente::text, true);
  PERFORM pg_catalog.set_config('app.purga_modo', '', true);
  DELETE FROM public.correo_envio_aviso x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('correo_envio_aviso', v_n);
  DELETE FROM public.notificacion x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('notificacion', v_n);
  DELETE FROM public.regla_aceptacion x WHERE x.tenant_id = v_tenant AND x.regla_id = ANY (v_reglas);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('regla_aceptacion', v_n);
  DELETE FROM public.regla_aplicacion x WHERE x.tenant_id = v_tenant AND x.regla_id = ANY (v_reglas);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('regla_aplicacion', v_n);
  DELETE FROM public.regla_confirmacion x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('regla_confirmacion', v_n);
  DELETE FROM public.regla_candidata x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('regla_candidata', v_n);
  DELETE FROM public.regla_importacion x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('regla_importacion', v_n);
  DELETE FROM public.correccion_confirmacion x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('correccion_confirmacion', v_n);
  DELETE FROM public.gnd_palabra_estudio x WHERE x.tenant_id = v_tenant AND x.compra_origen_id = ANY (v_compras);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('gnd_palabra_estudio', v_n);
  DELETE FROM public.compra_hallazgo x WHERE x.tenant_id = v_tenant AND x.compra_id = ANY (v_compras);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('compra_hallazgo', v_n);
  DELETE FROM public.compra_evaluacion x WHERE x.tenant_id = v_tenant AND x.compra_id = ANY (v_compras);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('compra_evaluacion', v_n);
  DELETE FROM public.compra_version x WHERE x.tenant_id = v_tenant AND x.compra_id = ANY (v_compras);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('compra_version', v_n);
  DELETE FROM public.compra x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('compra', v_n);
  DELETE FROM public.documento_xml x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('documento_xml', v_n);
  DELETE FROM public.documento_xml_obtencion x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('documento_xml_obtencion', v_n);
  DELETE FROM public.regla_aprendida x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('regla_aprendida', v_n);
  DELETE FROM public.venta_exclusion x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('venta_exclusion', v_n);
  DELETE FROM public.venta x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('venta', v_n);
  DELETE FROM public.propuesta_diferencia x WHERE x.tenant_id = v_tenant AND x.propuesta_id = ANY (v_propuestas);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('propuesta_diferencia', v_n);
  DELETE FROM public.propuesta x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('propuesta', v_n);
  DELETE FROM public.compra_operacion x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('compra_operacion', v_n);
  DELETE FROM public.compra_periodo x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('compra_periodo', v_n);
  DELETE FROM public.venta_periodo x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('venta_periodo', v_n);
  DELETE FROM public.venta_salto_justificado x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('venta_salto_justificado', v_n);
  -- 032 (D-5): los envíos a SUNAT y sus errores y confirmaciones, antes de las versiones a las que apuntan.
  DELETE FROM public.envio_sire_error x WHERE x.tenant_id = v_tenant AND x.envio_id = ANY (v_envios);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('envio_sire_error', v_n);
  DELETE FROM public.envio_confirmacion x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('envio_confirmacion', v_n);
  DELETE FROM public.envio_sire x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('envio_sire', v_n);
  DELETE FROM public.archivo_generado x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('archivo_generado', v_n);
  DELETE FROM public.declaracion_mensual x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('declaracion_mensual', v_n);
  DELETE FROM public.prorrata_obtencion x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('prorrata_obtencion', v_n);
  DELETE FROM public.prorrata_mes_manual x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('prorrata_mes_manual', v_n);
  DELETE FROM public.prorrata_usada_manual x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('prorrata_usada_manual', v_n);
  DELETE FROM public.venta_cruce_emitido x WHERE x.tenant_id = v_tenant AND x.cruce_id = ANY (v_cruces);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('venta_cruce_emitido', v_n);
  DELETE FROM public.venta_cruce x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('venta_cruce', v_n);
  DELETE FROM public.buzon_atencion x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('buzon_atencion', v_n);
  DELETE FROM public.buzon_adjunto x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('buzon_adjunto', v_n);
  DELETE FROM public.buzon_mensaje x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('buzon_mensaje', v_n);
  DELETE FROM public.buzon_estado_cliente x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('buzon_estado_cliente', v_n);
  DELETE FROM public.gnd_cliente_categorias x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('gnd_cliente_categorias', v_n);
  -- Caché de CIIU (spec 027 R-14): las filas del MISMO estudio con la clave RUC del cliente (aunque sea también proveedor de otro
  -- cliente del estudio: es caché y se vuelve a consultar). La del mismo RUC en otro estudio no se ve (RLS por app.tenant_id).
  DELETE FROM public.gnd_ciiu x WHERE x.tenant_id = v_tenant AND x.ruc = v_ruc;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('gnd_ciiu', v_n);
  DELETE FROM public.asignacion x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('asignacion', v_n);
  DELETE FROM public.credencial x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('credencial', v_n);
  DELETE FROM public.job_registro x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('job_registro', v_n);
  DELETE FROM public.cliente x WHERE x.tenant_id = v_tenant AND x.id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('cliente', v_n);

  -- Anonimizar al final: alcanza también las filas que los triggers escribieron durante el borrado (asignacion.quitada,
  -- cliente.eliminado, …).
  PERFORM pg_catalog.set_config('app.purga_modo', 'cliente', true);
  UPDATE public.auditoria a SET datos = '{"anonimizado": true}'::jsonb
   WHERE a.tenant_id = v_tenant AND (a.cliente_id = p_cliente OR a.entidad_id = p_cliente);
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_catalog.set_config('app.cliente_purga', v_prev_cliente, true);
    PERFORM pg_catalog.set_config('app.purga_modo', v_prev_modo, true);
    RAISE;
  END;

  PERFORM pg_catalog.set_config('app.cliente_purga', v_prev_cliente, true);
  PERFORM pg_catalog.set_config('app.purga_modo', v_prev_modo, true);
  RETURN jsonb_build_object('estado', 'purgada', 'conteos', v_conteos);
END
$$;--> statement-breakpoint
ALTER FUNCTION interno.cliente_purgar(uuid) OWNER TO contapp_purgador;--> statement-breakpoint
REVOKE ALL ON FUNCTION interno.cliente_purgar(uuid)
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION interno.cliente_purgar(uuid) TO contapp_migrator;--> statement-breakpoint
