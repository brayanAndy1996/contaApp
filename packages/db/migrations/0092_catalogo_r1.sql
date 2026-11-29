-- 0092_catalogo_r1 (spec 033, D-3, CA-6; T17, ronda adversarial 1: H-3, H-4, H-5). Sin tablas nuevas (snapshot = 0091). Repetible:
-- CREATE OR REPLACE con la misma firma, DROP TRIGGER IF EXISTS + CREATE TRIGGER y ALTER/REVOKE/GRANT idempotentes. 0090 y 0091 no se
-- editan.
--
--   H-3 · la nota aceptaba marcas bidi (U+202A–202E, U+2066–2069, U+200E/F, U+061C): se podía falsear cómo se ve en la pantalla del
--         super-admin y en el historial.
--   H-4 · la razón social y la nota aceptaban U+2028/U+2029 (y otros invisibles de formato). Mismo criterio que 0025 (a3): controles
--         C0/C1 y DEL, formato (Cf: guion suave, ancho cero, bidi, BOM, rellenos de Unicode, etiquetas) y separadores Zl/Zp. Tildes, ñ y
--         emojis de un solo carácter siguen valiendo.
--     -> auth.catalogo_crear y auth.catalogo_editar validan razón y nota con esa clase -> 22023 con el mensaje fijo de siempre. Los
--        CHECK de 0090 quedan como estaban (el esquema de Drizzle no cambia); el único camino que escribe es este par de funciones.
--   H-5 · el trigger de solo inserción del historial no cubría TRUNCATE: su dueño contapp_migrator lo vaciaba. Como auditoria (0041):
--         trigger por sentencia BEFORE UPDATE OR DELETE OR TRUNCATE además del de fila. Solo un superusuario pasa (mantenimiento);
--         `session_replication_role = replica` sigue sin dispararlos. correccion_confirmacion no es de solo inserción (no tiene ese
--         trigger), así que no aplica.

-- ---- H-3 / H-4: alta ------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION auth.catalogo_crear(
  p_token_hash bytea, p_ruc text, p_razon_social text, p_emisor_isc boolean, p_emisor_icbper boolean, p_nota text
) RETURNS SETOF public.proveedor_global
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_ruc_re CONSTANT text := '^20[0-9]{9}$';
  -- Igual que 0025: Cc, Cf y Zl/Zp (U+2028, U+2029).
  v_prohibidos CONSTANT text := '[\u0001-\u001f\u007f-\u009f­؀-؅؜۝܏࢐-࢑࣢᠎​-‏ -‮⁠-⁤⁦-⁯﻿￹-￻\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3\U0001d173-\U0001d17a\U000e0001\U000e0020-\U000e007f]';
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
         AND (char_length(p_razon_social) NOT BETWEEN 1 AND 200 OR p_razon_social ~ v_prohibidos))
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

-- ---- H-3 / H-4: edición ---------------------------------------------------------------------------------------------------------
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
         AND (char_length(p_razon_social) NOT BETWEEN 1 AND 200 OR p_razon_social ~ v_prohibidos))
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
ALTER FUNCTION auth.catalogo_editar(bytea, text, text, boolean, boolean, text, boolean, integer) OWNER TO contapp_auth;--> statement-breakpoint
REVOKE ALL ON FUNCTION
  auth.catalogo_crear(bytea, text, text, boolean, boolean, text),
  auth.catalogo_editar(bytea, text, text, boolean, boolean, text, boolean, integer)
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_migrator, contapp_enumerador,
       contapp_registrador;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION
  auth.catalogo_crear(bytea, text, text, boolean, boolean, text),
  auth.catalogo_editar(bytea, text, text, boolean, boolean, text, boolean, integer)
  TO contapp_backend;--> statement-breakpoint

-- ---- H-5: historial de solo inserción también frente a TRUNCATE ------------------------------------------------------------------
-- SECURITY INVOKER: current_user es quien escribe. En el trigger por sentencia el valor devuelto no cuenta (NULL).
CREATE OR REPLACE FUNCTION public.proveedor_global_historial_solo_insercion() RETURNS trigger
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
  RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'proveedor_global_historial: las filas no se modifican ni se borran';
END
$$;--> statement-breakpoint
ALTER FUNCTION public.proveedor_global_historial_solo_insercion() OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.proveedor_global_historial_solo_insercion()
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador;--> statement-breakpoint
DROP TRIGGER IF EXISTS proveedor_global_historial_solo_insercion ON public.proveedor_global_historial;--> statement-breakpoint
CREATE TRIGGER proveedor_global_historial_solo_insercion BEFORE UPDATE OR DELETE ON public.proveedor_global_historial
  FOR EACH ROW EXECUTE FUNCTION public.proveedor_global_historial_solo_insercion();--> statement-breakpoint
-- Por sentencia: rechaza aunque no haya filas afectadas y cubre TRUNCATE (los de fila no se disparan con TRUNCATE).
DROP TRIGGER IF EXISTS proveedor_global_historial_solo_insercion_sentencia ON public.proveedor_global_historial;--> statement-breakpoint
CREATE TRIGGER proveedor_global_historial_solo_insercion_sentencia
  BEFORE UPDATE OR DELETE OR TRUNCATE ON public.proveedor_global_historial
  FOR EACH STATEMENT EXECUTE FUNCTION public.proveedor_global_historial_solo_insercion();
