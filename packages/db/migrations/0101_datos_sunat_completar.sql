-- 0101_datos_sunat_completar (spec 043, T8: R-8, H-043-1). Repetible; 0001–0100 no se editan. Sin tocar RLS ni políticas: `venta` y
-- `compra_version` siguen con ENABLE + FORCE y `tenant_isolation` (FOR ALL), que también rige el UPDATE.
--   auditoria_accion_valida  suma venta.datos_sunat_editados.
--   venta                    venta_inmutable (0030, 0095) admite un UPDATE que solo cambia los «Datos para SUNAT» (fecha_vencimiento,
--                            mod_fecha, mod_tipo, mod_serie, mod_numero, nombre_contraparte); cualquier otra columna sigue rechazada
--                            (también para el superusuario). Para contapp_worker, además, solo de NULL a un valor (completar al volver
--                            a descargar, sin pisar). GRANT UPDATE de esas 6 columnas a contapp_backend (edición R-8 e importación de
--                            013) y contapp_worker (descarga 041 e importación 044). Montos, clave y demás: sin UPDATE.
--   compra_version           sigue sin UPDATE de ninguna columna para nadie (RNF-052). El trigger compra_version_datos_completar acota
--                            todo UPDATE (de quien sea, también del dueño): solo las 8 columnas de 0100, alguna cambia, solo de NULL a un
--                            valor y solo en la versión vigente. Una versión con datos sigue inmutable.
--   completar_datos_compras(p_cliente uuid, p_periodo text, p_datos jsonb) -> integer                                   (contapp_worker)
--     SECURITY DEFINER de contapp_migrator, search_path fijo. Completa en la versión vigente de las compras vivas del cliente y periodo
--     (del estudio de app.tenant_id) los datos de p_datos (arreglo de {clave, car, fecha_vencimiento, …} en texto) que están en NULL;
--     el documento modificado, entero. Devuelve las filas cambiadas. 42501 sin estudio; 22023 parámetros nulos, periodo no AAAAMM o
--     p_datos que no es un arreglo de hasta 20.000. Ningún monto ni otra columna.
--   venta_datos_sunat_auditar(p_venta uuid, p_campos text[]) -> void                                                     (contapp_backend)
--     SECURITY DEFINER de contapp_migrator, search_path fijo. Audita venta.datos_sunat_editados (actor usuario, entidad venta, datos
--     exactamente {periodo, campos}) en la transacción de quien llama. Orden: 42501 sin estudio o usuario en la sesión; 22023 campos
--     nulos, vacíos, repetidos o fuera de {fechaVencimiento, modificado, nombreContraparte}; P0002 venta nula, inexistente o ajena.
--     Nunca los valores de los datos.

ALTER TABLE "auditoria" DROP CONSTRAINT "auditoria_accion_valida";--> statement-breakpoint
ALTER TABLE "auditoria" ADD CONSTRAINT "auditoria_accion_valida" CHECK ("auditoria"."accion" IN ('sesion.ingreso', 'invitacion.creada', 'invitacion.revocada', 'invitacion.modificada', 'miembro.alta', 'miembro.rol_cambiado', 'miembro.desactivado', 'miembro.reactivado', 'miembro.eliminado', 'asignacion.agregada', 'asignacion.quitada', 'asignacion.tipo_cambiado', 'cliente.creado', 'cliente.editado', 'cliente.archivado', 'cliente.reactivado', 'cliente.eliminado', 'credencial.guardada', 'credencial.verificada', 'credencial.invalidada', 'credencial.descifrada', 'propuesta.cargada', 'compra.operacion', 'venta.agregada', 'venta.excluida', 'venta.restaurada', 'venta.salto_justificado', 'xml.subido', 'periodo.estado_cambiado', 'archivo.generado', 'sunat.envio', 'regla.creada', 'regla.editada', 'regla.activada', 'regla.desactivada', 'regla.eliminada', 'estudio.regla_motor', 'estudio.aporte_catalogo', 'compra.historial', 'buzon.captura_solicitada', 'buzon.apertura_solicitada', 'buzon.contenido_visto', 'buzon.adjunto_descargado', 'buzon.contenido_obtenido', 'buzon.atendido', 'buzon.atencion_deshecha', 'regla.historial_importado', 'regla.candidata_descartada', 'prorrata.declaraciones_obtenidas', 'prorrata.mes_manual_guardado', 'prorrata.mes_manual_eliminado', 'prorrata.usada_guardada', 'gnd.palabra_agregada', 'gnd.palabra_desactivada', 'gnd.palabra_reactivada', 'gnd.palabra_aprendida', 'gnd.global_desactivada', 'gnd.global_reactivada', 'gnd.umbral_cambiado', 'gnd.categorias_cliente', 'correo.preferencia_cambiada', 'rol.creado', 'rol.editado', 'rol.eliminado', 'ventas.cruce_solicitado', 'ventas.cruce_ejecutado', 'plataforma.suscripcion_asignada', 'plataforma.plan_editado', 'cliente.eliminacion_solicitada', 'cliente.eliminacion_cancelada', 'compras.propuesta_importada', 'venta.datos_sunat_editados'));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.venta_inmutable() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_datos CONSTANT text[] := ARRAY['fecha_vencimiento', 'mod_fecha', 'mod_tipo', 'mod_serie', 'mod_numero', 'nombre_contraparte'];
  v_col text;
BEGIN
  IF TG_LEVEL = 'STATEMENT' THEN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = current_user AND r.rolsuper) THEN
      RETURN NULL;
    END IF;
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'venta: no se trunca';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    -- 043 (R-8): solo los datos para SUNAT; el resto de la fila no cambia.
    -- Un UPDATE que no cambia ningún dato tampoco se admite (como antes de 0101, cualquier otro UPDATE da 42501).
    IF (to_jsonb(NEW) - v_datos) IS DISTINCT FROM (to_jsonb(OLD) - v_datos) OR to_jsonb(NEW) = to_jsonb(OLD) THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'venta: las filas no se modifican';
    END IF;
    IF current_user = 'contapp_worker' THEN
      FOREACH v_col IN ARRAY v_datos LOOP
        IF (to_jsonb(OLD) -> v_col) <> 'null'::jsonb AND (to_jsonb(OLD) -> v_col) IS DISTINCT FROM (to_jsonb(NEW) -> v_col) THEN
          RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'venta: el worker solo completa datos vacios';
        END IF;
      END LOOP;
    END IF;
    RETURN NEW;
  END IF;
  IF current_user = 'contapp_purgador' THEN
    IF OLD.tenant_id::text = lower(nullif(current_setting('app.tenant_id', true), ''))
       AND OLD.cliente_id::text = lower(nullif(current_setting('app.cliente_purga', true), '')) THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'venta: solo se purgan las filas del cliente en eliminacion';
  END IF;
  IF OLD.origen <> 'manual' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'venta: solo se pueden quitar las filas agregadas a mano';
  END IF;
  RETURN OLD;
END
$$;--> statement-breakpoint
ALTER FUNCTION public.venta_inmutable() OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.venta_inmutable() FROM PUBLIC;--> statement-breakpoint
GRANT UPDATE (fecha_vencimiento, mod_fecha, mod_tipo, mod_serie, mod_numero, nombre_contraparte) ON public.venta
  TO contapp_backend, contapp_worker;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.compra_version_datos_completar() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_datos CONSTANT text[] := ARRAY['car', 'fecha_vencimiento', 'dam_anio', 'mod_fecha', 'mod_tipo', 'mod_serie', 'mod_numero', 'mod_dam'];
  v_col text;
BEGIN
  IF (to_jsonb(NEW) - v_datos) IS DISTINCT FROM (to_jsonb(OLD) - v_datos) OR to_jsonb(NEW) = to_jsonb(OLD) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'compra_version: las versiones no se modifican';
  END IF;
  FOREACH v_col IN ARRAY v_datos LOOP
    IF (to_jsonb(OLD) -> v_col) <> 'null'::jsonb AND (to_jsonb(OLD) -> v_col) IS DISTINCT FROM (to_jsonb(NEW) -> v_col) THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'compra_version: solo se completan datos vacios';
    END IF;
  END LOOP;
  IF NOT EXISTS (
    SELECT 1 FROM public.compra c WHERE c.tenant_id = OLD.tenant_id AND c.id = OLD.compra_id AND c.version_vigente = OLD.n
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'compra_version: solo se completa la version vigente';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
ALTER FUNCTION public.compra_version_datos_completar() OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.compra_version_datos_completar() FROM PUBLIC;--> statement-breakpoint
DROP TRIGGER IF EXISTS compra_version_datos_completar ON public.compra_version;--> statement-breakpoint
CREATE TRIGGER compra_version_datos_completar BEFORE UPDATE ON public.compra_version
  FOR EACH ROW EXECUTE FUNCTION public.compra_version_datos_completar();--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.completar_datos_compras(p_cliente uuid, p_periodo text, p_datos jsonb) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_uuid CONSTANT text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_tenant_txt text := nullif(current_setting('app.tenant_id', true), '');
  v_tenant uuid;
  v_n integer;
BEGIN
  IF v_tenant_txt IS NULL OR v_tenant_txt !~ v_uuid THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'completar_datos_compras: sesion sin estudio';
  END IF;
  v_tenant := v_tenant_txt::uuid;
  IF p_cliente IS NULL OR p_periodo IS NULL OR p_periodo !~ '^[0-9]{4}(0[1-9]|1[0-2])$' OR p_datos IS NULL
     OR jsonb_typeof(p_datos) <> 'array' OR jsonb_array_length(p_datos) > 20000 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'completar_datos_compras: parametro invalido';
  END IF;
  -- Solo las 8 columnas de 0100, solo de NULL a un valor, solo en la versión vigente de una compra viva del estudio. El documento
  -- modificado va entero: se escribe solo si todas sus columnas están en NULL.
  UPDATE public.compra_version v SET
      car = coalesce(v.car, x.car),
      fecha_vencimiento = coalesce(v.fecha_vencimiento, x.fecha_vencimiento::date),
      dam_anio = coalesce(v.dam_anio, x.dam_anio::smallint),
      mod_fecha = CASE WHEN v.mod_fecha IS NULL AND v.mod_tipo IS NULL AND v.mod_serie IS NULL AND v.mod_numero IS NULL AND v.mod_dam IS NULL
                       THEN x.mod_fecha::date ELSE v.mod_fecha END,
      mod_tipo = CASE WHEN v.mod_fecha IS NULL AND v.mod_tipo IS NULL AND v.mod_serie IS NULL AND v.mod_numero IS NULL AND v.mod_dam IS NULL
                      THEN x.mod_tipo ELSE v.mod_tipo END,
      mod_serie = CASE WHEN v.mod_fecha IS NULL AND v.mod_tipo IS NULL AND v.mod_serie IS NULL AND v.mod_numero IS NULL AND v.mod_dam IS NULL
                       THEN x.mod_serie ELSE v.mod_serie END,
      mod_numero = CASE WHEN v.mod_fecha IS NULL AND v.mod_tipo IS NULL AND v.mod_serie IS NULL AND v.mod_numero IS NULL AND v.mod_dam IS NULL
                        THEN x.mod_numero ELSE v.mod_numero END,
      mod_dam = CASE WHEN v.mod_fecha IS NULL AND v.mod_tipo IS NULL AND v.mod_serie IS NULL AND v.mod_numero IS NULL AND v.mod_dam IS NULL
                     THEN x.mod_dam ELSE v.mod_dam END
    FROM public.compra c,
         jsonb_to_recordset(p_datos) AS x(clave text, car text, fecha_vencimiento text, dam_anio text, mod_fecha text, mod_tipo text,
           mod_serie text, mod_numero text, mod_dam text)
   WHERE c.tenant_id = v_tenant AND c.cliente_id = p_cliente AND c.periodo = p_periodo AND c.descartada_en IS NULL AND c.clave = x.clave
     AND v.tenant_id = c.tenant_id AND v.compra_id = c.id AND v.n = c.version_vigente
     AND ((v.car IS NULL AND x.car IS NOT NULL)
       OR (v.fecha_vencimiento IS NULL AND x.fecha_vencimiento IS NOT NULL)
       OR (v.dam_anio IS NULL AND x.dam_anio IS NOT NULL)
       OR (v.mod_fecha IS NULL AND v.mod_tipo IS NULL AND v.mod_serie IS NULL AND v.mod_numero IS NULL AND v.mod_dam IS NULL
           AND (x.mod_fecha IS NOT NULL OR x.mod_tipo IS NOT NULL OR x.mod_serie IS NOT NULL OR x.mod_numero IS NOT NULL
                OR x.mod_dam IS NOT NULL)));
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END
$$;--> statement-breakpoint
ALTER FUNCTION public.completar_datos_compras(uuid, text, jsonb) OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.completar_datos_compras(uuid, text, jsonb)
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador,
       contapp_purgador;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.completar_datos_compras(uuid, text, jsonb) TO contapp_worker;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.venta_datos_sunat_auditar(p_venta uuid, p_campos text[]) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_uuid CONSTANT text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_permitidos CONSTANT text[] := ARRAY['fechaVencimiento', 'modificado', 'nombreContraparte'];
  v_tenant_txt text := nullif(current_setting('app.tenant_id', true), '');
  v_usuario_txt text := nullif(current_setting('app.user_id', true), '');
  v_tenant uuid;
  v_venta record;
  v_campos text[];
BEGIN
  IF v_tenant_txt IS NULL OR v_tenant_txt !~ v_uuid OR v_usuario_txt IS NULL OR v_usuario_txt !~ v_uuid THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'venta_datos_sunat_auditar: sesion sin estudio o sin usuario';
  END IF;
  v_tenant := v_tenant_txt::uuid;
  IF p_campos IS NULL OR coalesce(array_ndims(p_campos), 1) <> 1 OR coalesce(cardinality(p_campos), 0) = 0
     OR EXISTS (SELECT 1 FROM unnest(p_campos) AS x(c) WHERE x.c IS NULL OR NOT (x.c = ANY (v_permitidos)))
     OR (SELECT count(DISTINCT x.c) FROM unnest(p_campos) AS x(c)) <> cardinality(p_campos) THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'venta_datos_sunat_auditar: campos invalidos';
  END IF;
  SELECT array_agg(x.c ORDER BY x.c COLLATE "C") INTO v_campos FROM unnest(p_campos) AS x(c);
  SELECT v.id, v.cliente_id, v.periodo INTO v_venta FROM public.venta v WHERE v.tenant_id = v_tenant AND v.id = p_venta;
  IF p_venta IS NULL OR NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'venta_datos_sunat_auditar: venta no encontrada';
  END IF;
  PERFORM public.auditoria_registrar(v_tenant, 'venta.datos_sunat_editados', v_venta.cliente_id, 'venta', v_venta.id,
    jsonb_build_object('periodo', v_venta.periodo::text, 'campos', to_jsonb(v_campos)));
END
$$;--> statement-breakpoint
ALTER FUNCTION public.venta_datos_sunat_auditar(uuid, text[]) OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.venta_datos_sunat_auditar(uuid, text[])
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador,
       contapp_purgador;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.venta_datos_sunat_auditar(uuid, text[]) TO contapp_backend;
