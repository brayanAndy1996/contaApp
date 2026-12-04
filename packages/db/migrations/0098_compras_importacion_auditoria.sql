-- 0098_compras_importacion_auditoria (spec 044, A7; decisión del usuario 2026-12-03: como 035 con venta_cruce_auditar_solicitud).
-- Repetible; 0001–0097 no se editan.
--   auditoria_accion_valida suma compras.propuesta_importada.
--
--   compras_importacion_auditar(p_cliente, p_periodo char(6), p_trabajo) -> void                                    (contapp_backend)
--     SECURITY DEFINER de contapp_migrator, search_path fijo. Audita compras.propuesta_importada (actor usuario, entidad trabajo,
--     datos exactamente {periodo, trabajoId}) en la transacción de quien llama, cuando el backend encola sire.propuesta.importar.
--     Orden: 42501 sin estudio o usuario en la sesión; P0002 (mismo mensaje) cliente nulo, inexistente o ajeno; 22023 periodo no
--     AAAAMM; P0002 si el trabajo no es un sire.propuesta.importar de ese estudio, cliente y periodo creado por el usuario de la
--     sesión (así no se audita nada que no se encoló). Nunca montos, RUC de proveedores, la ruta del objeto ni contenido del archivo.

ALTER TABLE "auditoria" DROP CONSTRAINT IF EXISTS "auditoria_accion_valida";--> statement-breakpoint
ALTER TABLE "auditoria" ADD CONSTRAINT "auditoria_accion_valida" CHECK ("auditoria"."accion" IN ('sesion.ingreso', 'invitacion.creada', 'invitacion.revocada', 'invitacion.modificada', 'miembro.alta', 'miembro.rol_cambiado', 'miembro.desactivado', 'miembro.reactivado', 'miembro.eliminado', 'asignacion.agregada', 'asignacion.quitada', 'asignacion.tipo_cambiado', 'cliente.creado', 'cliente.editado', 'cliente.archivado', 'cliente.reactivado', 'cliente.eliminado', 'credencial.guardada', 'credencial.verificada', 'credencial.invalidada', 'credencial.descifrada', 'propuesta.cargada', 'compra.operacion', 'venta.agregada', 'venta.excluida', 'venta.restaurada', 'venta.salto_justificado', 'xml.subido', 'periodo.estado_cambiado', 'archivo.generado', 'sunat.envio', 'regla.creada', 'regla.editada', 'regla.activada', 'regla.desactivada', 'regla.eliminada', 'estudio.regla_motor', 'estudio.aporte_catalogo', 'compra.historial', 'buzon.captura_solicitada', 'buzon.apertura_solicitada', 'buzon.contenido_visto', 'buzon.adjunto_descargado', 'buzon.contenido_obtenido', 'buzon.atendido', 'buzon.atencion_deshecha', 'regla.historial_importado', 'regla.candidata_descartada', 'prorrata.declaraciones_obtenidas', 'prorrata.mes_manual_guardado', 'prorrata.mes_manual_eliminado', 'prorrata.usada_guardada', 'gnd.palabra_agregada', 'gnd.palabra_desactivada', 'gnd.palabra_reactivada', 'gnd.palabra_aprendida', 'gnd.global_desactivada', 'gnd.global_reactivada', 'gnd.umbral_cambiado', 'gnd.categorias_cliente', 'correo.preferencia_cambiada', 'rol.creado', 'rol.editado', 'rol.eliminado', 'ventas.cruce_solicitado', 'ventas.cruce_ejecutado', 'plataforma.suscripcion_asignada', 'plataforma.plan_editado', 'cliente.eliminacion_solicitada', 'cliente.eliminacion_cancelada', 'compras.propuesta_importada'));
--> statement-breakpoint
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

  PERFORM public.auditoria_registrar(v_tenant, 'compras.propuesta_importada', p_cliente, 'trabajo', p_trabajo,
    jsonb_build_object('periodo', v_periodo, 'trabajoId', p_trabajo));
END
$$;--> statement-breakpoint
ALTER FUNCTION public.compras_importacion_auditar(uuid, char(6), uuid) OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.compras_importacion_auditar(uuid, char(6), uuid)
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador,
       contapp_purgador;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.compras_importacion_auditar(uuid, char(6), uuid) TO contapp_backend;
