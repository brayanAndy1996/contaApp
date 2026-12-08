-- Spec 032 · T18 (plan D-26; hallazgos H-032-2-1, H-032-2-3, H-032-2-4). 0102 a 0105 no se editan. Sin cambios de esquema de drizzle.
--   D-26 · Ningún envío no final sobrevive sin trabajo. Amplía D-24 (0105): `public.envio_sire_trabajo_terminado()` se recrea con la
--   misma firma y el trigger `AFTER UPDATE OF estado ON job_registro` suma `sire.ticket.consultar`. Cuando un trabajo de 032 llega a
--   `cancelado` o `error`, en la MISMA transacción y con el envío bloqueado (FOR UPDATE):
--     (a) escritura con el envío `pendiente` → `cancelado` (D-24, sin cambios: auditado `envio.finalizado` y aviso D-23 al creador).
--     (b) escritura con el envío `subiendo` → `incierto` (R-3: la petición pudo salir; nunca se reintenta: «Verificar»). Cubre el
--         `error {interrumpido}` del reconciliador cuando el worker murió ya en `subiendo` y los fallos de BD al guardar el ticket o
--         el `incierto`. Audita `envio.incierto {operacion, estado: incierto, motivo}`.
--     (c) cualquiera de los 4 tipos con el envío `en_proceso` o `estado_desconocido` y SIN otra consulta viva (`en_cola` |
--         `ejecutando`) del mismo envío → `sin_respuesta` (no final: «Consultar de nuevo» = verificar). Cubre la consulta descartada
--         por el despachador, cancelada por el usuario, terminada en error (portal, credencial, transitorios agotados, arriendo
--         vencido) y el trabajo que no pudo encolar la siguiente consulta (termina en error, D-26). Audita
--         `envio.incierto {operacion, estado: sin_respuesta, motivo}` (sin acción nueva del catálogo: `estado` distingue).
--   `incierto`, `sin_respuesta` y los finales no se tocan (ya tienen salida). Ni (b) ni (c) son finales: sin aviso D-23. La auditoría va
--   sin RUC, SHA-256, ticket ni texto de SUNAT; `motivo` sale de un conjunto fijo (CHECK de job_registro). Nunca lanza por datos del
--   trabajo (envioId mal formado o ajeno no cambia nada). Dos consultas que terminan a la vez: la segunda espera el candado del envío
--   y, con instantánea nueva, ve a la primera ya terminada (la última en terminar lo pasa a `sin_respuesta`).
--   SECURITY DEFINER de contapp_migrator (no superusuario ni BYPASSRLS: la RLS FORCE aplica con app.tenant_id fijado al estudio de la
--   fila y restaurado al salir, como 0043/0105), search_path fijo, sin EXECUTE para nadie.

CREATE OR REPLACE FUNCTION public.envio_sire_trabajo_terminado() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_uuid CONSTANT text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_previo text := current_setting('app.tenant_id', true);
  v_usuario text := nullif(current_setting('app.user_id', true), '');
  v_envio_txt text := NEW.parametros ->> 'envioId';
  v_consulta CONSTANT boolean := NEW.tipo = 'sire.ticket.consultar';
  v_operacion text := CASE NEW.tipo WHEN 'sire.reemplazo.enviar' THEN 'reemplazar' WHEN 'sire.propuesta.aceptar' THEN 'aceptar'
                                    WHEN 'sire.preliminar.registrar' THEN 'preliminar' END;
  v_e public.envio_sire%ROWTYPE;
  v_motivo text;
  v_hacia text;
BEGIN
  IF (v_operacion IS NULL AND NOT v_consulta) OR jsonb_typeof(NEW.parametros) IS DISTINCT FROM 'object' OR v_envio_txt IS NULL
     OR v_envio_txt !~ v_uuid THEN
    RETURN NULL;
  END IF;
  PERFORM set_config('app.tenant_id', NEW.tenant_id::text, true);
  -- La consulta sirve a las tres operaciones; una escritura, solo a la suya.
  SELECT * INTO v_e FROM public.envio_sire s
   WHERE s.tenant_id = NEW.tenant_id AND s.id = v_envio_txt::uuid AND s.cliente_id = NEW.cliente_id
     AND (v_consulta OR s.operacion = v_operacion)
   FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM set_config('app.tenant_id', coalesce(v_previo, ''), true);
    RETURN NULL;
  END IF;

  -- Motivo (conjunto fijo): por qué terminó el trabajo.
  v_motivo := CASE
    WHEN NEW.motivo = 'credencial_invalida' THEN 'credencial_invalida'
    WHEN NEW.estado = 'error' AND NOT v_consulta AND v_e.estado = 'pendiente' THEN 'error_previo_a_subida'
    WHEN NEW.motivo = 'acceso_retirado' THEN
      CASE WHEN EXISTS (SELECT 1 FROM public.cliente k
                         WHERE k.tenant_id = NEW.tenant_id AND k.id = NEW.cliente_id AND k.archivado_at IS NOT NULL)
           THEN 'cliente_archivado' ELSE 'sin_permiso' END
    WHEN NEW.estado = 'cancelado' THEN 'trabajo_cancelado'
    ELSE coalesce(NEW.motivo, 'error_interno')
  END;

  IF NOT v_consulta AND v_e.estado = 'pendiente' THEN
    -- (a) D-24 (0105), igual que antes.
    UPDATE public.envio_sire s SET estado = 'cancelado', proxima_consulta = NULL, actualizado_en = now()
     WHERE s.tenant_id = NEW.tenant_id AND s.id = v_e.id;
    PERFORM public.auditoria_registrar(NEW.tenant_id, 'envio.finalizado', v_e.cliente_id, 'envio_sire', v_e.id,
      jsonb_build_object('estado', 'cancelado', 'motivo', v_motivo));
    IF v_usuario IS DISTINCT FROM v_e.creado_por::text AND EXISTS (
         SELECT 1 FROM public.membresia m
          WHERE m.tenant_id = NEW.tenant_id AND m.usuario_id = v_e.creado_por AND m.desactivada_en IS NULL) THEN
      PERFORM interno.notificar(NEW.tenant_id, ARRAY[v_e.creado_por], 'envio_finalizado', v_e.cliente_id, NULL,
        jsonb_build_object('operacion', v_e.operacion, 'libro', v_e.libro, 'periodo', v_e.periodo::text, 'estado', 'cancelado'),
        'envio_finalizado:' || v_e.id::text);
    END IF;
  ELSIF NOT v_consulta AND v_e.estado = 'subiendo' THEN
    v_hacia := 'incierto'; -- (b) R-3
  ELSIF v_e.estado IN ('en_proceso', 'estado_desconocido') AND NOT EXISTS (
          SELECT 1 FROM public.job_registro j
           WHERE j.tenant_id = NEW.tenant_id AND j.cliente_id = NEW.cliente_id AND j.id <> NEW.id
             AND j.tipo = 'sire.ticket.consultar' AND j.estado IN ('en_cola', 'ejecutando')
             AND jsonb_typeof(j.parametros) = 'object' AND j.parametros ->> 'envioId' = v_e.id::text) THEN
    v_hacia := 'sin_respuesta'; -- (c)
  END IF;

  IF v_hacia IS NOT NULL THEN
    UPDATE public.envio_sire s SET estado = v_hacia, proxima_consulta = NULL, actualizado_en = now()
     WHERE s.tenant_id = NEW.tenant_id AND s.id = v_e.id;
    PERFORM public.auditoria_registrar(NEW.tenant_id, 'envio.incierto', v_e.cliente_id, 'envio_sire', v_e.id,
      jsonb_build_object('operacion', v_e.operacion, 'estado', v_hacia, 'motivo', v_motivo));
  END IF;
  PERFORM set_config('app.tenant_id', coalesce(v_previo, ''), true);
  RETURN NULL;
END
$$;--> statement-breakpoint
ALTER FUNCTION public.envio_sire_trabajo_terminado() OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.envio_sire_trabajo_terminado()
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador,
       contapp_purgador;--> statement-breakpoint
DROP TRIGGER IF EXISTS envio_sire_trabajo_terminado ON public.job_registro;--> statement-breakpoint
CREATE TRIGGER envio_sire_trabajo_terminado AFTER UPDATE OF estado ON public.job_registro
  FOR EACH ROW WHEN (NEW.estado IN ('cancelado', 'error') AND OLD.estado IS DISTINCT FROM NEW.estado
                     AND NEW.tipo IN ('sire.reemplazo.enviar', 'sire.propuesta.aceptar', 'sire.preliminar.registrar',
                                      'sire.ticket.consultar'))
  EXECUTE FUNCTION public.envio_sire_trabajo_terminado();
