# Tareas 053 · Tasas de IGV con vigencia

Leyenda: la de `docs/specs/_plantilla/tasks.md`. Propuesta: se ajusta al aprobar la spec.

| # | Tarea | Rol | Modelo | Depende de | TDD | ADV | Estado |
|---|---|---|---|---|---|---|---|
| T1 | Pruebas de la tabla y de la función única (rojo) | tester | sonnet | — | ✓ | — | [x] |
| T2 | Tabla, `tasasIgvDe` e `igvCuadraConAlguna` | backend | opus | T1 | ✓ | — | [x] |
| T3 | Pruebas de reglas, prevalidación y edición; ajuste de las que fijan 18/10 (rojo) | tester | sonnet | T2 | ✓ | — | [x] |
| T4 | Reglas, prevalidación y edición con las tasas vigentes | backend | opus | T3 | ✓ | — | [x] |
| T5 | Pasar las fechas desde backend y worker | backend | sonnet | T4 | ✓ | — | [x] |
| T6 | Ronda adversarial | adversario | opus | T5 | — | ✓ | [x] |
| T7 | Corregir hallazgos | backend | opus | T6 | — | — | [x] |
| T8 | Documentos (CA-11) ∥ | devops | haiku | T4 | — | — | [x] |
| T9 | Verificar criterios | tester | sonnet | T7, T8 | — | — | [x] |
| T10 | Revisión final contra la spec | arquitecto | opus | T9 | — | — | [x] |
| T11 | Cierre: PR, `cierre.md`, `ESTADO.md` | devops | haiku | T10 | — | — | [~] |

Escalamientos: T8 · de haiku a sonnet · el simulador del curso quedó con la regla vieja.

## T1 · Pruebas de la tabla
- **Contexto**: `spec.md` (Reglas, CA-3 a CA-5), `plan.md#contratos`, `packages/domain/src/dinero/igv.ts`, `igv.spec.ts`
- **Hacer**: `tasas-igv.spec.ts`: matriz fecha × tasa con bordes, notas con y sin documento modificado, tabla ordenada y sin huecos entre tasas especiales, propiedades contra un oráculo en céntimos.
- **Hecho cuando**: fallan por falta de implementación.

## T2 · Tabla y función única
- **Contexto**: lo de T1 más `packages/domain/src/dinero/index.ts` y `packages/domain/src/ronda2b.adv.spec.ts` (solo R2b-1)
- **Hacer**: `plan.md#contratos`; sumar los exports nuevos a la lista de R2b-1.
- **Hecho cuando**: T1 en verde y lint de `dinero/` limpio.

## T3 · Pruebas de las cuatro rutas
- **Contexto**: `spec.md`, `plan.md`, y los `*.spec.ts` de `reglas/`, `prevalidacion/`, `compras/edicion` y `packages/domain/tests/casos-reales/` que listan los `git grep` de «Riesgos»
- **Hacer**: CA-1, CA-2, CA-6, CA-7 y CA-9; cambiar solo las expectativas que contradicen la spec y anotar cada una en `resultados.md`.
- **Hecho cuando**: rojo solo por lo nuevo.

## T4 · Dominio
- **Contexto**: `plan.md` y los archivos de `packages/domain` de su tabla
- **Hacer**: una sola función en las cuatro rutas (R-4); textos de R-6.
- **Hecho cuando**: T3 en verde y CA-10 medido.

## T5 · Llamadores
- **Contexto**: los archivos de `apps/*` de la tabla de `plan.md` y `packages/db/src/compras/tipos.ts`
- **Hacer**: pasar fecha de emisión, tipo y fecha del documento modificado; prueba de integración de CA-8 con `compras.reevaluar`.
- **Hecho cuando**: typecheck limpio y pruebas de compras, archivos y worker en verde.

## T6 · Adversarial (1 ronda, ~15 pruebas)
- **Contexto**: `spec.md`; en caja blanca, `tasas-igv.ts`, `r-mix.ts`, `aritmetica.ts`
- **Hacer**: bordes de año, notas encadenadas, fecha de la nota anterior a la factura, USD, negativos, bases de céntimos en las que dos tasas cuadran a la vez, y una ruta que ignore la fecha.
- **Hecho cuando**: hallazgos registrados.

## T8 · Documentos
- **Contexto**: `git grep -n "18 ?% ni (al )?10" docs`; `docs/curso/web/LEEME.md`
- **Hacer**: reemplazar por «ninguna tasa vigente» con el ejemplo de 2026; no tocar specs cerradas.
- **Hecho cuando**: `web/contenido.js` regenerado y sin menciones de la regla vieja fuera de `docs/specs/`.
