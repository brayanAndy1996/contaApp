-- 0112_escritura_sire_factor (spec 032, T23c, hallazgo H-T23-3, plan D-38). Solo SQL a mano (drizzle-kit generate --custom: el
-- snapshot es el de 0111 con id/prevId nuevos; no cambia ninguna tabla). 0001–0111 no se editan. Repetible: CREATE OR REPLACE.
--   auth.estudio_escritura_sire_fijar exigía `factor <> 'pendiente'` (aceptaba `sin_factor`); el segundo factor lo exigía solo el
--   guard `@SoloPlataforma` del backend (029 U1). Defensa en profundidad: la función ahora exige `factor = 'verificado'`, como el
--   guard. Una sesión `sin_factor` o `pendiente` recibe 42501. Mismo cuerpo, dueño y privilegios que 0106; nada más cambia.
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
     AND x.factor = 'verificado'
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
