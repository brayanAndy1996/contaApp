-- 0113_moneda_montos (spec 072, R-3 y R-7). Dos columnas que admiten vacío; 0001–0112 no se editan.
--   compra_version.moneda_montos      'PEN' = los montos de la versión están en soles. Vacía en una fila del SIRE también vale soles; en
--                                     una agregada en dólares = «por confirmar».
--   archivo_generado.montos_en_soles  true lo escribe el worker desde la 072; vacía = generado antes.
-- Sin valor por defecto: lo que escriba la app anterior mientras migra queda vacío, nunca mal marcado.
-- Costo: solo catálogo. Una columna sin valor por defecto no reescribe la tabla y el CHECK se crea NOT VALID, así que tampoco la recorre
-- (las filas anteriores quedan vacías y lo cumplen; rige para toda fila nueva). El bloqueo exclusivo dura lo que dura el catálogo.
-- Ninguna versión ni archivo cambia (RNF-052). Permisos, RLS, políticas y triggers, intactos: los permisos son por tabla y ningún rol
-- puede actualizar estas columnas; `compra_version_datos_completar` (0101) y `archivo_generado_inmutable` (0040) ya lo rechazan.
ALTER TABLE "compra_version" ADD COLUMN "moneda_montos" text;--> statement-breakpoint
ALTER TABLE "compra_version" ADD CONSTRAINT "compra_version_moneda_montos_valida" CHECK ("compra_version"."moneda_montos" IS NULL OR "compra_version"."moneda_montos" = 'PEN') NOT VALID;--> statement-breakpoint
ALTER TABLE "archivo_generado" ADD COLUMN "montos_en_soles" boolean;
