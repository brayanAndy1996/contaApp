-- 0099_compras_importacion_auditoria_r1 (spec 044 · T7, ronda adversarial 1). Repetible; 0001–0098 no se editan.
--   H-044-1-6 (baja): compras_importacion_auditar aceptaba el mismo trabajo cualquier número de veces (dos filas
--     compras.propuesta_importada para una sola importación). CREATE OR REPLACE con la misma firma, dueño contapp_migrator, SECURITY
--     DEFINER, search_path fijo y EXECUTE solo contapp_backend; mismas validaciones y errores de 0098 y, al final, 23505 si ese
--     trabajo ya tiene su fila compras.propuesta_importada en el estudio. Un candado de transacción por trabajo
--     (pg_advisory_xact_lock) serializa dos llamadas simultáneas con el mismo trabajo, así que la segunda ve la fila de la primera.

CREATE OR REPLACE FUNCTION public.compras_importacion_auditar(p_cliente uuid, p_periodo char(6), p_trabajo uuid) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_uuid CONSTANT text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_tenant_txt text := nullif(current_setting('app.tenant_id', true), '');
  v_usuario_txt text := nullif(current_setting('app.user_id', true), '');
  v_tenant uuid;
  v_usuario uuid;
  v_periodo text;
BEGIN
  IF v_tenant_txt IS NULL OR v_tenant_txt !~ v_uuid OR v_usuario_txt IS NULL OR v_usuario_txt !~ v_uuid THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'compras_importacion_auditar: sesion sin estudio o sin usuario';
  END IF;
  v_tenant := v_tenant_txt::uuid;
  v_usuario := v_usuario_txt::uuid;

  IF p_cliente IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.cliente k WHERE k.tenant_id = v_tenant AND k.id = p_cliente
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'compras_importacion_auditar: cliente no encontrado';
  END IF;

  v_periodo := p_periodo::text;
  IF v_periodo IS NULL OR v_periodo !~ '^[0-9]{4}(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'compras_importacion_auditar: periodo invalido';
  END IF;

  IF p_trabajo IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.job_registro j
     WHERE j.id = p_trabajo AND j.tenant_id = v_tenant AND j.cliente_id = p_cliente
       AND j.tipo = 'sire.propuesta.importar' AND j.creado_por = v_usuario
       AND j.parametros ->> 'periodo' = v_periodo AND j.parametros ->> 'libro' = 'compras'
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'compras_importacion_auditar: trabajo no encontrado';
  END IF;

  -- Una vez por trabajo: el candado serializa dos llamadas con el mismo trabajo hasta el fin de la transacción que audita primero.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('compras_importacion_auditar:' || p_trabajo::text, 0));
  IF EXISTS (
    SELECT 1 FROM public.auditoria a
     WHERE a.tenant_id = v_tenant AND a.accion = 'compras.propuesta_importada' AND a.entidad = 'trabajo' AND a.entidad_id = p_trabajo
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'compras_importacion_auditar: trabajo ya auditado';
  END IF;

  PERFORM public.auditoria_registrar(v_tenant, 'compras.propuesta_importada', p_cliente, 'trabajo', p_trabajo,
    jsonb_build_object('periodo', v_periodo, 'trabajoId', p_trabajo));
END
$$;--> statement-breakpoint
ALTER FUNCTION public.compras_importacion_auditar(uuid, char(6), uuid) OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.compras_importacion_auditar(uuid, char(6), uuid)
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador,
       contapp_purgador;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.compras_importacion_auditar(uuid, char(6), uuid) TO contapp_backend;
