# Cierre 047 · Credencial ilegible

Fecha: 2026-12-12 · Rama `spec/047-credencial-ilegible`

## Qué se hizo
- `credencial_ilegible` en `MOTIVOS_TRABAJO` y en el CHECK `job_registro_motivo_valido` (migración 0105, probada en PostgreSQL 16).
- `packages/queue`: clases `ilegible → credencial_ilegible` e `interno → error_interno`, sin reintento.
- `apps/worker/src/trabajos/clasificar-fallo.ts`: `CryptoError` de la credencial guardada (`kek_desconocida`, `sobre_invalido`,
  `contexto_invalido`, `integridad`) → `ilegible`; cualquier otro `CryptoError` (llave del worker ausente o mal
  configurada, `rng`, `rotacion_mock`…) → `interno`. El resto, igual que antes. Lo usa el ejecutor.
- Textos en Trabajos, notificación, auditoría, Compras y Ventas.

## Verificación (CA por CA)
- CA-1, CA-2, CA-3, CA-4, CA-5, CA-6, CA-9: `apps/worker/src/trabajos/ejecutor.spec.ts` («credencial ilegible (047)») y
  `clasificar-fallo.spec.ts`.
- CA-7: `packages/db/src/schema/trabajos.spec.ts` (paridad CHECK ↔ `MOTIVOS_TRABAJO`) + migración aplicada en PG 16.
- CA-8: textos agregados; suite del frontend en verde.
- Pruebas locales: worker 930, frontend 2214, shared 4760, queue 14, db schema 5; tipos y lint en verde.

## Desviación menor
- CA-3 nombraba solo `key_provider` y `configuracion`; por coherencia, todo otro `CryptoError` también termina en
  `error_interno` sin reintento (ninguno se arregla reintentando).
