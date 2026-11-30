-- 0097_cliente_eliminacion_r2 (spec 037 · T18, ronda adversarial 2). Repetible; 0001–0096 no se editan.
--   H-6 (baja): un procesador cuyo arriendo venció (el reconciliador lo pasa a `error/interrumpido`) sigue corriendo; la purga avanza y
--     después `asegurarCiiu` (obtener-xml, spec 027 R-14) vuelve a guardar en `gnd_ciiu` el RUC del cliente purgado. La corrida siguiente
--     da `ya_purgada` y nada lo vuelve a borrar (cliente_eliminacion no guarda el RUC, D-5). La corrección va en el ÚNICO escritor de
--     la caché (el worker solo tiene SELECT en gnd_ciiu): `gnd_ciiu_guardar` (CREATE OR REPLACE, misma firma, dueño contapp_migrator,
--     SECURITY DEFINER, search_path fijo, EXECUTE solo contapp_worker; mismas validaciones y errores) OMITE, sin error, cada RUC que
--     · es el de un cliente del estudio con una eliminación pendiente (ni cancelada ni purgada; vencida o no), o
--     · en un estudio con alguna eliminación no cancelada (pendiente o purgada), no está respaldado por datos vivos del estudio: no es
--       el RUC de ningún cliente ni el `doc_numero` de ninguna compra. Tras la purga el RUC del cliente ya no figura en ninguna parte
--       (CA-3, R2-3), así que su caché no vuelve; el CIIU de los proveedores (que están en `compra`) y de los clientes vivos se sigue
--       guardando. Un estudio sin eliminaciones no cambia de comportamiento (spec 027).
--     Fallo cerrado: ante la duda no se escribe (solo se pierde caché, que se vuelve a consultar). Devuelve cuántas guardó.

CREATE OR REPLACE FUNCTION public.gnd_ciiu_guardar(p_entradas jsonb) RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_uuid CONSTANT text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_claves CONSTANT text[] := ARRAY['ciiu', 'ruc'];
  v_tenant_txt text := nullif(current_setting('app.tenant_id', true), '');
  v_tenant uuid;
  v_item jsonb;
  v_n integer;
  v_con_eliminacion boolean;
BEGIN
  -- ---- Quién llama ----
  IF v_tenant_txt IS NULL OR v_tenant_txt !~ v_uuid THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'gnd_ciiu_guardar: sesion sin estudio';
  END IF;
  v_tenant := v_tenant_txt::uuid;

  -- ---- Entradas: todas o ninguna ----
  IF jsonb_typeof(p_entradas) IS DISTINCT FROM 'array' OR jsonb_array_length(p_entradas) > 50 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'gnd_ciiu_guardar: entradas invalidas';
  END IF;
  FOR v_item IN SELECT e.value FROM jsonb_array_elements(p_entradas) AS e LOOP
    IF jsonb_typeof(v_item) IS DISTINCT FROM 'object'
       OR (SELECT array_agg(k ORDER BY k COLLATE "C") FROM jsonb_object_keys(v_item) AS k) IS DISTINCT FROM v_claves
       OR jsonb_typeof(v_item -> 'ruc') IS DISTINCT FROM 'string'
       OR (v_item ->> 'ruc') !~ '^[0-9]{11}$'
       OR jsonb_typeof(v_item -> 'ciiu') NOT IN ('string', 'null')
       OR (jsonb_typeof(v_item -> 'ciiu') = 'string' AND (v_item ->> 'ciiu') !~ '^[0-9]{4}$') THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'gnd_ciiu_guardar: entradas invalidas';
    END IF;
  END LOOP;

  -- ---- 037 (H-6): ¿el estudio tiene alguna eliminación no cancelada (pendiente o purgada)? Índice parcial por (tenant, cliente). ----
  v_con_eliminacion := EXISTS (
    SELECT 1 FROM public.cliente_eliminacion e WHERE e.tenant_id = v_tenant AND e.cancelada_en IS NULL
  );

  -- ---- Una vez por RUC (gana la última entrada), en orden de RUC: dos llamadas cruzadas no se interbloquean ----
  INSERT INTO public.gnd_ciiu AS g (tenant_id, ruc, ciiu, consultado_en)
  SELECT v_tenant, x.ruc::char(11), x.ciiu::char(4), clock_timestamp()
    FROM (SELECT DISTINCT ON (e.value ->> 'ruc') e.value ->> 'ruc' AS ruc, e.value ->> 'ciiu' AS ciiu
            FROM jsonb_array_elements(p_entradas) WITH ORDINALITY AS e(value, orden)
           ORDER BY e.value ->> 'ruc', e.orden DESC) AS x
   WHERE NOT (v_con_eliminacion AND (
           -- el RUC de un cliente con una eliminación pendiente (vencida o no)
           EXISTS (SELECT 1 FROM public.cliente k
                     JOIN public.cliente_eliminacion e ON e.tenant_id = k.tenant_id AND e.cliente_id = k.id
                    WHERE k.tenant_id = v_tenant AND k.ruc = x.ruc::bpchar
                      AND e.cancelada_en IS NULL AND e.purgada_en IS NULL)
           -- o un RUC que ya no respalda ningún dato vivo del estudio (el de un cliente purgado)
           OR NOT (EXISTS (SELECT 1 FROM public.cliente k WHERE k.tenant_id = v_tenant AND k.ruc = x.ruc::bpchar)
                   OR EXISTS (SELECT 1 FROM public.compra y WHERE y.tenant_id = v_tenant AND y.doc_numero = x.ruc))
         ))
   ORDER BY x.ruc
  ON CONFLICT (tenant_id, ruc) DO UPDATE SET ciiu = excluded.ciiu, consultado_en = excluded.consultado_en;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END
$$;--> statement-breakpoint
ALTER FUNCTION public.gnd_ciiu_guardar(jsonb) OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.gnd_ciiu_guardar(jsonb)
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.gnd_ciiu_guardar(jsonb) TO contapp_worker;
