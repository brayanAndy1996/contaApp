-- 0090_catalogo_global (spec 033, D-1, D-3, D-4, D-7; P-2, P-5; CA-4, CA-6, CA-7). Catálogo global de proveedores, su historial, las
-- correcciones R-ISC/R-ICB aceptadas por el estudio, el CHECK del motor con R-ICB y `correccion_confirmar`. DDL de drizzle-kit (tablas,
-- FK y CHECK) reescrito para ser REPETIBLE: IF NOT EXISTS, DROP ... IF EXISTS antes de cada ADD CONSTRAINT, CREATE OR REPLACE; luego
-- dueño, RLS, grants, el trigger de solo inserción del historial y la función. Patrón de 0069 y 0089.
--   Plataforma (sin tenant_id ni políticas, como `plan` y `gnd_palabra_global`; los protegen los grants por columna):
--     proveedor_global            un proveedor por RUC 20 (PK char(11) ^20[0-9]{9}$): razón social NULL o 1..200 sin controles ni marcas
--                                 bidi, marcas emisor_isc / emisor_icbper, nota NULL o <= 500 sin controles, activa, version >= 1.
--                                 Backend y worker: SELECT SOLO de (ruc, emisor_isc, emisor_icbper, activa) (D-1: nunca razón social,
--                                 nota ni version). contapp_auth (funciones `auth.catalogo_*`, 0091): SELECT, INSERT, UPDATE. Nadie de
--                                 la app DELETE ni TRUNCATE. El plan pedía RLS con `SELECT USING (true)`: T3 fijó «sin políticas» (choca
--                                 con catalogo.spec.ts y no protege nada que los grants por columna no protejan ya).
--     proveedor_global_historial  una fila por alta o edición del super-admin (creado | editado | activado | desactivado; antes NULL o
--                                 jsonb, despues jsonb, usuario -> usuario). Solo inserción (trigger BEFORE UPDATE OR DELETE -> 42501
--                                 salvo superusuario). Solo contapp_auth SELECT e INSERT; ningún otro rol de la app nada.
--   Estudio:
--     correccion_confirmacion     una por (estudio, compra, señal R-ISC | R-ICB): cliente y RUC 20 salen de la compra. Sin usuario,
--                                 montos ni razón social. FK (tenant) -> tenant, (tenant, cliente) -> cliente y (tenant, compra) ->
--                                 compra. RLS ENABLE + FORCE con solo tenant_isolation FOR ALL; NINGÚN grant a ningún rol de la app
--                                 (CA-6: ni el backend la lee): escribe solo correccion_confirmar.
--   estudio_regla_motor_codigo_valido suma R-ICB (CODIGOS_REGLA_MOTOR_BD).
--
--   correccion_confirmar(p_compra uuid, p_senal text) -> boolean                                                   (contapp_backend)
--     SECURITY DEFINER de contapp_migrator (no superusuario ni BYPASSRLS: la RLS sigue aplicando con el app.tenant_id de la sesión,
--     que la función nunca cambia), search_path fijo, nombres calificados, SQLSTATE y mensajes fijos (nunca la compra ni el RUC).
--     Orden: sin app.tenant_id -> 42501; p_senal fuera de R-ISC | R-ICB (también nula) -> 22023; compra nula, inexistente o de otro
--     estudio -> P0002 (mismo mensaje). Cliente y RUC salen de la compra; doc_tipo <> '6' o RUC no 20, o aporte del estudio apagado
--     (estudio_reglas_config.aportar_catalogo; sin fila = encendido, P-5) -> false sin escribir. Si no, INSERT ... ON CONFLICT DO NOTHING
--     y true (también si la fila ya existía: deshacer y re-aceptar no duplica). Corre en la transacción del backend al aceptar.

-- ---- Tablas --------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "correccion_confirmacion" (
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuid_v7() NOT NULL,
	"cliente_id" uuid NOT NULL,
	"compra_id" uuid NOT NULL,
	"ruc_proveedor" text NOT NULL,
	"senal" text NOT NULL,
	"creada_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "correccion_confirmacion_compra_senal_unique" UNIQUE("tenant_id","compra_id","senal"),
	CONSTRAINT "correccion_confirmacion_ruc_20" CHECK ("correccion_confirmacion"."ruc_proveedor" ~ '^20[0-9]{9}$'),
	CONSTRAINT "correccion_confirmacion_senal_valida" CHECK ("correccion_confirmacion"."senal" IN ('R-ISC', 'R-ICB'))
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "proveedor_global" (
	"ruc" char(11) PRIMARY KEY NOT NULL,
	"razon_social" text,
	"emisor_isc" boolean DEFAULT false NOT NULL,
	"emisor_icbper" boolean DEFAULT false NOT NULL,
	"nota" text,
	"activa" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"actualizada_en" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "proveedor_global_ruc_20" CHECK ("proveedor_global"."ruc" ~ '^20[0-9]{9}$'),
	CONSTRAINT "proveedor_global_razon_social_valida" CHECK ("proveedor_global"."razon_social" IS NULL OR (char_length("proveedor_global"."razon_social") BETWEEN 1 AND 200 AND "proveedor_global"."razon_social" !~ '[\u0001-\u001F\u007F-\u009F؜‎‏‪-‮⁦-⁩]')),
	CONSTRAINT "proveedor_global_nota_valida" CHECK ("proveedor_global"."nota" IS NULL OR (char_length("proveedor_global"."nota") <= 500 AND "proveedor_global"."nota" !~ '[\u0001-\u001F\u007F-\u009F]')),
	CONSTRAINT "proveedor_global_version_positiva" CHECK ("proveedor_global"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "proveedor_global_historial" (
	"id" uuid PRIMARY KEY DEFAULT uuid_v7() NOT NULL,
	"ruc" char(11) NOT NULL,
	"accion" text NOT NULL,
	"antes" jsonb,
	"despues" jsonb NOT NULL,
	"usuario_id" uuid NOT NULL,
	"ocurrida_en" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "proveedor_global_historial_ruc_20" CHECK ("proveedor_global_historial"."ruc" ~ '^20[0-9]{9}$'),
	CONSTRAINT "proveedor_global_historial_accion_valida" CHECK ("proveedor_global_historial"."accion" IN ('creado', 'editado', 'activado', 'desactivado'))
);
--> statement-breakpoint

-- ---- FK ------------------------------------------------------------------------------------------------------------------
ALTER TABLE "correccion_confirmacion" DROP CONSTRAINT IF EXISTS "correccion_confirmacion_tenant_id_tenant_id_fk";--> statement-breakpoint
ALTER TABLE "correccion_confirmacion" ADD CONSTRAINT "correccion_confirmacion_tenant_id_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenant"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correccion_confirmacion" DROP CONSTRAINT IF EXISTS "correccion_confirmacion_cliente_fk";--> statement-breakpoint
ALTER TABLE "correccion_confirmacion" ADD CONSTRAINT "correccion_confirmacion_cliente_fk" FOREIGN KEY ("tenant_id","cliente_id") REFERENCES "public"."cliente"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correccion_confirmacion" DROP CONSTRAINT IF EXISTS "correccion_confirmacion_compra_fk";--> statement-breakpoint
ALTER TABLE "correccion_confirmacion" ADD CONSTRAINT "correccion_confirmacion_compra_fk" FOREIGN KEY ("tenant_id","compra_id") REFERENCES "public"."compra"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proveedor_global_historial" DROP CONSTRAINT IF EXISTS "proveedor_global_historial_usuario_id_usuario_id_fk";--> statement-breakpoint
ALTER TABLE "proveedor_global_historial" ADD CONSTRAINT "proveedor_global_historial_usuario_id_usuario_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuario"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint

-- ---- CHECK del motor con R-ICB ---------------------------------------------------------------------------------------------
ALTER TABLE "estudio_regla_motor" DROP CONSTRAINT IF EXISTS "estudio_regla_motor_codigo_valido";--> statement-breakpoint
ALTER TABLE "estudio_regla_motor" ADD CONSTRAINT "estudio_regla_motor_codigo_valido" CHECK ("estudio_regla_motor"."codigo" IN ('R-ISC', 'R-ICB', 'R-MIX', 'R-RED', 'R-NEW', 'R-GP', 'R-HIS', 'R-STD'));--> statement-breakpoint

-- ---- Plataforma: dueño y grants (sin RLS ni políticas; backend y worker solo 4 columnas; escribe contapp_auth) ------------------
ALTER TABLE public.proveedor_global OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON public.proveedor_global
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador;--> statement-breakpoint
GRANT SELECT (ruc, emisor_isc, emisor_icbper, activa) ON public.proveedor_global TO contapp_backend, contapp_worker;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.proveedor_global TO contapp_auth;--> statement-breakpoint

ALTER TABLE public.proveedor_global_historial OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON public.proveedor_global_historial
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador;--> statement-breakpoint
GRANT SELECT, INSERT ON public.proveedor_global_historial TO contapp_auth;--> statement-breakpoint

-- ---- Estudio: RLS forzada y ningún grant (escribe solo correccion_confirmar) ------------------------------------------------
ALTER TABLE public.correccion_confirmacion OWNER TO contapp_migrator;--> statement-breakpoint
ALTER TABLE public.correccion_confirmacion ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.correccion_confirmacion FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS tenant_isolation ON public.correccion_confirmacion;--> statement-breakpoint
CREATE POLICY tenant_isolation ON public.correccion_confirmacion FOR ALL
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
REVOKE ALL ON public.correccion_confirmacion
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador;--> statement-breakpoint

-- ---- Historial: solo inserción (vale también para el dueño; solo un superusuario actualiza o borra: mantenimiento) ------------
-- SECURITY INVOKER: current_user es quien escribe. `session_replication_role = replica` (limpieza de las pruebas) no lo dispara.
CREATE OR REPLACE FUNCTION public.proveedor_global_historial_solo_insercion() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = current_user AND r.rolsuper) THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'proveedor_global_historial: las filas no se modifican ni se borran';
END
$$;--> statement-breakpoint
ALTER FUNCTION public.proveedor_global_historial_solo_insercion() OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.proveedor_global_historial_solo_insercion()
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador;--> statement-breakpoint
DROP TRIGGER IF EXISTS proveedor_global_historial_solo_insercion ON public.proveedor_global_historial;--> statement-breakpoint
CREATE TRIGGER proveedor_global_historial_solo_insercion BEFORE UPDATE OR DELETE ON public.proveedor_global_historial
  FOR EACH ROW EXECUTE FUNCTION public.proveedor_global_historial_solo_insercion();--> statement-breakpoint

-- ---- Confirmar una corrección aceptada (backend, en la transacción de aceptar) ------------------------------------------------
-- Sin SAVEPOINT ni bloques EXCEPTION y sin tocar app.tenant_id: la RLS de compra, estudio_reglas_config y correccion_confirmacion
-- aplica con el estudio de la sesión, y además cada consulta filtra por él. Las conversiones solo ocurren tras validar con regex.
CREATE OR REPLACE FUNCTION public.correccion_confirmar(p_compra uuid, p_senal text) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_uuid CONSTANT text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_tenant_txt text := nullif(current_setting('app.tenant_id', true), '');
  v_tenant uuid;
  v_cliente uuid;
  v_doc_tipo text;
  v_ruc text;
  v_aportar boolean;
BEGIN
  -- ---- Quién llama ----
  IF v_tenant_txt IS NULL OR v_tenant_txt !~ v_uuid THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'correccion_confirmar: sesion sin estudio';
  END IF;
  v_tenant := v_tenant_txt::uuid;

  -- ---- 1. Señal ----
  IF p_senal IS NULL OR p_senal NOT IN ('R-ISC', 'R-ICB') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'correccion_confirmar: senal invalida';
  END IF;

  -- ---- 2. Compra del estudio (cliente y RUC salen de ella, nunca del llamador) ----
  IF p_compra IS NOT NULL THEN
    SELECT c.cliente_id, c.doc_tipo, c.doc_numero INTO v_cliente, v_doc_tipo, v_ruc
      FROM public.compra c WHERE c.tenant_id = v_tenant AND c.id = p_compra;
  END IF;
  IF v_cliente IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'correccion_confirmar: compra no encontrada';
  END IF;

  -- ---- 3. Solo RUC 20 y con el aporte del estudio encendido (sin fila = encendido) ----
  IF v_doc_tipo IS DISTINCT FROM '6' OR v_ruc IS NULL OR v_ruc !~ '^20[0-9]{9}$' THEN
    RETURN false;
  END IF;
  SELECT coalesce((SELECT k.aportar_catalogo FROM public.estudio_reglas_config k WHERE k.tenant_id = v_tenant), true)
    INTO v_aportar;
  IF NOT v_aportar THEN
    RETURN false;
  END IF;

  -- ---- 4. Una fila por compra y señal ----
  INSERT INTO public.correccion_confirmacion (tenant_id, cliente_id, compra_id, ruc_proveedor, senal)
  VALUES (v_tenant, v_cliente, p_compra, v_ruc, p_senal)
  ON CONFLICT (tenant_id, compra_id, senal) DO NOTHING;
  RETURN true;
END
$$;--> statement-breakpoint
ALTER FUNCTION public.correccion_confirmar(uuid, text) OWNER TO contapp_migrator;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.correccion_confirmar(uuid, text)
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.correccion_confirmar(uuid, text) TO contapp_backend;
