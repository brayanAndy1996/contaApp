-- 0100_formato_oficial (spec 043, T5). Repetible; 0001–0099 no se editan. Sin tocar RLS, políticas ni grants: `compra_version` y `venta`
-- siguen con ENABLE + FORCE y la política `tenant_isolation`, y sus GRANT son por tabla (SELECT, INSERT), así que las columnas nuevas
-- quedan cubiertas sin cambiar nada (CA-11).
--   Columnas (todas NULL, sin valor por defecto ni monto nuevo; las filas existentes quedan en NULL, CA-7, CA-12):
--     compra_version: car varchar(27) CHECK ^[0-9A-Z]{1,27}$ · fecha_vencimiento date · dam_anio smallint CHECK > 1981 · mod_fecha date ·
--                     mod_tipo char(2) · mod_serie varchar(20) · mod_numero varchar(20) · mod_dam char(3).
--     venta:          fecha_vencimiento date · mod_fecha date · mod_tipo char(2) · mod_serie varchar(20) · mod_numero varchar(20) ·
--                     nombre_contraparte varchar(200).
--     `compra` (la identidad) no cambia: una versión es una foto completa y los datos nuevos se editan con versión.
--   archivo_generado_nombre_txt_formato  acepta también el TXT oficial `LE…{080400|140400}…2.TXT` (CA-2): `.TXT` en mayúsculas y hasta 96
--                     caracteres (el nombre oficial mide 37). El `.txt` provisional de las versiones viejas se conserva igual (CA-8) y el
--                     CHECK sigue cerrando `..`, espacios, `/` y `\`.
--   aplicar_reglas_historial y aplicar_regla_historial (R-HIS, 0052 y 0050)  la versión 2 `historial` copia los datos nuevos de la
--                     versión 1, igual que copia el resto: una versión nueva nunca los pierde. Misma firma, dueño contapp_migrator,
--                     SECURITY DEFINER, search_path fijo y EXECUTE solo contapp_worker; mismas validaciones y errores.

ALTER TABLE "archivo_generado" DROP CONSTRAINT "archivo_generado_nombre_txt_formato";--> statement-breakpoint
ALTER TABLE "venta" ADD COLUMN "fecha_vencimiento" date;--> statement-breakpoint
ALTER TABLE "venta" ADD COLUMN "mod_fecha" date;--> statement-breakpoint
ALTER TABLE "venta" ADD COLUMN "mod_tipo" char(2);--> statement-breakpoint
ALTER TABLE "venta" ADD COLUMN "mod_serie" varchar(20);--> statement-breakpoint
ALTER TABLE "venta" ADD COLUMN "mod_numero" varchar(20);--> statement-breakpoint
ALTER TABLE "venta" ADD COLUMN "nombre_contraparte" varchar(200);--> statement-breakpoint
ALTER TABLE "compra_version" ADD COLUMN "car" varchar(27);--> statement-breakpoint
ALTER TABLE "compra_version" ADD COLUMN "fecha_vencimiento" date;--> statement-breakpoint
ALTER TABLE "compra_version" ADD COLUMN "dam_anio" smallint;--> statement-breakpoint
ALTER TABLE "compra_version" ADD COLUMN "mod_fecha" date;--> statement-breakpoint
ALTER TABLE "compra_version" ADD COLUMN "mod_tipo" char(2);--> statement-breakpoint
ALTER TABLE "compra_version" ADD COLUMN "mod_serie" varchar(20);--> statement-breakpoint
ALTER TABLE "compra_version" ADD COLUMN "mod_numero" varchar(20);--> statement-breakpoint
ALTER TABLE "compra_version" ADD COLUMN "mod_dam" char(3);--> statement-breakpoint
ALTER TABLE "compra_version" ADD CONSTRAINT "compra_version_car_formato" CHECK ("compra_version"."car" IS NULL OR "compra_version"."car" ~ '^[0-9A-Z]{1,27}$');--> statement-breakpoint
ALTER TABLE "compra_version" ADD CONSTRAINT "compra_version_dam_anio_valido" CHECK ("compra_version"."dam_anio" IS NULL OR "compra_version"."dam_anio" > 1981);--> statement-breakpoint
ALTER TABLE "archivo_generado" ADD CONSTRAINT "archivo_generado_nombre_txt_formato" CHECK (("archivo_generado"."nombre_txt" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,95}\.txt$' OR "archivo_generado"."nombre_txt" ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,91}\.TXT$') AND position('..' in "archivo_generado"."nombre_txt") = 0);--> statement-breakpoint

-- ---- R-HIS: la versión 2 conserva los datos nuevos de la versión 1 ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.aplicar_regla_historial(p_compra uuid, p_regla uuid, p_datos jsonb) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
  v_claves CONSTANT text[] := ARRAY['bi_dg', 'bi_dgng', 'bi_dng', 'icbper', 'igv_dg', 'igv_dgng', 'igv_dng', 'isc',
                                    'no_gravado', 'otros_tributos', 'total'];
  v_compra record;
  v_v1 record;
  v_regla record;
  v_bi numeric;
  v_igv numeric;
  v_esperado jsonb;
  v_clave text;
BEGIN
  IF v_tenant IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'aplicar_regla_historial: sesion sin estudio';
  END IF;
  IF p_compra IS NULL OR p_regla IS NULL OR p_datos IS NULL OR jsonb_typeof(p_datos) <> 'object'
     OR (SELECT array_agg(k ORDER BY k COLLATE "C") FROM jsonb_object_keys(p_datos) AS k) IS DISTINCT FROM v_claves THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'aplicar_regla_historial: aplicacion rechazada';
  END IF;
  FOREACH v_clave IN ARRAY v_claves LOOP
    IF jsonb_typeof(p_datos -> v_clave) <> 'string' OR (p_datos ->> v_clave) !~ '^-?[0-9]{1,12}([.][0-9]{1,2})?$' THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'aplicar_regla_historial: aplicacion rechazada';
    END IF;
  END LOOP;

  -- Mismo candado compartido que reglas_historial_vigentes: el interruptor no cambia a mitad de la descarga.
  PERFORM pg_advisory_xact_lock_shared(hashtextextended('reglas_motor:' || v_tenant::text, 0));
  IF EXISTS (
    SELECT 1 FROM public.estudio_regla_motor m WHERE m.tenant_id = v_tenant AND m.codigo = 'R-HIS' AND NOT m.activa
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'aplicar_regla_historial: aplicacion rechazada';
  END IF;

  -- La compra: viva, creada en esta transaccion y solo con la version 1, que es la vigente.
  SELECT c.id, c.cliente_id, c.periodo, c.doc_tipo, c.doc_numero INTO v_compra
    FROM public.compra c
   WHERE c.tenant_id = v_tenant AND c.id = p_compra AND c.descartada_en IS NULL AND c.version_vigente = 1
     AND c.xmin = pg_current_xact_id()::xid;
  IF NOT FOUND OR (
    SELECT count(*) FROM public.compra_version v WHERE v.tenant_id = v_tenant AND v.compra_id = p_compra
  ) <> 1 THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'aplicar_regla_historial: aplicacion rechazada';
  END IF;
  SELECT * INTO v_v1 FROM public.compra_version v WHERE v.tenant_id = v_tenant AND v.compra_id = p_compra AND v.n = 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'aplicar_regla_historial: aplicacion rechazada';
  END IF;

  -- La regla: del mismo cliente y proveedor, viva, activa y aprendida antes del periodo de la compra (P-5).
  SELECT r.id, r.destino INTO v_regla
    FROM public.regla_aprendida r
   WHERE r.tenant_id = v_tenant AND r.id = p_regla AND r.cliente_id = v_compra.cliente_id
     AND r.doc_tipo = btrim(v_compra.doc_tipo)
     AND r.doc_numero = upper(regexp_replace(v_compra.doc_numero, '[[:space:]]', '', 'g'))
     AND r.eliminada_en IS NULL AND r.activa AND r.periodo_aprendido < v_compra.periodo
   FOR SHARE OF r;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'aplicar_regla_historial: aplicacion rechazada';
  END IF;

  -- La version 1 consolidada en el destino, recalculada aqui: los tres BI y los tres IGV en el par del destino; lo demas igual.
  v_bi := v_v1.bi_dg + v_v1.bi_dgng + v_v1.bi_dng;
  v_igv := v_v1.igv_dg + v_v1.igv_dgng + v_v1.igv_dng;
  v_esperado := jsonb_build_object(
    'bi_dg', CASE WHEN v_regla.destino = 'DG' THEN v_bi ELSE 0 END,
    'igv_dg', CASE WHEN v_regla.destino = 'DG' THEN v_igv ELSE 0 END,
    'bi_dgng', CASE WHEN v_regla.destino = 'DGNG' THEN v_bi ELSE 0 END,
    'igv_dgng', CASE WHEN v_regla.destino = 'DGNG' THEN v_igv ELSE 0 END,
    'bi_dng', CASE WHEN v_regla.destino = 'DNG' THEN v_bi ELSE 0 END,
    'igv_dng', CASE WHEN v_regla.destino = 'DNG' THEN v_igv ELSE 0 END,
    'no_gravado', v_v1.no_gravado,
    'isc', v_v1.isc,
    'icbper', v_v1.icbper,
    'otros_tributos', v_v1.otros_tributos,
    'total', v_v1.total);
  -- D-7 (H-021-1-3, H-021-1-4): nada que mover. Base gravada total 0 (solo no gravado, exonerado...) o la version 1 ya tiene
  -- los BI e IGV en el par del destino de la regla: no hay version `historial` (la fila sigue como la propuesta).
  IF v_bi = 0 OR (
       v_v1.bi_dg = (v_esperado ->> 'bi_dg')::numeric AND v_v1.igv_dg = (v_esperado ->> 'igv_dg')::numeric
       AND v_v1.bi_dgng = (v_esperado ->> 'bi_dgng')::numeric AND v_v1.igv_dgng = (v_esperado ->> 'igv_dgng')::numeric
       AND v_v1.bi_dng = (v_esperado ->> 'bi_dng')::numeric AND v_v1.igv_dng = (v_esperado ->> 'igv_dng')::numeric
     ) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'aplicar_regla_historial: aplicacion rechazada';
  END IF;
  FOREACH v_clave IN ARRAY v_claves LOOP
    IF (p_datos ->> v_clave)::numeric IS DISTINCT FROM (v_esperado ->> v_clave)::numeric THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'aplicar_regla_historial: aplicacion rechazada';
    END IF;
  END LOOP;

  INSERT INTO public.compra_version (tenant_id, compra_id, n, bi_dg, igv_dg, bi_dgng, igv_dgng, bi_dng, igv_dng, no_gravado, isc,
      icbper, otros_tributos, total, excluida, motivo, clasificada, accion, operacion_id, usuario_id,
      car, fecha_vencimiento, dam_anio, mod_fecha, mod_tipo, mod_serie, mod_numero, mod_dam)
  VALUES (v_tenant, p_compra, 2,
      (v_esperado ->> 'bi_dg')::numeric, (v_esperado ->> 'igv_dg')::numeric,
      (v_esperado ->> 'bi_dgng')::numeric, (v_esperado ->> 'igv_dgng')::numeric,
      (v_esperado ->> 'bi_dng')::numeric, (v_esperado ->> 'igv_dng')::numeric,
      v_v1.no_gravado, v_v1.isc, v_v1.icbper, v_v1.otros_tributos, v_v1.total,
      v_v1.excluida, v_v1.motivo, true, 'historial', NULL, NULL,
      v_v1.car, v_v1.fecha_vencimiento, v_v1.dam_anio, v_v1.mod_fecha, v_v1.mod_tipo, v_v1.mod_serie, v_v1.mod_numero, v_v1.mod_dam);
  UPDATE public.compra SET version_vigente = 2 WHERE tenant_id = v_tenant AND id = p_compra AND version_vigente = 1;
  INSERT INTO public.regla_aplicacion (tenant_id, regla_id, compra_id, version_n, periodo)
  VALUES (v_tenant, p_regla, p_compra, 2, v_compra.periodo);
  RETURN 2;
END
$$;--> statement-breakpoint
ALTER FUNCTION public.aplicar_regla_historial(uuid, uuid, jsonb) OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.aplicar_regla_historial(uuid, uuid, jsonb)
  FROM PUBLIC, contapp_backend, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.aplicar_regla_historial(uuid, uuid, jsonb) TO contapp_worker;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.aplicar_reglas_historial(p_items jsonb) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_tenant uuid := nullif(current_setting('app.tenant_id', true), '')::uuid;
  v_claves CONSTANT text[] := ARRAY['bi_dg', 'bi_dgng', 'bi_dng', 'icbper', 'igv_dg', 'igv_dgng', 'igv_dng', 'isc',
                                    'no_gravado', 'otros_tributos', 'total'];
  v_claves_item CONSTANT text[] := ARRAY['compra', 'datos', 'regla'];
  v_uuid CONSTANT text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_monto CONSTANT text := '^-?[0-9]{1,12}([.][0-9]{1,2})?$';
  v_n integer;
  v_i integer := 0;
  v_item jsonb;
  v_datos jsonb;
  v_clave text;
  v_compra_id uuid;
  v_regla_id uuid;
  v_compra record;
  v_v1 record;
  v_regla record;
  v_bi numeric;
  v_igv numeric;
  v_esperado jsonb;
  v_movidas integer;
  -- Lo que se escribe, en el orden del lote (una posicion por item).
  a_compra uuid[] := '{}';
  a_regla uuid[] := '{}';
  a_periodo text[] := '{}';
  a_bi_dg numeric[] := '{}';
  a_igv_dg numeric[] := '{}';
  a_bi_dgng numeric[] := '{}';
  a_igv_dgng numeric[] := '{}';
  a_bi_dng numeric[] := '{}';
  a_igv_dng numeric[] := '{}';
  a_no_gravado numeric[] := '{}';
  a_isc numeric[] := '{}';
  a_icbper numeric[] := '{}';
  a_otros_tributos numeric[] := '{}';
  a_total numeric[] := '{}';
  a_excluida boolean[] := '{}';
  a_motivo text[] := '{}';
  -- 043: los datos del formato oficial de la version 1, que la 2 conserva tal cual.
  a_car text[] := '{}';
  a_fecha_vencimiento date[] := '{}';
  a_dam_anio smallint[] := '{}';
  a_mod_fecha date[] := '{}';
  a_mod_tipo text[] := '{}';
  a_mod_serie text[] := '{}';
  a_mod_numero text[] := '{}';
  a_mod_dam text[] := '{}';
BEGIN
  IF v_tenant IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'aplicar_reglas_historial: sesion sin estudio';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'aplicar_reglas_historial: aplicacion rechazada';
  END IF;
  v_n := jsonb_array_length(p_items);
  IF v_n < 1 OR v_n > 500 THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'aplicar_reglas_historial: aplicacion rechazada';
  END IF;

  -- Forma de cada item, la misma que los parametros de aplicar_regla_historial: compra y regla uuid; datos con las 11 columnas.
  -- IF anidados: jsonb_object_keys solo se evalua sobre un objeto.
  FOR v_item IN SELECT e.value FROM jsonb_array_elements(p_items) AS e LOOP
    IF jsonb_typeof(v_item) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'aplicar_reglas_historial: aplicacion rechazada';
    END IF;
    IF (SELECT array_agg(k ORDER BY k COLLATE "C") FROM jsonb_object_keys(v_item) AS k) IS DISTINCT FROM v_claves_item
       OR jsonb_typeof(v_item -> 'compra') IS DISTINCT FROM 'string' OR jsonb_typeof(v_item -> 'regla') IS DISTINCT FROM 'string'
       OR jsonb_typeof(v_item -> 'datos') IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'aplicar_reglas_historial: aplicacion rechazada';
    END IF;
    v_datos := v_item -> 'datos';
    IF (v_item ->> 'compra') !~ v_uuid OR (v_item ->> 'regla') !~ v_uuid
       OR (SELECT array_agg(k ORDER BY k COLLATE "C") FROM jsonb_object_keys(v_datos) AS k) IS DISTINCT FROM v_claves THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'aplicar_reglas_historial: aplicacion rechazada';
    END IF;
    FOREACH v_clave IN ARRAY v_claves LOOP
      IF jsonb_typeof(v_datos -> v_clave) <> 'string' OR (v_datos ->> v_clave) !~ v_monto THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'aplicar_reglas_historial: aplicacion rechazada';
      END IF;
    END LOOP;
  END LOOP;
  -- Un solo `historial` por compra: la misma compra dos veces en el lote se rechaza (por fila, la segunda llamada falla).
  IF (SELECT count(DISTINCT (e.value ->> 'compra')::uuid) FROM jsonb_array_elements(p_items) AS e) <> v_n THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'aplicar_reglas_historial: aplicacion rechazada';
  END IF;

  -- Mismo candado compartido que reglas_historial_vigentes: el interruptor no cambia a mitad de la descarga.
  PERFORM pg_advisory_xact_lock_shared(hashtextextended('reglas_motor:' || v_tenant::text, 0));
  IF EXISTS (
    SELECT 1 FROM public.estudio_regla_motor m WHERE m.tenant_id = v_tenant AND m.codigo = 'R-HIS' AND NOT m.activa
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'aplicar_reglas_historial: aplicacion rechazada';
  END IF;

  -- Cada item, en orden, con las mismas lecturas y comprobaciones que aplicar_regla_historial (por clave: indices unicos, sin
  -- depender de las estadisticas de un estudio nuevo). Nada se escribe hasta validar el lote entero.
  FOR v_item IN SELECT e.value FROM jsonb_array_elements(p_items) WITH ORDINALITY AS e(value, o) ORDER BY e.o LOOP
    v_i := v_i + 1;
    v_compra_id := (v_item ->> 'compra')::uuid;
    v_regla_id := (v_item ->> 'regla')::uuid;
    v_datos := v_item -> 'datos';

    -- La compra: viva, creada en esta transaccion y solo con la version 1, que es la vigente.
    SELECT c.id, c.cliente_id, c.periodo, c.doc_tipo, c.doc_numero INTO v_compra
      FROM public.compra c
     WHERE c.tenant_id = v_tenant AND c.id = v_compra_id AND c.descartada_en IS NULL AND c.version_vigente = 1
       AND c.xmin = pg_current_xact_id()::xid;
    IF NOT FOUND OR (
      SELECT count(*) FROM public.compra_version v WHERE v.tenant_id = v_tenant AND v.compra_id = v_compra_id
    ) <> 1 THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'aplicar_reglas_historial: aplicacion rechazada';
    END IF;
    SELECT * INTO v_v1 FROM public.compra_version v WHERE v.tenant_id = v_tenant AND v.compra_id = v_compra_id AND v.n = 1;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'aplicar_reglas_historial: aplicacion rechazada';
    END IF;

    -- La regla: del mismo cliente y proveedor, viva, activa y aprendida antes del periodo de la compra (P-5).
    SELECT r.id, r.destino INTO v_regla
      FROM public.regla_aprendida r
     WHERE r.tenant_id = v_tenant AND r.id = v_regla_id AND r.cliente_id = v_compra.cliente_id
       AND r.doc_tipo = btrim(v_compra.doc_tipo)
       AND r.doc_numero = upper(regexp_replace(v_compra.doc_numero, '[[:space:]]', '', 'g'))
       AND r.eliminada_en IS NULL AND r.activa AND r.periodo_aprendido < v_compra.periodo
     FOR SHARE OF r;
    IF NOT FOUND THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'aplicar_reglas_historial: aplicacion rechazada';
    END IF;

    -- La version 1 consolidada en el destino, recalculada aqui: los tres BI y los tres IGV en el par del destino; lo demas igual.
    v_bi := v_v1.bi_dg + v_v1.bi_dgng + v_v1.bi_dng;
    v_igv := v_v1.igv_dg + v_v1.igv_dgng + v_v1.igv_dng;
    v_esperado := jsonb_build_object(
      'bi_dg', CASE WHEN v_regla.destino = 'DG' THEN v_bi ELSE 0 END,
      'igv_dg', CASE WHEN v_regla.destino = 'DG' THEN v_igv ELSE 0 END,
      'bi_dgng', CASE WHEN v_regla.destino = 'DGNG' THEN v_bi ELSE 0 END,
      'igv_dgng', CASE WHEN v_regla.destino = 'DGNG' THEN v_igv ELSE 0 END,
      'bi_dng', CASE WHEN v_regla.destino = 'DNG' THEN v_bi ELSE 0 END,
      'igv_dng', CASE WHEN v_regla.destino = 'DNG' THEN v_igv ELSE 0 END,
      'no_gravado', v_v1.no_gravado,
      'isc', v_v1.isc,
      'icbper', v_v1.icbper,
      'otros_tributos', v_v1.otros_tributos,
      'total', v_v1.total);
    -- D-7 (H-021-1-3, H-021-1-4): base gravada total 0 o la version 1 ya en el par del destino: nada que mover.
    IF v_bi = 0 OR (
         v_v1.bi_dg = (v_esperado ->> 'bi_dg')::numeric AND v_v1.igv_dg = (v_esperado ->> 'igv_dg')::numeric
         AND v_v1.bi_dgng = (v_esperado ->> 'bi_dgng')::numeric AND v_v1.igv_dgng = (v_esperado ->> 'igv_dgng')::numeric
         AND v_v1.bi_dng = (v_esperado ->> 'bi_dng')::numeric AND v_v1.igv_dng = (v_esperado ->> 'igv_dng')::numeric
       ) THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'aplicar_reglas_historial: aplicacion rechazada';
    END IF;
    FOREACH v_clave IN ARRAY v_claves LOOP
      IF (v_datos ->> v_clave)::numeric IS DISTINCT FROM (v_esperado ->> v_clave)::numeric THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'aplicar_reglas_historial: aplicacion rechazada';
      END IF;
    END LOOP;

    a_compra[v_i] := v_compra_id;
    a_regla[v_i] := v_regla_id;
    a_periodo[v_i] := v_compra.periodo;
    a_bi_dg[v_i] := (v_esperado ->> 'bi_dg')::numeric;
    a_igv_dg[v_i] := (v_esperado ->> 'igv_dg')::numeric;
    a_bi_dgng[v_i] := (v_esperado ->> 'bi_dgng')::numeric;
    a_igv_dgng[v_i] := (v_esperado ->> 'igv_dgng')::numeric;
    a_bi_dng[v_i] := (v_esperado ->> 'bi_dng')::numeric;
    a_igv_dng[v_i] := (v_esperado ->> 'igv_dng')::numeric;
    a_no_gravado[v_i] := v_v1.no_gravado;
    a_isc[v_i] := v_v1.isc;
    a_icbper[v_i] := v_v1.icbper;
    a_otros_tributos[v_i] := v_v1.otros_tributos;
    a_total[v_i] := v_v1.total;
    a_excluida[v_i] := v_v1.excluida;
    a_motivo[v_i] := v_v1.motivo;
    a_car[v_i] := v_v1.car;
    a_fecha_vencimiento[v_i] := v_v1.fecha_vencimiento;
    a_dam_anio[v_i] := v_v1.dam_anio;
    a_mod_fecha[v_i] := v_v1.mod_fecha;
    a_mod_tipo[v_i] := v_v1.mod_tipo;
    a_mod_serie[v_i] := v_v1.mod_serie;
    a_mod_numero[v_i] := v_v1.mod_numero;
    a_mod_dam[v_i] := v_v1.mod_dam;
  END LOOP;

  -- Lo mismo que escribe aplicar_regla_historial por cada compra.
  INSERT INTO public.compra_version (tenant_id, compra_id, n, bi_dg, igv_dg, bi_dgng, igv_dgng, bi_dng, igv_dng, no_gravado, isc,
      icbper, otros_tributos, total, excluida, motivo, clasificada, accion, operacion_id, usuario_id,
      car, fecha_vencimiento, dam_anio, mod_fecha, mod_tipo, mod_serie, mod_numero, mod_dam)
  SELECT v_tenant, u.compra, 2, u.bi_dg, u.igv_dg, u.bi_dgng, u.igv_dgng, u.bi_dng, u.igv_dng, u.no_gravado, u.isc, u.icbper,
         u.otros_tributos, u.total, u.excluida, u.motivo, true, 'historial', NULL, NULL,
         u.car, u.fecha_vencimiento, u.dam_anio, u.mod_fecha, u.mod_tipo, u.mod_serie, u.mod_numero, u.mod_dam
    FROM unnest(a_compra, a_bi_dg, a_igv_dg, a_bi_dgng, a_igv_dgng, a_bi_dng, a_igv_dng, a_no_gravado, a_isc, a_icbper,
                a_otros_tributos, a_total, a_excluida, a_motivo,
                a_car, a_fecha_vencimiento, a_dam_anio, a_mod_fecha, a_mod_tipo, a_mod_serie, a_mod_numero, a_mod_dam)
         WITH ORDINALITY AS u(compra, bi_dg, igv_dg, bi_dgng, igv_dgng, bi_dng, igv_dng, no_gravado, isc, icbper, otros_tributos,
                              total, excluida, motivo, car, fecha_vencimiento, dam_anio, mod_fecha, mod_tipo, mod_serie, mod_numero,
                              mod_dam, o)
   ORDER BY u.o;
  -- El puntero, compra por compra por su clave: un UPDATE con `= ANY` recorre la tabla entera cuando las estadisticas aun no
  -- conocen al estudio (las compras de esta transaccion no estan en ellas).
  FOR v_i IN 1 .. v_n LOOP
    UPDATE public.compra c SET version_vigente = 2
     WHERE c.tenant_id = v_tenant AND c.id = a_compra[v_i] AND c.version_vigente = 1;
    GET DIAGNOSTICS v_movidas = ROW_COUNT;
    IF v_movidas <> 1 THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'aplicar_reglas_historial: aplicacion rechazada';
    END IF;
  END LOOP;
  INSERT INTO public.regla_aplicacion (tenant_id, regla_id, compra_id, version_n, periodo)
  SELECT v_tenant, u.regla, u.compra, 2, u.periodo
    FROM unnest(a_regla, a_compra, a_periodo) WITH ORDINALITY AS u(regla, compra, periodo, o)
   ORDER BY u.o;
  RETURN v_n;
END
$$;--> statement-breakpoint
ALTER FUNCTION public.aplicar_reglas_historial(jsonb) OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.aplicar_reglas_historial(jsonb)
  FROM PUBLIC, contapp_backend, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.aplicar_reglas_historial(jsonb) TO contapp_worker;
