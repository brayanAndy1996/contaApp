-- 0102_buzon_sol_real (spec 046 · T6; CA-10, CA-11). Parte generada por drizzle-kit (columnas, CHECK e índices); lo que sigue es
-- repetible (DROP ... IF EXISTS, CREATE OR REPLACE, ALTER/REVOKE/GRANT) o idempotente (el relleno). 0001–0101 no se editan; 0103–0104
-- quedan reservadas a las rondas de la spec.
--   buzon_programacion.ventana_inicio_min / ventana_duracion_min   Ventana de captura en hora de Lima (D-5 de 023, ahora dato): abre
--                       en el minuto `ventana_inicio_min` (0..1439) y dura `ventana_duracion_min` (60..720). Defaults 0 y 360 (00:00 a
--                       06:00); la fila única existente los toma. Se cambian con un UPDATE de un superusuario: el ciclo siguiente los lee.
--   sistema.buzon_ciclo_tomar(dueño)    Parte de la definición de 0058 (candado vencido y ciclo soltado, una sola sentencia UPDATE ...
--                       RETURNING) y devuelve además las dos columnas de la ventana. El tipo de retorno cambia, así que DROP + CREATE:
--                       dueño contapp_migrator, SECURITY DEFINER, search_path fijo y EXECUTE solo contapp_worker, como 0055/0058.
--   buzon_mensaje.numero_documento      text NULL, CHECK <= 40. Lo escribe el worker al insertar (el INSERT de tabla de 0054 cubre la
--                       columna nueva); nadie la actualiza después: ningún rol de la app tiene UPDATE de columna sobre ella. RLS FORCE y
--                       tenant_isolation siguen igual. Índices parciales para el filtro exacto de la bandeja (con y sin cliente).
--   interno.buzon_numero_documento(asunto)   La regla de `extraerNumeroDocumento` (packages/domain/src/buzon/numero-documento.ts) en SQL:
--                       IMMUTABLE, sin efectos ni lecturas de tablas, sin SECURITY DEFINER; sin EXECUTE para PUBLIC (solo la usa el
--                       relleno, que corre como superusuario). Las dos implementaciones se prueban con la misma tabla de asuntos.
--   Relleno             Un UPDATE autónomo y sin parámetros que fija el número de las filas que aún no lo tienen; idempotente.
--                       Corre como superusuario (db:migrate), que no pasa por RLS ni por el trigger de inmutabilidad.

ALTER TABLE "buzon_mensaje" ADD COLUMN "numero_documento" text;--> statement-breakpoint
ALTER TABLE "buzon_programacion" ADD COLUMN "ventana_inicio_min" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "buzon_programacion" ADD COLUMN "ventana_duracion_min" integer DEFAULT 360 NOT NULL;--> statement-breakpoint
CREATE INDEX "buzon_mensaje_numero_idx" ON "buzon_mensaje" USING btree ("tenant_id","cliente_id","numero_documento","fecha" DESC NULLS FIRST,"id" DESC NULLS FIRST) WHERE "buzon_mensaje"."numero_documento" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "buzon_mensaje_numero_global_idx" ON "buzon_mensaje" USING btree ("tenant_id","numero_documento","fecha" DESC NULLS FIRST,"id" DESC NULLS FIRST) WHERE "buzon_mensaje"."numero_documento" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "buzon_mensaje" ADD CONSTRAINT "buzon_mensaje_numero_largo" CHECK (char_length("buzon_mensaje"."numero_documento") <= 40);--> statement-breakpoint
ALTER TABLE "buzon_programacion" ADD CONSTRAINT "buzon_programacion_ventana_inicio" CHECK ("buzon_programacion"."ventana_inicio_min" BETWEEN 0 AND 1439);--> statement-breakpoint
ALTER TABLE "buzon_programacion" ADD CONSTRAINT "buzon_programacion_ventana_duracion" CHECK ("buzon_programacion"."ventana_duracion_min" BETWEEN 60 AND 720);--> statement-breakpoint

-- ---- Candado del ciclo: ahora entrega la ventana (definición de 0058 + dos columnas) --------------------------------------
DROP FUNCTION IF EXISTS sistema.buzon_ciclo_tomar(text);--> statement-breakpoint
CREATE FUNCTION sistema.buzon_ciclo_tomar(p_dueno text)
  RETURNS TABLE (ahora timestamptz, intervalo_min integer, reserva_interactiva integer, lote_estudio integer,
                 ventana_inicio_min integer, ventana_duracion_min integer)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_ahora timestamptz := clock_timestamp();
BEGIN
  IF p_dueno IS NULL OR char_length(p_dueno) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'buzon_ciclo_tomar: dueno invalido';
  END IF;
  RETURN QUERY
    UPDATE public.buzon_programacion p
       SET ciclo_dueno = p_dueno,
           ciclo_hasta = v_ahora + interval '5 minutes',
           ultimo_ciclo_inicio = v_ahora
     WHERE p.id = 1
       AND (
             -- Ciclo muerto: su candado venció; se retoma ya (H-023-2-7).
             (p.ciclo_hasta IS NOT NULL AND p.ciclo_hasta < v_ahora)
             -- Sin ciclo vivo: uno nuevo solo cuando se cumple el intervalo desde el inicio del último.
          OR (p.ciclo_hasta IS NULL
              AND (p.ultimo_ciclo_inicio IS NULL
                   OR v_ahora - p.ultimo_ciclo_inicio >= make_interval(mins => p.intervalo_min)))
           )
    RETURNING v_ahora, p.intervalo_min, p.reserva_interactiva, p.lote_estudio, p.ventana_inicio_min, p.ventana_duracion_min;
END
$$;--> statement-breakpoint
ALTER FUNCTION sistema.buzon_ciclo_tomar(text) OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION sistema.buzon_ciclo_tomar(text)
  FROM PUBLIC, contapp_backend, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION sistema.buzon_ciclo_tomar(text) TO contapp_worker;--> statement-breakpoint

-- ---- Número de documento: la regla del dominio en SQL ---------------------------------------------------------------------
-- Marcador (N°, Nº, N.°, Nro, Nro., número/numero; sin distinguir mayúsculas ni tildes) + espacios + corrida de dígitos y guiones
-- que empieza en dígito. La primera coincidencia decide; se quitan los guiones finales y debe quedar de 6 a 30 caracteres, si no NULL.
CREATE OR REPLACE FUNCTION interno.buzon_numero_documento(p_asunto text) RETURNS text
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog, pg_temp
AS $$
  SELECT CASE WHEN char_length(t.n) BETWEEN 6 AND 30 THEN t.n END
    FROM (
      SELECT rtrim(
               (regexp_match(lower(translate(p_asunto, 'Ú', 'ú')),
                             'n(?:\.?[°º]|ro\.?|[uú]mero)[ \t\r\n]*([0-9][0-9-]*)'))[1],
               '-') AS n
    ) t
$$;--> statement-breakpoint
ALTER FUNCTION interno.buzon_numero_documento(text) OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION interno.buzon_numero_documento(text) FROM PUBLIC;--> statement-breakpoint

-- ---- Relleno de las filas existentes (idempotente: no pisa un número ya puesto) --------------------------------------------
UPDATE public.buzon_mensaje
   SET numero_documento = interno.buzon_numero_documento(asunto)
 WHERE numero_documento IS NULL
   AND interno.buzon_numero_documento(asunto) IS NOT NULL;
