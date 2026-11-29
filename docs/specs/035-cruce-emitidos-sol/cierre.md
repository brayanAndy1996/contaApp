# Cierre 035 · Cruce de ventas con los emitidos en SOL

Nivel B · estado verificada · rama `claude/keen-hawking-90vup4` sin mergear · CI de GitHub pendiente del PR. Evidencia, comandos y cobertura: `resultados.md`.

## Entregado
- Puerto `SolEmitidos` con mock y fixture (`packages/sunat`); cola `sol.ventas.cruzar` (`packages/queue`).
- Worker `sol.ventas.cruzar`: `apps/worker/src/trabajos/procesadores/cruzar-emitidos.ts`.
- Migración `0089_venta_cruce.sql`: tablas `venta_cruce` y `venta_cruce_emitido` (RLS forzada; solo se escriben por función, con INSERT, UPDATE y DELETE directos denegados, 42501); funciones `venta_cruce_registrar` y `venta_cruce_auditar_solicitud`. Siguiente libre: 0090.
- `cruzarEmitidos` puro en `packages/domain/src/cruce-ventas/`.
- Rutas `POST` y `GET …/ventas/cruce-sol` (`apps/backend/src/modules/ventas/`).
- Tarjeta «Cruce con SOL» (`apps/frontend`): «Agregar» prellenado; anulados aparte, sin «Agregar».

## Decisiones del usuario
- P-1 a P-5: todas con la recomendación (en `tasks.md` figuran como (a); textos en `spec.md`).
- Pruebas ajenas aprobadas el 2026-11-29:
  - `packages/shared/src/auditoria/acciones*.spec.ts`: conteo 64 → 66 y lista nueva (T1).
  - `packages/domain/src/ronda2b.adv.spec.ts`: + `cruzarEmitidos` (T2).
  - `tests/aislamiento/escalada.adv.spec.ts`: + `venta_cruce_registrar` y + `venta_cruce_auditar_solicitud` (T3).
  - `apps/backend/src/aislamiento/hu40-api.int.spec.ts`: + 2 casos (T13).
- Decisión del usuario: `venta_cruce_auditar_solicitud` entra en la 0089 (T9 reabierta).

## Criterios
- CA-1 a CA-8 cumplidos; CA-9 cumplido salvo el E2E (lo corre el CI del PR). Se añadieron 3 pruebas `*.cobertura.spec.ts`, solo para el umbral.

## Riesgos y pendientes
- E2E `tests/e2e/flujos/cruce-sol.e2e.ts` no corrido aquí (sin Playwright).
- El CI no mide `packages/db/src/ventas/cruce.ts`, `packages/shared/src/ventas/cruce.ts` ni `packages/domain/src/cruce-ventas/**`; medidos a mano, ≥ 90 % en las cuatro métricas.
- 2 pruebas ajenas de `tests/aislamiento` fallan solo en PostgreSQL 16 local (el CI usa PG17).
- [real] Sin confirmar que SOL liste las boletas una a una ni qué montos entrega; hoy solo hay mock.
