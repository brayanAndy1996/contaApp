-- 0091_catalogo_funciones (spec 033, D-3, D-4, D-7, D-8; P-1, P-2, P-4, P-5; CA-4, CA-5, CA-6, CA-10). Funciones del catálogo global de
-- proveedores: las cuatro de plataforma `auth.catalogo_*` (el ÚNICO camino que escribe proveedor_global y su historial) y las señales
-- k-anónimas `public.catalogo_senales`. Sin tablas nuevas (snapshot = 0090). Repetible: CREATE OR REPLACE con la misma firma y
-- ALTER/REVOKE/GRANT idempotentes.
--
--   Quién llama (las cinco): primer argumento `p_token_hash bytea`, misma condición que `auth.plataforma_yo` de 0080: sesión viva (no
--   revocada, sin vencer, usada en las últimas 2 horas), alta en admin_plataforma y factor <> 'pendiente'; si no, 42501 con el mensaje
--   fijo `permiso_denegado`. Se revalida en cada llamada.
--   Errores: SQLSTATE y mensajes fijos (nunca el RUC, la razón social, la nota, ids ni estudios). Las entradas se validan con expresiones
--   regulares y rangos ANTES de escribir, con reglas al menos tan estrictas como los CHECK de 0090 (ningún 23514 ni 23505 con la fila en
--   el detalle). Sin bloques EXCEPTION ni SAVEPOINT.
--
--   auth.catalogo_listar(hash, p_busqueda, p_limite) -> SETOF proveedor_global                                       (contapp_backend)
--     22023 límite nulo o fuera de 1..200, o búsqueda de más de 200 caracteres. Búsqueda nula o vacía = todas; si no, subcadena literal
--     (sin comodines) del RUC o de la razón social, sin distinguir mayúsculas. Orden por RUC.
--   auth.catalogo_crear(hash, p_ruc, p_razon_social, p_emisor_isc, p_emisor_icbper, p_nota) -> SETOF proveedor_global (contapp_backend)
--     22023 RUC no ^20[0-9]{9}$, razón no nula fuera de 1..200 o con controles o marcas bidi, nota no nula de más de 500 o con
--     controles, marcas nulas. CA420 si el RUC ya está (activo o no). La fila nueva: activa, versión 1. Historial `creado` (antes NULL,
--     despues = la fila sin actualizada_en) con el usuario de la sesión.
--   auth.catalogo_editar(hash, p_ruc, razón, isc, icbper, nota, p_activa, p_version) -> SETOF proveedor_global       (contapp_backend)
--     Orden: 22023 (las de crear, activa o versión nulas, versión < 1) -> P0002 RUC que no está -> CA409 versión distinta. Fija todo y
--     versión + 1. Historial: `desactivado` si activa pasa de true a false, `activado` si de false a true, si no `editado`; antes y
--     despues = la fila sin actualizada_en.
--   auth.catalogo_historial(hash, p_ruc, p_limite) -> TABLE (id, ruc, accion, antes, despues, usuario_id, ocurrida_en) (contapp_backend)
--     22023 RUC no ^20[0-9]{9}$ o límite fuera de 1..200. Solo ese RUC (vacío si no está), lo más reciente primero.
--     Las cuatro: dueño contapp_auth (patrón `auth.gnd_global_*` de 0070); solo tocan la sesión, el alta y las dos tablas del catálogo.
--   auth.plataforma_vigente(hash) -> boolean                                                                        (contapp_migrator)
--     SQL STABLE, dueño contapp_auth: `EXISTS` sobre auth.plataforma_yo (misma condición). Solo la llama catalogo_senales (su dueño
--     no lee auth.sesion: RLS FORCE solo para contapp_auth). Nunca lanza ni devuelve el usuario.
--
--   public.catalogo_senales(hash) -> TABLE (ruc char(11), senal text, n integer)                                    (contapp_backend)
--     SECURITY DEFINER de contapp_migrator (no superusuario ni BYPASSRLS: la RLS FORCE de las tablas del estudio aplica dentro). La
--     sesión se valida PRIMERO, antes de cualquier set_config, con auth.plataforma_vigente (abajo). Recorre los estudios (sistema.estudios_ids, de 0018) fijando app.tenant_id a cada uno
--     con set_config LOCAL y lo devuelve a su valor al terminar (ante un error, el ROLLBACK de la transacción o del SAVEPOINT lo
--     restaura: el ajuste es local). Por estudio con suscripción `activa` de plan con precio_mensual > 0 y aporte encendido
--     (estudio_reglas_config.aportar_catalogo; sin fila = encendido, P-5) toma los (RUC, señal) DISTINTOS de regla_confirmacion de
--     reglas no eliminadas (señal = destino) y de correccion_confirmacion (señal = R-ISC | R-ICB) y los acumula en arreglos locales
--     (sin tablas temporales: el esquema pg_temp es de la sesión que llama). Devuelve solo las celdas con n >= 3 (constante v_n_min:
--     sin argumentos ni ajustes que la cambien), por RUC y señal. Nada del estudio sale de la función.

-- =================================================================================================================================
-- Plataforma (D-3): el catálogo lo edita solo el super-admin.
-- =================================================================================================================================

-- Las del catálogo (también las inactivas), por RUC.
CREATE OR REPLACE FUNCTION auth.catalogo_listar(p_token_hash bytea, p_busqueda text, p_limite integer)
  RETURNS SETOF public.proveedor_global
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_busqueda text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM auth.sesion x JOIN public.admin_plataforma a ON a.usuario_id = x.usuario_id
     WHERE x.token_hash = p_token_hash AND x.revocada_en IS NULL
       AND x.expira_absoluta > now() AND x.ultimo_uso > now() - interval '2 hours'
       AND x.factor <> 'pendiente'
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'permiso_denegado';
  END IF;
  IF p_limite IS NULL OR p_limite NOT BETWEEN 1 AND 200 OR char_length(p_busqueda) > 200 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'catalogo_listar: entradas invalidas';
  END IF;
  v_busqueda := nullif(lower(p_busqueda), '');
  RETURN QUERY
    SELECT g.* FROM public.proveedor_global g
     WHERE v_busqueda IS NULL
        OR strpos(g.ruc::text, v_busqueda) > 0
        OR strpos(lower(coalesce(g.razon_social, '')), v_busqueda) > 0
     ORDER BY g.ruc
     LIMIT p_limite;
END
$$;--> statement-breakpoint

-- Alta de un proveedor (activa, versión 1) y su fila `creado` del historial.
CREATE OR REPLACE FUNCTION auth.catalogo_crear(
  p_token_hash bytea, p_ruc text, p_razon_social text, p_emisor_isc boolean, p_emisor_icbper boolean, p_nota text
) RETURNS SETOF public.proveedor_global
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_ruc_re CONSTANT text := '^20[0-9]{9}$';
  v_razon_prohibidos CONSTANT text := '[\u0001-\u001F\u007F-\u009F؜‎‏‪-‮⁦-⁩]';
  v_nota_prohibidos CONSTANT text := '[\u0001-\u001F\u007F-\u009F]';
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
         AND (char_length(p_razon_social) NOT BETWEEN 1 AND 200 OR p_razon_social ~ v_razon_prohibidos))
     OR (p_nota IS NOT NULL AND (char_length(p_nota) > 500 OR p_nota ~ v_nota_prohibidos))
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

-- Edición con compare-and-set por versión; su fila `editado`, `activado` o `desactivado` con antes y después.
CREATE OR REPLACE FUNCTION auth.catalogo_editar(
  p_token_hash bytea, p_ruc text, p_razon_social text, p_emisor_isc boolean, p_emisor_icbper boolean, p_nota text,
  p_activa boolean, p_version integer
) RETURNS SETOF public.proveedor_global
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_ruc_re CONSTANT text := '^20[0-9]{9}$';
  v_razon_prohibidos CONSTANT text := '[\u0001-\u001F\u007F-\u009F؜‎‏‪-‮⁦-⁩]';
  v_nota_prohibidos CONSTANT text := '[\u0001-\u001F\u007F-\u009F]';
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
         AND (char_length(p_razon_social) NOT BETWEEN 1 AND 200 OR p_razon_social ~ v_razon_prohibidos))
     OR (p_nota IS NOT NULL AND (char_length(p_nota) > 500 OR p_nota ~ v_nota_prohibidos))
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

-- Historial de un RUC, lo más reciente primero.
CREATE OR REPLACE FUNCTION auth.catalogo_historial(p_token_hash bytea, p_ruc text, p_limite integer)
  RETURNS TABLE (id uuid, ruc character, accion text, antes jsonb, despues jsonb, usuario_id uuid, ocurrida_en timestamptz)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM auth.sesion x JOIN public.admin_plataforma a ON a.usuario_id = x.usuario_id
     WHERE x.token_hash = p_token_hash AND x.revocada_en IS NULL
       AND x.expira_absoluta > now() AND x.ultimo_uso > now() - interval '2 hours'
       AND x.factor <> 'pendiente'
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'permiso_denegado';
  END IF;
  IF p_ruc IS NULL OR p_ruc !~ '^20[0-9]{9}$' OR p_limite IS NULL OR p_limite NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'catalogo_historial: entradas invalidas';
  END IF;
  RETURN QUERY
    SELECT h.id, h.ruc, h.accion, h.antes, h.despues, h.usuario_id, h.ocurrida_en
      FROM public.proveedor_global_historial h
     WHERE h.ruc = p_ruc
     ORDER BY h.ocurrida_en DESC, h.id DESC
     LIMIT p_limite;
END
$$;--> statement-breakpoint

ALTER FUNCTION auth.catalogo_listar(bytea, text, integer) OWNER TO contapp_auth;--> statement-breakpoint
ALTER FUNCTION auth.catalogo_crear(bytea, text, text, boolean, boolean, text) OWNER TO contapp_auth;--> statement-breakpoint
ALTER FUNCTION auth.catalogo_editar(bytea, text, text, boolean, boolean, text, boolean, integer) OWNER TO contapp_auth;--> statement-breakpoint
ALTER FUNCTION auth.catalogo_historial(bytea, text, integer) OWNER TO contapp_auth;--> statement-breakpoint
REVOKE ALL ON FUNCTION
  auth.catalogo_listar(bytea, text, integer),
  auth.catalogo_crear(bytea, text, text, boolean, boolean, text),
  auth.catalogo_editar(bytea, text, text, boolean, boolean, text, boolean, integer),
  auth.catalogo_historial(bytea, text, integer)
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_migrator, contapp_enumerador,
       contapp_registrador;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION
  auth.catalogo_listar(bytea, text, integer),
  auth.catalogo_crear(bytea, text, text, boolean, boolean, text),
  auth.catalogo_editar(bytea, text, text, boolean, boolean, text, boolean, integer),
  auth.catalogo_historial(bytea, text, integer)
  TO contapp_backend;--> statement-breakpoint

-- =================================================================================================================================
-- Validación de la sesión de plataforma para el dueño de catalogo_senales (decisión T10, plan 033: opción B). Solo un booleano (nunca
-- el usuario) y solo para contapp_migrator, como auth.totp_activo (0082). Reusa la condición de auth.plataforma_yo (0080), cuya ACL
-- no cambia (solo contapp_backend).
-- =================================================================================================================================
CREATE OR REPLACE FUNCTION auth.plataforma_vigente(p_token_hash bytea) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM auth.plataforma_yo(p_token_hash));
$$;--> statement-breakpoint
ALTER FUNCTION auth.plataforma_vigente(bytea) OWNER TO contapp_auth;--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.plataforma_vigente(bytea)
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_enumerador, contapp_registrador;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.plataforma_vigente(bytea) TO contapp_migrator;--> statement-breakpoint

-- =================================================================================================================================
-- Señales k-anónimas (D-4): estudios DISTINTOS por (RUC, señal), solo celdas con n >= 3.
-- =================================================================================================================================
CREATE OR REPLACE FUNCTION public.catalogo_senales(p_token_hash bytea)
  RETURNS TABLE (ruc character(11), senal text, n integer)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_n_min CONSTANT integer := 3;
  v_previo text := current_setting('app.tenant_id', true);
  v_estudio uuid;
  v_cuenta boolean;
  v_rucs text[] := ARRAY[]::text[];
  v_senales text[] := ARRAY[]::text[];
BEGIN
  -- ---- Quién llama (antes de tocar ningún estudio) ----
  IF NOT coalesce(auth.plataforma_vigente(p_token_hash), false) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'permiso_denegado';
  END IF;

  -- ---- Un estudio a la vez, con su app.tenant_id (local) ----
  FOR v_estudio IN SELECT e.e FROM sistema.estudios_ids() AS e(e) LOOP
    PERFORM set_config('app.tenant_id', v_estudio::text, true);
    SELECT EXISTS (
             SELECT 1 FROM public.suscripcion s JOIN public.plan p ON p.id = s.plan_id
              WHERE s.tenant_id = v_estudio AND s.estado = 'activa' AND p.precio_mensual > 0)
       AND coalesce((SELECT k.aportar_catalogo FROM public.estudio_reglas_config k WHERE k.tenant_id = v_estudio), true)
      INTO v_cuenta;
    IF v_cuenta THEN
      SELECT v_rucs || coalesce(array_agg(d.ruc), ARRAY[]::text[]),
             v_senales || coalesce(array_agg(d.senal), ARRAY[]::text[])
        INTO v_rucs, v_senales
        FROM (
          SELECT c.ruc_proveedor AS ruc, c.destino AS senal
            FROM public.regla_confirmacion c
            JOIN public.regla_aprendida r ON r.tenant_id = c.tenant_id AND r.id = c.regla_id
           WHERE c.tenant_id = v_estudio AND r.eliminada_en IS NULL
          UNION
          SELECT k.ruc_proveedor, k.senal
            FROM public.correccion_confirmacion k
           WHERE k.tenant_id = v_estudio
        ) d;
    END IF;
  END LOOP;
  PERFORM set_config('app.tenant_id', coalesce(v_previo, ''), true);

  -- ---- Celdas con al menos v_n_min estudios, en orden fijo ----
  RETURN QUERY
    SELECT u.r::character(11), u.s, count(*)::integer
      FROM unnest(v_rucs, v_senales) AS u(r, s)
     GROUP BY u.r, u.s
    HAVING count(*) >= v_n_min
     ORDER BY u.r, u.s;
END
$$;--> statement-breakpoint
ALTER FUNCTION public.catalogo_senales(bytea) OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.catalogo_senales(bytea)
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador,
       contapp_registrador;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.catalogo_senales(bytea) TO contapp_backend;
