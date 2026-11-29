-- 0089_venta_cruce (spec 035, D-3, D-4, D-9; CA-4, CA-7, CA-8). Cruce de ventas con los comprobantes emitidos en SOL. DDL de drizzle-kit
-- (tablas, FK, CHECK e índices) reescrito para ser REPETIBLE: IF NOT EXISTS, DROP ... IF EXISTS antes de cada ADD CONSTRAINT, CREATE OR
-- REPLACE; luego RLS, dueño, grants, el trigger de solo inserción y la función acotada del worker. Patrón de 0065 y 0066.
--   venta_cruce          un encabezado por llamada del worker (repetir crea otro; el vigente es el más reciente por ejecutado_en):
--                        periodo AAAAMM, trabajo (uuid NULL, sin FK, como prorrata_obtencion), conteos >= 0 que calcula la función.
--                        Única (tenant, id) para la FK compuesta de las filas; índice (tenant, cliente, periodo, ejecutado_en).
--   venta_cruce_emitido  una fila por comprobante tal como lo dio SOL: montos NUMERIC(14,2) NULL (NULL = SOL no lo da), total NOT NULL,
--                        tipo de cambio NUMERIC(7,3) NULL; estado vigente | anulado; fuente portal | sistema_propio; moneda PEN | USD.
--                        FK (tenant, cruce) -> encabezado: una fila de otro estudio es imposible. Índice (tenant, cruce).
--   Las dos: FK (tenant) -> tenant, RLS ENABLE + FORCE y tenant_isolation; el backend solo SELECT; el worker y el resto nada; ningún rol
--   de la app tiene INSERT, UPDATE ni DELETE: escribe solo venta_cruce_registrar. Solo inserción: trigger BEFORE UPDATE OR DELETE
--   (SECURITY INVOKER) que da 42501 a todos salvo al superusuario (mantenimiento y 037), también al dueño.
--   auditoria_accion_valida suma ventas.cruce_solicitado y ventas.cruce_ejecutado.
--
--   venta_cruce_registrar(p_cliente, p_periodo char(6), p_trabajo, p_emitidos jsonb) -> uuid (encabezado nuevo)       (contapp_worker)
--     SECURITY DEFINER de contapp_migrator (no superusuario ni BYPASSRLS: la RLS sigue aplicando con el app.tenant_id de la sesión),
--     search_path fijo, nombres calificados, SQLSTATE y mensajes fijos (nunca RUC, documentos, nombres ni montos). Corre en la
--     transacción del worker sin SAVEPOINT ni bloques EXCEPTION: las entradas se validan con expresiones regulares y rangos ANTES de
--     convertir (ninguna conversión puede fallar). Orden: estudio (42501) -> cliente del estudio (P0002 ajeno o inexistente) ->
--     periodo AAAAMM (22023) -> p_emitidos arreglo de <= 20 000 objetos con EXACTAMENTE las claves de venta_cruce_emitido salvo los ids
--     (22023 a TODO, sin escribir nada): tipo, serie, numero y clave cadenas no vacías; fecha_emision AAAA-MM-DD real;
--     doc_receptor cadena; tipo_doc_receptor y nombre_receptor cadena o null; moneda PEN | USD; tipo_cambio null o d{1,4}(.d{1,3})?;
--     montos null o -?d{1,12}(.d{1,2})? (total obligatorio): sin redondeo silencioso ni notación científica; estado vigente | anulado;
--     fuente portal | sistema_propio. La clave la calcula el worker (claveNormalizada); la función no la recalcula. Cuenta emitidos,
--     vigentes y anulados, inserta el encabezado y las filas en el orden recibido y audita ventas.cruce_ejecutado (actor trabajo cuando
--     el worker fija app.trabajo_id; entidad venta_cruce) con {periodo, emitidos, vigentes, anulados}: solo conteos. Nunca toca venta,
--     venta_exclusion, venta_periodo ni propuesta.
--   venta_cruce_auditar_solicitud(p_cliente, p_periodo char(6)) -> void                                                  (contapp_backend)
--     SECURITY DEFINER de contapp_migrator, search_path fijo. Audita ventas.cruce_solicitado (actor usuario, entidad cliente, datos
--     exactamente {periodo}) en la transacción de quien llama, una fila por llamada. 42501 sin estudio o usuario en la sesión; P0002
--     (mismo mensaje) cliente nulo, inexistente o ajeno; 22023 periodo no AAAAMM. Solo audita.

-- ---- Tablas --------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "venta_cruce" (
	"id" uuid PRIMARY KEY DEFAULT uuid_v7() NOT NULL,
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"cliente_id" uuid NOT NULL,
	"periodo" char(6) NOT NULL,
	"trabajo_id" uuid,
	"ejecutado_en" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"emitidos" integer NOT NULL,
	"vigentes" integer NOT NULL,
	"anulados" integer NOT NULL,
	CONSTRAINT "venta_cruce_tenant_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "venta_cruce_periodo_formato" CHECK ("venta_cruce"."periodo" ~ '^[0-9]{4}(0[1-9]|1[0-2])$'),
	CONSTRAINT "venta_cruce_conteos_no_negativos" CHECK ("venta_cruce"."emitidos" >= 0 AND "venta_cruce"."vigentes" >= 0 AND "venta_cruce"."anulados" >= 0)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "venta_cruce_emitido" (
	"id" uuid PRIMARY KEY DEFAULT uuid_v7() NOT NULL,
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"cruce_id" uuid NOT NULL,
	"tipo" text NOT NULL,
	"serie" text NOT NULL,
	"numero" text NOT NULL,
	"clave" text NOT NULL,
	"fecha_emision" date NOT NULL,
	"tipo_doc_receptor" text,
	"doc_receptor" text NOT NULL,
	"nombre_receptor" text,
	"moneda" text NOT NULL,
	"tipo_cambio" numeric(7, 3),
	"base_gravada" numeric(14, 2),
	"igv" numeric(14, 2),
	"exonerada" numeric(14, 2),
	"inafecta" numeric(14, 2),
	"isc" numeric(14, 2),
	"icbper" numeric(14, 2),
	"otros" numeric(14, 2),
	"total" numeric(14, 2) NOT NULL,
	"estado" text NOT NULL,
	"fuente" text NOT NULL,
	CONSTRAINT "venta_cruce_emitido_estado_valido" CHECK ("venta_cruce_emitido"."estado" IN ('vigente', 'anulado')),
	CONSTRAINT "venta_cruce_emitido_fuente_valida" CHECK ("venta_cruce_emitido"."fuente" IN ('portal', 'sistema_propio')),
	CONSTRAINT "venta_cruce_emitido_moneda_valida" CHECK ("venta_cruce_emitido"."moneda" IN ('PEN', 'USD'))
);
--> statement-breakpoint

-- ---- FK ------------------------------------------------------------------------------------------------------------------
ALTER TABLE "venta_cruce" DROP CONSTRAINT IF EXISTS "venta_cruce_tenant_id_tenant_id_fk";--> statement-breakpoint
ALTER TABLE "venta_cruce" ADD CONSTRAINT "venta_cruce_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venta_cruce" DROP CONSTRAINT IF EXISTS "venta_cruce_cliente_fk";--> statement-breakpoint
ALTER TABLE "venta_cruce" ADD CONSTRAINT "venta_cruce_cliente_fk" FOREIGN KEY ("tenant_id","cliente_id") REFERENCES "public"."cliente"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venta_cruce_emitido" DROP CONSTRAINT IF EXISTS "venta_cruce_emitido_tenant_id_tenant_id_fk";--> statement-breakpoint
ALTER TABLE "venta_cruce_emitido" ADD CONSTRAINT "venta_cruce_emitido_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venta_cruce_emitido" DROP CONSTRAINT IF EXISTS "venta_cruce_emitido_cruce_fk";--> statement-breakpoint
ALTER TABLE "venta_cruce_emitido" ADD CONSTRAINT "venta_cruce_emitido_cruce_fk" FOREIGN KEY ("tenant_id","cruce_id") REFERENCES "public"."venta_cruce"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint

-- ---- Índices ---------------------------------------------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS "venta_cruce_cliente_periodo_idx" ON "venta_cruce" USING btree ("tenant_id","cliente_id","periodo","ejecutado_en");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "venta_cruce_emitido_cruce_idx" ON "venta_cruce_emitido" USING btree ("tenant_id","cruce_id");--> statement-breakpoint

-- ---- CHECK de acciones de auditoría ----------------------------------------------------------------------------------------
ALTER TABLE "auditoria" DROP CONSTRAINT IF EXISTS "auditoria_accion_valida";--> statement-breakpoint
ALTER TABLE "auditoria" ADD CONSTRAINT "auditoria_accion_valida" CHECK ("auditoria"."accion" IN ('sesion.ingreso', 'invitacion.creada', 'invitacion.revocada', 'invitacion.modificada', 'miembro.alta', 'miembro.rol_cambiado', 'miembro.desactivado', 'miembro.reactivado', 'miembro.eliminado', 'asignacion.agregada', 'asignacion.quitada', 'asignacion.tipo_cambiado', 'cliente.creado', 'cliente.editado', 'cliente.archivado', 'cliente.reactivado', 'cliente.eliminado', 'credencial.guardada', 'credencial.verificada', 'credencial.invalidada', 'credencial.descifrada', 'propuesta.cargada', 'compra.operacion', 'venta.agregada', 'venta.excluida', 'venta.restaurada', 'venta.salto_justificado', 'xml.subido', 'periodo.estado_cambiado', 'archivo.generado', 'sunat.envio', 'regla.creada', 'regla.editada', 'regla.activada', 'regla.desactivada', 'regla.eliminada', 'estudio.regla_motor', 'estudio.aporte_catalogo', 'compra.historial', 'buzon.captura_solicitada', 'buzon.apertura_solicitada', 'buzon.contenido_visto', 'buzon.adjunto_descargado', 'buzon.contenido_obtenido', 'buzon.atendido', 'buzon.atencion_deshecha', 'regla.historial_importado', 'regla.candidata_descartada', 'prorrata.declaraciones_obtenidas', 'prorrata.mes_manual_guardado', 'prorrata.mes_manual_eliminado', 'prorrata.usada_guardada', 'gnd.palabra_agregada', 'gnd.palabra_desactivada', 'gnd.palabra_reactivada', 'gnd.palabra_aprendida', 'gnd.global_desactivada', 'gnd.global_reactivada', 'gnd.umbral_cambiado', 'gnd.categorias_cliente', 'correo.preferencia_cambiada', 'rol.creado', 'rol.editado', 'rol.eliminado', 'ventas.cruce_solicitado', 'ventas.cruce_ejecutado'));--> statement-breakpoint

-- ---- RLS, dueño y grants (backend SELECT; worker y el resto nada) ---------------------------------------------------------
ALTER TABLE public.venta_cruce OWNER TO contapp_migrator;--> statement-breakpoint
ALTER TABLE public.venta_cruce ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.venta_cruce FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON public.venta_cruce;--> statement-breakpoint
CREATE POLICY tenant_isolation ON public.venta_cruce FOR ALL
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
REVOKE ALL ON public.venta_cruce
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador;--> statement-breakpoint
GRANT SELECT ON public.venta_cruce TO contapp_backend;--> statement-breakpoint

ALTER TABLE public.venta_cruce_emitido OWNER TO contapp_migrator;--> statement-breakpoint
ALTER TABLE public.venta_cruce_emitido ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.venta_cruce_emitido FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON public.venta_cruce_emitido;--> statement-breakpoint
CREATE POLICY tenant_isolation ON public.venta_cruce_emitido FOR ALL
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
REVOKE ALL ON public.venta_cruce_emitido
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador;--> statement-breakpoint
GRANT SELECT ON public.venta_cruce_emitido TO contapp_backend;--> statement-breakpoint

-- ---- Solo inserción (vale también para el dueño; solo un superusuario actualiza o borra: mantenimiento y 037) ------------------
-- SECURITY INVOKER: current_user es quien escribe.
CREATE OR REPLACE FUNCTION public.venta_cruce_solo_insercion() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = current_user AND r.rolsuper) THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'venta_cruce: las filas no se modifican ni se borran';
END
$$;--> statement-breakpoint
ALTER FUNCTION public.venta_cruce_solo_insercion() OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.venta_cruce_solo_insercion()
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador;--> statement-breakpoint
DROP TRIGGER IF EXISTS venta_cruce_solo_insercion ON public.venta_cruce;--> statement-breakpoint
CREATE TRIGGER venta_cruce_solo_insercion BEFORE UPDATE OR DELETE ON public.venta_cruce
  FOR EACH ROW EXECUTE FUNCTION public.venta_cruce_solo_insercion();--> statement-breakpoint
DROP TRIGGER IF EXISTS venta_cruce_emitido_solo_insercion ON public.venta_cruce_emitido;--> statement-breakpoint
CREATE TRIGGER venta_cruce_emitido_solo_insercion BEFORE UPDATE OR DELETE ON public.venta_cruce_emitido
  FOR EACH ROW EXECUTE FUNCTION public.venta_cruce_solo_insercion();--> statement-breakpoint

-- ---- Registrar un cruce (worker, sin SAVEPOINT) ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.venta_cruce_registrar(p_cliente uuid, p_periodo char(6), p_trabajo uuid, p_emitidos jsonb)
  RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_uuid CONSTANT text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_periodo_re CONSTANT text := '^[0-9]{4}(0[1-9]|1[0-2])$';
  v_monto CONSTANT text := '^-?[0-9]{1,12}(\.[0-9]{1,2})?$';
  v_cambio CONSTANT text := '^[0-9]{1,4}(\.[0-9]{1,3})?$';
  v_fecha CONSTANT text := '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$';
  v_tope CONSTANT integer := 20000;
  v_claves CONSTANT text[] := ARRAY['tipo', 'serie', 'numero', 'clave', 'fecha_emision', 'tipo_doc_receptor', 'doc_receptor',
                                    'nombre_receptor', 'moneda', 'tipo_cambio', 'base_gravada', 'igv', 'exonerada', 'inafecta', 'isc',
                                    'icbper', 'otros', 'total', 'estado', 'fuente'];
  v_tenant_txt text := nullif(current_setting('app.tenant_id', true), '');
  v_tenant uuid;
  v_periodo text;
  v_id uuid;
  v_emitidos integer;
  v_vigentes integer;
  v_anulados integer;
BEGIN
  -- ---- Quién llama ----
  IF v_tenant_txt IS NULL OR v_tenant_txt !~ v_uuid THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'venta_cruce_registrar: sesion sin estudio';
  END IF;
  v_tenant := v_tenant_txt::uuid;

  -- ---- 1. Cliente del estudio ----
  IF p_cliente IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.cliente k WHERE k.tenant_id = v_tenant AND k.id = p_cliente
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'venta_cruce_registrar: cliente no encontrado';
  END IF;

  -- ---- 2. Periodo ----
  v_periodo := p_periodo::text;
  IF v_periodo IS NULL OR v_periodo !~ v_periodo_re THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'venta_cruce_registrar: periodo invalido';
  END IF;

  -- ---- 3. Emitidos: todos o ninguno ----
  IF jsonb_typeof(p_emitidos) IS DISTINCT FROM 'array' OR jsonb_array_length(p_emitidos) > v_tope THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'venta_cruce_registrar: emitidos invalidos';
  END IF;
  -- Cada WHEN es una condición que nunca da NULL ni falla (coalesce; las conversiones solo tras su expresión regular).
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_emitidos) AS e(v)
     WHERE NOT CASE
       WHEN jsonb_typeof(e.v) IS DISTINCT FROM 'object' THEN false
       WHEN NOT (e.v ?& v_claves) OR (SELECT count(*) FROM jsonb_object_keys(e.v)) <> cardinality(v_claves) THEN false
       WHEN NOT coalesce(
              jsonb_typeof(e.v -> 'tipo') = 'string' AND jsonb_typeof(e.v -> 'serie') = 'string'
          AND jsonb_typeof(e.v -> 'numero') = 'string' AND jsonb_typeof(e.v -> 'clave') = 'string'
          AND jsonb_typeof(e.v -> 'fecha_emision') = 'string' AND jsonb_typeof(e.v -> 'doc_receptor') = 'string'
          AND jsonb_typeof(e.v -> 'moneda') = 'string' AND jsonb_typeof(e.v -> 'total') = 'string'
          AND jsonb_typeof(e.v -> 'estado') = 'string' AND jsonb_typeof(e.v -> 'fuente') = 'string'
          AND jsonb_typeof(e.v -> 'tipo_doc_receptor') IN ('string', 'null')
          AND jsonb_typeof(e.v -> 'nombre_receptor') IN ('string', 'null')
          AND jsonb_typeof(e.v -> 'tipo_cambio') IN ('string', 'null')
          AND jsonb_typeof(e.v -> 'base_gravada') IN ('string', 'null') AND jsonb_typeof(e.v -> 'igv') IN ('string', 'null')
          AND jsonb_typeof(e.v -> 'exonerada') IN ('string', 'null') AND jsonb_typeof(e.v -> 'inafecta') IN ('string', 'null')
          AND jsonb_typeof(e.v -> 'isc') IN ('string', 'null') AND jsonb_typeof(e.v -> 'icbper') IN ('string', 'null')
          AND jsonb_typeof(e.v -> 'otros') IN ('string', 'null'), false) THEN false
       -- Identidad y receptor: no vacíos (salvo el documento) y de largo acotado.
       WHEN NOT coalesce(
              char_length(e.v ->> 'tipo') BETWEEN 1 AND 20 AND char_length(e.v ->> 'serie') BETWEEN 1 AND 20
          AND char_length(e.v ->> 'numero') BETWEEN 1 AND 20 AND char_length(e.v ->> 'clave') BETWEEN 1 AND 100
          AND char_length(e.v ->> 'doc_receptor') <= 100
          AND (e.v ->> 'tipo_doc_receptor' IS NULL OR char_length(e.v ->> 'tipo_doc_receptor') <= 10)
          AND (e.v ->> 'nombre_receptor' IS NULL OR char_length(e.v ->> 'nombre_receptor') <= 1000), false) THEN false
       WHEN NOT coalesce(
              (e.v ->> 'moneda') IN ('PEN', 'USD') AND (e.v ->> 'estado') IN ('vigente', 'anulado')
          AND (e.v ->> 'fuente') IN ('portal', 'sistema_propio'), false) THEN false
       -- Montos dentro de NUMERIC(14,2) con signo y hasta 2 decimales; tipo de cambio dentro de NUMERIC(7,3) con hasta 3.
       WHEN NOT coalesce(
              (e.v ->> 'total') ~ v_monto
          AND (e.v ->> 'base_gravada' IS NULL OR (e.v ->> 'base_gravada') ~ v_monto)
          AND (e.v ->> 'igv' IS NULL OR (e.v ->> 'igv') ~ v_monto)
          AND (e.v ->> 'exonerada' IS NULL OR (e.v ->> 'exonerada') ~ v_monto)
          AND (e.v ->> 'inafecta' IS NULL OR (e.v ->> 'inafecta') ~ v_monto)
          AND (e.v ->> 'isc' IS NULL OR (e.v ->> 'isc') ~ v_monto)
          AND (e.v ->> 'icbper' IS NULL OR (e.v ->> 'icbper') ~ v_monto)
          AND (e.v ->> 'otros' IS NULL OR (e.v ->> 'otros') ~ v_monto)
          AND (e.v ->> 'tipo_cambio' IS NULL OR (e.v ->> 'tipo_cambio') ~ v_cambio), false) THEN false
       -- Fecha real (AAAA-MM-DD): el día existe en ese mes.
       WHEN NOT coalesce((e.v ->> 'fecha_emision') ~ v_fecha, false) THEN false
       ELSE substr(e.v ->> 'fecha_emision', 1, 4)::integer >= 1900
        AND substr(e.v ->> 'fecha_emision', 9, 2)::integer
            <= extract(day FROM (make_date(substr(e.v ->> 'fecha_emision', 1, 4)::integer,
                                           substr(e.v ->> 'fecha_emision', 6, 2)::integer, 1)
                                 + interval '1 month' - interval '1 day'))::integer
     END
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'venta_cruce_registrar: emitidos invalidos';
  END IF;

  -- ---- 4. Encabezado (conteos de la función), filas en el orden recibido y auditoría (solo conteos) ----
  SELECT count(*)::integer,
         (count(*) FILTER (WHERE e.v ->> 'estado' = 'vigente'))::integer,
         (count(*) FILTER (WHERE e.v ->> 'estado' = 'anulado'))::integer
    INTO v_emitidos, v_vigentes, v_anulados
    FROM jsonb_array_elements(p_emitidos) AS e(v);
  INSERT INTO public.venta_cruce (tenant_id, cliente_id, periodo, trabajo_id, ejecutado_en, emitidos, vigentes, anulados)
  VALUES (v_tenant, p_cliente, v_periodo::char(6), p_trabajo, clock_timestamp(), v_emitidos, v_vigentes, v_anulados)
  RETURNING id INTO v_id;
  INSERT INTO public.venta_cruce_emitido (tenant_id, cruce_id, tipo, serie, numero, clave, fecha_emision, tipo_doc_receptor,
                                          doc_receptor, nombre_receptor, moneda, tipo_cambio, base_gravada, igv, exonerada, inafecta,
                                          isc, icbper, otros, total, estado, fuente)
  SELECT v_tenant, v_id, e.v ->> 'tipo', e.v ->> 'serie', e.v ->> 'numero', e.v ->> 'clave',
         make_date(substr(e.v ->> 'fecha_emision', 1, 4)::integer, substr(e.v ->> 'fecha_emision', 6, 2)::integer,
                   substr(e.v ->> 'fecha_emision', 9, 2)::integer),
         e.v ->> 'tipo_doc_receptor', e.v ->> 'doc_receptor', e.v ->> 'nombre_receptor', e.v ->> 'moneda',
         (e.v ->> 'tipo_cambio')::numeric(7, 3), (e.v ->> 'base_gravada')::numeric(14, 2), (e.v ->> 'igv')::numeric(14, 2),
         (e.v ->> 'exonerada')::numeric(14, 2), (e.v ->> 'inafecta')::numeric(14, 2), (e.v ->> 'isc')::numeric(14, 2),
         (e.v ->> 'icbper')::numeric(14, 2), (e.v ->> 'otros')::numeric(14, 2), (e.v ->> 'total')::numeric(14, 2),
         e.v ->> 'estado', e.v ->> 'fuente'
    FROM jsonb_array_elements(p_emitidos) WITH ORDINALITY AS e(v, n)
   ORDER BY e.n;

  PERFORM public.auditoria_registrar(v_tenant, 'ventas.cruce_ejecutado', p_cliente, 'venta_cruce', v_id,
    jsonb_build_object('periodo', v_periodo, 'emitidos', v_emitidos, 'vigentes', v_vigentes, 'anulados', v_anulados));
  RETURN v_id;
END
$$;--> statement-breakpoint
ALTER FUNCTION public.venta_cruce_registrar(uuid, char(6), uuid, jsonb) OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.venta_cruce_registrar(uuid, char(6), uuid, jsonb)
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.venta_cruce_registrar(uuid, char(6), uuid, jsonb) TO contapp_worker;
--> statement-breakpoint

-- ---- Auditar la solicitud del cruce (backend; ningún rol del backend escribe en auditoria) ------------------------------------
-- Solo audita, en la transacción de quien llama: una fila ventas.cruce_solicitado por llamada (sin deduplicar), actor usuario
-- (app.user_id), entidad cliente, datos exactamente {periodo}. Orden: sesión con estudio y usuario (42501) -> cliente del estudio
-- (P0002, mismo mensaje para nulo, inexistente o ajeno) -> periodo AAAAMM (22023). Nunca toca cruces, emitidos, ventas ni trabajos.
CREATE OR REPLACE FUNCTION public.venta_cruce_auditar_solicitud(p_cliente uuid, p_periodo char(6)) RETURNS void
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_uuid CONSTANT text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_tenant_txt text := nullif(current_setting('app.tenant_id', true), '');
  v_usuario_txt text := nullif(current_setting('app.user_id', true), '');
  v_tenant uuid;
  v_periodo text;
BEGIN
  IF v_tenant_txt IS NULL OR v_tenant_txt !~ v_uuid OR v_usuario_txt IS NULL OR v_usuario_txt !~ v_uuid THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'venta_cruce_auditar_solicitud: sesion sin estudio o sin usuario';
  END IF;
  v_tenant := v_tenant_txt::uuid;

  IF p_cliente IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.cliente k WHERE k.tenant_id = v_tenant AND k.id = p_cliente
  ) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'venta_cruce_auditar_solicitud: cliente no encontrado';
  END IF;

  v_periodo := p_periodo::text;
  IF v_periodo IS NULL OR v_periodo !~ '^[0-9]{4}(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'venta_cruce_auditar_solicitud: periodo invalido';
  END IF;

  PERFORM public.auditoria_registrar(v_tenant, 'ventas.cruce_solicitado', p_cliente, 'cliente', p_cliente,
    jsonb_build_object('periodo', v_periodo));
END
$$;--> statement-breakpoint
ALTER FUNCTION public.venta_cruce_auditar_solicitud(uuid, char(6)) OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.venta_cruce_auditar_solicitud(uuid, char(6))
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.venta_cruce_auditar_solicitud(uuid, char(6)) TO contapp_backend;
