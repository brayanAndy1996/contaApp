# Tareas 075 · Buzón SOL: lectura completa autorizada por cliente y constancias legibles

Leyenda: rol `arquitecto` · `backend` · `frontend` · `tester` · `adversario` · `devops` | modelo `opus` · `sonnet` · `haiku` | `TDD` pruebas primero | `ADV` ronda adversarial | `∥` puede ir en paralelo con la anterior | estado `[ ]` pendiente · `[~]` en curso · `[x]` hecha

| # | Tarea | Rol | Modelo | Depende de | TDD | ADV | Estado |
|---|---|---|---|---|---|---|---|
| T1 | Pruebas shared: permiso, esquemas de la casilla, `presentarContenidoBuzon` (rojo) | tester | sonnet | — | ✓ | — | [x] |
| T2 | Pruebas BD 0117: columnas, guarda, auditoría, permiso, candidatos y marca de fallo (rojo) | tester | sonnet | — ∥ | ✓ | — | [x] |
| T3 | Pruebas adaptador con SOL falso: apertura autorizada, varias aperturas en una sesión, `SolPortalSoloAutorizados` (rojo) | tester | sonnet | — ∥ | ✓ | — | [x] |
| T4 | Pruebas worker: botón abrir, aperturas dentro de la revisión (un login), puerta (rojo) | tester | sonnet | — ∥ | ✓ | — | [x] |
| T5 | Pruebas backend: endpoint de la casilla y 409 condicionado (rojo) | tester | sonnet | — ∥ | ✓ | — | [x] |
| T6 | Implementar shared | backend | sonnet | T1 | ✓ | — | [x] |
| T7 | Implementar migración 0117 y repositorio | backend | opus | T2, T6 | ✓ | — | [x] |
| T8 | Implementar puerto y adaptador | backend | opus | T3 ∥ T7 | ✓ | — | [x] |
| T9 | Implementar worker (extraer `obtenerYGuardarMensaje`, aperturas en la revisión) | backend | opus | T4, T7, T8 | ✓ | — | [x] |
| T10 | Implementar backend | backend | sonnet | T5, T7 ∥ T9 | ✓ | — | [x] |
| T11 | Pantallas: casilla en la ficha y constancia legible | frontend | sonnet | T6 ∥ T7–T10 | — | — | [x] |
| T12 | Guía 14 | devops | haiku | — ∥ | — | — | [x] |
| T13 | Ronda adversarial (1 ronda; 2.ª solo con hallazgos media/alta) | adversario | opus | T9, T10, T11 | — | ✓ | [x] |
| T14 | Corregir hallazgos | backend | opus | T13 | — | — | [x] |
| T15 | Verificar criterios CA-1..CA-10 | tester | sonnet | T14, T12 | — | — | [x] |
| T16 | Revisión final contra la spec | arquitecto | opus | T15 | — | — | [x] |
| T17 | Cerrar: commit, PR y estado (tras la prueba manual del usuario) | devops | haiku | T16 | — | — | [ ] |

Escalamientos: ninguno previsto. T7, T8, T9 y T14 en opus: SQL SECURITY DEFINER y la regla que marca leído en SUNAT (no se deshace).

## T1 · Pruebas shared (rojo)
- **Contexto**: `plan.md#contratos`, `packages/shared/src/acceso/{permisos,combinacion,efectivos.casos,roles}.ts`, `packages/shared/src/acceso/permisos-032.spec.ts` (modelo), `spec.md` §B-8.
- **Hacer**: `acceso/permisos-075.spec.ts` (catálogo, requisitos, Dueño/Admin sí; Contador/Asistente/Lectura no); `buzon/autorizacion.spec.ts` (`activa: true` sin `confirmo` inválido; claves extra rechazadas); `buzon/presentar.spec.ts` (CA-7 con valores sintéticos de la constancia coactiva; CA-8: no texto, `__proto__`, HTML, 1 MB, campo > 500).
- **Hecho cuando**: las pruebas fallan por falta de implementación (no por error de sintaxis).

## T2 · Pruebas BD 0117 (rojo)
- **Contexto**: `plan.md#contratos`, `packages/db/src/buzon/{escritura,solicitud}.spec.ts` (modelo), `packages/db/src/buzon/soporte-prueba.ts`.
- **Hacer**: `packages/db/src/buzon/lectura-completa.spec.ts`: por omisión `false`; CHECK; `contapp_worker` no cambia la casilla (42501); auditoría antes/después y sin fila si no cambia; otro estudio no la lee ni cambia (RLS, CA-2); permiso en `acceso.permisos_asignables()`/`combinacion_valida()`. Candidatos: tope 10 (mayor rechazado), más recientes primero, solo sin contenido, excluye `apertura_auto_fallida_en`, solo el cliente y estudio del contexto; el worker fija `apertura_auto_fallida_en` y nada más nuevo.
- **Hecho cuando**: rojo por la migración ausente.

## T3 · Pruebas adaptador (rojo)
- **Contexto**: `plan.md#decisiones` D-1, D-2, `packages/sunat-sol/src/{buzon-obtener,buzon-p1-falso.adv}.spec.ts`, `packages/sunat-sol/test/sol-falso/escenarios.ts:205-215`.
- **Hacer**: `buzon-lectura-completa-075.spec.ts`: sin opción, no leído ⇒ `no_leido` y `marcadosLeido` 0 (CA-6); con `lecturaCompleta: true` abre el no leído, `marcaLeido: true`, `updateLeido` aceptado; un permiso de lectura por llamada; `listarMensajes` + 3 `obtenerMensaje` con la misma credencial ⇒ `sesionesCreadas` 1; tras `ErrorDatos`/`no_leido` la sesión sigue. `no-disponible-075.spec.ts`: `SolPortalSoloAutorizados` delega solo con la opción.
- **Hecho cuando**: rojo por la opción y la clase ausentes.

## T4 · Pruebas worker (rojo)
- **Contexto**: `plan.md#decisiones` D-2..D-5, `apps/worker/src/trabajos/procesadores/{abrir-mensaje-046,revisar-buzon-046,buzon-r3.int}.spec.ts`, `apps/worker/src/trabajos/iniciar-046.spec.ts`, `apps/worker/test/buzon.ts`.
- **Hacer**: botón: autorización leída al ejecutar (apagada tras encolar ⇒ `no_leido` sin descifrar ni llamar al portal, CA-5). Revisión autorizada: ≤ 10 aperturas, más recientes primero, contenido guardado, no leído queda «Leído en SUNAT» (CA-4), un solo descifrado, un login y un `cerrarSesion`; no autorizada o captura con error ⇒ 0 (CA-1); casilla apagada a mitad ⇒ se detiene; fallo limpio ⇒ sigue; fallo no limpio ⇒ se detiene sin otro login; deterministas marcados; revisión `completado`. Producción sin puerta ⇒ `SolPortalSoloAutorizados`. Logs sin clave ni contenido (CA-9).
- **Hecho cuando**: rojo.

## T5 · Pruebas backend (rojo)
- **Contexto**: `plan.md#contratos` (HTTP), `apps/backend/src/modules/buzon/{abrir.int,solicitud-no-leido}.spec.ts`.
- **Hacer**: `lectura-completa.int.spec.ts`: 403 sin permiso (CA-2), 400 sin confirmación (CA-3), 200 activar/desactivar con auditoría, 404 otro estudio, archivado rechazado; `GET /clientes/:id` trae `lecturaBuzon`; `abrir` de no leído con `SOL_PORTAL=playwright`: 409 sin autorización, encola con autorización (B-5).
- **Hecho cuando**: rojo.

## T6 · Implementar shared
- **Contexto**: archivos de T1, `plan.md#contratos`, `packages/shared/src/auditoria/acciones.ts`, `packages/shared/src/clientes/esquemas.ts:49`.
- **Hacer**: permiso, requisitos, acciones de auditoría, `buzon/autorizacion.ts`, `buzon/presentar.ts` (D-6), `ClienteDto.lecturaBuzon`; exportar en los `index.ts`.
- **Hecho cuando**: T1 en verde; `pnpm --filter @contapp/shared test` y typecheck sin errores.

## T7 · Implementar 0117 y repositorio
- **Contexto**: `plan.md#contratos`, `packages/db/migrations/{0045_auditoria_ronda_r1,0054_buzon_tablas,0106_envio_sire,0115_venta_version}.sql` (solo las secciones citadas), `packages/db/src/schema/{clientes,buzon,acceso,auditoria}.ts`, `packages/db/src/buzon/escritura.ts`.
- **Hacer**: migración 0117 (+ `meta`), esquema drizzle, `packages/db/src/buzon/lectura-completa.ts` exportado en `buzon/index.ts`; constantes del dominio.
- **Hecho cuando**: T2 en verde; suites de `packages/db` sin regresiones.

## T8 · Implementar puerto y adaptador
- **Contexto**: `plan.md#decisiones` D-1, D-2, `packages/sunat/src/puertos.ts:120-129`, `packages/sunat-sol/src/sol-portal.playwright.ts:421-512`, `packages/sunat-sol/src/no-disponible.ts`, mock del puerto.
- **Hacer**: opción `lecturaCompleta`; ramas de D-1; `SolPortalSoloAutorizados`; el mock acepta la opción sin cambiar su comportamiento.
- **Hecho cuando**: T3 en verde; suites de `packages/sunat` y `packages/sunat-sol` sin regresiones (incluida la puerta 052).

## T9 · Implementar worker
- **Contexto**: `plan.md#decisiones` D-2..D-5, `apps/worker/src/trabajos/procesadores/{abrir-mensaje,revisar-buzon,credencial-sol}.ts`, `apps/worker/src/adaptadores/adaptadores.module.ts:335-415`, `apps/worker/src/trabajos/iniciar.ts:445-465`.
- **Hacer**: extraer `apertura-buzon.ts` (`obtenerYGuardarMensaje`, sin descifrar ni cerrar sesión) y usarlo en ambos procesadores; D-3 en abrir (dep `soloLeidos` desde `SOL_PORTAL`); D-4 y D-5 en revisar; D-2 en adaptadores; `SolPortalLimitado` reenvía la opción.
- **Hecho cuando**: T4 en verde; suites del worker de buzón sin regresiones (incluidas las de `abrir-mensaje*`).

## T10 · Implementar backend
- **Contexto**: `plan.md#contratos` (HTTP), `apps/backend/src/modules/buzon/{buzon.controller,solicitud.service,apoyo}.ts`, `apps/backend/src/modules/clientes/clientes.service.ts`.
- **Hacer**: `autorizacion.service.ts` + ruta `PUT`; en `solicitud.service.ts:107` el 409 solo sin autorización; `lecturaBuzon` en `leer`.
- **Hecho cuando**: T5 en verde; suites del módulo buzón y clientes sin regresiones.

## T11 · Pantallas
- **Contexto**: `spec.md` §A-3, §B-8, `apps/frontend/app/(app)/clientes/[clienteId]/page.tsx:200-260`, `apps/frontend/components/buzon/detalle-mensaje.tsx:160-215`, `apps/frontend/lib/{buzon,auditoria}.ts`.
- **Hacer**: `components/clientes/activar-buzon.tsx` (casilla, deshabilitada sin `buzon.autorizar_lectura`, diálogo con el texto exacto de A-3, «Activado por X el …»); detalle usa `presentarContenidoBuzon`; etiquetas de las dos acciones de auditoría.
- **Hecho cuando**: pruebas de componente (casilla, confirmación, deshabilitada, constancia, aviso) en verde; typecheck y lint sin errores.

## T12 · Guía 14
- **Contexto**: `spec.md` §B-9, `docs/guia/14-buzones-sol.md:134-190,335-356`.
- **Hacer**: corregir «haría correr los plazos» (surte efecto al día hábil siguiente al depósito), explicar la casilla y su efecto irreversible; ajustar la respuesta 6.
- **Hecho cuando**: ninguna frase dice que abrir «hace correr los plazos»; la casilla está explicada.

## T13 · Ronda adversarial
- **Contexto**: `spec.md` (CA-5, CA-6, CA-8, CA-10), `plan.md`, diffs de T7–T11.
- **Hacer**: atacar: abrir un no leído sin autorización (carrera desactivar/ejecutar, `lecturaCompleta` inyectada por parámetros, PATCH de clientes, worker escribiendo la columna, otro estudio, rol propio sin permiso), puerta cerrada listando a un no autorizado, tope de candidatos, segundo login en una revisión (errores a mitad del lote), carrera casilla/lote, JSON hostil, fugas en logs. Hallazgos como `*.adv.spec.ts` en rojo.
- **Hecho cuando**: hallazgos con severidad en `resultados.md` y sus `*.adv.spec.ts` escritos.

## T14 · Corregir hallazgos
- **Contexto**: hallazgos de T13 y los archivos que señalan.
- **Hacer**: hacer pasar los `*.adv.spec.ts`; 2.ª ronda (T13) solo si quedan media/alta.
- **Hecho cuando**: `*.adv.spec.ts` en verde sin regresiones.

## T15 · Verificar
- **Contexto**: `spec.md#criterios-de-aceptación`, `resultados.md`.
- **Hacer**: correr las suites de shared, db, sunat, sunat-sol, worker, backend y frontend afectadas; cada CA con su prueba o comando como evidencia en `resultados.md`.
- **Hecho cuando**: CA-1..CA-10 marcados con evidencia; lo que falte, listado.

## T16 · Revisión final
- **Contexto**: `spec.md`, `plan.md`, `resultados.md`.
- **Hacer**: revisar contra la spec (nivel A); dejar los pasos de la prueba manual del usuario con un cliente autorizado.
- **Hecho cuando**: veredicto en `resultados.md`.

## T17 · Cerrar
- **Contexto**: `tasks.md`, `docs/specs/ESTADO.md`.
- **Hacer**: tras el acta de la prueba manual del usuario, commit, PR, `tasks.md` y `ESTADO.md` (siguiente migración libre 0118).
- **Hecho cuando**: PR abierto y tablero al día.
