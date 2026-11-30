-- 0095_cliente_eliminacion (spec 037, D-1, D-2, D-3, D-5, D-6, D-8; CA-4, CA-6). Eliminación definitiva de un cliente archivado.
-- PARTE 1 (T8): rol, grants, políticas, tabla, trigger de reactivar, excepciones de los triggers de solo inserción y CHECK.
-- PARTE 2 (T9, al final de este archivo): las cinco funciones públicas, `interno.cliente_purgar`, `interno.auditoria_retener`,
-- anonimización y retención. DDL de drizzle-kit (tabla, FK, índice y los dos CHECK) reescrito para ser REPETIBLE: IF NOT EXISTS,
-- DROP ... IF EXISTS antes de cada ADD CONSTRAINT y de cada CREATE POLICY/TRIGGER, CREATE OR REPLACE con la misma firma, dueño,
-- search_path y ACL. 0001–0094 no se editan.
--
--   contapp_purgador  rol interno NOLOGIN NOINHERIT NOBYPASSRLS, sin contraseña, sin miembros y miembro de nadie (D-1). Nadie hace
--             SET ROLE a él: solo se entra como dueño de las dos `interno.*` de la parte 2 (EXECUTE solo contapp_migrator). Sin CREATE
--             en ningún esquema; USAGE de `public`. Privilegios: SELECT y DELETE en cada tabla de purga (D-6); en `auditoria`, SELECT,
--             DELETE y UPDATE solo de `datos`; en `auditoria_descifrado`, SELECT y DELETE. Nunca INSERT, TRUNCATE, REFERENCES ni TRIGGER.
--             La RLS (forzada) le deja leer y borrar solo en el estudio de `app.tenant_id`: le alcanza `tenant_isolation FOR ALL` salvo
--             en `auditoria` (SELECT/UPDATE/DELETE) y `notificacion` (SELECT/DELETE), donde lleva políticas propias por `app.tenant_id`.
--   Solo inserción (D-2): las 13 tablas de purga con trigger que rechaza el borrado y `auditoria`. Sus funciones de trigger (SECURITY
--             INVOKER: current_user es quien escribe; dueño contapp_migrator; search_path fijo; sin EXECUTE para PUBLIC) suman UNA
--             excepción: DELETE por fila si current_user = contapp_purgador y la fila es del estudio de `app.tenant_id` y del cliente de
--             `app.cliente_purga` (venta_cruce_emitido, sin cliente_id, por su venta_cruce). Comparación de texto (un valor mal formado
--             no lanza: no coincide y da 42501). Lo demás sigue igual: 42501 a todos (también a backend, worker y migrator aunque fijen
--             `app.*`) salvo al superusuario donde ya pasaba (mantenimiento) y el cierre único de venta_exclusion y el borrado de las
--             ventas manuales. Cada una lleva BEFORE TRUNCATE por sentencia (cubre TRUNCATE … CASCADE desde `cliente`): 42501 salvo al
--             superusuario (que ya podía truncarlas: sin trigger). `auditoria` (sin cambios para el superusuario: 42501 a todos)
--             admite solo, con contapp_purgador en el estudio de `app.tenant_id`: UPDATE de `datos` a exactamente {"anonimizado": true}
--             con `app.purga_modo = 'cliente'` en filas del cliente de `app.cliente_purga` (cliente_id o entidad_id), y DELETE con
--             `app.purga_modo = 'retencion'` de filas con ocurrida_en < now() - 5 años (D-5, D-8).
--   cliente_eliminacion  conservada (D-5): cliente_id SIN FK (sobrevive a la purga), sin RUC ni razón social; una pendiente (no
--             cancelada) por cliente; RLS ENABLE + FORCE con tenant_isolation; backend y worker solo SELECT (la escriben las funciones
--             SECURITY DEFINER de la parte 2).
--   cliente_reactivar_en_eliminacion  BEFORE UPDATE OF archivado_at ON cliente (SECURITY INVOKER): reactivar un cliente con una
--             eliminación pendiente (ni cancelada ni purgada) da P0001 `cliente_en_eliminacion`.
--   auditoria_accion_valida suma `cliente.eliminacion_solicitada` y `cliente.eliminacion_cancelada` (68 -> 70);
--   notificacion_tipo_valido suma `cliente_eliminacion`.

-- =================================================================================================================================
-- PARTE 1 (T8)
-- =================================================================================================================================

-- ---- cliente_eliminacion (drizzle-kit generate) -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "cliente_eliminacion" (
	"id" uuid PRIMARY KEY DEFAULT uuid_v7() NOT NULL,
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"cliente_id" uuid NOT NULL,
	"solicitada_en" timestamp with time zone DEFAULT date_trunc('milliseconds', clock_timestamp()) NOT NULL,
	"solicitada_por" uuid NOT NULL,
	"purga_en" timestamp with time zone NOT NULL,
	"cancelada_en" timestamp with time zone,
	"cancelada_por" uuid,
	"purgada_en" timestamp with time zone,
	"archivos_purgados_en" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "cliente_eliminacion" DROP CONSTRAINT IF EXISTS "cliente_eliminacion_plazo";--> statement-breakpoint
ALTER TABLE "cliente_eliminacion" ADD CONSTRAINT "cliente_eliminacion_plazo" CHECK ("cliente_eliminacion"."purga_en" > "cliente_eliminacion"."solicitada_en");--> statement-breakpoint
ALTER TABLE "cliente_eliminacion" DROP CONSTRAINT IF EXISTS "cliente_eliminacion_cancelada_coherente";--> statement-breakpoint
ALTER TABLE "cliente_eliminacion" ADD CONSTRAINT "cliente_eliminacion_cancelada_coherente" CHECK (("cliente_eliminacion"."cancelada_en" is null) = ("cliente_eliminacion"."cancelada_por" is null));--> statement-breakpoint
ALTER TABLE "cliente_eliminacion" DROP CONSTRAINT IF EXISTS "cliente_eliminacion_cancelada_o_purgada";--> statement-breakpoint
ALTER TABLE "cliente_eliminacion" ADD CONSTRAINT "cliente_eliminacion_cancelada_o_purgada" CHECK ("cliente_eliminacion"."cancelada_en" is null or "cliente_eliminacion"."purgada_en" is null);--> statement-breakpoint
ALTER TABLE "cliente_eliminacion" DROP CONSTRAINT IF EXISTS "cliente_eliminacion_archivos_tras_purga";--> statement-breakpoint
ALTER TABLE "cliente_eliminacion" ADD CONSTRAINT "cliente_eliminacion_archivos_tras_purga" CHECK ("cliente_eliminacion"."archivos_purgados_en" is null or "cliente_eliminacion"."purgada_en" is not null);--> statement-breakpoint
ALTER TABLE "cliente_eliminacion" DROP CONSTRAINT IF EXISTS "cliente_eliminacion_tenant_id_tenant_id_fk";--> statement-breakpoint
ALTER TABLE "cliente_eliminacion" ADD CONSTRAINT "cliente_eliminacion_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "cliente_eliminacion_pendiente_unique" ON "cliente_eliminacion" USING btree ("tenant_id","cliente_id") WHERE "cliente_eliminacion"."cancelada_en" is null;--> statement-breakpoint

-- ---- CHECK de auditoria (70) y de notificacion (drizzle-kit generate) ----------------------------------------------------------
ALTER TABLE "auditoria" DROP CONSTRAINT IF EXISTS "auditoria_accion_valida";--> statement-breakpoint
ALTER TABLE "auditoria" ADD CONSTRAINT "auditoria_accion_valida" CHECK ("auditoria"."accion" IN ('sesion.ingreso', 'invitacion.creada', 'invitacion.revocada', 'invitacion.modificada', 'miembro.alta', 'miembro.rol_cambiado', 'miembro.desactivado', 'miembro.reactivado', 'miembro.eliminado', 'asignacion.agregada', 'asignacion.quitada', 'asignacion.tipo_cambiado', 'cliente.creado', 'cliente.editado', 'cliente.archivado', 'cliente.reactivado', 'cliente.eliminado', 'credencial.guardada', 'credencial.verificada', 'credencial.invalidada', 'credencial.descifrada', 'propuesta.cargada', 'compra.operacion', 'venta.agregada', 'venta.excluida', 'venta.restaurada', 'venta.salto_justificado', 'xml.subido', 'periodo.estado_cambiado', 'archivo.generado', 'sunat.envio', 'regla.creada', 'regla.editada', 'regla.activada', 'regla.desactivada', 'regla.eliminada', 'estudio.regla_motor', 'estudio.aporte_catalogo', 'compra.historial', 'buzon.captura_solicitada', 'buzon.apertura_solicitada', 'buzon.contenido_visto', 'buzon.adjunto_descargado', 'buzon.contenido_obtenido', 'buzon.atendido', 'buzon.atencion_deshecha', 'regla.historial_importado', 'regla.candidata_descartada', 'prorrata.declaraciones_obtenidas', 'prorrata.mes_manual_guardado', 'prorrata.mes_manual_eliminado', 'prorrata.usada_guardada', 'gnd.palabra_agregada', 'gnd.palabra_desactivada', 'gnd.palabra_reactivada', 'gnd.palabra_aprendida', 'gnd.global_desactivada', 'gnd.global_reactivada', 'gnd.umbral_cambiado', 'gnd.categorias_cliente', 'correo.preferencia_cambiada', 'rol.creado', 'rol.editado', 'rol.eliminado', 'ventas.cruce_solicitado', 'ventas.cruce_ejecutado', 'plataforma.suscripcion_asignada', 'plataforma.plan_editado', 'cliente.eliminacion_solicitada', 'cliente.eliminacion_cancelada'));--> statement-breakpoint
ALTER TABLE "notificacion" DROP CONSTRAINT IF EXISTS "notificacion_tipo_valido";--> statement-breakpoint
ALTER TABLE "notificacion" ADD CONSTRAINT "notificacion_tipo_valido" CHECK ("notificacion"."tipo" IN ('credencial_invalida', 'trabajo_terminado', 'plan_limite', 'buzon_critico', 'cliente_eliminacion'));--> statement-breakpoint

-- ---- cliente_eliminacion: RLS, dueño y grants ------------------------------------------------------------------------------------
ALTER TABLE public.cliente_eliminacion OWNER TO contapp_migrator;--> statement-breakpoint
ALTER TABLE public.cliente_eliminacion ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.cliente_eliminacion FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON public.cliente_eliminacion;--> statement-breakpoint
CREATE POLICY tenant_isolation ON public.cliente_eliminacion FOR ALL
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
REVOKE ALL ON public.cliente_eliminacion
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador;--> statement-breakpoint
GRANT SELECT ON public.cliente_eliminacion TO contapp_backend, contapp_worker;--> statement-breakpoint

-- ---- Rol contapp_purgador ----------------------------------------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'contapp_purgador') THEN
    CREATE ROLE contapp_purgador NOLOGIN NOINHERIT NOBYPASSRLS;
  END IF;
END
$$;--> statement-breakpoint
-- Atributos forzados aunque el rol ya existiera en el clúster; sin contraseña.
ALTER ROLE contapp_purgador NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION PASSWORD NULL;--> statement-breakpoint
-- Sin miembros y miembro de nadie (aunque alguien lo hubiera concedido antes en el clúster).
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT m.roleid::regrole::text AS rol, m.member::regrole::text AS miembro, m.grantor::regrole::text AS otorgante
      FROM pg_catalog.pg_auth_members m
     WHERE m.roleid = 'contapp_purgador'::regrole OR m.member = 'contapp_purgador'::regrole
  LOOP
    EXECUTE format('REVOKE %s FROM %s GRANTED BY %s CASCADE', r.rol, r.miembro, r.otorgante);
  END LOOP;
END
$$;--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO contapp_purgador;--> statement-breakpoint

-- ---- Privilegios del purgador: SELECT y DELETE en las tablas de purga (D-6); auditoria y auditoria_descifrado -----------------
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'cliente', 'archivo_generado', 'asignacion', 'buzon_adjunto', 'buzon_atencion', 'buzon_estado_cliente', 'buzon_mensaje', 'compra',
    'compra_operacion', 'compra_periodo', 'correccion_confirmacion', 'credencial', 'declaracion_mensual', 'documento_xml',
    'documento_xml_obtencion', 'gnd_cliente_categorias', 'job_registro', 'propuesta', 'prorrata_mes_manual', 'prorrata_obtencion',
    'prorrata_usada_manual', 'regla_aprendida', 'regla_candidata', 'regla_confirmacion', 'regla_importacion', 'venta', 'venta_cruce',
    'venta_exclusion', 'venta_periodo', 'venta_salto_justificado', 'notificacion', 'correo_envio_aviso', 'compra_evaluacion',
    'compra_hallazgo', 'compra_version', 'gnd_palabra_estudio', 'propuesta_diferencia', 'regla_aceptacion', 'regla_aplicacion',
    'venta_cruce_emitido', 'auditoria_descifrado'
  ]
  LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM contapp_purgador', t);
    EXECUTE format('GRANT SELECT, DELETE ON public.%I TO contapp_purgador', t);
  END LOOP;
END
$$;--> statement-breakpoint
REVOKE ALL ON public.auditoria FROM contapp_purgador;--> statement-breakpoint
GRANT SELECT, DELETE ON public.auditoria TO contapp_purgador;--> statement-breakpoint
GRANT UPDATE (datos) ON public.auditoria TO contapp_purgador;--> statement-breakpoint

-- ---- Políticas propias del purgador (donde no alcanza tenant_isolation FOR ALL) --------------------------------------------------
DROP POLICY IF EXISTS auditoria_purgador_lectura ON public.auditoria;--> statement-breakpoint
CREATE POLICY auditoria_purgador_lectura ON public.auditoria FOR SELECT TO contapp_purgador
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
DROP POLICY IF EXISTS auditoria_purgador_anonimizar ON public.auditoria;--> statement-breakpoint
CREATE POLICY auditoria_purgador_anonimizar ON public.auditoria FOR UPDATE TO contapp_purgador
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
DROP POLICY IF EXISTS auditoria_purgador_retencion ON public.auditoria;--> statement-breakpoint
CREATE POLICY auditoria_purgador_retencion ON public.auditoria FOR DELETE TO contapp_purgador
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
DROP POLICY IF EXISTS notificacion_purgador_lectura ON public.notificacion;--> statement-breakpoint
CREATE POLICY notificacion_purgador_lectura ON public.notificacion FOR SELECT TO contapp_purgador
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
DROP POLICY IF EXISTS notificacion_purgador_borrado ON public.notificacion;--> statement-breakpoint
CREATE POLICY notificacion_purgador_borrado ON public.notificacion FOR DELETE TO contapp_purgador
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint

-- ---- Reactivar un cliente en eliminación ----------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cliente_reactivar_en_eliminacion() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF OLD.archivado_at IS NOT NULL AND NEW.archivado_at IS NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.cliente_eliminacion e
       WHERE e.tenant_id = NEW.tenant_id AND e.cliente_id = NEW.id AND e.cancelada_en IS NULL AND e.purgada_en IS NULL
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'cliente_en_eliminacion';
    END IF;
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
ALTER FUNCTION public.cliente_reactivar_en_eliminacion() OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cliente_reactivar_en_eliminacion() FROM PUBLIC;--> statement-breakpoint
DROP TRIGGER IF EXISTS cliente_reactivar_en_eliminacion ON public.cliente;--> statement-breakpoint
CREATE TRIGGER cliente_reactivar_en_eliminacion BEFORE UPDATE OF archivado_at ON public.cliente
  FOR EACH ROW EXECUTE FUNCTION public.cliente_reactivar_en_eliminacion();--> statement-breakpoint

-- ---- Solo inserción con la excepción del purgador (D-2) --------------------------------------------------------------------------
-- Condición común (inline: sin funciones auxiliares que la app pudiera ejecutar): current_user = contapp_purgador, fila del estudio
-- de app.tenant_id y del cliente de app.cliente_purga. En los triggers por sentencia el valor devuelto no cuenta (NULL).

-- prorrata (0065): declaracion_mensual, prorrata_obtencion, prorrata_mes_manual, prorrata_usada_manual.
CREATE OR REPLACE FUNCTION public.prorrata_solo_insercion() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = current_user AND r.rolsuper) THEN
    IF TG_LEVEL = 'STATEMENT' THEN
      RETURN NULL;
    END IF;
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;
  IF TG_LEVEL = 'ROW' AND TG_OP = 'DELETE' AND current_user = 'contapp_purgador' THEN
    IF OLD.tenant_id::text = lower(nullif(current_setting('app.tenant_id', true), ''))
       AND OLD.cliente_id::text = lower(nullif(current_setting('app.cliente_purga', true), '')) THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'prorrata: las filas no se modifican ni se borran';
END
$$;--> statement-breakpoint
ALTER FUNCTION public.prorrata_solo_insercion() OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.prorrata_solo_insercion() FROM PUBLIC;--> statement-breakpoint
DROP TRIGGER IF EXISTS declaracion_mensual_sin_truncate ON public.declaracion_mensual;--> statement-breakpoint
CREATE TRIGGER declaracion_mensual_sin_truncate BEFORE TRUNCATE ON public.declaracion_mensual
  FOR EACH STATEMENT EXECUTE FUNCTION public.prorrata_solo_insercion();--> statement-breakpoint
DROP TRIGGER IF EXISTS prorrata_obtencion_sin_truncate ON public.prorrata_obtencion;--> statement-breakpoint
CREATE TRIGGER prorrata_obtencion_sin_truncate BEFORE TRUNCATE ON public.prorrata_obtencion
  FOR EACH STATEMENT EXECUTE FUNCTION public.prorrata_solo_insercion();--> statement-breakpoint
DROP TRIGGER IF EXISTS prorrata_mes_manual_sin_truncate ON public.prorrata_mes_manual;--> statement-breakpoint
CREATE TRIGGER prorrata_mes_manual_sin_truncate BEFORE TRUNCATE ON public.prorrata_mes_manual
  FOR EACH STATEMENT EXECUTE FUNCTION public.prorrata_solo_insercion();--> statement-breakpoint
DROP TRIGGER IF EXISTS prorrata_usada_manual_sin_truncate ON public.prorrata_usada_manual;--> statement-breakpoint
CREATE TRIGGER prorrata_usada_manual_sin_truncate BEFORE TRUNCATE ON public.prorrata_usada_manual
  FOR EACH STATEMENT EXECUTE FUNCTION public.prorrata_solo_insercion();--> statement-breakpoint

-- importaciones (0061): regla_importacion y regla_candidata (solo prohíben el borrado).
CREATE OR REPLACE FUNCTION public.regla_importacion_sin_borrado() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = current_user AND r.rolsuper) THEN
    IF TG_LEVEL = 'STATEMENT' THEN
      RETURN NULL;
    END IF;
    RETURN OLD;
  END IF;
  IF TG_LEVEL = 'ROW' AND TG_OP = 'DELETE' AND current_user = 'contapp_purgador' THEN
    IF OLD.tenant_id::text = lower(nullif(current_setting('app.tenant_id', true), ''))
       AND OLD.cliente_id::text = lower(nullif(current_setting('app.cliente_purga', true), '')) THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'aprendizaje: las importaciones y candidatas no se borran';
END
$$;--> statement-breakpoint
ALTER FUNCTION public.regla_importacion_sin_borrado() OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.regla_importacion_sin_borrado() FROM PUBLIC;--> statement-breakpoint
DROP TRIGGER IF EXISTS regla_importacion_sin_truncate ON public.regla_importacion;--> statement-breakpoint
CREATE TRIGGER regla_importacion_sin_truncate BEFORE TRUNCATE ON public.regla_importacion
  FOR EACH STATEMENT EXECUTE FUNCTION public.regla_importacion_sin_borrado();--> statement-breakpoint
DROP TRIGGER IF EXISTS regla_candidata_sin_truncate ON public.regla_candidata;--> statement-breakpoint
CREATE TRIGGER regla_candidata_sin_truncate BEFORE TRUNCATE ON public.regla_candidata
  FOR EACH STATEMENT EXECUTE FUNCTION public.regla_importacion_sin_borrado();--> statement-breakpoint

-- cruce de ventas (0089): venta_cruce y venta_cruce_emitido (este, sin cliente_id, por su venta_cruce).
CREATE OR REPLACE FUNCTION public.venta_cruce_solo_insercion() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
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
    IF TG_TABLE_NAME = 'venta_cruce_emitido' THEN
      IF EXISTS (
        SELECT 1 FROM public.venta_cruce c
         WHERE c.tenant_id = OLD.tenant_id AND c.id = OLD.cruce_id
           AND c.cliente_id::text = lower(nullif(current_setting('app.cliente_purga', true), ''))
      ) THEN
        RETURN OLD;
      END IF;
    ELSIF OLD.cliente_id::text = lower(nullif(current_setting('app.cliente_purga', true), '')) THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'venta_cruce: las filas no se modifican ni se borran';
END
$$;--> statement-breakpoint
ALTER FUNCTION public.venta_cruce_solo_insercion() OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.venta_cruce_solo_insercion() FROM PUBLIC;--> statement-breakpoint
DROP TRIGGER IF EXISTS venta_cruce_sin_truncate ON public.venta_cruce;--> statement-breakpoint
CREATE TRIGGER venta_cruce_sin_truncate BEFORE TRUNCATE ON public.venta_cruce
  FOR EACH STATEMENT EXECUTE FUNCTION public.venta_cruce_solo_insercion();--> statement-breakpoint
DROP TRIGGER IF EXISTS venta_cruce_emitido_sin_truncate ON public.venta_cruce_emitido;--> statement-breakpoint
CREATE TRIGGER venta_cruce_emitido_sin_truncate BEFORE TRUNCATE ON public.venta_cruce_emitido
  FOR EACH STATEMENT EXECUTE FUNCTION public.venta_cruce_solo_insercion();--> statement-breakpoint

-- venta_exclusion (0039): conserva el cierre único de una exclusión vigente.
CREATE OR REPLACE FUNCTION public.venta_exclusion_inmutable() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_LEVEL = 'STATEMENT' THEN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = current_user AND r.rolsuper) THEN
      RETURN NULL;
    END IF;
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'venta_exclusion: no se trunca';
  END IF;
  IF TG_OP = 'UPDATE'
     AND OLD.restaurada_por IS NULL AND OLD.restaurada_en IS NULL
     AND NEW.restaurada_por IS NOT NULL AND NEW.restaurada_en IS NOT NULL
     AND ROW(NEW.id, NEW.tenant_id, NEW.cliente_id, NEW.periodo, NEW.venta_id, NEW.motivo, NEW.excluida_por, NEW.excluida_en)
         IS NOT DISTINCT FROM
         ROW(OLD.id, OLD.tenant_id, OLD.cliente_id, OLD.periodo, OLD.venta_id, OLD.motivo, OLD.excluida_por, OLD.excluida_en) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' AND current_user = 'contapp_purgador' THEN
    IF OLD.tenant_id::text = lower(nullif(current_setting('app.tenant_id', true), ''))
       AND OLD.cliente_id::text = lower(nullif(current_setting('app.cliente_purga', true), '')) THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION USING ERRCODE = '42501',
    MESSAGE = 'venta_exclusion: solo se cierra una exclusion vigente, una vez';
END
$$;--> statement-breakpoint
ALTER FUNCTION public.venta_exclusion_inmutable() OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.venta_exclusion_inmutable() FROM PUBLIC;--> statement-breakpoint
DROP TRIGGER IF EXISTS venta_exclusion_sin_truncate ON public.venta_exclusion;--> statement-breakpoint
CREATE TRIGGER venta_exclusion_sin_truncate BEFORE TRUNCATE ON public.venta_exclusion
  FOR EACH STATEMENT EXECUTE FUNCTION public.venta_exclusion_inmutable();--> statement-breakpoint

-- venta (0031): conserva el borrado de las filas agregadas a mano.
CREATE OR REPLACE FUNCTION public.venta_inmutable() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_LEVEL = 'STATEMENT' THEN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = current_user AND r.rolsuper) THEN
      RETURN NULL;
    END IF;
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'venta: no se trunca';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'venta: las filas no se modifican';
  END IF;
  IF current_user = 'contapp_purgador' THEN
    IF OLD.tenant_id::text = lower(nullif(current_setting('app.tenant_id', true), ''))
       AND OLD.cliente_id::text = lower(nullif(current_setting('app.cliente_purga', true), '')) THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'venta: solo se purgan las filas del cliente en eliminacion';
  END IF;
  IF OLD.origen <> 'manual' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'venta: solo se pueden quitar las filas agregadas a mano';
  END IF;
  RETURN OLD;
END
$$;--> statement-breakpoint
ALTER FUNCTION public.venta_inmutable() OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.venta_inmutable() FROM PUBLIC;--> statement-breakpoint
DROP TRIGGER IF EXISTS venta_sin_truncate ON public.venta;--> statement-breakpoint
CREATE TRIGGER venta_sin_truncate BEFORE TRUNCATE ON public.venta
  FOR EACH STATEMENT EXECUTE FUNCTION public.venta_inmutable();--> statement-breakpoint

-- buzon_atencion (0059): historial de atención.
CREATE OR REPLACE FUNCTION public.buzon_atencion_inmutable() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_LEVEL = 'STATEMENT' THEN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = current_user AND r.rolsuper) THEN
      RETURN NULL;
    END IF;
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'buzon_atencion: el historial no cambia';
  END IF;
  IF TG_OP = 'DELETE' AND EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = current_user AND r.rolsuper) THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'DELETE' AND current_user = 'contapp_purgador' THEN
    IF OLD.tenant_id::text = lower(nullif(current_setting('app.tenant_id', true), ''))
       AND OLD.cliente_id::text = lower(nullif(current_setting('app.cliente_purga', true), '')) THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'buzon_atencion: el historial no cambia';
END
$$;--> statement-breakpoint
ALTER FUNCTION public.buzon_atencion_inmutable() OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.buzon_atencion_inmutable() FROM PUBLIC;--> statement-breakpoint
DROP TRIGGER IF EXISTS buzon_atencion_sin_truncate ON public.buzon_atencion;--> statement-breakpoint
CREATE TRIGGER buzon_atencion_sin_truncate BEFORE TRUNCATE ON public.buzon_atencion
  FOR EACH STATEMENT EXECUTE FUNCTION public.buzon_atencion_inmutable();--> statement-breakpoint

-- archivo_generado (0040): versiones generadas.
CREATE OR REPLACE FUNCTION public.archivo_generado_inmutable() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_LEVEL = 'STATEMENT' THEN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = current_user AND r.rolsuper) THEN
      RETURN NULL;
    END IF;
  ELSIF TG_OP = 'DELETE' AND current_user = 'contapp_purgador' THEN
    IF OLD.tenant_id::text = lower(nullif(current_setting('app.tenant_id', true), ''))
       AND OLD.cliente_id::text = lower(nullif(current_setting('app.cliente_purga', true), '')) THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION USING ERRCODE = '42501',
    MESSAGE = 'archivo_generado: una version generada no se cambia ni se borra';
END
$$;--> statement-breakpoint
ALTER FUNCTION public.archivo_generado_inmutable() OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.archivo_generado_inmutable() FROM PUBLIC;--> statement-breakpoint
DROP TRIGGER IF EXISTS archivo_generado_sin_truncate ON public.archivo_generado;--> statement-breakpoint
CREATE TRIGGER archivo_generado_sin_truncate BEFORE TRUNCATE ON public.archivo_generado
  FOR EACH STATEMENT EXECUTE FUNCTION public.archivo_generado_inmutable();--> statement-breakpoint

-- correccion_confirmacion (0093): ya tiene trigger por fila y por sentencia (UPDATE, DELETE, TRUNCATE). Por sentencia, el DELETE del
-- purgador pasa (el de fila decide); UPDATE y TRUNCATE siguen dando 42501.
CREATE OR REPLACE FUNCTION public.correccion_confirmacion_solo_insercion() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = current_user AND r.rolsuper) THEN
    IF TG_LEVEL = 'STATEMENT' THEN
      RETURN NULL;
    END IF;
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' AND current_user = 'contapp_purgador' THEN
    IF TG_LEVEL = 'STATEMENT' THEN
      RETURN NULL;
    END IF;
    IF OLD.tenant_id::text = lower(nullif(current_setting('app.tenant_id', true), ''))
       AND OLD.cliente_id::text = lower(nullif(current_setting('app.cliente_purga', true), '')) THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'correccion_confirmacion: las filas no se modifican ni se borran';
END
$$;--> statement-breakpoint
ALTER FUNCTION public.correccion_confirmacion_solo_insercion() OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.correccion_confirmacion_solo_insercion() FROM PUBLIC;--> statement-breakpoint

-- auditoria (0041): inmutable para todos (también el superusuario) salvo anonimizar y retención por el purgador (D-5, D-8). Por
-- sentencia, el purgador pasa con UPDATE en modo `cliente` y con DELETE en modo `retencion` (el de fila decide); TRUNCATE nunca.
CREATE OR REPLACE FUNCTION public.auditoria_inmutable() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_modo text := nullif(current_setting('app.purga_modo', true), '');
  v_cliente text := lower(nullif(current_setting('app.cliente_purga', true), ''));
BEGIN
  IF current_user = 'contapp_purgador' THEN
    IF TG_LEVEL = 'STATEMENT' THEN
      IF (TG_OP = 'UPDATE' AND v_modo = 'cliente') OR (TG_OP = 'DELETE' AND v_modo = 'retencion') THEN
        RETURN NULL;
      END IF;
    ELSIF OLD.tenant_id::text = lower(nullif(current_setting('app.tenant_id', true), '')) THEN
      IF TG_OP = 'UPDATE' AND v_modo = 'cliente'
         AND (OLD.cliente_id::text = v_cliente OR OLD.entidad_id::text = v_cliente)
         AND NEW.datos = '{"anonimizado": true}'::jsonb
         AND ROW(NEW.id, NEW.tenant_id, NEW.ocurrida_en, NEW.actor_tipo, NEW.usuario_id, NEW.trabajo_id, NEW.accion, NEW.cliente_id,
                 NEW.entidad, NEW.entidad_id)
             IS NOT DISTINCT FROM
             ROW(OLD.id, OLD.tenant_id, OLD.ocurrida_en, OLD.actor_tipo, OLD.usuario_id, OLD.trabajo_id, OLD.accion, OLD.cliente_id,
                 OLD.entidad, OLD.entidad_id) THEN
        RETURN NEW;
      END IF;
      IF TG_OP = 'DELETE' AND v_modo = 'retencion' AND OLD.ocurrida_en < now() - interval '5 years' THEN
        RETURN OLD;
      END IF;
    END IF;
  END IF;
  RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'auditoria: un registro no se cambia ni se borra';
END
$$;--> statement-breakpoint
ALTER FUNCTION public.auditoria_inmutable() OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.auditoria_inmutable() FROM PUBLIC;--> statement-breakpoint

-- =================================================================================================================================
-- PARTE 2 (T9): funciones de eliminación, purga, anonimización y retención. Repetible: CREATE OR REPLACE con la misma firma, dueño,
-- search_path y ACL (ALTER OWNER idempotente; REVOKE + GRANT).
-- =================================================================================================================================
-- Todas SECURITY DEFINER con search_path = pg_catalog, pg_temp, nombres calificados, sin EXECUTE para PUBLIC y con SQLSTATE y mensajes
-- fijos: nunca RUC, razón social, ids ni secretos (D-7, CA-9). El estudio es siempre app.tenant_id y el actor app.user_id (nunca un
-- parámetro); la RLS sigue aplicando (contapp_migrator y contapp_purgador no tienen BYPASSRLS). Orden de bloqueo único (CA-8): cliente
-- -> cliente_eliminacion -> job_registro del cliente (FOR UPDATE por id). Plazo (7 días) y corte (5 años) en SQL, nunca por parámetro.
--
--   cliente_eliminacion_solicitar(p_cliente, p_ruc) -> (solicitada_en, purga_en)                                     (contapp_backend)
--     42501 si app.user_id no es un Dueño ACTIVO del estudio (antes de mirar el cliente: un no-Dueño no distingue clientes) ->
--     P0002 cliente ajeno o inexistente (mismo texto) -> P0001 `cliente_no_archivado` -> 22023 `ruc_no_coincide` (igualdad exacta de
--     texto, sin recortar) -> con una pendiente devuelve LA MISMA fila sin auditar ni avisar otra vez; si no, la crea (purga_en =
--     solicitada_en + 7 días), audita `cliente.eliminacion_solicitada` {purgaEn} y avisa a los Dueños activos (fase solicitada).
--   cliente_eliminacion_cancelar(p_cliente) -> void                                                                    (contapp_backend)
--     42501 / P0002 como solicitar -> P0001 `eliminacion_inexistente` (sin pendiente) -> P0001 `eliminacion_vencida` (purga_en <= now())
--     -> marca cancelada_en/cancelada_por (el cliente sigue archivado e intacto), audita `cliente.eliminacion_cancelada` {purgaEn} y
--     avisa (fase cancelada).
--   cliente_eliminacion_purgar(p_cliente) -> jsonb {estado, conteos}                                                   (contapp_worker)
--     Bloquea cliente -> cliente_eliminacion -> job_registro. P0002 sin ninguna solicitud del cliente en el estudio (ajeno o inexistente:
--     mismo texto). `cancelada` (solo canceladas) | `ya_purgada` (la pendiente ya tiene purgada_en) | `no_vencida` (purga_en > now()) |
--     `esperando` (un trabajo del cliente en 'ejecutando', visto tras esperar su bloqueo: sin cambios) | `purgada`: con app.user_id =
--     solicitada_por y sin app.trabajo_id (actor de `cliente.eliminado` y de lo que escriben los triggers al borrar) llama a
--     interno.cliente_purgar, marca purgada_en y avisa a los Dueños activos (fase completada) SIN cliente_id ni RUC. Al volver deja
--     app.tenant_id, app.user_id, app.trabajo_id, app.cliente_purga y app.purga_modo como estaban (ante un error, el ROLLBACK de la
--     transacción o del SAVEPOINT los revierte).
--   cliente_eliminacion_archivos_purgados(p_cliente) -> void                                                           (contapp_worker)
--     Marca archivos_purgados_en una sola vez y solo tras la purga (antes no marca nada). P0002 sin ninguna solicitud del cliente.
--   auditoria_retencion_purgar() -> jsonb {auditoria, descifrado}                                                      (contapp_worker)
--     Llama a interno.auditoria_retener en el estudio de app.tenant_id y restaura app.cliente_purga y app.purga_modo.
--   interno.cliente_purgar(p_cliente) -> jsonb {estado, conteos}          dueño contapp_purgador; EXECUTE solo contapp_migrator
--     Exige una pendiente vencida sin purgar y el cliente archivado (si no, P0001: nunca borra fuera de una eliminación). Con un trabajo
--     'ejecutando' devuelve `esperando` sin tocar nada. Con app.cliente_purga = el cliente borra en ORDEN_PURGA (hijas antes que
--     padres; las sin cliente_id por su padre) cada tabla de purga (D-6; la credencial cifrada se borra sin descifrar), cuenta las
--     filas por tabla y AL FINAL, con app.purga_modo = 'cliente', deja datos = {"anonimizado": true} en toda la auditoría del cliente
--     (cliente_id o entidad_id; también la de > 5 años y la que escribieron los triggers al borrar). Restaura los dos `app.*`.
--   interno.auditoria_retener() -> jsonb {auditoria, descifrado}           dueño contapp_purgador; EXECUTE solo contapp_migrator
--     Con app.purga_modo = 'retencion' borra SOLO las filas del estudio de app.tenant_id de más de 5 años: auditoria (ocurrida_en) y
--     auditoria_descifrado (created_at). Nunca UPDATE. Restaura app.purga_modo.
--   El purgador recibe SELECT en cliente_eliminacion (solo para la comprobación de interno.cliente_purgar; nunca la escribe).

GRANT SELECT ON public.cliente_eliminacion TO contapp_purgador;--> statement-breakpoint

-- ---- interno.cliente_purgar (dueño contapp_purgador) --------------------------------------------------------------------------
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

  PERFORM pg_catalog.set_config('app.cliente_purga', v_prev_cliente, true);
  PERFORM pg_catalog.set_config('app.purga_modo', v_prev_modo, true);
  RETURN jsonb_build_object('estado', 'purgada', 'conteos', v_conteos);
END
$$;--> statement-breakpoint
ALTER FUNCTION interno.cliente_purgar(uuid) OWNER TO contapp_purgador;--> statement-breakpoint
REVOKE ALL ON FUNCTION interno.cliente_purgar(uuid)
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION interno.cliente_purgar(uuid) TO contapp_migrator;--> statement-breakpoint

-- ---- interno.auditoria_retener (dueño contapp_purgador) -----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION interno.auditoria_retener() RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_uuid CONSTANT text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_tenant_txt text := nullif(current_setting('app.tenant_id', true), '');
  v_prev_cliente text := coalesce(current_setting('app.cliente_purga', true), '');
  v_prev_modo text := coalesce(current_setting('app.purga_modo', true), '');
  v_tenant uuid;
  v_auditoria bigint;
  v_descifrado bigint;
BEGIN
  IF v_tenant_txt IS NULL OR v_tenant_txt !~ v_uuid THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'auditoria_retener: sesion sin estudio';
  END IF;
  v_tenant := v_tenant_txt::uuid;
  PERFORM pg_catalog.set_config('app.cliente_purga', '', true);
  PERFORM pg_catalog.set_config('app.purga_modo', 'retencion', true);
  DELETE FROM public.auditoria a WHERE a.tenant_id = v_tenant AND a.ocurrida_en < now() - interval '5 years';
  GET DIAGNOSTICS v_auditoria = ROW_COUNT;
  DELETE FROM public.auditoria_descifrado d WHERE d.tenant_id = v_tenant AND d.created_at < now() - interval '5 years';
  GET DIAGNOSTICS v_descifrado = ROW_COUNT;
  PERFORM pg_catalog.set_config('app.cliente_purga', v_prev_cliente, true);
  PERFORM pg_catalog.set_config('app.purga_modo', v_prev_modo, true);
  RETURN jsonb_build_object('auditoria', v_auditoria, 'descifrado', v_descifrado);
END
$$;--> statement-breakpoint
ALTER FUNCTION interno.auditoria_retener() OWNER TO contapp_purgador;--> statement-breakpoint
REVOKE ALL ON FUNCTION interno.auditoria_retener()
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION interno.auditoria_retener() TO contapp_migrator;--> statement-breakpoint

-- ---- cliente_eliminacion_solicitar (backend) --------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cliente_eliminacion_solicitar(p_cliente uuid, p_ruc text)
  RETURNS TABLE (solicitada_en timestamptz, purga_en timestamptz)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_uuid CONSTANT text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_tenant_txt text := nullif(current_setting('app.tenant_id', true), '');
  v_usuario_txt text := nullif(current_setting('app.user_id', true), '');
  v_tenant uuid;
  v_usuario uuid;
  v_ruc text;
  v_archivado timestamptz;
  v_id uuid;
  v_sol timestamptz;
  v_pur timestamptz;
  v_iso text;
  v_duenos uuid[];
BEGIN
  IF v_tenant_txt IS NULL OR v_tenant_txt !~ v_uuid OR v_usuario_txt IS NULL OR v_usuario_txt !~ v_uuid THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'cliente_eliminacion: solo un Dueño activo del estudio';
  END IF;
  v_tenant := v_tenant_txt::uuid;
  v_usuario := v_usuario_txt::uuid;
  -- Dueño activo (la membresía queda bloqueada hasta el final: una desactivación concurrente espera).
  PERFORM 1 FROM public.membresia m
   WHERE m.tenant_id = v_tenant AND m.usuario_id = v_usuario AND m.rol = 'dueno' AND m.desactivada_en IS NULL
   FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'cliente_eliminacion: solo un Dueño activo del estudio';
  END IF;

  SELECT k.ruc::text, k.archivado_at INTO v_ruc, v_archivado
    FROM public.cliente k WHERE k.tenant_id = v_tenant AND k.id = p_cliente
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'cliente_eliminacion: cliente no encontrado';
  END IF;
  IF v_archivado IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'cliente_no_archivado';
  END IF;
  IF p_ruc IS NULL OR p_ruc !~ '^[0-9]{11}$' OR p_ruc IS DISTINCT FROM v_ruc THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'ruc_no_coincide';
  END IF;

  SELECT e.solicitada_en, e.purga_en INTO v_sol, v_pur
    FROM public.cliente_eliminacion e
   WHERE e.tenant_id = v_tenant AND e.cliente_id = p_cliente AND e.cancelada_en IS NULL
     FOR UPDATE;
  IF FOUND THEN
    RETURN QUERY SELECT v_sol, v_pur;
    RETURN;
  END IF;

  v_sol := date_trunc('milliseconds', clock_timestamp());
  v_pur := v_sol + interval '7 days';
  INSERT INTO public.cliente_eliminacion (tenant_id, cliente_id, solicitada_en, solicitada_por, purga_en)
  VALUES (v_tenant, p_cliente, v_sol, v_usuario, v_pur)
  RETURNING id INTO v_id;

  v_iso := to_char(v_pur AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  PERFORM public.auditoria_registrar(v_tenant, 'cliente.eliminacion_solicitada', p_cliente, 'cliente', p_cliente,
    jsonb_build_object('purgaEn', v_iso));
  SELECT array_agg(m.usuario_id ORDER BY m.usuario_id) INTO v_duenos
    FROM public.membresia m WHERE m.tenant_id = v_tenant AND m.rol = 'dueno' AND m.desactivada_en IS NULL;
  PERFORM interno.notificar(v_tenant, v_duenos, 'cliente_eliminacion', p_cliente, NULL,
    jsonb_build_object('fase', 'solicitada', 'purgaEn', v_iso), 'cliente_eliminacion:solicitada:' || v_id::text);
  RETURN QUERY SELECT v_sol, v_pur;
END
$$;--> statement-breakpoint
ALTER FUNCTION public.cliente_eliminacion_solicitar(uuid, text) OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cliente_eliminacion_solicitar(uuid, text)
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador,
       contapp_purgador;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cliente_eliminacion_solicitar(uuid, text) TO contapp_backend;--> statement-breakpoint

-- ---- cliente_eliminacion_cancelar (backend) ---------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cliente_eliminacion_cancelar(p_cliente uuid) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_uuid CONSTANT text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_tenant_txt text := nullif(current_setting('app.tenant_id', true), '');
  v_usuario_txt text := nullif(current_setting('app.user_id', true), '');
  v_tenant uuid;
  v_usuario uuid;
  v_id uuid;
  v_pur timestamptz;
  v_duenos uuid[];
BEGIN
  IF v_tenant_txt IS NULL OR v_tenant_txt !~ v_uuid OR v_usuario_txt IS NULL OR v_usuario_txt !~ v_uuid THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'cliente_eliminacion: solo un Dueño activo del estudio';
  END IF;
  v_tenant := v_tenant_txt::uuid;
  v_usuario := v_usuario_txt::uuid;
  PERFORM 1 FROM public.membresia m
   WHERE m.tenant_id = v_tenant AND m.usuario_id = v_usuario AND m.rol = 'dueno' AND m.desactivada_en IS NULL
   FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'cliente_eliminacion: solo un Dueño activo del estudio';
  END IF;

  PERFORM 1 FROM public.cliente k WHERE k.tenant_id = v_tenant AND k.id = p_cliente FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'cliente_eliminacion: cliente no encontrado';
  END IF;

  SELECT e.id, e.purga_en INTO v_id, v_pur
    FROM public.cliente_eliminacion e
   WHERE e.tenant_id = v_tenant AND e.cliente_id = p_cliente AND e.cancelada_en IS NULL AND e.purgada_en IS NULL
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'eliminacion_inexistente';
  END IF;
  IF v_pur <= now() THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'eliminacion_vencida';
  END IF;

  UPDATE public.cliente_eliminacion e
     SET cancelada_en = date_trunc('milliseconds', clock_timestamp()), cancelada_por = v_usuario
   WHERE e.tenant_id = v_tenant AND e.id = v_id;
  PERFORM public.auditoria_registrar(v_tenant, 'cliente.eliminacion_cancelada', p_cliente, 'cliente', p_cliente,
    jsonb_build_object('purgaEn', to_char(v_pur AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
  SELECT array_agg(m.usuario_id ORDER BY m.usuario_id) INTO v_duenos
    FROM public.membresia m WHERE m.tenant_id = v_tenant AND m.rol = 'dueno' AND m.desactivada_en IS NULL;
  PERFORM interno.notificar(v_tenant, v_duenos, 'cliente_eliminacion', p_cliente, NULL,
    jsonb_build_object('fase', 'cancelada', 'purgaEn', to_char(v_pur AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
    'cliente_eliminacion:cancelada:' || v_id::text);
END
$$;--> statement-breakpoint
ALTER FUNCTION public.cliente_eliminacion_cancelar(uuid) OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cliente_eliminacion_cancelar(uuid)
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador,
       contapp_purgador;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cliente_eliminacion_cancelar(uuid) TO contapp_backend;--> statement-breakpoint

-- ---- cliente_eliminacion_purgar (worker) ------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cliente_eliminacion_purgar(p_cliente uuid) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_uuid CONSTANT text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_tenant_txt text := nullif(current_setting('app.tenant_id', true), '');
  v_prev_tenant text := coalesce(current_setting('app.tenant_id', true), '');
  v_prev_usuario text := coalesce(current_setting('app.user_id', true), '');
  v_prev_trabajo text := coalesce(current_setting('app.trabajo_id', true), '');
  v_prev_cliente text := coalesce(current_setting('app.cliente_purga', true), '');
  v_prev_modo text := coalesce(current_setting('app.purga_modo', true), '');
  v_tenant uuid;
  v_id uuid;
  v_por uuid;
  v_pur timestamptz;
  v_purgada timestamptz;
  v_ejecutando boolean;
  v_r jsonb;
  v_duenos uuid[];
BEGIN
  IF v_tenant_txt IS NULL OR v_tenant_txt !~ v_uuid THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'cliente_eliminacion_purgar: sesion sin estudio';
  END IF;
  v_tenant := v_tenant_txt::uuid;

  -- 1. cliente (puede no existir ya: otra purga lo borró)
  PERFORM 1 FROM public.cliente k WHERE k.tenant_id = v_tenant AND k.id = p_cliente FOR UPDATE;
  -- 2. la solicitud pendiente
  SELECT e.id, e.solicitada_por, e.purga_en, e.purgada_en INTO v_id, v_por, v_pur, v_purgada
    FROM public.cliente_eliminacion e
   WHERE e.tenant_id = v_tenant AND e.cliente_id = p_cliente AND e.cancelada_en IS NULL
     FOR UPDATE;
  IF NOT FOUND THEN
    IF p_cliente IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.cliente_eliminacion e WHERE e.tenant_id = v_tenant AND e.cliente_id = p_cliente
    ) THEN
      RETURN jsonb_build_object('estado', 'cancelada', 'conteos', '{}'::jsonb);
    END IF;
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'cliente_eliminacion_purgar: sin solicitud';
  END IF;
  IF v_purgada IS NOT NULL THEN
    RETURN jsonb_build_object('estado', 'ya_purgada', 'conteos', '{}'::jsonb);
  END IF;
  IF v_pur > now() THEN
    RETURN jsonb_build_object('estado', 'no_vencida', 'conteos', '{}'::jsonb);
  END IF;
  -- 3. los trabajos del cliente (tras esperar su bloqueo se ve el estado confirmado)
  SELECT coalesce(bool_or(j.estado = 'ejecutando'), false) INTO v_ejecutando
    FROM (SELECT x.estado FROM public.job_registro x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente
           ORDER BY x.id FOR UPDATE) j;
  IF v_ejecutando THEN
    RETURN jsonb_build_object('estado', 'esperando', 'conteos', '{}'::jsonb);
  END IF;

  -- 4. purga: actor = quien solicitó; sin trabajo (la auditoría no busca un trabajo que se está borrando)
  PERFORM pg_catalog.set_config('app.user_id', v_por::text, true);
  PERFORM pg_catalog.set_config('app.trabajo_id', '', true);
  v_r := interno.cliente_purgar(p_cliente);
  PERFORM pg_catalog.set_config('app.tenant_id', v_prev_tenant, true);
  PERFORM pg_catalog.set_config('app.user_id', v_prev_usuario, true);
  PERFORM pg_catalog.set_config('app.trabajo_id', v_prev_trabajo, true);
  PERFORM pg_catalog.set_config('app.cliente_purga', v_prev_cliente, true);
  PERFORM pg_catalog.set_config('app.purga_modo', v_prev_modo, true);
  IF v_r ->> 'estado' IS DISTINCT FROM 'purgada' THEN
    RETURN jsonb_build_object('estado', 'esperando', 'conteos', '{}'::jsonb);
  END IF;

  UPDATE public.cliente_eliminacion e SET purgada_en = date_trunc('milliseconds', clock_timestamp())
   WHERE e.tenant_id = v_tenant AND e.id = v_id;
  SELECT array_agg(m.usuario_id ORDER BY m.usuario_id) INTO v_duenos
    FROM public.membresia m WHERE m.tenant_id = v_tenant AND m.rol = 'dueno' AND m.desactivada_en IS NULL;
  PERFORM interno.notificar(v_tenant, v_duenos, 'cliente_eliminacion', NULL, NULL,
    jsonb_build_object('fase', 'completada'), 'cliente_eliminacion:completada:' || v_id::text);
  RETURN jsonb_build_object('estado', 'purgada', 'conteos', coalesce(v_r -> 'conteos', '{}'::jsonb));
END
$$;--> statement-breakpoint
ALTER FUNCTION public.cliente_eliminacion_purgar(uuid) OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cliente_eliminacion_purgar(uuid)
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador,
       contapp_purgador;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cliente_eliminacion_purgar(uuid) TO contapp_worker;--> statement-breakpoint

-- ---- cliente_eliminacion_archivos_purgados (worker) -------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cliente_eliminacion_archivos_purgados(p_cliente uuid) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_uuid CONSTANT text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_tenant_txt text := nullif(current_setting('app.tenant_id', true), '');
  v_tenant uuid;
BEGIN
  IF v_tenant_txt IS NULL OR v_tenant_txt !~ v_uuid THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'cliente_eliminacion_archivos_purgados: sesion sin estudio';
  END IF;
  v_tenant := v_tenant_txt::uuid;
  IF p_cliente IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.cliente_eliminacion e WHERE e.tenant_id = v_tenant AND e.cliente_id = p_cliente
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'cliente_eliminacion_archivos_purgados: sin solicitud';
  END IF;
  UPDATE public.cliente_eliminacion e SET archivos_purgados_en = date_trunc('milliseconds', clock_timestamp())
   WHERE e.tenant_id = v_tenant AND e.cliente_id = p_cliente AND e.cancelada_en IS NULL
     AND e.purgada_en IS NOT NULL AND e.archivos_purgados_en IS NULL;
END
$$;--> statement-breakpoint
ALTER FUNCTION public.cliente_eliminacion_archivos_purgados(uuid) OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cliente_eliminacion_archivos_purgados(uuid)
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador,
       contapp_purgador;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cliente_eliminacion_archivos_purgados(uuid) TO contapp_worker;--> statement-breakpoint

-- ---- auditoria_retencion_purgar (worker) ------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.auditoria_retencion_purgar() RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_uuid CONSTANT text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_tenant_txt text := nullif(current_setting('app.tenant_id', true), '');
  v_prev_cliente text := coalesce(current_setting('app.cliente_purga', true), '');
  v_prev_modo text := coalesce(current_setting('app.purga_modo', true), '');
  v_r jsonb;
BEGIN
  IF v_tenant_txt IS NULL OR v_tenant_txt !~ v_uuid THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'auditoria_retencion_purgar: sesion sin estudio';
  END IF;
  v_r := interno.auditoria_retener();
  PERFORM pg_catalog.set_config('app.cliente_purga', v_prev_cliente, true);
  PERFORM pg_catalog.set_config('app.purga_modo', v_prev_modo, true);
  RETURN jsonb_build_object('auditoria', coalesce((v_r ->> 'auditoria')::bigint, 0),
                            'descifrado', coalesce((v_r ->> 'descifrado')::bigint, 0));
END
$$;--> statement-breakpoint
ALTER FUNCTION public.auditoria_retencion_purgar() OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.auditoria_retencion_purgar()
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador,
       contapp_purgador;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.auditoria_retencion_purgar() TO contapp_worker;
