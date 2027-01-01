-- 0119_buzon_lectura_nace_desactivada (antes 0118; renumerada al fusionar main) (spec 075, T14-1; ronda adversarial T13). 0001–0118 no se editan (0118 ya puede estar aplicada).
-- La guarda de 0118 (cliente_lectura_buzon_guarda) es solo BEFORE UPDATE, y contapp_worker tiene INSERT en cliente (0002): podía crear
-- un cliente YA autorizado, sin que nadie del estudio marcara la casilla y sin buzon.lectura_activada (CA-3).
--   cliente_lectura_buzon_nace_desactivada  BEFORE INSERT (42501), para TODOS los roles: un cliente siempre nace con la casilla
--                  desactivada (buzon_lectura_completa false, por y en NULL). Activarla es siempre un UPDATE de contapp_backend, que
--                  la guarda de 0118 permite y auditoria_capturar_cliente audita. Ningún camino de la app crea un cliente activo
--                  (crear e importar no nombran esas columnas). INSERT ... ON CONFLICT DO UPDATE que activa: lo rechaza la guarda de 0118.
-- Costo: solo crea una función y un trigger (sin recorrer filas). La versión anterior de la app puede seguir en marcha.
-- Volver atrás: DROP TRIGGER cliente_lectura_buzon_nace_desactivada ON cliente (y la función).
CREATE OR REPLACE FUNCTION public.cliente_lectura_buzon_nace_desactivada() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'cliente: la lectura completa del buzón nace desactivada; solo la activa el estudio';
END
$$;--> statement-breakpoint
ALTER FUNCTION public.cliente_lectura_buzon_nace_desactivada() OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cliente_lectura_buzon_nace_desactivada() FROM PUBLIC;--> statement-breakpoint
DROP TRIGGER IF EXISTS cliente_lectura_buzon_nace_desactivada ON public.cliente;--> statement-breakpoint
CREATE TRIGGER cliente_lectura_buzon_nace_desactivada BEFORE INSERT ON public.cliente
  FOR EACH ROW WHEN (NEW.buzon_lectura_completa IS DISTINCT FROM false OR NEW.buzon_lectura_por IS NOT NULL
                     OR NEW.buzon_lectura_en IS NOT NULL)
  EXECUTE FUNCTION public.cliente_lectura_buzon_nace_desactivada();
