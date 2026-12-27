-- 0114_compra_correccion (spec 058b, R-5 y R-8). Dos columnas que admiten vacío en `compra_version`; 0001–0113 no se editan.
--   fecha_corregida        fecha de emisión corregida por el usuario.   Vacía = la de `compra`, que conserva el original.
--   tipo_cambio_corregido  tipo de cambio corregido (1.000 a 9.999).    Vacío = el de `compra`.
-- El CHECK exige además la marca de soles: sin `moneda_montos` la moneda de los montos se decide con el tipo de cambio original (0113), y
-- uno corregido la dejaría mal decidida. IS NOT DISTINCT FROM y no `=`: con la marca vacía, `=` da NULL y el CHECK dejaría pasar la fila.
-- Sin valor por defecto: lo que escriba la app anterior mientras migra queda vacío, o sea, con la fecha y el tipo de cambio originales.
-- Costo: solo catálogo (milisegundos, con cualquier número de filas). Una columna sin valor por defecto no reescribe la tabla y el CHECK se
-- crea NOT VALID: sin eso, PostgreSQL recorrería todas las versiones con la tabla bloqueada para comprobar algo que ya se sabe (la columna
-- acaba de nacer vacía). Rige igual para toda fila nueva. El bloqueo exclusivo dura lo que dura el catálogo.
-- Ninguna versión cambia (RNF-052). Permisos, RLS, políticas y triggers, intactos: los permisos son por tabla, ningún rol puede actualizar
-- estas columnas y `compra_version_datos_completar` (0101) ya lo rechaza, también al superusuario.
ALTER TABLE "compra_version" ADD COLUMN "fecha_corregida" date;--> statement-breakpoint
ALTER TABLE "compra_version" ADD COLUMN "tipo_cambio_corregido" numeric(7, 3);--> statement-breakpoint
ALTER TABLE "compra_version" ADD CONSTRAINT "compra_version_tipo_cambio_corregido_valido" CHECK ("compra_version"."tipo_cambio_corregido" IS NULL OR ("compra_version"."tipo_cambio_corregido" BETWEEN 1 AND 9.999 AND "compra_version"."moneda_montos" IS NOT DISTINCT FROM 'PEN')) NOT VALID;