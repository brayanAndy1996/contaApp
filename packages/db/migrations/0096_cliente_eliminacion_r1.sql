-- 0096_cliente_eliminacion_r1 (spec 037 · T16, ronda adversarial 1). Repetible; 0001–0095 no se editan.
--   H-1 (media): la purga dejaba el RUC del cliente en `gnd_ciiu` (caché de CIIU del estudio por RUC, spec 027 R-14, ~30 días: el
--     worker guarda ahí el CIIU del proveedor y del propio cliente). Es una caché que se regenera sola: al purgar se borran las filas
--     del MISMO estudio cuya clave RUC es la del cliente purgado (aunque ese RUC sea también proveedor de otro cliente del estudio:
--     solo se pierde caché). Por eso:
--     · contapp_purgador recibe SELECT y DELETE (exactamente) en `gnd_ciiu`. La tabla ya tiene RLS ENABLE + FORCE con
--       `tenant_isolation FOR ALL` (PUBLIC) por `app.tenant_id` (0069): le alcanza, como a las demás tablas de purga, sin política propia.
--     · `interno.cliente_purgar` (CREATE OR REPLACE, misma firma, dueño contapp_purgador, search_path fijo, EXECUTE solo
--       contapp_migrator) lee el RUC del cliente antes de borrarlo y borra su caché tras `gnd_cliente_categorias` (conteo `gnd_ciiu`).
--       Restaura `app.cliente_purga` y `app.purga_modo` tras el éxito y también ante un error (bloque con EXCEPTION que relanza).

-- ---- Privilegios del purgador en gnd_ciiu -----------------------------------------------------------------------------------------
REVOKE ALL ON public.gnd_ciiu FROM contapp_purgador;--> statement-breakpoint
GRANT SELECT, DELETE ON public.gnd_ciiu TO contapp_purgador;--> statement-breakpoint

-- ---- interno.cliente_purgar (dueño contapp_purgador) ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION interno.cliente_purgar(p_cliente uuid) RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_uuid CONSTANT text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_tenant_txt text := nullif(current_setting('app.tenant_id', true), '');
  v_prev_cliente text := coalesce(current_setting('app.cliente_purga', true), '');
  v_prev_modo text := coalesce(current_setting('app.purga_modo', true), '');
  v_tenant uuid;
  v_conteos jsonb := '{}'::jsonb;
  v_n bigint;
  v_compras uuid[];
  v_reglas uuid[];
  v_propuestas uuid[];
  v_cruces uuid[];
  v_ruc bpchar;
BEGIN
  IF v_tenant_txt IS NULL OR v_tenant_txt !~ v_uuid THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'cliente_purgar: sesion sin estudio';
  END IF;
  v_tenant := v_tenant_txt::uuid;
  IF p_cliente IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.cliente_eliminacion e
     WHERE e.tenant_id = v_tenant AND e.cliente_id = p_cliente AND e.cancelada_en IS NULL AND e.purgada_en IS NULL
       AND e.purga_en <= now()
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'cliente_purgar: sin eliminacion vencida';
  END IF;
  IF EXISTS (SELECT 1 FROM public.cliente k WHERE k.tenant_id = v_tenant AND k.id = p_cliente AND k.archivado_at IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'cliente_no_archivado';
  END IF;
  IF EXISTS (SELECT 1 FROM public.job_registro j WHERE j.tenant_id = v_tenant AND j.cliente_id = p_cliente AND j.estado = 'ejecutando') THEN
    RETURN jsonb_build_object('estado', 'esperando', 'conteos', '{}'::jsonb);
  END IF;

  -- Padres de las hijas sin cliente_id, leídos ANTES de borrar: las hijas se borran por id (= ANY), así el plan no depende de
  -- las estadísticas de la tabla (medido en T9: 20 000 compras con sus versiones, ~1 s).
  v_compras := ARRAY(SELECT y.id FROM public.compra y WHERE y.tenant_id = v_tenant AND y.cliente_id = p_cliente);
  v_reglas := ARRAY(SELECT y.id FROM public.regla_aprendida y WHERE y.tenant_id = v_tenant AND y.cliente_id = p_cliente);
  v_propuestas := ARRAY(SELECT y.id FROM public.propuesta y WHERE y.tenant_id = v_tenant AND y.cliente_id = p_cliente);
  v_cruces := ARRAY(SELECT y.id FROM public.venta_cruce y WHERE y.tenant_id = v_tenant AND y.cliente_id = p_cliente);
  -- H-1: el RUC del cliente, leído antes de borrarlo, para la caché de CIIU del estudio (clave RUC, sin cliente_id).
  SELECT k.ruc INTO v_ruc FROM public.cliente k WHERE k.tenant_id = v_tenant AND k.id = p_cliente;

  -- Lo que sigue va en un bloque con EXCEPTION: si algo falla, el bloque se revierte (también los set_config) y se restauran los
  -- dos `app.*` de forma explícita antes de relanzar el mismo error (mismo SQLSTATE y mensaje).
  BEGIN

  PERFORM pg_catalog.set_config('app.cliente_purga', p_cliente::text, true);
  PERFORM pg_catalog.set_config('app.purga_modo', '', true);
  DELETE FROM public.correo_envio_aviso x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('correo_envio_aviso', v_n);
  DELETE FROM public.notificacion x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('notificacion', v_n);
  DELETE FROM public.regla_aceptacion x WHERE x.tenant_id = v_tenant AND x.regla_id = ANY (v_reglas);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('regla_aceptacion', v_n);
  DELETE FROM public.regla_aplicacion x WHERE x.tenant_id = v_tenant AND x.regla_id = ANY (v_reglas);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('regla_aplicacion', v_n);
  DELETE FROM public.regla_confirmacion x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('regla_confirmacion', v_n);
  DELETE FROM public.regla_candidata x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('regla_candidata', v_n);
  DELETE FROM public.regla_importacion x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('regla_importacion', v_n);
  DELETE FROM public.correccion_confirmacion x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('correccion_confirmacion', v_n);
  DELETE FROM public.gnd_palabra_estudio x WHERE x.tenant_id = v_tenant AND x.compra_origen_id = ANY (v_compras);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('gnd_palabra_estudio', v_n);
  DELETE FROM public.compra_hallazgo x WHERE x.tenant_id = v_tenant AND x.compra_id = ANY (v_compras);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('compra_hallazgo', v_n);
  DELETE FROM public.compra_evaluacion x WHERE x.tenant_id = v_tenant AND x.compra_id = ANY (v_compras);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('compra_evaluacion', v_n);
  DELETE FROM public.compra_version x WHERE x.tenant_id = v_tenant AND x.compra_id = ANY (v_compras);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('compra_version', v_n);
  DELETE FROM public.compra x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('compra', v_n);
  DELETE FROM public.documento_xml x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('documento_xml', v_n);
  DELETE FROM public.documento_xml_obtencion x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('documento_xml_obtencion', v_n);
  DELETE FROM public.regla_aprendida x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('regla_aprendida', v_n);
  DELETE FROM public.venta_exclusion x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('venta_exclusion', v_n);
  DELETE FROM public.venta x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('venta', v_n);
  DELETE FROM public.propuesta_diferencia x WHERE x.tenant_id = v_tenant AND x.propuesta_id = ANY (v_propuestas);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('propuesta_diferencia', v_n);
  DELETE FROM public.propuesta x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('propuesta', v_n);
  DELETE FROM public.compra_operacion x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('compra_operacion', v_n);
  DELETE FROM public.compra_periodo x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('compra_periodo', v_n);
  DELETE FROM public.venta_periodo x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('venta_periodo', v_n);
  DELETE FROM public.venta_salto_justificado x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('venta_salto_justificado', v_n);
  DELETE FROM public.archivo_generado x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('archivo_generado', v_n);
  DELETE FROM public.declaracion_mensual x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('declaracion_mensual', v_n);
  DELETE FROM public.prorrata_obtencion x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('prorrata_obtencion', v_n);
  DELETE FROM public.prorrata_mes_manual x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('prorrata_mes_manual', v_n);
  DELETE FROM public.prorrata_usada_manual x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('prorrata_usada_manual', v_n);
  DELETE FROM public.venta_cruce_emitido x WHERE x.tenant_id = v_tenant AND x.cruce_id = ANY (v_cruces);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('venta_cruce_emitido', v_n);
  DELETE FROM public.venta_cruce x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('venta_cruce', v_n);
  DELETE FROM public.buzon_atencion x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('buzon_atencion', v_n);
  DELETE FROM public.buzon_adjunto x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('buzon_adjunto', v_n);
  DELETE FROM public.buzon_mensaje x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('buzon_mensaje', v_n);
  DELETE FROM public.buzon_estado_cliente x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('buzon_estado_cliente', v_n);
  DELETE FROM public.gnd_cliente_categorias x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('gnd_cliente_categorias', v_n);
  -- Caché de CIIU (spec 027 R-14): las filas del MISMO estudio con la clave RUC del cliente (aunque sea también proveedor de otro
  -- cliente del estudio: es caché y se vuelve a consultar). La del mismo RUC en otro estudio no se ve (RLS por app.tenant_id).
  DELETE FROM public.gnd_ciiu x WHERE x.tenant_id = v_tenant AND x.ruc = v_ruc;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('gnd_ciiu', v_n);
  DELETE FROM public.asignacion x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('asignacion', v_n);
  DELETE FROM public.credencial x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('credencial', v_n);
  DELETE FROM public.job_registro x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('job_registro', v_n);
  DELETE FROM public.cliente x WHERE x.tenant_id = v_tenant AND x.id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('cliente', v_n);

  -- Anonimizar al final: alcanza también las filas que los triggers escribieron durante el borrado (asignacion.quitada,
  -- cliente.eliminado, …).
  PERFORM pg_catalog.set_config('app.purga_modo', 'cliente', true);
  UPDATE public.auditoria a SET datos = '{"anonimizado": true}'::jsonb
   WHERE a.tenant_id = v_tenant AND (a.cliente_id = p_cliente OR a.entidad_id = p_cliente);
  EXCEPTION WHEN OTHERS THEN
    PERFORM pg_catalog.set_config('app.cliente_purga', v_prev_cliente, true);
    PERFORM pg_catalog.set_config('app.purga_modo', v_prev_modo, true);
    RAISE;
  END;

  PERFORM pg_catalog.set_config('app.cliente_purga', v_prev_cliente, true);
  PERFORM pg_catalog.set_config('app.purga_modo', v_prev_modo, true);
  RETURN jsonb_build_object('estado', 'purgada', 'conteos', v_conteos);
END
$$;--> statement-breakpoint
ALTER FUNCTION interno.cliente_purgar(uuid) OWNER TO contapp_purgador;--> statement-breakpoint
REVOKE ALL ON FUNCTION interno.cliente_purgar(uuid)
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION interno.cliente_purgar(uuid) TO contapp_migrator;--> statement-breakpoint
