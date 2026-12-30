-- 0117_venta_moneda_montos (spec 072 corte 2, R-6 a R-9; plan «BD (0117)»). En qué moneda están los montos de una venta. 0001–0116 no se
-- editan. DDL de drizzle-kit, reordenado; el NOT VALID y la función, a mano.
--   venta.moneda_montos, venta_version.moneda_montos   'PEN' = los montos están en soles; vacía = sin marca. Las del SIRE se guardan SIN
--                  marca: `venta` es inmutable y que vengan en soles es un supuesto (P-1), que vive solo en el dominio. En una agregada en
--                  dólares, vacía = «por confirmar»; una versión «cero» sin marca vale 'PEN' (la escribe la app anterior).
--   venta_version.accion   suma «convertir» («Convertir a soles») y «confirmar» («Ya están en soles»).
--   venta_version_valida   la de la 0116, más las reglas de una venta en dólares. En soles nada cambia, tampoco si la marca llega vacía.
-- No cambian: RLS, políticas, permisos (INSERT es de tabla y nadie puede actualizar estas columnas: `venta_inmutable`, 0101, compara la fila
-- entera; `venta_version_inmutable`, 0115), índices, auditoría (`venta.corregida` ya lleva la acción) ni purga del cliente.
-- Costo y bloqueos: solo catálogo, con cualquier número de filas. Una columna sin valor por omisión no reescribe la tabla y los CHECK se
-- crean NOT VALID, así que tampoco la recorren: lo guardado queda vacío y la lista de acciones solo crece. Rigen para toda fila nueva. Toma
-- ACCESS EXCLUSIVE en venta y luego en venta_version (el orden de quien lee o corrige) hasta el COMMIT.
-- La versión anterior de la app puede seguir en marcha: sin nombrar la columna, lo del SIRE y lo agregado entran sin marca (una agregada en
-- dólares, por confirmar, que es lo cierto), y en soles corrige, pone en 0.00 y vuelve al original como siempre. No se puede volver a ella
-- cuando ya hay montos marcados de ventas en dólares: los convertiría otra vez.
ALTER TABLE "venta" ADD COLUMN "moneda_montos" text;--> statement-breakpoint
ALTER TABLE "venta" ADD CONSTRAINT "venta_moneda_montos_valida" CHECK ("venta"."moneda_montos" IS NULL OR "venta"."moneda_montos" = 'PEN') NOT VALID;--> statement-breakpoint
ALTER TABLE "venta_version" DROP CONSTRAINT "venta_version_accion_valida";--> statement-breakpoint
ALTER TABLE "venta_version" ADD COLUMN "moneda_montos" text;--> statement-breakpoint
ALTER TABLE "venta_version" ADD CONSTRAINT "venta_version_moneda_montos_valida" CHECK ("venta_version"."moneda_montos" IS NULL OR "venta_version"."moneda_montos" = 'PEN') NOT VALID;--> statement-breakpoint
ALTER TABLE "venta_version" ADD CONSTRAINT "venta_version_accion_valida" CHECK ("venta_version"."accion" IN ('corregir', 'cero', 'original', 'convertir', 'confirmar')) NOT VALID;--> statement-breakpoint

-- INVOKER, igual que en la 0116. `v` es la venta (la versión 1) y `g`, la vigente. «Por confirmar» es lo mismo que `ventaPorConfirmar` del
-- dominio: agregada a mano, en dólares, sin marca y con alguno de los 13 montos distinto de 0.00 (en 0.00 no hay nada que confirmar).
-- «n no es la siguiente» se mira ahora antes que lo que depende de la vigente: con una versión vieja, el motivo es ese y no otro.
CREATE OR REPLACE FUNCTION public.venta_version_valida() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v record;
  g record;
  v_por_confirmar boolean;
BEGIN
  SELECT 1 AS n, y.moneda_montos AS marca, y.origen, y.moneda, y.tipo_cambio,
         y.base_gravada, y.igv, y.exonerada, y.inafecta, y.isc, y.icbper, y.otros,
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

  SELECT x.n, CASE x.accion WHEN 'cero' THEN 'PEN' ELSE x.moneda_montos END AS marca,
         x.base_gravada, x.igv, x.exonerada, x.inafecta, x.isc, x.icbper, x.otros,
         x.descuento_base, x.descuento_igv, x.exportacion, x.base_ivap, x.ivap, x.total INTO g
    FROM public.venta_version x
   WHERE x.tenant_id = NEW.tenant_id AND x.venta_id = NEW.venta_id ORDER BY x.n DESC LIMIT 1;
  IF NOT FOUND THEN
    g := v;
  END IF;
  IF NEW.n IS DISTINCT FROM g.n + 1 THEN
    RAISE EXCEPTION USING ERRCODE = '23514', CONSTRAINT = 'venta_version_n_siguiente',
      MESSAGE = 'venta_version: la version no es la siguiente';
  END IF;

  v_por_confirmar := v.origen = 'manual' AND v.moneda <> 'PEN' AND g.marca IS NULL
    AND 0 <> ANY (ARRAY[g.base_gravada, g.igv, g.exonerada, g.inafecta, g.isc, g.icbper, g.otros,
                        g.descuento_base, g.descuento_igv, g.exportacion, g.base_ivap, g.ivap, g.total]);
  IF NEW.accion IN ('convertir', 'confirmar') AND NOT v_por_confirmar THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'venta_version: la venta no esta por confirmar';
  END IF;
  IF NEW.accion = 'corregir' AND v_por_confirmar THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'venta_version: la venta esta por confirmar';
  END IF;
  IF v.moneda <> 'PEN' THEN
    IF NEW.accion IN ('corregir', 'convertir') AND v.tipo_cambio IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'venta_version: la venta en dolares no tiene tipo de cambio';
    END IF;
    IF NEW.accion IN ('corregir', 'convertir', 'confirmar') AND NEW.moneda_montos IS DISTINCT FROM 'PEN' THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'venta_version: faltan los montos en soles';
    END IF;
    IF NEW.accion = 'original' AND NEW.moneda_montos IS DISTINCT FROM v.marca THEN
      RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'venta_version: la moneda de los montos no es la original';
    END IF;
  END IF;

  IF NEW.accion = 'original'
     AND ROW(NEW.base_gravada, NEW.igv, NEW.exonerada, NEW.inafecta, NEW.isc, NEW.icbper, NEW.otros,
             NEW.descuento_base, NEW.descuento_igv, NEW.exportacion, NEW.base_ivap, NEW.ivap, NEW.total)
         IS DISTINCT FROM ROW(v.base_gravada, v.igv, v.exonerada, v.inafecta, v.isc, v.icbper, v.otros,
                                 v.descuento_base, v.descuento_igv, v.exportacion, v.base_ivap, v.ivap, v.total) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'venta_version: los montos no son los originales';
  END IF;
  -- «Ya están en soles» no cambia ningún monto (R-8).
  IF NEW.accion = 'confirmar'
     AND ROW(NEW.base_gravada, NEW.igv, NEW.exonerada, NEW.inafecta, NEW.isc, NEW.icbper, NEW.otros,
             NEW.descuento_base, NEW.descuento_igv, NEW.exportacion, NEW.base_ivap, NEW.ivap, NEW.total)
         IS DISTINCT FROM ROW(g.base_gravada, g.igv, g.exonerada, g.inafecta, g.isc, g.icbper, g.otros,
                                 g.descuento_base, g.descuento_igv, g.exportacion, g.base_ivap, g.ivap, g.total) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'venta_version: los montos no son los vigentes';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
ALTER FUNCTION public.venta_version_valida() OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.venta_version_valida() FROM PUBLIC;
