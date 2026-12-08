-- Spec 032 · T15 (plan D-24, D-25; hallazgos H-032-1-1 a H-032-1-4). 0102 a 0104 no se editan. Sin cambios de esquema de drizzle.
--   (1) D-24 · public.envio_sire_trabajo_terminado(): trigger AFTER UPDATE OF estado ON job_registro. Cuando un trabajo de escritura
--       (`sire.reemplazo.enviar`, `sire.propuesta.aceptar`, `sire.preliminar.registrar`) llega a `cancelado` o `error` y su envío
--       (`parametros.envioId`, mismo estudio, cliente y la operación de su tipo) sigue `pendiente`, en la MISMA transacción el envío pasa a
--       `cancelado`, se audita `envio.finalizado {estado: cancelado, motivo}` (D-1) y se avisa al creador con `envio_finalizado` (D-23),
--       salvo que lo haya cancelado el propio creador (app.user_id). Un envío en `subiendo` o más allá no se toca (R-3). Trigger y no
--       función por actor: cubre el `POST /trabajos/:id/cancelar` del backend, el descarte del despachador (acceso_retirado,
--       credencial_invalida), el `error` del ejecutor y el del reconciliador, sin que ninguno conozca los envíos ni gane UPDATE en
--       envio_sire. Nunca lanza por datos del trabajo (un envioId mal formado o ajeno no cambia nada): no puede frenar la transición.
--       Motivo: credencial_invalida (trabajo con ese motivo) | sin_permiso / cliente_archivado (acceso_retirado, según el cliente) |
--       error_previo_a_subida (otro error) | trabajo_cancelado (el resto, p. ej. cancelado_usuario).
--   (2) D-24 · public.envio_sire_cliente_archivar(): trigger BEFORE UPDATE OF archivado_at ON cliente al archivar. CA409
--       `envio_sire: envio_en_curso` si el cliente tiene un envío `pendiente`, `subiendo` o `en_proceso` (los que un trabajo del sistema
--       lleva adelante). `incierto`, `sin_respuesta` y `estado_desconocido` esperan al usuario y no bloquean. Cierra la carrera con
--       `confirmar` (que toma el cliente FOR SHARE): el UPDATE espera su commit y la consulta (instantánea nueva) ve el envío.
--   Ambas SECURITY DEFINER de contapp_migrator (no superusuario ni BYPASSRLS: la RLS FORCE aplica con app.tenant_id fijado al estudio
--   de la fila y restaurado al salir, como 0043), search_path fijo, sin EXECUTE para nadie (los triggers no lo necesitan).
--   (3) D-25 · el trigger `notificacion_trabajo_terminado` de 017 (0043) se recrea sin los 4 tipos de 032: el aviso de un envío lo da
--       solo `envio_finalizado` al estado final (D-23). La función no cambia.

-- ---- (1) D-24 · el envío `pendiente` se cierra con su trabajo de escritura -----------------------------------------------------------
CREATE OR REPLACE FUNCTION public.envio_sire_trabajo_terminado() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_uuid CONSTANT text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_previo text := current_setting('app.tenant_id', true);
  v_usuario text := nullif(current_setting('app.user_id', true), '');
  v_envio_txt text := NEW.parametros ->> 'envioId';
  v_operacion text := CASE NEW.tipo WHEN 'sire.reemplazo.enviar' THEN 'reemplazar' WHEN 'sire.propuesta.aceptar' THEN 'aceptar'
                                    WHEN 'sire.preliminar.registrar' THEN 'preliminar' END;
  v_e public.envio_sire%ROWTYPE;
  v_motivo text;
BEGIN
  IF v_operacion IS NULL OR jsonb_typeof(NEW.parametros) IS DISTINCT FROM 'object' OR v_envio_txt IS NULL
     OR v_envio_txt !~ v_uuid THEN
    RETURN NULL;
  END IF;
  PERFORM set_config('app.tenant_id', NEW.tenant_id::text, true);
  SELECT * INTO v_e FROM public.envio_sire s
   WHERE s.tenant_id = NEW.tenant_id AND s.id = v_envio_txt::uuid AND s.cliente_id = NEW.cliente_id AND s.operacion = v_operacion
   FOR UPDATE;
  IF FOUND AND v_e.estado = 'pendiente' THEN
    v_motivo := CASE
      WHEN NEW.motivo = 'credencial_invalida' THEN 'credencial_invalida'
      WHEN NEW.estado = 'error' THEN 'error_previo_a_subida'
      WHEN NEW.motivo = 'acceso_retirado' THEN
        CASE WHEN EXISTS (SELECT 1 FROM public.cliente k
                           WHERE k.tenant_id = NEW.tenant_id AND k.id = NEW.cliente_id AND k.archivado_at IS NOT NULL)
             THEN 'cliente_archivado' ELSE 'sin_permiso' END
      ELSE 'trabajo_cancelado'
    END;
    UPDATE public.envio_sire s SET estado = 'cancelado', proxima_consulta = NULL, actualizado_en = now()
     WHERE s.tenant_id = NEW.tenant_id AND s.id = v_e.id;
    -- D-1: sin RUC, SHA-256, ticket ni texto de SUNAT.
    PERFORM public.auditoria_registrar(NEW.tenant_id, 'envio.finalizado', v_e.cliente_id, 'envio_sire', v_e.id,
      jsonb_build_object('estado', 'cancelado', 'motivo', v_motivo));
    -- D-23: aviso al creador con la membresía activa, salvo que lo cancelara él mismo. Uno por envío (la clave).
    IF v_usuario IS DISTINCT FROM v_e.creado_por::text AND EXISTS (
         SELECT 1 FROM public.membresia m
          WHERE m.tenant_id = NEW.tenant_id AND m.usuario_id = v_e.creado_por AND m.desactivada_en IS NULL) THEN
      PERFORM interno.notificar(NEW.tenant_id, ARRAY[v_e.creado_por], 'envio_finalizado', v_e.cliente_id, NULL,
        jsonb_build_object('operacion', v_e.operacion, 'libro', v_e.libro, 'periodo', v_e.periodo::text, 'estado', 'cancelado'),
        'envio_finalizado:' || v_e.id::text);
    END IF;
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
                     AND NEW.tipo IN ('sire.reemplazo.enviar', 'sire.propuesta.aceptar', 'sire.preliminar.registrar'))
  EXECUTE FUNCTION public.envio_sire_trabajo_terminado();--> statement-breakpoint

-- ---- (2) D-24 · archivar el cliente con un envío que un trabajo lleva adelante --------------------------------------------------------
CREATE OR REPLACE FUNCTION public.envio_sire_cliente_archivar() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_previo text := current_setting('app.tenant_id', true);
  v_ocupado boolean;
BEGIN
  PERFORM set_config('app.tenant_id', NEW.tenant_id::text, true);
  SELECT EXISTS (SELECT 1 FROM public.envio_sire s
                  WHERE s.tenant_id = NEW.tenant_id AND s.cliente_id = NEW.id
                    AND s.estado IN ('pendiente', 'subiendo', 'en_proceso'))
    INTO v_ocupado;
  PERFORM set_config('app.tenant_id', coalesce(v_previo, ''), true);
  IF v_ocupado THEN
    RAISE EXCEPTION USING ERRCODE = 'CA409', MESSAGE = 'envio_sire: envio_en_curso';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
ALTER FUNCTION public.envio_sire_cliente_archivar() OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.envio_sire_cliente_archivar()
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador,
       contapp_purgador;--> statement-breakpoint
DROP TRIGGER IF EXISTS envio_sire_cliente_archivar ON public.cliente;--> statement-breakpoint
CREATE TRIGGER envio_sire_cliente_archivar BEFORE UPDATE OF archivado_at ON public.cliente
  FOR EACH ROW WHEN (OLD.archivado_at IS NULL AND NEW.archivado_at IS NOT NULL)
  EXECUTE FUNCTION public.envio_sire_cliente_archivar();--> statement-breakpoint

-- ---- (3) D-25 · sin aviso intermedio `trabajo_terminado` por los tipos de 032 ---------------------------------------------------------
DROP TRIGGER IF EXISTS notificacion_trabajo_terminado ON public.job_registro;--> statement-breakpoint
CREATE TRIGGER notificacion_trabajo_terminado AFTER UPDATE OF estado ON public.job_registro
  FOR EACH ROW WHEN (OLD.estado = 'ejecutando' AND NEW.estado IN ('completado', 'error')
                     AND NEW.prioridad = 'interactivo' AND NEW.creado_por IS NOT NULL
                     AND NEW.tipo NOT IN ('sire.reemplazo.enviar', 'sire.propuesta.aceptar', 'sire.preliminar.registrar',
                                          'sire.ticket.consultar'))
  EXECUTE FUNCTION public.notificacion_trabajo_terminado();
