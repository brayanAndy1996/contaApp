-- 0093_catalogo_r2 (spec 033, D-3, D-7, CA-6; T19, ronda adversarial 2: H-6, H-8, H-10, H-11). drizzle-kit generate solo cambia el
-- CHECK de acciones de `auditoria` (snapshot = 0092 + 2 acciones); lo demás es a mano. Repetible: DROP CONSTRAINT IF EXISTS + ADD,
-- CREATE OR REPLACE con la misma firma, dueño, search_path y ACL (ALTER OWNER idempotente; CREATE OR REPLACE conserva el ACL), DROP
-- TRIGGER IF EXISTS + CREATE TRIGGER. 0089–0092 no se editan.
--
--   H-6 · suscripcion_asignar y plan_editar (0025) no dejaban fila de auditoría: la premisa del límite aceptado H-1 («el cambio de
--         plan queda auditado») no era cierta.
--     -> auditoria_accion_valida suma `plataforma.suscripcion_asignada` y `plataforma.plan_editado`.
--     -> auth.suscripcion_asignar registra `plataforma.suscripcion_asignada` en el estudio (entidad suscripcion; datos: plan_id,
--        plan_codigo, plan_anterior_id, plan_anterior_codigo; null si el estudio no tenía suscripción).
--     -> auth.plan_editar registra `plataforma.plan_editado` en CADA estudio suscrito a ese plan (entidad plan; datos: plan_id,
--        plan_codigo, plan_codigo_anterior). `auditoria` exige estudio: un plan sin estudios no deja fila (no cambia a nadie).
--     El actor es el usuario de plataforma de la sesión (no un parámetro): las dos fijan app.user_id a ese usuario y app.tenant_id
--     al estudio con set_config LOCAL solo alrededor de auditoria_registrar y los devuelven a su valor (patrón de catalogo_senales,
--     0091; ante un error, el ROLLBACK de la transacción o del SAVEPOINT los revierte). Sin razón social, precios ni secretos.
--     Lo demás de 0025 queda igual (validaciones, errores y columnas devueltas; la sesión `pendiente` sigue siendo el límite
--     aceptado de 029, H-7).
--   H-8 · correccion_confirmacion no era de solo inserción para su dueño contapp_migrator (D-7). El comentario de 0092 («no es de
--         solo inserción (no tiene ese trigger), así que no aplica») describía la falta, no una decisión: D-7 la pide de solo
--         inserción.
--     -> triggers BEFORE UPDATE OR DELETE por fila y BEFORE UPDATE OR DELETE OR TRUNCATE por sentencia (cubre 0 filas visibles por
--        la RLS y TRUNCATE … CASCADE), como auditoria (0041) y el historial (0092): 42501 a todos salvo al superusuario
--        (mantenimiento); `session_replication_role = replica` sigue sin dispararlos. Ninguna FK hacia la tabla ni desde ella borra
--        en cascada (todas NO ACTION), así que ningún camino legítimo la modifica.
--   H-10 · shared aceptaba una razón social vacía que la BD rechaza (22023): ahora shared también la rechaza (min 1).
--   H-11 · una razón social sin ningún carácter visible (solo espacios, NBSP, U+3000, rellenos hangul U+115F/U+1160/U+3164/U+FFA0,
--         selectores de variante…) se veía vacía en la pantalla y en el historial.
--     -> catalogo_crear y catalogo_editar rechazan (22023, mensaje fijo) la razón social formada SOLO por White_Space y
--        Default_Ignorable_Code_Point (Unicode 17; la misma clase, explícita, que `packages/shared/src/plataforma/catalogo.ts`).
--        Basta un carácter fuera de esa clase: todo lo que 0092 admitía con al menos una letra, número o signo (tildes, ñ, emojis,
--        NFD, ancho completo) sigue valiendo; ZWJ/ZWNJ siguen fuera por ser Cf (0092, H-4). La nota no cambia (puede quedar en
--        blanco).

-- ---- H-6: acciones nuevas de auditoria (drizzle-kit generate; DROP IF EXISTS para que sea repetible) ----------------------
ALTER TABLE "auditoria" DROP CONSTRAINT IF EXISTS "auditoria_accion_valida";--> statement-breakpoint
ALTER TABLE "auditoria" ADD CONSTRAINT "auditoria_accion_valida" CHECK ("auditoria"."accion" IN ('sesion.ingreso', 'invitacion.creada', 'invitacion.revocada', 'invitacion.modificada', 'miembro.alta', 'miembro.rol_cambiado', 'miembro.desactivado', 'miembro.reactivado', 'miembro.eliminado', 'asignacion.agregada', 'asignacion.quitada', 'asignacion.tipo_cambiado', 'cliente.creado', 'cliente.editado', 'cliente.archivado', 'cliente.reactivado', 'cliente.eliminado', 'credencial.guardada', 'credencial.verificada', 'credencial.invalidada', 'credencial.descifrada', 'propuesta.cargada', 'compra.operacion', 'venta.agregada', 'venta.excluida', 'venta.restaurada', 'venta.salto_justificado', 'xml.subido', 'periodo.estado_cambiado', 'archivo.generado', 'sunat.envio', 'regla.creada', 'regla.editada', 'regla.activada', 'regla.desactivada', 'regla.eliminada', 'estudio.regla_motor', 'estudio.aporte_catalogo', 'compra.historial', 'buzon.captura_solicitada', 'buzon.apertura_solicitada', 'buzon.contenido_visto', 'buzon.adjunto_descargado', 'buzon.contenido_obtenido', 'buzon.atendido', 'buzon.atencion_deshecha', 'regla.historial_importado', 'regla.candidata_descartada', 'prorrata.declaraciones_obtenidas', 'prorrata.mes_manual_guardado', 'prorrata.mes_manual_eliminado', 'prorrata.usada_guardada', 'gnd.palabra_agregada', 'gnd.palabra_desactivada', 'gnd.palabra_reactivada', 'gnd.palabra_aprendida', 'gnd.global_desactivada', 'gnd.global_reactivada', 'gnd.umbral_cambiado', 'gnd.categorias_cliente', 'correo.preferencia_cambiada', 'rol.creado', 'rol.editado', 'rol.eliminado', 'ventas.cruce_solicitado', 'ventas.cruce_ejecutado', 'plataforma.suscripcion_asignada', 'plataforma.plan_editado'));

-- ---- H-8: correccion_confirmacion de solo inserción también para su dueño ------------------------------------------------------
-- SECURITY INVOKER: current_user es quien escribe. En el trigger por sentencia el valor devuelto no cuenta (NULL).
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
  RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'correccion_confirmacion: las filas no se modifican ni se borran';
END
$$;--> statement-breakpoint
ALTER FUNCTION public.correccion_confirmacion_solo_insercion() OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.correccion_confirmacion_solo_insercion()
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador;--> statement-breakpoint
DROP TRIGGER IF EXISTS correccion_confirmacion_solo_insercion ON public.correccion_confirmacion;--> statement-breakpoint
CREATE TRIGGER correccion_confirmacion_solo_insercion BEFORE UPDATE OR DELETE ON public.correccion_confirmacion
  FOR EACH ROW EXECUTE FUNCTION public.correccion_confirmacion_solo_insercion();--> statement-breakpoint
-- Por sentencia: rechaza aunque la RLS deje 0 filas visibles y cubre TRUNCATE (también el que llega por CASCADE).
DROP TRIGGER IF EXISTS correccion_confirmacion_solo_insercion_sentencia ON public.correccion_confirmacion;--> statement-breakpoint
CREATE TRIGGER correccion_confirmacion_solo_insercion_sentencia
  BEFORE UPDATE OR DELETE OR TRUNCATE ON public.correccion_confirmacion
  FOR EACH STATEMENT EXECUTE FUNCTION public.correccion_confirmacion_solo_insercion();--> statement-breakpoint

-- ---- H-6: plan_editar auditado ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION auth.plan_editar(
  p_token_hash bytea, p_plan_id uuid, p_codigo text, p_nombre text, p_precio_mensual numeric,
  p_precio_anual numeric, p_max_rucs integer, p_max_usuarios integer, p_precio_ruc_extra numeric,
  p_max_rucs_extra integer, p_frecuencia_buzon_min integer, p_features jsonb, p_activo boolean)
  RETURNS SETOF public.plan
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v public.plan%ROWTYPE;
  v_usuario uuid;
  v_codigo_anterior text;
  v_estudio uuid;
  v_tenant_previo text;
  v_usuario_previo text;
BEGIN
  SELECT x.usuario_id INTO v_usuario FROM auth.sesion x JOIN public.admin_plataforma a ON a.usuario_id = x.usuario_id
   WHERE x.token_hash = p_token_hash AND x.revocada_en IS NULL
     AND x.expira_absoluta > now() AND x.ultimo_uso > now() - interval '2 hours'
   LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'permiso_denegado';
  END IF;
  IF p_precio_mensual IN ('NaN', 'Infinity', '-Infinity') OR p_precio_anual IN ('NaN', 'Infinity', '-Infinity')
     OR p_precio_ruc_extra IN ('NaN', 'Infinity', '-Infinity') THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'valor_invalido';
  END IF;
  IF p_precio_mensual <> round(p_precio_mensual, 2) OR p_precio_anual <> round(p_precio_anual, 2)
     OR p_precio_ruc_extra <> round(p_precio_ruc_extra, 2) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'valor_invalido';
  END IF;
  SELECT x.codigo INTO v_codigo_anterior FROM public.plan x WHERE x.id = p_plan_id FOR UPDATE;
  UPDATE public.plan AS x
     SET codigo = p_codigo, nombre = p_nombre, precio_mensual = p_precio_mensual, precio_anual = p_precio_anual,
         max_rucs = p_max_rucs, max_usuarios = p_max_usuarios, precio_ruc_extra = p_precio_ruc_extra,
         max_rucs_extra = p_max_rucs_extra, frecuencia_buzon_min = p_frecuencia_buzon_min,
         features = p_features, activo = p_activo, updated_at = now()
   WHERE x.id = p_plan_id
  RETURNING x.* INTO v;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'no_encontrado';
  END IF;
  -- H-6: una fila por estudio suscrito al plan, con el usuario de plataforma como actor.
  v_tenant_previo := current_setting('app.tenant_id', true);
  v_usuario_previo := current_setting('app.user_id', true);
  PERFORM set_config('app.user_id', v_usuario::text, true);
  FOR v_estudio IN SELECT s.tenant_id FROM public.suscripcion s WHERE s.plan_id = v.id ORDER BY s.tenant_id LOOP
    PERFORM set_config('app.tenant_id', v_estudio::text, true);
    PERFORM public.auditoria_registrar(v_estudio, 'plataforma.plan_editado', NULL, 'plan', v.id,
      jsonb_build_object('plan_id', v.id, 'plan_codigo', v.codigo, 'plan_codigo_anterior', v_codigo_anterior), v_usuario);
  END LOOP;
  PERFORM set_config('app.tenant_id', coalesce(v_tenant_previo, ''), true);
  PERFORM set_config('app.user_id', coalesce(v_usuario_previo, ''), true);
  RETURN NEXT v;
END
$$;--> statement-breakpoint

-- ---- H-6: suscripcion_asignar auditada -------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION auth.suscripcion_asignar(p_token_hash bytea, p_tenant_id uuid, p_plan_id uuid,
                                                    p_rucs_extra integer)
  RETURNS TABLE (tenant_id uuid, plan_id uuid, plan_codigo text, plan_nombre text, estado text,
                 rucs_extra_contratados integer)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  p public.plan%ROWTYPE;
  v_estado text;
  v_usuario uuid;
  v_suscripcion uuid;
  v_plan_anterior uuid;
  v_codigo_anterior text;
  v_tenant_previo text;
  v_usuario_previo text;
BEGIN
  SELECT x.usuario_id INTO v_usuario FROM auth.sesion x JOIN public.admin_plataforma a ON a.usuario_id = x.usuario_id
   WHERE x.token_hash = p_token_hash AND x.revocada_en IS NULL
     AND x.expira_absoluta > now() AND x.ultimo_uso > now() - interval '2 hours'
   LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'permiso_denegado';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.tenant t WHERE t.id = p_tenant_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'no_encontrado';
  END IF;
  SELECT * INTO p FROM public.plan x WHERE x.id = p_plan_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'no_encontrado';
  END IF;
  IF NOT p.activo THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'plan_inactivo';
  END IF;
  IF p_rucs_extra > p.max_rucs_extra THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'extra_sobre_tope';
  END IF;
  SELECT s.plan_id, x.codigo INTO v_plan_anterior, v_codigo_anterior
    FROM public.suscripcion s JOIN public.plan x ON x.id = s.plan_id
   WHERE s.tenant_id = p_tenant_id;
  INSERT INTO public.suscripcion AS s (tenant_id, plan_id, estado, prueba_vence_en, rucs_extra_contratados)
  VALUES (p_tenant_id, p.id, 'activa', NULL, p_rucs_extra)
  ON CONFLICT (tenant_id) DO UPDATE
    SET plan_id = EXCLUDED.plan_id, rucs_extra_contratados = EXCLUDED.rucs_extra_contratados, updated_at = now()
  RETURNING s.estado, s.id INTO v_estado, v_suscripcion;
  -- H-6: el usuario de plataforma como actor, en el estudio asignado.
  v_tenant_previo := current_setting('app.tenant_id', true);
  v_usuario_previo := current_setting('app.user_id', true);
  PERFORM set_config('app.user_id', v_usuario::text, true);
  PERFORM set_config('app.tenant_id', p_tenant_id::text, true);
  PERFORM public.auditoria_registrar(p_tenant_id, 'plataforma.suscripcion_asignada', NULL, 'suscripcion', v_suscripcion,
    jsonb_build_object('plan_id', p.id, 'plan_codigo', p.codigo,
                       'plan_anterior_id', v_plan_anterior, 'plan_anterior_codigo', v_codigo_anterior), v_usuario);
  PERFORM set_config('app.tenant_id', coalesce(v_tenant_previo, ''), true);
  PERFORM set_config('app.user_id', coalesce(v_usuario_previo, ''), true);
  RETURN QUERY SELECT p_tenant_id, p.id, p.codigo, p.nombre, v_estado, p_rucs_extra;
END
$$;--> statement-breakpoint
ALTER FUNCTION auth.plan_editar(bytea, uuid, text, text, numeric, numeric, integer, integer, numeric, integer, integer, jsonb, boolean) OWNER TO contapp_auth;--> statement-breakpoint
ALTER FUNCTION auth.suscripcion_asignar(bytea, uuid, uuid, integer) OWNER TO contapp_auth;--> statement-breakpoint

-- ---- H-11: alta ------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION auth.catalogo_crear(
  p_token_hash bytea, p_ruc text, p_razon_social text, p_emisor_isc boolean, p_emisor_icbper boolean, p_nota text
) RETURNS SETOF public.proveedor_global
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_ruc_re CONSTANT text := '^20[0-9]{9}$';
  -- Igual que 0025: Cc, Cf y Zl/Zp (U+2028, U+2029).
  v_prohibidos CONSTANT text := '[\u0001-\u001f\u007f-\u009f­؀-؅؜۝܏࢐-࢑࣢᠎​-‏ -‮⁠-⁤⁦-⁯﻿￹-￻\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]';
  -- H-11: solo White_Space y Default_Ignorable_Code_Point (Unicode 17), la misma clase que shared (RELLENO_INVISIBLE).
  v_solo_relleno CONSTANT text := '^[\u0009-\u000d\u0020\u00a0\u00ad\u034f\u061c\u115f-\u1160\u1680\u17b4-\u17b5\u180b-\u180f\u2000-\u200f\u2028-\u202f\u205f-\u206f\u3000\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufff8\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0000-\U000e0fff]*$';
  v_usuario uuid;
  v public.proveedor_global%ROWTYPE;
BEGIN
  SELECT x.usuario_id INTO v_usuario FROM auth.sesion x JOIN public.admin_plataforma a ON a.usuario_id = x.usuario_id
   WHERE x.token_hash = p_token_hash AND x.revocada_en IS NULL
     AND x.expira_absoluta > now() AND x.ultimo_uso > now() - interval '2 hours'
     AND x.factor <> 'pendiente';
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'permiso_denegado';
  END IF;
  IF p_ruc IS NULL OR p_ruc !~ v_ruc_re
     OR (p_razon_social IS NOT NULL
         AND (char_length(p_razon_social) NOT BETWEEN 1 AND 200 OR p_razon_social ~ v_prohibidos
              OR p_razon_social ~ v_solo_relleno))
     OR (p_nota IS NOT NULL AND (char_length(p_nota) > 500 OR p_nota ~ v_prohibidos))
     OR p_emisor_isc IS NULL OR p_emisor_icbper IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'catalogo_crear: entradas invalidas';
  END IF;
  INSERT INTO public.proveedor_global AS n (ruc, razon_social, emisor_isc, emisor_icbper, nota, activa, version, actualizada_en)
  VALUES (p_ruc, p_razon_social, p_emisor_isc, p_emisor_icbper, p_nota, true, 1, clock_timestamp())
  ON CONFLICT (ruc) DO NOTHING
  RETURNING n.* INTO v;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'CA420', MESSAGE = 'catalogo_crear: el proveedor ya existe';
  END IF;
  INSERT INTO public.proveedor_global_historial (ruc, accion, antes, despues, usuario_id, ocurrida_en)
  VALUES (v.ruc, 'creado', NULL, to_jsonb(v) - 'actualizada_en', v_usuario, clock_timestamp());
  RETURN NEXT v;
END
$$;--> statement-breakpoint

-- ---- H-11: edición ---------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION auth.catalogo_editar(
  p_token_hash bytea, p_ruc text, p_razon_social text, p_emisor_isc boolean, p_emisor_icbper boolean, p_nota text,
  p_activa boolean, p_version integer
) RETURNS SETOF public.proveedor_global
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_ruc_re CONSTANT text := '^20[0-9]{9}$';
  -- Igual que 0025: Cc, Cf y Zl/Zp (U+2028, U+2029).
  v_prohibidos CONSTANT text := '[\u0001-\u001f\u007f-\u009f­؀-؅؜۝܏࢐-࢑࣢᠎​-‏ -‮⁠-⁤⁦-⁯﻿￹-￻\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]';
  -- H-11: solo White_Space y Default_Ignorable_Code_Point (Unicode 17), la misma clase que shared (RELLENO_INVISIBLE).
  v_solo_relleno CONSTANT text := '^[\u0009-\u000d\u0020\u00a0\u00ad\u034f\u061c\u115f-\u1160\u1680\u17b4-\u17b5\u180b-\u180f\u2000-\u200f\u2028-\u202f\u205f-\u206f\u3000\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufff8\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0000-\U000e0fff]*$';
  v_usuario uuid;
  v_antes public.proveedor_global%ROWTYPE;
  v public.proveedor_global%ROWTYPE;
  v_accion text;
BEGIN
  SELECT x.usuario_id INTO v_usuario FROM auth.sesion x JOIN public.admin_plataforma a ON a.usuario_id = x.usuario_id
   WHERE x.token_hash = p_token_hash AND x.revocada_en IS NULL
     AND x.expira_absoluta > now() AND x.ultimo_uso > now() - interval '2 hours'
     AND x.factor <> 'pendiente';
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'permiso_denegado';
  END IF;
  IF p_ruc IS NULL OR p_ruc !~ v_ruc_re
     OR (p_razon_social IS NOT NULL
         AND (char_length(p_razon_social) NOT BETWEEN 1 AND 200 OR p_razon_social ~ v_prohibidos
              OR p_razon_social ~ v_solo_relleno))
     OR (p_nota IS NOT NULL AND (char_length(p_nota) > 500 OR p_nota ~ v_prohibidos))
     OR p_emisor_isc IS NULL OR p_emisor_icbper IS NULL
     OR p_activa IS NULL OR p_version IS NULL OR p_version < 1 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'catalogo_editar: entradas invalidas';
  END IF;
  SELECT g.* INTO v_antes FROM public.proveedor_global g WHERE g.ruc = p_ruc FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'catalogo_editar: proveedor no encontrado';
  END IF;
  IF v_antes.version <> p_version THEN
    RAISE EXCEPTION USING ERRCODE = 'CA409', MESSAGE = 'catalogo_editar: el proveedor cambio';
  END IF;
  UPDATE public.proveedor_global AS g
     SET razon_social = p_razon_social, emisor_isc = p_emisor_isc, emisor_icbper = p_emisor_icbper, nota = p_nota,
         activa = p_activa, version = p_version + 1, actualizada_en = clock_timestamp()
   WHERE g.ruc = p_ruc
  RETURNING g.* INTO v;
  v_accion := CASE
    WHEN v_antes.activa AND NOT v.activa THEN 'desactivado'
    WHEN NOT v_antes.activa AND v.activa THEN 'activado'
    ELSE 'editado'
  END;
  INSERT INTO public.proveedor_global_historial (ruc, accion, antes, despues, usuario_id, ocurrida_en)
  VALUES (v.ruc, v_accion, to_jsonb(v_antes) - 'actualizada_en', to_jsonb(v) - 'actualizada_en', v_usuario, clock_timestamp());
  RETURN NEXT v;
END
$$;--> statement-breakpoint

ALTER FUNCTION auth.catalogo_crear(bytea, text, text, boolean, boolean, text) OWNER TO contapp_auth;--> statement-breakpoint
ALTER FUNCTION auth.catalogo_editar(bytea, text, text, boolean, boolean, text, boolean, integer) OWNER TO contapp_auth;
