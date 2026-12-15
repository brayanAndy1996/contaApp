# Tareas 048 · Pruebas de carga con k6

Leyenda: rol `arquitecto` · `backend` · `frontend` · `tester` · `adversario` · `devops` | modelo `opus` · `sonnet` · `haiku` | `TDD` pruebas primero | `ADV` ronda adversarial | `∥` puede ir en paralelo con la anterior | estado `[ ]` pendiente · `[~]` en curso · `[x]` hecha

| # | Tarea | Rol | Modelo | Depende de | TDD | ADV | Estado |
|---|---|---|---|---|---|---|---|
| T1 | Siembra, sesiones y borrado | devops | sonnet | — | — | — | [x] |
| T2 | Escenarios, perfiles y umbrales k6 | devops | sonnet | T1 | — | — | [x] |
| T3 | Resumen y `comparar` | devops | sonnet | T2 | — | — | [x] |
| T4 | README | devops | sonnet | T3 | — | — | [x] |
| T5 | Corridas locales y verificación de CA | devops | sonnet | T4 | — | — | [x] |

Escalamientos: ninguno. Nivel D: lo ejecutó el orquestador en una sola sesión.

## T1 · Siembra, sesiones y borrado
- **Contexto**: `tests/e2e/soporte/siembra.ts`, `siembra-ventas.ts`, `sesiones.ts`; `plan.md` D-1 a D-4.
- **Hecho cuando**: CA-7 y CA-8.
- **Resultado**: `tests/carga/siembra/{comun,siembra,sesiones,borrar}.mjs`. Idempotente (segunda corrida: «ya existe; se reutiliza»). Sin la bandera o con `NODE_ENV=production` sale con 1. `borrar` quitó 2 estudios, 12 usuarios y 31.803 filas; los 2 estudios del seed quedan intactos y sin filas huérfanas (chequeo de todas las FK).

## T2 · Escenarios, perfiles y umbrales k6
- **Contexto**: `plan.md` D-5 y D-6, contratos del plan.
- **Hecho cuando**: CA-2, CA-3, CA-5, CA-6.
- **Resultado**: `tests/carga/k6/{main.js,lib/config.js,lib/http.js,escenarios/*.js}`. `ESCENARIOS=generar` corre solo; sin `APP_ORIGIN` k6 no arranca («Falta la variable APP_ORIGIN»). Umbrales violados → salida 99.

## T3 · Resumen y `comparar`
- **Contexto**: `plan.md` D-7.
- **Hecho cuando**: CA-9 y la parte de CA-8 sobre `resultados/`.
- **Resultado**: `k6/lib/resumen.js` y `comparar.mjs`. Ninguna cookie, CSRF, contraseña ni credencial de fixture aparece en `resultados/` (búsqueda literal de cada valor).

## T4 · README
- **Hecho cuando**: CA-10 (pasos repetibles en un VPS nuevo).
- **Resultado**: `tests/carga/README.md`.

## T5 · Corridas locales
- **Contexto**: `plan.md#evidencia`.
- **Hecho cuando**: CA-1 y CA-4 con evidencia.
- **Resultado**: ver `plan.md#evidencia`.
