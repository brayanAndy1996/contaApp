-- 0115_venta_version (spec 059b, R-7 a R-12; plan «BD»). Los montos corregidos de una venta. `venta` no cambia: es la versión 1. 0001–0114 no
-- se editan. DDL de drizzle-kit (tabla, llaves, CHECK, acciones de la auditoría; el NOT VALID es a mano); el resto, a mano y repetible.
--   venta_version  una fila por cada «corregir», «cero» u «original», con los 8 montos completos. Vigente = la de mayor `n`; sin filas,
--                  los de `venta`. RLS ENABLE + FORCE, tenant_isolation, dueño contapp_migrator. backend SELECT, INSERT y DELETE; worker
--                  SELECT; purgador SELECT y DELETE. Sin UPDATE ni TRUNCATE. La única (tenant_id, venta_id, n) es también el índice de
--                  la búsqueda de la vigente y de la FK a `venta`.
--   venta_version_valida     BEFORE INSERT (23514): venta del mismo estudio, cliente y periodo, sin exclusión vigente; «corregir», solo en
--                  PEN; «original», con los montos de `venta`; `n` = última + 1. Esta última sale con el CONSTRAINT
--                  venta_version_n_siguiente: el repositorio la distingue de las demás y la une al 23505 de la única (versión obsoleta).
--   venta_version_inmutable  BEFORE UPDATE OR DELETE por fila y BEFORE TRUNCATE (42501, también al dueño; el superusuario solo trunca):
--                  nadie actualiza; se borran las de una venta agregada a mano (se quita con ella) y, el purgador, las del cliente en
--                  eliminación.
--   auditoría      venta.corregida {periodo, accion}, sin montos: una rama más de auditoria_capturar_venta (0042), sin función nueva.
--   interno.cliente_purgar   la de 0106 más el borrado de venta_version antes que el de venta.
-- Costo: solo catálogo (milisegundos, con cualquier número de filas). La tabla nace vacía: sus CHECK y FK no recorren nada, y en `venta`,
-- `cliente`, `tenant` y `membresia` solo se toma un instante el bloqueo que crea la FK (impide escribir, no leer). Ninguna `venta` cambia ni
-- se reescribe. El CHECK de `auditoria` se crea NOT VALID: sin eso, PostgreSQL recorrería todo el registro con la tabla bloqueada para
-- comprobar algo que ya se sabe (la lista solo crece). Rige igual para toda fila nueva.
-- La versión anterior de la app puede seguir en marcha: no conoce la tabla. Volver atrás es seguro solo mientras ninguna venta esté corregida.
CREATE TABLE "venta_version" (
	"id" uuid PRIMARY KEY DEFAULT uuid_v7() NOT NULL,
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"cliente_id" uuid NOT NULL,
	"periodo" char(6) NOT NULL,
	"venta_id" uuid NOT NULL,
	"n" integer NOT NULL,
	"base_gravada" numeric(14, 2) NOT NULL,
	"igv" numeric(14, 2) NOT NULL,
	"exonerada" numeric(14, 2) NOT NULL,
	"inafecta" numeric(14, 2) NOT NULL,
	"isc" numeric(14, 2) NOT NULL,
	"icbper" numeric(14, 2) NOT NULL,
	"otros" numeric(14, 2) NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	"accion" text NOT NULL,
	"usuario_id" uuid NOT NULL,
	"creada_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "venta_version_venta_n_unique" UNIQUE("tenant_id","venta_id","n"),
	CONSTRAINT "venta_version_periodo_formato" CHECK ("venta_version"."periodo" ~ '^[0-9]{4}(0[1-9]|1[0-2])$'),
	CONSTRAINT "venta_version_n_desde_dos" CHECK ("venta_version"."n" >= 2),
	CONSTRAINT "venta_version_accion_valida" CHECK ("venta_version"."accion" IN ('corregir', 'cero', 'original')),
	CONSTRAINT "venta_version_cero_en_cero" CHECK ("venta_version"."accion" <> 'cero' OR ("venta_version"."base_gravada" = 0 AND "venta_version"."igv" = 0 AND "venta_version"."exonerada" = 0 AND "venta_version"."inafecta" = 0 AND "venta_version"."isc" = 0 AND "venta_version"."icbper" = 0 AND "venta_version"."otros" = 0 AND "venta_version"."total" = 0)),
	CONSTRAINT "venta_version_total_es_suma" CHECK ("venta_version"."accion" = 'original' OR ("venta_version"."total" = "venta_version"."base_gravada" + "venta_version"."igv" + "venta_version"."exonerada" + "venta_version"."inafecta" + "venta_version"."isc" + "venta_version"."icbper" + "venta_version"."otros" AND "venta_version"."total" <> 'NaN'))
);
--> statement-breakpoint
ALTER TABLE "auditoria" DROP CONSTRAINT "auditoria_accion_valida";--> statement-breakpoint
ALTER TABLE "venta_version" ADD CONSTRAINT "venta_version_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venta_version" ADD CONSTRAINT "venta_version_cliente_fk" FOREIGN KEY ("tenant_id","cliente_id") REFERENCES "public"."cliente"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venta_version" ADD CONSTRAINT "venta_version_venta_fk" FOREIGN KEY ("tenant_id","venta_id") REFERENCES "public"."venta"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venta_version" ADD CONSTRAINT "venta_version_usuario_fk" FOREIGN KEY ("tenant_id","usuario_id") REFERENCES "public"."membresia"("tenant_id","usuario_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auditoria" ADD CONSTRAINT "auditoria_accion_valida" CHECK ("auditoria"."accion" IN ('sesion.ingreso', 'invitacion.creada', 'invitacion.revocada', 'invitacion.modificada', 'miembro.alta', 'miembro.rol_cambiado', 'miembro.desactivado', 'miembro.reactivado', 'miembro.eliminado', 'asignacion.agregada', 'asignacion.quitada', 'asignacion.tipo_cambiado', 'cliente.creado', 'cliente.editado', 'cliente.archivado', 'cliente.reactivado', 'cliente.eliminado', 'credencial.guardada', 'credencial.verificada', 'credencial.invalidada', 'credencial.descifrada', 'propuesta.cargada', 'compra.operacion', 'venta.agregada', 'venta.excluida', 'venta.restaurada', 'venta.salto_justificado', 'xml.subido', 'periodo.estado_cambiado', 'archivo.generado', 'sunat.envio', 'regla.creada', 'regla.editada', 'regla.activada', 'regla.desactivada', 'regla.eliminada', 'estudio.regla_motor', 'estudio.aporte_catalogo', 'compra.historial', 'buzon.captura_solicitada', 'buzon.apertura_solicitada', 'buzon.contenido_visto', 'buzon.adjunto_descargado', 'buzon.contenido_obtenido', 'buzon.atendido', 'buzon.atencion_deshecha', 'regla.historial_importado', 'regla.candidata_descartada', 'prorrata.declaraciones_obtenidas', 'prorrata.mes_manual_guardado', 'prorrata.mes_manual_eliminado', 'prorrata.usada_guardada', 'gnd.palabra_agregada', 'gnd.palabra_desactivada', 'gnd.palabra_reactivada', 'gnd.palabra_aprendida', 'gnd.global_desactivada', 'gnd.global_reactivada', 'gnd.umbral_cambiado', 'gnd.categorias_cliente', 'correo.preferencia_cambiada', 'rol.creado', 'rol.editado', 'rol.eliminado', 'ventas.cruce_solicitado', 'ventas.cruce_ejecutado', 'plataforma.suscripcion_asignada', 'plataforma.plan_editado', 'cliente.eliminacion_solicitada', 'cliente.eliminacion_cancelada', 'compras.propuesta_importada', 'venta.datos_sunat_editados', 'envio.preparado', 'envio.confirmado', 'envio.ticket_recibido', 'envio.finalizado', 'envio.incierto', 'envio.verificado', 'envio.propuesta_aceptada', 'envio.preliminar_registrado', 'plataforma.escritura_cambiada', 'venta.corregida')) NOT VALID;--> statement-breakpoint

-- ---- RLS, dueño y grants -----------------------------------------------------------------------------------------------------------
ALTER TABLE public.venta_version OWNER TO contapp_migrator;--> statement-breakpoint
ALTER TABLE public.venta_version ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.venta_version FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON public.venta_version;--> statement-breakpoint
CREATE POLICY tenant_isolation ON public.venta_version FOR ALL
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
REVOKE ALL ON public.venta_version
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador,
       contapp_purgador;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON public.venta_version TO contapp_backend;--> statement-breakpoint
GRANT SELECT ON public.venta_version TO contapp_worker;--> statement-breakpoint
GRANT SELECT, DELETE ON public.venta_version TO contapp_purgador;--> statement-breakpoint

-- ---- Inserción ---------------------------------------------------------------------------------------------------------------------
-- INVOKER: lee `venta` y `venta_exclusion` con los permisos y la RLS de quien inserta (una venta de otro estudio no se ve y se rechaza).
-- El orden es el de los rechazos del servicio: excluida, en dólares, versión obsoleta. Mensajes fijos, sin ids ni montos.
CREATE OR REPLACE FUNCTION public.venta_version_valida() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v record;
  v_ultima integer;
BEGIN
  SELECT y.moneda, y.base_gravada, y.igv, y.exonerada, y.inafecta, y.isc, y.icbper, y.otros, y.total INTO v
    FROM public.venta y
   WHERE y.tenant_id = NEW.tenant_id AND y.id = NEW.venta_id AND y.cliente_id = NEW.cliente_id AND y.periodo = NEW.periodo;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'venta_version: la venta no es del mismo cliente y periodo';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.venta_exclusion e
     WHERE e.tenant_id = NEW.tenant_id AND e.venta_id = NEW.venta_id AND e.restaurada_en IS NULL
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'venta_version: la venta esta excluida';
  END IF;
  IF NEW.accion = 'corregir' AND v.moneda <> 'PEN' THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'venta_version: solo se corrige una venta en soles';
  END IF;
  IF NEW.accion = 'original'
     AND ROW(NEW.base_gravada, NEW.igv, NEW.exonerada, NEW.inafecta, NEW.isc, NEW.icbper, NEW.otros, NEW.total)
         IS DISTINCT FROM ROW(v.base_gravada, v.igv, v.exonerada, v.inafecta, v.isc, v.icbper, v.otros, v.total) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'venta_version: los montos no son los originales';
  END IF;
  SELECT x.n INTO v_ultima FROM public.venta_version x
   WHERE x.tenant_id = NEW.tenant_id AND x.venta_id = NEW.venta_id ORDER BY x.n DESC LIMIT 1;
  IF NEW.n IS DISTINCT FROM coalesce(v_ultima, 1) + 1 THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'venta_version_n_siguiente',
      MESSAGE = 'venta_version: la version no es la siguiente';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
ALTER FUNCTION public.venta_version_valida() OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.venta_version_valida() FROM PUBLIC;--> statement-breakpoint
DROP TRIGGER IF EXISTS venta_version_valida ON public.venta_version;--> statement-breakpoint
CREATE TRIGGER venta_version_valida BEFORE INSERT ON public.venta_version
  FOR EACH ROW EXECUTE FUNCTION public.venta_version_valida();--> statement-breakpoint

-- ---- Nadie actualiza; borrar, solo las de una venta agregada a mano o el purgador -----------------------------------------------------
CREATE OR REPLACE FUNCTION public.venta_version_inmutable() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_LEVEL = 'STATEMENT' THEN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = current_user AND r.rolsuper) THEN
      RETURN NULL;
    END IF;
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'venta_version: no se trunca';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'venta_version: las versiones no se modifican';
  END IF;
  IF current_user = 'contapp_purgador' THEN
    IF OLD.tenant_id::text = lower(nullif(current_setting('app.tenant_id', true), ''))
       AND OLD.cliente_id::text = lower(nullif(current_setting('app.cliente_purga', true), '')) THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'venta_version: solo se purgan las filas del cliente en eliminacion';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.venta y WHERE y.tenant_id = OLD.tenant_id AND y.id = OLD.venta_id AND y.origen = 'manual'
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'venta_version: solo se quitan las de una venta agregada a mano';
  END IF;
  RETURN OLD;
END
$$;--> statement-breakpoint
ALTER FUNCTION public.venta_version_inmutable() OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.venta_version_inmutable() FROM PUBLIC;--> statement-breakpoint
DROP TRIGGER IF EXISTS venta_version_inmutable ON public.venta_version;--> statement-breakpoint
CREATE TRIGGER venta_version_inmutable BEFORE UPDATE OR DELETE ON public.venta_version
  FOR EACH ROW EXECUTE FUNCTION public.venta_version_inmutable();--> statement-breakpoint
DROP TRIGGER IF EXISTS venta_version_sin_truncate ON public.venta_version;--> statement-breakpoint
CREATE TRIGGER venta_version_sin_truncate BEFORE TRUNCATE ON public.venta_version
  FOR EACH STATEMENT EXECUTE FUNCTION public.venta_version_inmutable();--> statement-breakpoint

-- ---- Auditoría: venta.corregida (la función de 0042 con una rama más) ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.auditoria_capturar_venta() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF TG_TABLE_NAME = 'venta' THEN
    PERFORM public.auditoria_registrar(NEW.tenant_id, 'venta.agregada', NEW.cliente_id, 'venta', NEW.id,
      jsonb_build_object('periodo', NEW.periodo::text));
  ELSIF TG_TABLE_NAME = 'venta_version' THEN
    PERFORM public.auditoria_registrar(NEW.tenant_id, 'venta.corregida', NEW.cliente_id, 'venta', NEW.venta_id,
      jsonb_build_object('periodo', NEW.periodo::text, 'accion', NEW.accion));
  ELSIF TG_TABLE_NAME = 'venta_salto_justificado' THEN
    PERFORM public.auditoria_registrar(NEW.tenant_id, 'venta.salto_justificado', NEW.cliente_id, 'venta_salto_justificado',
      NEW.id, jsonb_build_object('periodo', NEW.periodo::text));
  ELSIF TG_OP = 'INSERT' THEN
    PERFORM public.auditoria_registrar(NEW.tenant_id, 'venta.excluida', NEW.cliente_id, 'venta_exclusion', NEW.id,
      jsonb_build_object('periodo', NEW.periodo::text));
  ELSE
    PERFORM public.auditoria_registrar(NEW.tenant_id, 'venta.restaurada', NEW.cliente_id, 'venta_exclusion', NEW.id,
      jsonb_build_object('periodo', NEW.periodo::text));
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint
ALTER FUNCTION public.auditoria_capturar_venta() OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.auditoria_capturar_venta() FROM PUBLIC;--> statement-breakpoint
DROP TRIGGER IF EXISTS auditoria_venta_version ON public.venta_version;--> statement-breakpoint
CREATE TRIGGER auditoria_venta_version AFTER INSERT ON public.venta_version
  FOR EACH ROW EXECUTE FUNCTION public.auditoria_capturar_venta();--> statement-breakpoint

-- ---- Purga del cliente (037): borra las versiones antes que las ventas (misma firma, dueño contapp_purgador, search_path fijo, EXECUTE
-- solo contapp_migrator; el resto igual que 0106) ------------------------------------------------------------------------------------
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
  v_envios uuid[];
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
  v_envios := ARRAY(SELECT y.id FROM public.envio_sire y WHERE y.tenant_id = v_tenant AND y.cliente_id = p_cliente);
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
  -- 059b: las versiones, antes de las ventas a las que apuntan.
  DELETE FROM public.venta_version x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('venta_version', v_n);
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
  -- 032 (D-5): los envíos a SUNAT y sus errores y confirmaciones, antes de las versiones a las que apuntan.
  DELETE FROM public.envio_sire_error x WHERE x.tenant_id = v_tenant AND x.envio_id = ANY (v_envios);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('envio_sire_error', v_n);
  DELETE FROM public.envio_confirmacion x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('envio_confirmacion', v_n);
  DELETE FROM public.envio_sire x WHERE x.tenant_id = v_tenant AND x.cliente_id = p_cliente;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_conteos := v_conteos || jsonb_build_object('envio_sire', v_n);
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
GRANT EXECUTE ON FUNCTION interno.cliente_purgar(uuid) TO contapp_migrator;
