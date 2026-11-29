-- 0094_estudios_listar (spec 036, T2: D-1..D-6, P-1, P-2, P-5, Decisión T2). Solo SQL a mano (drizzle-kit generate --custom: el
-- snapshot es el de 0093 con id/prevId nuevos; no cambia ninguna tabla). Repetible: CREATE OR REPLACE de la auxiliar con la misma
-- firma, DROP FUNCTION IF EXISTS + CREATE de estudios_listar (cambia RETURNS TABLE, como 006 a1), ALTER OWNER, REVOKE y GRANT
-- idempotentes. 0001–0093 no se editan.
--
--   public.estudio_uso_plataforma(p_tenant)  (Decisión T2, aprobada por el usuario 2026-11-29)
--     contapp_auth no lee `cliente` ni `auditoria`. Esta SECURITY DEFINER de contapp_migrator (dueño de ambas, NOBYPASSRLS, con
--     FORCE RLS) hace como interno.uso_plan (0043): fija app.tenant_id = p_tenant con set_config LOCAL, cuenta y toma el máximo CON
--     la RLS aplicada y devuelve app.tenant_id a su valor previo (ante un error, el ROLLBACK de la transacción o del SAVEPOINT —
--     también el del bloque EXCEPTION de un llamador plpgsql— revierte el set_config). Devuelve una sola fila con dos agregados:
--       rucs_usados       clientes con archivado_at IS NULL (D-1, como el cupo: packages/db/src/planes/uso.ts).
--       ultima_auditoria  máx. de ocurrida_en de filas con persona (usuario_id IS NOT NULL) y acción fuera de `plataforma.*` (P-1):
--                         excluye las filas `sistema` y los trabajos del sistema (sin creado_por, usuario_id nulo); un trabajo
--                         lanzado por un usuario sí cuenta. Usa auditoria_fecha_idx (tenant_id, ocurrida_en DESC).
--     Ni RUC, ni razón social, ni filas salen de la función. EXECUTE solo contapp_auth (como auditoria_registrar). Privilegio nuevo:
--     solo ese EXECUTE; sin grants de tabla ni columna, políticas, USAGE de esquema ni BYPASSRLS.
--
--   auth.estudios_listar(p_token_hash)  (D-3)
--     Sesión como auth.catalogo_crear (0093) más factor <> 'pendiente' (nuevo: 42501 a la sesión pendiente; cierra la nota [029]
--     para esta función). Una sentencia (D-5): plan y suscripción como en 0024; membresías activas (D-1, P-2: sin invitaciones),
--     último uso de sesión por estudio (auth.sesion.tenant_activo) y la auxiliar por fila (LATERAL) tras validar la sesión.
--     ultimo_uso = greatest(sesión, auditoria) (greatest ignora NULL; NULL = nunca). Orden por nombre e id (P-5). Sin precios
--     (006 D8/D13) ni datos de clientes o personas (D-6). Dueño contapp_auth, search_path fijo, EXECUTE solo contapp_backend.

-- ---- Auxiliar de plataforma (Decisión T2) --------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.estudio_uso_plataforma(p_tenant uuid)
  RETURNS TABLE (rucs_usados integer, ultima_auditoria timestamptz)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_previo text := current_setting('app.tenant_id', true);
BEGIN
  IF p_tenant IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'estudio_uso_plataforma: sin estudio';
  END IF;
  PERFORM set_config('app.tenant_id', p_tenant::text, true);
  RETURN QUERY
    SELECT (SELECT count(*) FROM public.cliente c WHERE c.tenant_id = p_tenant AND c.archivado_at IS NULL)::integer,
           (SELECT max(a.ocurrida_en) FROM public.auditoria a
             WHERE a.tenant_id = p_tenant AND a.usuario_id IS NOT NULL AND a.accion NOT LIKE 'plataforma.%');
  PERFORM set_config('app.tenant_id', coalesce(v_previo, ''), true);
END
$$;--> statement-breakpoint
ALTER FUNCTION public.estudio_uso_plataforma(uuid) OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.estudio_uso_plataforma(uuid)
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_enumerador, contapp_registrador;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.estudio_uso_plataforma(uuid) TO contapp_auth;--> statement-breakpoint

-- ---- Listado de estudios de plataforma (D-3) -----------------------------------------------------------------------------------
DROP FUNCTION IF EXISTS auth.estudios_listar(bytea);--> statement-breakpoint
CREATE FUNCTION auth.estudios_listar(p_token_hash bytea)
  RETURNS TABLE (id uuid, nombre text, plan_codigo text, plan_nombre text, estado text,
                 rucs_usados integer, max_rucs integer, max_rucs_extra integer, rucs_extra_contratados integer,
                 usuarios_activos integer, max_usuarios integer, ultimo_uso timestamptz, prueba_vence_en timestamptz)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM auth.sesion x JOIN public.admin_plataforma a ON a.usuario_id = x.usuario_id
     WHERE x.token_hash = p_token_hash AND x.revocada_en IS NULL
       AND x.expira_absoluta > now() AND x.ultimo_uso > now() - interval '2 hours'
       AND x.factor <> 'pendiente'
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'permiso_denegado';
  END IF;
  RETURN QUERY
    SELECT t.id, t.nombre, p.codigo, p.nombre, s.estado,
           u.rucs_usados, p.max_rucs, p.max_rucs_extra, s.rucs_extra_contratados,
           (SELECT count(*) FROM public.membresia m WHERE m.tenant_id = t.id AND m.desactivada_en IS NULL)::integer,
           p.max_usuarios,
           greatest(ss.ultimo, u.ultima_auditoria),
           s.prueba_vence_en
      FROM public.tenant t
      LEFT JOIN public.suscripcion s ON s.tenant_id = t.id
      LEFT JOIN public.plan p ON p.id = s.plan_id
      LEFT JOIN (SELECT x.tenant_activo AS estudio, max(x.ultimo_uso) AS ultimo
                   FROM auth.sesion x WHERE x.tenant_activo IS NOT NULL GROUP BY x.tenant_activo) ss ON ss.estudio = t.id
      CROSS JOIN LATERAL public.estudio_uso_plataforma(t.id) u
     ORDER BY t.nombre, t.id;
END
$$;--> statement-breakpoint
ALTER FUNCTION auth.estudios_listar(bytea) OWNER TO contapp_auth;--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.estudios_listar(bytea) FROM PUBLIC, contapp_worker, contapp_platform, contapp_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.estudios_listar(bytea) TO contapp_backend;
