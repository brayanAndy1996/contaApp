-- Spec 032 · T10b (plan D-22, D-23). 0102 y 0103 no se editan.
--   (1) notificacion_tipo_valido suma `envio_finalizado` (generado por drizzle-kit desde `schema/notificaciones.ts`).
--   (2) D-22 · public.envio_sire_encolar_consulta(p_envio uuid, p_disponible_desde timestamptz) -> (id, nuevo, estado, creado_en)
--       El worker encola la siguiente consulta del ticket sin ganar INSERT en job_registro (0018; patrón de 0037 y de 026): SECURITY
--       DEFINER de contapp_migrator (no superusuario ni BYPASSRLS: la RLS FORCE aplica dentro con app.tenant_id), search_path fijo,
--       EXECUTE solo contapp_worker. Fija todo lo demás: tipo `sire.ticket.consultar`, cola y canal `sire`, prioridad `programado`
--       (D-23: sin avisos intermedios), `{envioId}`, cliente y RUC del envío, sin creador (seguimiento del sistema: no depende de que
--       el creador conserve el acceso) y max_intentos = reintentos(sire) + 1. Sin tope de la cola: a lo sumo una consulta en cola por
--       envío no final y un solo no final por (cliente, periodo, libro), así ningún `en_proceso` queda sin trabajo (D-21).
--       Orden: 42501 sin estudio -> 22023 entradas (nulos; disponible_desde a más de 1 día; uno pasado se guarda como now()) -> P0002
--       envío inexistente o de otro estudio -> envío FOR SHARE -> CA409 `transicion_invalida` si ya es final (otro lo cerró antes).
--       Dedupe sin chocar con el propio trabajo en curso: el índice único parcial `job_registro_dedupe_vivo` cuenta también los
--       `ejecutando`, y quien encola es justamente la consulta en curso con la clave de 008 (`claveDedupe`: sha256 de
--       ["sire.ticket.consultar", cliente, {"envioId": ...}], la del «Verificar» del backend). Por eso: (a) bajo un candado por envío,
--       si ya hay una consulta EN COLA del envío con cualquiera de sus dos claves, se devuelve esa (nuevo = false); (b) si no, se
--       inserta con la clave de 008 y, si la ocupa un trabajo vivo (el que está corriendo), con la clave alterna
--       sha256(["sire.ticket.consultar", cliente, {"envioId": ...}, "seguimiento"]); así el seguimiento alterna entre las dos y nunca da
--       23505; (c) con ambas ocupadas por trabajos en curso se devuelve uno de ellos (ya habrá quien encole la siguiente). No cambia el
--       índice ni ningún ON CONFLICT existente. Mensajes fijos (nunca ids, RUC ni estado).
--   (3) D-23 · public.envio_sire_transicionar: la de 0103 más el aviso al creador del envío cuando el estado nuevo es final, en la misma
--       transacción, por interno.notificar (dueño contapp_registrador, EXECUTE de contapp_migrator, como los triggers de 017). Misma
--       firma, dueño y permisos.
ALTER TABLE "notificacion" DROP CONSTRAINT "notificacion_tipo_valido";--> statement-breakpoint
ALTER TABLE "notificacion" ADD CONSTRAINT "notificacion_tipo_valido" CHECK ("notificacion"."tipo" IN ('credencial_invalida', 'trabajo_terminado', 'plan_limite', 'buzon_critico', 'cliente_eliminacion', 'envio_finalizado'));--> statement-breakpoint

-- ---- D-22 · encolar la consulta del ticket (worker) --------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.envio_sire_encolar_consulta(p_envio uuid, p_disponible_desde timestamptz)
  RETURNS TABLE (id uuid, nuevo boolean, estado text, creado_en timestamptz)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_uuid CONSTANT text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_tipo CONSTANT text := 'sire.ticket.consultar';
  v_tenant_txt text := nullif(current_setting('app.tenant_id', true), '');
  v_tenant uuid;
  v_e public.envio_sire%ROWTYPE;
  v_ruc text;
  v_reintentos integer;
  v_desde timestamptz;
  v_base text;
  v_claves bytea[];
  v_clave bytea;
  v_id uuid;
  v_estado text;
  v_creado timestamptz;
BEGIN
  IF v_tenant_txt IS NULL OR v_tenant_txt !~ v_uuid THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'envio_sire: sesion sin estudio';
  END IF;
  v_tenant := v_tenant_txt::uuid;
  IF p_envio IS NULL OR p_disponible_desde IS NULL OR NOT isfinite(p_disponible_desde)
     OR p_disponible_desde > clock_timestamp() + interval '1 day' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'envio_sire: entradas invalidas';
  END IF;
  v_desde := greatest(p_disponible_desde, now());

  -- El envío del estudio, bloqueado en modo compartido: un `transicionar` concurrente a un final espera a este commit.
  SELECT * INTO v_e FROM public.envio_sire s WHERE s.tenant_id = v_tenant AND s.id = p_envio FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'envio_sire: envio no encontrado';
  END IF;
  IF v_e.estado NOT IN ('pendiente', 'subiendo', 'en_proceso', 'incierto', 'sin_respuesta', 'estado_desconocido') THEN
    RAISE EXCEPTION USING ERRCODE = 'CA409', MESSAGE = 'envio_sire: transicion_invalida';
  END IF;
  SELECT c.ruc INTO v_ruc FROM public.cliente c WHERE c.tenant_id = v_tenant AND c.id = v_e.cliente_id;
  SELECT cs.reintentos INTO v_reintentos FROM public.config_sistema cs WHERE cs.cola = 'sire';
  IF v_ruc IS NULL OR v_reintentos IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'envio_sire: cola sin configurar';
  END IF;

  -- Claves: la de 008 (JSON canónico armado a mano: jsonb::text agrega espacios) y la alterna del seguimiento.
  v_base := '["' || v_tipo || '",' || to_json(v_e.cliente_id)::text || ',{"envioId":' || to_json(p_envio)::text || '}';
  v_claves := ARRAY[sha256(convert_to(v_base || ']', 'UTF8')), sha256(convert_to(v_base || ',"seguimiento"]', 'UTF8'))];

  -- Serializa a quienes encolan la consulta de este envío (el ON CONFLICT cubre además al backend).
  PERFORM pg_advisory_xact_lock(hashtextextended('envio_sire.consulta:' || v_tenant_txt || ':' || p_envio::text, 0));

  FOR intento IN 1 .. 3 LOOP
    -- (a) Ya hay una consulta en cola del envío: no se duplica.
    SELECT j.id, j.estado, j.creado_en INTO v_id, v_estado, v_creado
      FROM public.job_registro j
     WHERE j.tenant_id = v_tenant AND j.clave_dedupe = ANY (v_claves) AND j.estado = 'en_cola'
     ORDER BY j.creado_en, j.id
     LIMIT 1;
    IF FOUND THEN
      RETURN QUERY SELECT v_id, false, v_estado, v_creado;
      RETURN;
    END IF;
    -- (b) La primera clave libre (la ocupada es la del trabajo en curso).
    FOREACH v_clave IN ARRAY v_claves LOOP
      v_id := NULL;
      INSERT INTO public.job_registro AS j
        (cliente_id, ruc, tipo, cola, canal, prioridad, estado, parametros, clave_dedupe, creado_por, max_intentos, disponible_desde)
      VALUES
        (v_e.cliente_id, v_ruc, v_tipo, 'sire', 'sire', 'programado', 'en_cola', jsonb_build_object('envioId', p_envio), v_clave,
         NULL, (v_reintentos + 1)::smallint, v_desde)
      ON CONFLICT (tenant_id, clave_dedupe)
        WHERE estado IN ('en_cola', 'ejecutando') AND (tipo <> 'compras.reevaluar' OR (estado = 'en_cola' AND intentos = 0))
        DO NOTHING
      RETURNING j.id, j.estado, j.creado_en INTO v_id, v_estado, v_creado;
      IF v_id IS NOT NULL THEN
        RETURN QUERY SELECT v_id, true, v_estado, v_creado;
        RETURN;
      END IF;
    END LOOP;
    -- (c) Ambas ocupadas: si siguen vivas, ya hay quien consulte (y encole la siguiente).
    SELECT j.id, j.estado, j.creado_en INTO v_id, v_estado, v_creado
      FROM public.job_registro j
     WHERE j.tenant_id = v_tenant AND j.clave_dedupe = ANY (v_claves) AND j.estado IN ('en_cola', 'ejecutando')
     ORDER BY (j.estado = 'ejecutando'), j.creado_en, j.id
     LIMIT 1;
    IF FOUND THEN
      RETURN QUERY SELECT v_id, false, v_estado, v_creado;
      RETURN;
    END IF;
  END LOOP;
  RAISE EXCEPTION USING ERRCODE = '40001', MESSAGE = 'envio_sire: conflicto de dedupe persistente';
END
$$;--> statement-breakpoint
ALTER FUNCTION public.envio_sire_encolar_consulta(uuid, timestamptz) OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.envio_sire_encolar_consulta(uuid, timestamptz)
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador,
       contapp_purgador;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.envio_sire_encolar_consulta(uuid, timestamptz) TO contapp_worker;--> statement-breakpoint

-- ---- D-23 · transicionar (worker): la de 0103 con el aviso al creador en los finales -----------------------------------------------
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
    -- D-23 (CA-10): aviso al creador, como `notificacion_trabajo_terminado` de 017 (solo con la membresía activa). Un final no sale a
    -- otro estado y la clave es por envío: uno por envío. Solo códigos: sin RUC, ticket, SHA-256, nombre del ZIP ni texto de SUNAT.
    IF EXISTS (SELECT 1 FROM public.membresia m
                WHERE m.tenant_id = v_tenant AND m.usuario_id = v_e.creado_por AND m.desactivada_en IS NULL) THEN
      PERFORM interno.notificar(v_tenant, ARRAY[v_e.creado_por], 'envio_finalizado', v_e.cliente_id, NULL,
        jsonb_build_object('operacion', v_e.operacion, 'libro', v_e.libro, 'periodo', v_e.periodo::text, 'estado', p_hacia),
        'envio_finalizado:' || p_envio::text);
    END IF;
  END IF;
  RETURN p_hacia;
END
$$;--> statement-breakpoint
ALTER FUNCTION public.envio_sire_transicionar(uuid, text, text, text, timestamptz, jsonb) OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.envio_sire_transicionar(uuid, text, text, text, timestamptz, jsonb)
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador,
       contapp_purgador;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.envio_sire_transicionar(uuid, text, text, text, timestamptz, jsonb) TO contapp_worker;
