-- 0111_estudios_listar_escritura (spec 032, T22d, plan D-35). Solo SQL a mano (drizzle-kit generate --custom: el snapshot es el de
-- 0110 con id/prevId nuevos; no cambia ninguna tabla). 0001–0110 no se editan. Repetible: GRANT idempotente y DROP FUNCTION IF
-- EXISTS + CREATE de auth.estudios_listar (cambia RETURNS TABLE, como 0094).
--   auth.estudios_listar suma la columna `escritura_sire` (bandera por estudio, P-6) para que el panel de plataforma muestre el
--   interruptor «Envío a SUNAT». Misma sesión, mismo orden y mismo dueño/privilegios que 0094; el resto de columnas no cambia.
--   contapp_auth necesita SELECT de esa columna (solo tenía id y nombre): privilegio nuevo, por columna; nada más.
GRANT SELECT (escritura_sire) ON public.tenant TO contapp_auth;--> statement-breakpoint

DROP FUNCTION IF EXISTS auth.estudios_listar(bytea);--> statement-breakpoint
CREATE FUNCTION auth.estudios_listar(p_token_hash bytea)
  RETURNS TABLE (id uuid, nombre text, plan_codigo text, plan_nombre text, estado text,
                 rucs_usados integer, max_rucs integer, max_rucs_extra integer, rucs_extra_contratados integer,
                 usuarios_activos integer, max_usuarios integer, ultimo_uso timestamptz, prueba_vence_en timestamptz,
                 escritura_sire boolean)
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
           s.prueba_vence_en,
           t.escritura_sire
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
