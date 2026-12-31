-- 0118_buzon_lectura_completa (antes 0117; renumerada al fusionar main, cuya 0117 es de la spec 072) (spec 075, D-1, D-4, D-5; plan «Contratos»). Casilla «Activar buzón» del cliente y aperturas automáticas
-- de la revisión. 0001–0117 no se editan. DDL de drizzle-kit, reordenado (el NOT VALID es a mano); el resto, a mano y repetible.
--   cliente        buzon_lectura_completa (NOT NULL DEFAULT false), buzon_lectura_por (FK usuario ON DELETE SET NULL: borrar a quien la
--                  activó no la apaga) y buzon_lectura_en. CHECK cliente_buzon_lectura_coherente: activa si y solo si tiene cuándo.
--   cliente_lectura_buzon_guarda  BEFORE UPDATE (42501): solo contapp_backend cambia esas 3 columnas (el worker tiene UPDATE de tabla en
--                  cliente desde 0002). Única excepción: la acción de la FK, que corre como dueño de la tabla y solo pone `por` en NULL.
--   auditoría      buzon.lectura_activada / buzon.lectura_desactivada {antes, despues}: una rama más de auditoria_capturar_cliente
--                  (0045, mismo cuerpo), actor app.user_id. Repetir la misma casilla no escribe fila.
--   buzon_mensaje  apertura_auto_fallida_en (fallo determinista de una apertura automática; deja de ser candidato). UPDATE de esa
--                  columna para contapp_worker; buzon_mensaje_inmutable no la nombra. Sin función de encolado.
--   permiso        buzon.autorizar_lectura (tras buzon.atender; requiere buzon.ver y clientes.ver): rol_permiso_catalogo,
--                  acceso.permisos_asignables (25: Dueño 26 con plan.gestionar, Administrador 25) y acceso.combinacion_valida (26 reglas).
--                  Contador, Asistente y Lectura no lo reciben (acceso.permisos_sistema no cambia).
-- Costo: las columnas nuevas no reescriben ninguna fila (default constante o NULL). El CHECK y la FK de cliente recorren cliente una vez
-- (una fila por cliente, milisegundos) con un bloqueo breve en cliente y usuario; rol_permiso, igual. El CHECK de auditoria se crea
-- NOT VALID: la lista solo crece y no hace falta recorrer el registro; rige para toda fila nueva.
-- La versión anterior de la app puede seguir en marcha: no nombra las columnas. Volver atrás es seguro mientras ningún rol propio tenga
-- el permiso nuevo y ningún cliente la casilla activa (la app vieja no la mostraría). Las columnas se quedan.
ALTER TABLE "cliente" ADD COLUMN "buzon_lectura_completa" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "cliente" ADD COLUMN "buzon_lectura_por" uuid;--> statement-breakpoint
ALTER TABLE "cliente" ADD COLUMN "buzon_lectura_en" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "cliente" ADD CONSTRAINT "cliente_buzon_lectura_coherente" CHECK ("cliente"."buzon_lectura_completa" = ("cliente"."buzon_lectura_en" is not null));--> statement-breakpoint
ALTER TABLE "cliente" ADD CONSTRAINT "cliente_buzon_lectura_por_usuario_id_fk" FOREIGN KEY ("buzon_lectura_por") REFERENCES "public"."usuario"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "buzon_mensaje" ADD COLUMN "apertura_auto_fallida_en" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "rol_permiso" DROP CONSTRAINT "rol_permiso_catalogo";--> statement-breakpoint
ALTER TABLE "rol_permiso" ADD CONSTRAINT "rol_permiso_catalogo" CHECK ("rol_permiso"."permiso" IN ('estudio.configurar', 'usuarios.ver', 'usuarios.gestionar', 'roles.gestionar', 'clientes.ver', 'clientes.crear', 'clientes.editar', 'clientes.archivar', 'clientes.asignar', 'credenciales.editar', 'sire.descargar', 'sire.clasificar', 'sire.aprobar_generar', 'sire.enviar', 'ajustes.crear', 'ajustes.generar', 'buzon.ver', 'buzon.marcar_leido', 'buzon.atender', 'buzon.autorizar_lectura', 'reglas.ver', 'reglas.gestionar', 'prorrata.ver', 'prorrata.gestionar', 'auditoria.ver'));--> statement-breakpoint
ALTER TABLE "auditoria" DROP CONSTRAINT "auditoria_accion_valida";--> statement-breakpoint
ALTER TABLE "auditoria" ADD CONSTRAINT "auditoria_accion_valida" CHECK ("auditoria"."accion" IN ('sesion.ingreso', 'invitacion.creada', 'invitacion.revocada', 'invitacion.modificada', 'miembro.alta', 'miembro.rol_cambiado', 'miembro.desactivado', 'miembro.reactivado', 'miembro.eliminado', 'asignacion.agregada', 'asignacion.quitada', 'asignacion.tipo_cambiado', 'cliente.creado', 'cliente.editado', 'cliente.archivado', 'cliente.reactivado', 'cliente.eliminado', 'credencial.guardada', 'credencial.verificada', 'credencial.invalidada', 'credencial.descifrada', 'propuesta.cargada', 'compra.operacion', 'venta.agregada', 'venta.excluida', 'venta.restaurada', 'venta.salto_justificado', 'xml.subido', 'periodo.estado_cambiado', 'archivo.generado', 'sunat.envio', 'regla.creada', 'regla.editada', 'regla.activada', 'regla.desactivada', 'regla.eliminada', 'estudio.regla_motor', 'estudio.aporte_catalogo', 'compra.historial', 'buzon.captura_solicitada', 'buzon.apertura_solicitada', 'buzon.contenido_visto', 'buzon.adjunto_descargado', 'buzon.contenido_obtenido', 'buzon.atendido', 'buzon.atencion_deshecha', 'regla.historial_importado', 'regla.candidata_descartada', 'prorrata.declaraciones_obtenidas', 'prorrata.mes_manual_guardado', 'prorrata.mes_manual_eliminado', 'prorrata.usada_guardada', 'gnd.palabra_agregada', 'gnd.palabra_desactivada', 'gnd.palabra_reactivada', 'gnd.palabra_aprendida', 'gnd.global_desactivada', 'gnd.global_reactivada', 'gnd.umbral_cambiado', 'gnd.categorias_cliente', 'correo.preferencia_cambiada', 'rol.creado', 'rol.editado', 'rol.eliminado', 'ventas.cruce_solicitado', 'ventas.cruce_ejecutado', 'plataforma.suscripcion_asignada', 'plataforma.plan_editado', 'cliente.eliminacion_solicitada', 'cliente.eliminacion_cancelada', 'compras.propuesta_importada', 'venta.datos_sunat_editados', 'envio.preparado', 'envio.confirmado', 'envio.ticket_recibido', 'envio.finalizado', 'envio.incierto', 'envio.verificado', 'envio.propuesta_aceptada', 'envio.preliminar_registrado', 'plataforma.escritura_cambiada', 'venta.corregida', 'buzon.lectura_activada', 'buzon.lectura_desactivada')) NOT VALID;--> statement-breakpoint

-- ---- Guarda: solo contapp_backend cambia la casilla ------------------------------------------------------------------------
-- SECURITY INVOKER: current_user es quien escribe (withTenant hace SET LOCAL ROLE). La acción ON DELETE SET NULL de la FK corre como
-- dueño de `cliente` y solo vacía `por`: se permite ese caso y ningún otro.
CREATE OR REPLACE FUNCTION public.cliente_lectura_buzon_guarda() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF current_user = 'contapp_backend' THEN
    RETURN NEW;
  END IF;
  IF NEW.buzon_lectura_por IS NULL AND OLD.buzon_lectura_por IS NOT NULL
     AND (NEW.buzon_lectura_completa, NEW.buzon_lectura_en) IS NOT DISTINCT FROM (OLD.buzon_lectura_completa, OLD.buzon_lectura_en)
     AND current_user = (SELECT pg_catalog.pg_get_userbyid(c.relowner) FROM pg_catalog.pg_class c WHERE c.oid = TG_RELID)
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'cliente: la lectura completa del buzón solo la cambia el estudio';
END
$$;--> statement-breakpoint
ALTER FUNCTION public.cliente_lectura_buzon_guarda() OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cliente_lectura_buzon_guarda() FROM PUBLIC;--> statement-breakpoint
DROP TRIGGER IF EXISTS cliente_lectura_buzon_guarda ON public.cliente;--> statement-breakpoint
CREATE TRIGGER cliente_lectura_buzon_guarda BEFORE UPDATE ON public.cliente
  FOR EACH ROW WHEN ((NEW.buzon_lectura_completa, NEW.buzon_lectura_por, NEW.buzon_lectura_en) IS DISTINCT FROM
                     (OLD.buzon_lectura_completa, OLD.buzon_lectura_por, OLD.buzon_lectura_en))
  EXECUTE FUNCTION public.cliente_lectura_buzon_guarda();--> statement-breakpoint

-- ---- Auditoría: cliente.* (0045) + buzon.lectura_activada / desactivada ------------------------------------------------------
-- Mismo cuerpo que 0045; la rama nueva va al final. `cambios` de cliente.editado no nombra las columnas de la casilla.
CREATE OR REPLACE FUNCTION public.auditoria_capturar_cliente() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_viejo jsonb;
  v_nuevo jsonb;
  v_cambios jsonb := '{}'::jsonb;
  c text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.auditoria_registrar(NEW.tenant_id, 'cliente.creado', NEW.id, 'cliente', NEW.id,
      jsonb_build_object('origen',
        CASE WHEN current_setting('app.origen_cliente', true) = 'importacion' THEN 'importacion' ELSE 'manual' END));
    RETURN NULL;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM public.auditoria_registrar(OLD.tenant_id, 'cliente.eliminado', OLD.id, 'cliente', OLD.id, '{}'::jsonb);
    RETURN NULL;
  END IF;
  v_viejo := to_jsonb(OLD);
  v_nuevo := to_jsonb(NEW);
  FOREACH c IN ARRAY ARRAY['ruc', 'razon_social', 'estado_contribuyente', 'condicion_contribuyente', 'regimen', 'zona',
                           'ventas_exoneradas', 'ventas_mixtas', 'moneda_habitual'] LOOP
    IF (v_viejo -> c) IS DISTINCT FROM (v_nuevo -> c) THEN
      v_cambios := v_cambios || jsonb_build_object(c, jsonb_build_array(v_viejo -> c, v_nuevo -> c));
    END IF;
  END LOOP;
  IF v_cambios <> '{}'::jsonb THEN
    PERFORM public.auditoria_registrar(NEW.tenant_id, 'cliente.editado', NEW.id, 'cliente', NEW.id,
      jsonb_build_object('cambios', v_cambios));
  END IF;
  IF OLD.archivado_at IS NULL AND NEW.archivado_at IS NOT NULL THEN
    PERFORM public.auditoria_registrar(NEW.tenant_id, 'cliente.archivado', NEW.id, 'cliente', NEW.id, '{}'::jsonb);
  ELSIF OLD.archivado_at IS NOT NULL AND NEW.archivado_at IS NULL THEN
    PERFORM public.auditoria_registrar(NEW.tenant_id, 'cliente.reactivado', NEW.id, 'cliente', NEW.id, '{}'::jsonb);
  END IF;
  IF NEW.buzon_lectura_completa IS DISTINCT FROM OLD.buzon_lectura_completa THEN
    PERFORM public.auditoria_registrar(NEW.tenant_id,
      CASE WHEN NEW.buzon_lectura_completa THEN 'buzon.lectura_activada' ELSE 'buzon.lectura_desactivada' END,
      NEW.id, 'cliente', NEW.id,
      jsonb_build_object('antes', OLD.buzon_lectura_completa, 'despues', NEW.buzon_lectura_completa));
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint

-- ---- buzon_mensaje: la marca de fallo es del worker ---------------------------------------------------------------------------
GRANT UPDATE (apertura_auto_fallida_en) ON public.buzon_mensaje TO contapp_worker;--> statement-breakpoint

-- ---- Permiso buzon.autorizar_lectura (como sire.enviar en 0106) ---------------------------------------------------------------
-- Catálogo de roles propios (25, en el orden del catálogo de shared) y las reglas U3 buzon.autorizar_lectura -> buzon.ver y
-- -> clientes.ver. Dueño y Administrador lo reciben por acceso.permisos_sistema; Contador, Asistente y Lectura no.
CREATE OR REPLACE FUNCTION acceso.permisos_asignables() RETURNS text[]
  LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT ARRAY['estudio.configurar', 'usuarios.ver', 'usuarios.gestionar', 'roles.gestionar', 'clientes.ver', 'clientes.crear',
               'clientes.editar', 'clientes.archivar', 'clientes.asignar', 'credenciales.editar', 'sire.descargar', 'sire.clasificar',
               'sire.aprobar_generar', 'sire.enviar', 'ajustes.crear', 'ajustes.generar', 'buzon.ver', 'buzon.marcar_leido',
               'buzon.atender', 'buzon.autorizar_lectura', 'reglas.ver', 'reglas.gestionar', 'prorrata.ver', 'prorrata.gestionar',
               'auditoria.ver']::text[]
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION acceso.combinacion_valida(p_permisos text[]) RETURNS boolean
  LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT NOT EXISTS (
    SELECT 1
      FROM (VALUES ('usuarios.gestionar', 'usuarios.ver'), ('roles.gestionar', 'usuarios.ver'), ('buzon.marcar_leido', 'buzon.ver'),
                   ('buzon.atender', 'buzon.ver'), ('buzon.autorizar_lectura', 'buzon.ver'), ('reglas.gestionar', 'reglas.ver'),
                   ('prorrata.gestionar', 'prorrata.ver'), ('clientes.crear', 'clientes.ver'), ('clientes.editar', 'clientes.ver'),
                   ('clientes.archivar', 'clientes.ver'), ('clientes.asignar', 'clientes.ver'), ('credenciales.editar', 'clientes.ver'),
                   ('sire.descargar', 'clientes.ver'), ('sire.clasificar', 'clientes.ver'), ('sire.aprobar_generar', 'clientes.ver'),
                   ('sire.enviar', 'clientes.ver'), ('ajustes.crear', 'clientes.ver'), ('ajustes.generar', 'clientes.ver'),
                   ('buzon.ver', 'clientes.ver'), ('buzon.marcar_leido', 'clientes.ver'), ('buzon.atender', 'clientes.ver'),
                   ('buzon.autorizar_lectura', 'clientes.ver'), ('reglas.ver', 'clientes.ver'), ('reglas.gestionar', 'clientes.ver'),
                   ('prorrata.ver', 'clientes.ver'), ('prorrata.gestionar', 'clientes.ver'))
           AS r (permiso, requiere)
     WHERE r.permiso = ANY (coalesce(p_permisos, '{}'::text[])) AND NOT (r.requiere = ANY (coalesce(p_permisos, '{}'::text[])))
  )
$$;--> statement-breakpoint
ALTER FUNCTION acceso.permisos_asignables() OWNER TO contapp_migrator;--> statement-breakpoint
ALTER FUNCTION acceso.combinacion_valida(text[]) OWNER TO contapp_migrator;
