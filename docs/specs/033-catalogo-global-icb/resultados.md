# 033 · Resultados de verificación

## T17 · Verificación de la corrección de la ronda adversarial 1 (2026-11-29)

BD `contapp_033t19`, migraciones 0090–0092 aplicadas (93 registradas; `db:migrate` ×2 sin cambios; `drizzle-kit generate` sin cambios). Correcciones: H-2 `b56dc42`, H-3/H-4/H-5 `e55a794`; H-1 aceptado sin código (spec.md, "Límites aceptados").

| Hallazgo | Prueba | Resultado |
|---|---|---|
| H-1 diferenciación por `auth.suscripcion_asignar` | `tests/aislamiento/catalogo-033-r1.adv.spec.ts:40` | ROJO CONOCIDO: exigiría cambiar la spec (límite aceptado); no se edita |
| H-1 Sybil sin pago (2 estudios con plan con precio) | `tests/aislamiento/catalogo-033-r1.adv.spec.ts:63` | ROJO CONOCIDO: mismo límite aceptado |
| H-2 R-ICB y ISC sobre la misma BI (IGV 0 y 18 %), NC, USD, borde NUMERIC | `packages/domain/src/reglas/catalogo-033-r1.adv.spec.ts` | 5/5 verdes |
| H-3 separadores/bidi en razón social y nota (BD) | `tests/aislamiento/catalogo-033-r1.adv.spec.ts:181` | verde |
| H-3 idem por HTTP (400) | `apps/backend/src/modules/plataforma/catalogo-033-r1.adv.int.spec.ts:61` | verde |
| H-4/H-5 TRUNCATE del historial rechazado (42501) | `tests/aislamiento/catalogo-033-r1.adv.spec.ts:199` | verde |
| Sin hallazgo: escalada de roles, `catalogo_senales`, `plataforma_vigente`, RLS forzada, sesión `pendiente` | resto de las 3 `*-033-r1.adv.spec.ts` | verdes (6/8 en BD, 2/2 backend) |

Suites (sin contar las pruebas ajenas en rojo conocido):

| Suite | Resultado |
|---|---|
| `tests/aislamiento` `catalogo-global-*` | 5 archivos, 77/77 |
| `tests/aislamiento` `catalogo.spec.ts` | 40/40 |
| `packages/db` | 2587/2587 |
| `packages/shared` | 4643/4643 |
| `packages/domain` | 4083 verdes; 1 rojo ajeno (`reglas/catalogo.spec.ts:25`) |
| `packages/domain` `test:rendimiento` | 2/2 |
| `apps/backend` `modules/plataforma` | 130/130 |
| typecheck `shared`, `domain`, `db`, `backend` | sin errores |
| eslint `shared/src/plataforma/catalogo.ts`, `domain/src/reglas/r-icb.ts` | sin avisos |

Siguiente migración libre: 0093.
