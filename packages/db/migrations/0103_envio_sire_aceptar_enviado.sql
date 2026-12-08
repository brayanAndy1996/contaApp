-- Spec 032 · T8b (U-5, usuario 2026-12-08): el `sin_errores` de la operación `aceptar` (aceptar propuesta) también deja el periodo
-- del libro en `enviado` (P-10: «con ticket sin errores»), como el de `reemplazar`. `preliminar` no lo toca. Solo cambia
-- public.envio_sire_transicionar (misma firma, mismo dueño, mismos permisos: EXECUTE solo contapp_worker). 0102 no se edita.
-- ---- transicionar (worker): la única vía de `estado` (D-3) ----------------------------------------------------------------------
-- Orden: 42501 sin estudio -> 22023 entradas (destino, ticket, código, errores; errores solo y siempre para con_errores|rechazado)
-- -> P0002 envío -> [sin_errores de un reemplazo o de aceptar: periodo FOR UPDATE] -> envío FOR UPDATE -> CA409 transicion_invalida -> 22023
-- ticket (en_proceso exige uno: el que ya tiene o el que llega; un ticket distinto del guardado no se acepta).
--   pendiente -> subiendo | cancelado
--   subiendo -> en_proceso | incierto | rechazado | requiere_no_domiciliados (solo `preliminar`)
--   en_proceso, estado_desconocido -> en_proceso | con_errores | sin_errores | estado_desconocido | sin_respuesta
--   sin_respuesta -> en_proceso | con_errores | sin_errores | estado_desconocido
--   incierto -> en_proceso (con ticket: coincidencia) | incierto (sin ticket: verificado sin coincidencia, fija sin_coincidencia_en)
-- `sin_errores` de un reemplazo o de aceptar (U-5) deja el periodo del libro en `enviado` (si estaba `generado`) en la misma transacción.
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
  IF p_hacia = 'sin_errores' AND v_e.operacion IN ('reemplazar', 'aceptar') THEN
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

  IF p_hacia = 'sin_errores' AND v_e.operacion IN ('reemplazar', 'aceptar') THEN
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
GRANT EXECUTE ON FUNCTION public.envio_sire_transicionar(uuid, text, text, text, timestamptz, jsonb) TO contapp_worker;
