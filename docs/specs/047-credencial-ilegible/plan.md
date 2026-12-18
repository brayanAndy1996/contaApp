# Plan 047 · Credencial ilegible

- `packages/shared`: `credencial_ilegible` en `MOTIVOS_TRABAJO`.
- `packages/db`: CHECK `job_registro_motivo_valido` + migración `0105_motivo_credencial_ilegible` (drizzle).
- `packages/queue`: `SIN_REINTENTO` gana `ilegible → credencial_ilegible` e `interno → error_interno`.
- `apps/worker`: `clasificarFallo(e)` en el ejecutor: `CryptoError` con `key_provider`/`configuracion` → `interno`;
  cualquier otro `CryptoError` → `ilegible`; el resto, `clasificarError` de `@contapp/sunat` como hoy.
  `PersistenciaCredencialError` no es `CryptoError`: sigue transitorio. La clase `credencial` no se usa → no se marca.
- `apps/frontend`: textos de `credencial_ilegible` en Trabajos, notificación y auditoría.
