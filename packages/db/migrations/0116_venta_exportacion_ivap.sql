-- 0116_venta_exportacion_ivap (spec 060a, R-1, R-2, R-6, R-9; plan «BD»). Exportación, IVAP y descuentos en ventas. 0001–0115 no se editan.
-- DDL de drizzle-kit, reordenado; el NOT VALID y la función, a mano.
--   venta          descuento_base, descuento_igv, exportacion, base_ivap, ivap: NUMERIC(14,2) NOT NULL DEFAULT 0.00. En las filas ya
--                  guardadas ese 0.00 es cierto: el lector rechazaba cualquier otro valor. valor_fob y op_gratuitas: anulables, NULL = sin
--                  dato; solo se ven, no suman. Sin CHECK nuevos. El trigger que la hace inmutable compara la fila entera: ya las cubre.
--   venta_version  las mismas 5 (no FOB ni gratuitas, que no se corrigen). venta_version_cero_en_cero y venta_version_total_es_suma pasan a
--                  los 12 componentes; venta_version_valida es la de la 0115 y «original» compara los 13 montos.
--   job_registro   el motivo admite rango_no_soportado: sin él, el rechazo por «Nro Final (Rango)» solo se vería como «Datos inválidos».
-- No cambian: RLS, políticas, permisos (INSERT es de tabla; UPDATE de venta, solo sus 6 columnas de datos para SUNAT), índices, auditoría ni
-- purga del cliente.
-- Costo y bloqueos: un valor por omisión constante solo toca el catálogo: ninguna fila se reescribe, con cualquier número de ellas. Toma
-- ACCESS EXCLUSIVE en venta, venta_version y job_registro hasta el COMMIT (espera a lo que esté en curso y frena lo que llegue); venta va
-- primero, que es el orden de quien lee o corrige, para no cruzarse con ellos. Lo único que crece con los datos es comprobar los dos CHECK de
-- venta_version (una fila por corrección, no por venta). Medido con 305 000 ventas y 305 000 versiones: 262 ms en total, 246 en los CHECK.
-- El CHECK de job_registro se crea NOT VALID porque la lista solo crece y no hace falta recorrer la tabla; rige para toda fila nueva.
-- La versión anterior de la app puede seguir en marcha: al no nombrar las columnas, escribe 0.00. Volver a ella es seguro solo mientras
-- ninguna fila use las 5 y ningún trabajo tenga el motivo nuevo. Las columnas se quedan.
ALTER TABLE "venta" ADD COLUMN "descuento_base" numeric(14, 2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "venta" ADD COLUMN "descuento_igv" numeric(14, 2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "venta" ADD COLUMN "exportacion" numeric(14, 2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "venta" ADD COLUMN "base_ivap" numeric(14, 2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "venta" ADD COLUMN "ivap" numeric(14, 2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "venta" ADD COLUMN "valor_fob" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "venta" ADD COLUMN "op_gratuitas" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "venta_version" DROP CONSTRAINT "venta_version_cero_en_cero";--> statement-breakpoint
ALTER TABLE "venta_version" DROP CONSTRAINT "venta_version_total_es_suma";--> statement-breakpoint
ALTER TABLE "venta_version" ADD COLUMN "descuento_base" numeric(14, 2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "venta_version" ADD COLUMN "descuento_igv" numeric(14, 2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "venta_version" ADD COLUMN "exportacion" numeric(14, 2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "venta_version" ADD COLUMN "base_ivap" numeric(14, 2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "venta_version" ADD COLUMN "ivap" numeric(14, 2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "venta_version" ADD CONSTRAINT "venta_version_cero_en_cero" CHECK ("venta_version"."accion" <> 'cero' OR ("venta_version"."base_gravada" = 0 AND "venta_version"."igv" = 0 AND "venta_version"."exonerada" = 0 AND "venta_version"."inafecta" = 0 AND "venta_version"."isc" = 0 AND "venta_version"."icbper" = 0 AND "venta_version"."otros" = 0 AND "venta_version"."descuento_base" = 0 AND "venta_version"."descuento_igv" = 0 AND "venta_version"."exportacion" = 0 AND "venta_version"."base_ivap" = 0 AND "venta_version"."ivap" = 0 AND "venta_version"."total" = 0));--> statement-breakpoint
ALTER TABLE "venta_version" ADD CONSTRAINT "venta_version_total_es_suma" CHECK ("venta_version"."accion" = 'original' OR ("venta_version"."total" = "venta_version"."base_gravada" + "venta_version"."igv" + "venta_version"."exonerada" + "venta_version"."inafecta" + "venta_version"."isc" + "venta_version"."icbper" + "venta_version"."otros" + "venta_version"."descuento_base" + "venta_version"."descuento_igv" + "venta_version"."exportacion" + "venta_version"."base_ivap" + "venta_version"."ivap" AND "venta_version"."total" <> 'NaN'));--> statement-breakpoint

-- INVOKER, igual que en la 0115: solo cambian los montos que compara «original».
CREATE OR REPLACE FUNCTION public.venta_version_valida() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v record;
  v_ultima integer;
BEGIN
  SELECT y.moneda, y.base_gravada, y.igv, y.exonerada, y.inafecta, y.isc, y.icbper, y.otros,
         y.descuento_base, y.descuento_igv, y.exportacion, y.base_ivap, y.ivap, y.total INTO v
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
     AND ROW(NEW.base_gravada, NEW.igv, NEW.exonerada, NEW.inafecta, NEW.isc, NEW.icbper, NEW.otros,
             NEW.descuento_base, NEW.descuento_igv, NEW.exportacion, NEW.base_ivap, NEW.ivap, NEW.total)
         IS DISTINCT FROM ROW(v.base_gravada, v.igv, v.exonerada, v.inafecta, v.isc, v.icbper, v.otros,
                                 v.descuento_base, v.descuento_igv, v.exportacion, v.base_ivap, v.ivap, v.total) THEN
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

ALTER TABLE "job_registro" DROP CONSTRAINT "job_registro_motivo_valido";--> statement-breakpoint
ALTER TABLE "job_registro" ADD CONSTRAINT "job_registro_motivo_valido" CHECK ("job_registro"."motivo" IS NULL OR "job_registro"."motivo" IN ('sunat_no_responde', 'credencial_invalida', 'datos_invalidos', 'portal_cambio', 'interrumpido', 'acceso_retirado', 'cancelado_usuario', 'error_interno', 'marcado_por_sunat', 'credencial_ilegible', 'rango_no_soportado')) NOT VALID;
