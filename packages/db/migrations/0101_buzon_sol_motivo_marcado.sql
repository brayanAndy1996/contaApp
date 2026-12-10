-- 0101_buzon_sol_motivo_marcado (spec 046 · revisión T14-3). Generada por drizzle-kit: `job_registro.motivo` admite
-- `marcado_por_sunat`, la ALERTA del buzón SOL (SUNAT marcó leído un mensaje al abrirlo; no se reintenta). Solo `job_registro`:
-- la importación de reglas (`regla_importacion`, `reglas_importacion_fallar`) nunca termina con ese motivo y no cambia.
ALTER TABLE "job_registro" DROP CONSTRAINT "job_registro_motivo_valido";--> statement-breakpoint
ALTER TABLE "job_registro" ADD CONSTRAINT "job_registro_motivo_valido" CHECK ("job_registro"."motivo" IS NULL OR "job_registro"."motivo" IN ('sunat_no_responde', 'credencial_invalida', 'datos_invalidos', 'portal_cambio', 'interrumpido', 'acceso_retirado', 'cancelado_usuario', 'error_interno', 'marcado_por_sunat'));
