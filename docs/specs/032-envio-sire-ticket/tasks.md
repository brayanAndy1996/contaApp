# Tareas 032 · Enviar a SUNAT y seguir el ticket

Leyenda: rol `arquitecto` · `backend` · `frontend` · `tester` · `adversario` · `devops` | modelo `opus` · `sonnet` · `haiku` | `TDD` pruebas primero | `ADV` ronda adversarial | `∥` puede ir en paralelo (no comparten archivos) | estado `[ ]` pendiente · `[~]` en curso · `[x]` hecha

Nivel A. Flujo 04 §1.3. Rama `spec/032-envio-sire-ticket` desde `main` **después** de 041 hecha y de la 043 mergeada (P-1 resuelta: nombre `LE{RUC}{AAAAMM}00{080400|140400}02{O}{I}{M}2.TXT` / `.zip`, formatos `oficial: true`). Requiere P-1 a P-10 resueltas. Todo contra mock y servidores falsos; el único contacto real con SUNAT es T22 (piloto con el usuario).

| # | Tarea | Rol | Modelo | Depende de | TDD | ADV | Estado |
|---|---|---|---|---|---|---|---|
| T1 | Pruebas del puerto `SireEscritura`, mock, TUS y adaptador http con servidor TUS falso (rojo) | tester | sonnet | 041 ∥ T2–T4 | ✓ | — | [x] |
| T2 | Pruebas de BD: `envio_sire`, único no final, confirmación de un solo uso, bandera, estado `enviado`, RLS, grants (rojo) | tester | sonnet | — ∥ T1, T3, T4 | ✓ | — | [x] |
| T3 | Pruebas de contratos: permiso, acciones de auditoría, esquemas `shared`, catálogo de la cola (rojo) | tester | sonnet | — ∥ T1, T2, T4 | ✓ | — | [x] |
| T4 | Pruebas del worker: enviar (R-3 incierto), consultar diferido, aceptar, preliminar, interruptor (rojo) | tester | sonnet | T3 ∥ T5 | ✓ | — | [x] |
| T5 | Pruebas HTTP del backend: preparar/confirmar, 409/422/403/404, doble clic, R-7, verificar (rojo) | tester | sonnet | T3 ∥ T4 | ✓ | — | [x] |
| T6 | Pruebas de componentes: botón, modal de doble confirmación, estado por SSE, errores (rojo) | tester | sonnet | T3 ∥ T4, T5 | ✓ | — | [x] |
| T7 | `SireEscritura`, mock, `tus.ts`, `sire-escritura.http.ts` | backend | opus | T1 ∥ T8, T9 | ✓ | — | [x] |
| T8 | Migración, esquema drizzle y `packages/db/src/envios/` | backend | opus | T2 ∥ T7, T9 | ✓ | — | [x] |
| T9 | `shared`, permiso, auditoría y catálogo de la cola | backend | sonnet | T3 ∥ T7, T8 | ✓ | — | [x] |
| T9b | Ajustar pruebas rojas según D-8 a D-21 y U-1 a U-5 (lista en `plan.md`, «Pruebas rojas que cambian») | tester | sonnet | T4–T9 | ✓ | — | [x] |
| T8b | BD U-5 + sunat D-8 (T7b) + shared (`escrituraSireVistaSchema`, `confirmarEnviado`, `estadoVisto: enviado`) | backend | opus | T9b ∥ T10–T12 | ✓ | — | [x] |
| T10 | Worker: procesadores y `SIRE_ESCRITURA` | backend | opus | T4, T7, T8, T9, T9b ∥ T11, T12 | ✓ | — | [x] |
| T11 | Backend: módulo `envios`, R-7 en archivos/compras/ventas, bandera en `plataforma` | backend | sonnet | T5, T8, T9, T9b ∥ T10, T12 | ✓ | — | [x] |
| T12 | Frontend: envío dentro de la pantalla del archivo | frontend | sonnet | T6, T9, T9b ∥ T10, T11 | ✓ | — | [x] |
| T13 | Ronda adversarial 1: doble envío, confirmación reusada o ajena, aislamiento, permisos, interruptor a mitad, secretos | adversario | opus | T10, T11 | — | ✓ | [x] |
| T14 | Pruebas de las correcciones de la ronda 1 (rojo) | tester | sonnet | T13 | ✓ | — | [x] |
| T15 | Corregir hallazgos de la ronda 1 | backend | opus | T14 | — | — | [x] |
| T16 | Ronda adversarial 2: TUS (Location hostil, cortes, respuestas raras), reporte de errores (ZIP, texto hostil), estados desconocidos, concurrencia del seguimiento | adversario | opus | T15 | — | ✓ | [x] |
| T17 | Pruebas de las correcciones de la ronda 2 (rojo) | tester | sonnet | T16 | ✓ | — | [x] |
| T18 | Corregir hallazgos de la ronda 2 | backend | opus | T17 | — | — | [x] |
| T19 | E2E con mock (CA-14) | tester | sonnet | T10–T12 ∥ T13–T18 | — | — | [x] |
| T20 | Prueba manual con el sistema levantado y `SIRE_ESCRITURA=mock` | tester | sonnet | T18, T19 | — | — | [x] |
| T20b | Corregir F-1 (Reenviar tras verificar), F-2 (`SIRE_ESCRITURA=off` en el backend, CA-3/R-4) y F-3 (centinela de rechazo 422 en el mock, CA-7) | backend+frontend | sonnet | T20 | ✓ | — | [x] |
| T20c | Subir cobertura de lo nuevo de 032 al umbral (backend `envios/*`, worker procesadores y `encolar-consulta`, sunat `errores`/`tus`/`sire-escritura.http`) | tester | sonnet | T20b | — | — | [x] |
| T21 | Verificar CA-1 a CA-14 con evidencia y suites afectadas | tester | sonnet | T20 | — | — | [x] |
| T21b | Antes del piloto: arranque falla con `SIRE_ESCRITURA=http` y `SIRE_CLIENT`≠`http`; log sin datos de dónde llega el ticket y del código HTTP de aceptar/preliminar; guardar el código final 04/06 (D-32) | backend | opus | T21 | ✓ | — | [x] |
| T22 | **Piloto real** supervisado con el usuario (P-4): un envío, su ticket y, si aplica, registrar preliminar; anotar P-2/P-8 | tester | sonnet | T21 + aprobación explícita del usuario | — | — | [x] |
| T22b | Piloto: PATCH 422 con `errores: []`. Log `envio_rechazo_forma` (forma del cuerpo del 422 sin datos) y lector del 422 ampliado (`errors`, `errores`, `data`, `lista`, `listaErrores`, anidado un nivel, objeto plano; varios nombres de código y mensaje) (D-33) | backend | sonnet | T22 (primer intento) | ✓ | — | [x] |
| T22c | Piloto: PATCH 422 `application/json` de 118 bytes con `json: false`. Decodificación tolerante de los cuerpos JSON de la escritura (422, ticket del POST, consulta de ticket): sin BOM, UTF-8 estricto, `charset` declarado o windows-1252 (D-34) | backend | sonnet | T22b | ✓ | — | [x] |
| T22d | Piloto/producción: interruptor «Envío a SUNAT» por estudio en `/admin` (super-admin) con confirmación, CSRF y errores; `GET /plataforma/estudios` suma `escrituraSire` (migración 0111); `piloto.md` 3.3 y 3.9 usan la pantalla (D-35) | frontend | sonnet | T22c | ✓ | — | [x] |
| T23 | Revisión final contra la spec | arquitecto | opus | T22 | — | — | [x] |
| T23b | Corregir H-T23-1 (ticket del 2xx como número, anidado, otros nombres o cabeceras; línea `envio_exito_forma`) y H-T23-2 (`SIRE_ESCRITURA=mock` no arranca el backend en producción) (D-36, D-37) | backend | sonnet | T23 | ✓ | — | [x] |
| T23c | Corregir H-T23-3 (`auth.estudio_escritura_sire_fijar` exige `factor = 'verificado'`, migración 0112) (D-38) | backend | sonnet | T23 | ✓ | — | [x] |
| T24 | Cierre: `tasks.md`, `spec.md`, commit (el orquestador actualiza `ESTADO.md`) | devops | haiku | T23 | — | — | [x] |

Paralelismo: oleada 1 = T1 ∥ T2 ∥ T3; oleada 2 = T4 ∥ T5 ∥ T6 y T7 ∥ T8 ∥ T9; T9b después de la oleada 2; oleada 3 = T10 ∥ T11 ∥ T12. Rondas y correcciones en serie; T19 ∥ rondas. Si una ronda no deja fallos, sus dos tareas siguientes se marcan `[x]` «sin hallazgos».

Escalamientos: T7, T8 y T10 nacen en `opus` (escritura ante SUNAT, RLS y funciones acotadas, como-máximo-una-vez). T9, T11 o T12 pasan a `opus` si fallan 2 veces. T24 pasa a `sonnet` si `haiku` falla una vez.

Reglas comunes:
- **Ninguna tarea salvo T22 habla con SUNAT.** `SIRE_ESCRITURA` queda `off` en `.env.example`, CI y E2E usan `mock`. Ningún subagente enciende el interruptor real ni corre T22 sin que el usuario lo pida en ese momento.
- Canarios en clave SOL, `client_secret` y token; se buscan en errores, logs, `resultado`, eventos, auditoría y `envio_sire`.
- Migraciones: siguiente número libre al implementar (hoy 0106); nunca editar una aplicada. Funciones `SECURITY DEFINER` con el patrón de 026 y registradas en `tests/aislamiento/escalada.adv.spec.ts`.
- Un commit por tarea (`test(032)`, `feat(032)`, `fix(032)`, `chore(032)`), trailer del modelo, sin push del subagente, `git add` con rutas explícitas.
- El tester no toca producción; backend y frontend no editan `*.spec.ts` ajenos; solo T13 y T16 crean `*.adv.spec.ts`. Checks: solo fallos u «OK» + conteo. Ambigüedad que cambie la spec: `requiere usuario`.

## T1 · Puerto, mock, TUS y http, rojo (tester · sonnet)
- **Contexto (leer solo esto)**: `spec.md` (R-1, R-3, R-6, R-8; CA-4 a CA-7, CA-9, CA-11), `plan.md` (Contratos, Decisiones TUS), `packages/sunat/src/http/pruebas/servidor-sire-falso.ts` (041, modelo), `packages/sunat/src/errores.ts`.
- **Hacer**: `servidor-tus-falso.ts` y `packages/sunat/src/{mock/sire-escritura.mock,http/tus,http/sire-escritura.http}.spec.ts`: cabeceras y metadatos exactos (base64, orden, valores de P-2; `nomArchivoImportacion`/`filename` con el nombre oficial de la 043, libro `080400` RCE y `140400` RVIE), cuerpo idéntico al ZIP, corte tras la creación → `ErrorEnvioIncierto`, `Location` de otro host, 422 con lista de errores, estados de ticket, «no domiciliados».
- **Hecho cuando**: fallan por módulo ausente; `sunat` existente verde. Commit `test(032): puerto de escritura SIRE en rojo`.

## T2 · BD, rojo (tester · sonnet)
- **Contexto**: `spec.md` (R-2, R-5, R-7; CA-2, CA-8, CA-12), `plan.md` (Tabla), `packages/db/migrations/0040_archivo_generado.sql`, `tests/aislamiento/escalada.adv.spec.ts`, una prueba de BD de 026 como modelo (`packages/db/src/prorrata/*.int.spec.ts`).
- **Hacer**: pruebas de `packages/db/src/envios/*.int.spec.ts` y `tests/aislamiento/envios-032.int.spec.ts`.
- **Hecho cuando**: fallan por tabla o función ausente. Commit `test(032): BD de envíos en rojo`.

## T3 · Contratos, rojo (tester · sonnet)
- **Contexto**: `plan.md` (Contratos, HTTP), `packages/shared/src/acceso/{permisos,roles}.ts`, `packages/shared/src/auditoria/acciones.ts`, `packages/queue/src/catalogo.ts`.
- **Hacer**: `packages/shared/src/envios/{esquemas,vistas}-032.spec.ts`, `acceso/permisos-032.spec.ts`, `auditoria/acciones-032.spec.ts`, `packages/queue/src/catalogo-032.spec.ts`; ajustar listas cerradas existentes.
- **Hecho cuando**: fallan por export ausente. Commit `test(032): contratos de envío en rojo`.

## T4 · Worker, rojo (tester · sonnet)
- **Contexto**: `spec.md` (R-1, R-3, R-4, R-6; CA-1, CA-3, CA-5, CA-6, CA-9 a CA-11, CA-13), `plan.md` (Decisiones), `apps/worker/src/trabajos/procesadores/generar-archivo.ts` (cómo se guarda el ZIP en `storage`), `apps/worker/src/trabajos/ejecutor.ts` (líneas 1–30), `apps/worker/src/adaptadores/adaptadores.module.ts`.
- **Hacer**: `apps/worker/src/trabajos/procesadores/{enviar-reemplazo,consultar-ticket,aceptar-propuesta,registrar-preliminar}.int.spec.ts`, `adaptadores-032.spec.ts`.
- **Hecho cuando**: fallan por procesador ausente. Commit `test(032): worker de envíos en rojo`.

## T5 · Backend, rojo (tester · sonnet)
- **Contexto**: `spec.md` (R-1, R-2, R-4, R-5, R-7; CA-1 a CA-3, CA-8, CA-10, CA-12), `plan.md` (HTTP), `apps/backend/src/modules/archivos/archivos.controller.ts` y una de sus `*.int.spec.ts`.
- **Hacer**: `apps/backend/src/modules/envios/*.int.spec.ts` y casos R-7 en `archivos`, `compras`, `ventas`.
- **Hecho cuando**: fallan por módulo ausente. Commit `test(032): API de envíos en rojo`.

## T6 · Componentes, rojo (tester · sonnet)
- **Contexto**: `spec.md` (R-5, CA-1, CA-6), `plan.md` (HTTP), `apps/frontend/components/archivos/panel-generar.tsx` y su prueba.
- **Hacer**: pruebas de `components/envios/*` (botón oculto sin permiso o con interruptor apagado, modal que exige escribir el periodo, estados y errores).
- **Hecho cuando**: fallan por componente ausente. Commit `test(032): pantalla de envío en rojo`.

## T7–T12 · Implementación
- **Contexto**: `plan.md` y las pruebas rojas de su par (T7←T1, T8←T2, T9←T3, T10←T4, T11←T5, T12←T6), más los archivos que esas pruebas importan.
- **Hecho cuando**: sus pruebas verdes; `typecheck` y `lint` del paquete; las suites existentes del paquete siguen verdes. Commits `feat(032): …`.
- **T8 · suites existentes que se pondrán rojas y debe actualizar** (plan D-2, D-5, D-6): `tests/aislamiento/escalada.adv.spec.ts` (registrar las 4 funciones `SECURITY DEFINER` nuevas y, si lo son, las de los triggers R-7); `tests/aislamiento/cliente-purga-soporte.ts` (`CLASIFICACION` con las 3 tablas `purga`, `ORDEN_PURGA` antes de `archivo_generado`, `SOLO_INSERCION` con `envio_sire_error`) y sus pruebas; `cliente_purgar` y los grants de `contapp_purgador` (`SELECT, DELETE` en las 3); el CHECK de estado de `compra_periodo`/`venta_periodo` con `enviado` y lo que `db` reexporta de `EstadoPeriodoCompras` (el `ESTADOS_PERIODO_COMPRAS` de `shared` lo amplía T9); `tests/aislamiento/roles-*.spec.ts` que cuentan «23 permisos» asignables (pasan a 24 con `sire.enviar` en el catálogo de roles propios de BD); `auditoria_accion_valida` con las 9 acciones (D-1). Si una de esas suites pide cambiar un contrato, `requiere arquitecto`.
- **T9 · nota**: reconstruir `packages/shared/dist` (`pnpm --filter @contapp/shared build`) antes de correr las pruebas de `queue`, que importan `shared` compilado.

## Dudas de T4–T7 (resueltas)
- Resueltas en [`plan.md` · Decisiones tras la oleada 2](plan.md#decisiones-tras-la-oleada-2-2026-12-08) (D-8 a D-21). Las pruebas rojas que cambian las ajusta T9b antes de T10–T12; U-1 a U-5 esperan al usuario y no bloquean T10–T12.

## T9b · Ajuste de pruebas tras la oleada 2 (tester · sonnet)
- **Contexto**: `plan.md` D-8 a D-21 y «Pruebas rojas que cambian»; solo los archivos de esa lista y lo que importan.
- **Hacer**: los cambios y casos nuevos de esa lista; nada de producción. No toca `packages/db` (T8).
- **Hecho cuando**: los casos nuevos fallan por lo que falta (puerto, `rutaReporteEnvio`, endpoint, prop `reenvio`); los ya verdes de `sunat` y `storage` siguen verdes salvo las listas cerradas de prefijos. Commit `test(032): pruebas tras las decisiones de la oleada 2`.

## Desvíos de T8 (revisar en T13/T23)
- `tenant`: nueva política `auth_escritura_sire` FOR UPDATE y UPDATE de columna `escritura_sire` para `contapp_auth`; `contapp_platform` pasa de UPDATE de tabla a UPDATE de sus 5 columnas. Ajustadas `auth.spec.ts`, `catalogo.spec.ts`, `ronda2.adv.spec.ts`.
- Trigger de solo inserción de `envio_sire_error` en `interno` (SECURITY INVOKER, tope 200).
- D-17 aplicado también en la BD; las tres operaciones ligadas a versión vigente y SHA-256.
- `enviado` solo con reemplazo (cambia si el usuario confirma U-5).
- Pendiente T11: typecheck del backend con `enviado` en `EstadoPeriodo` (`compras.service.ts:64`, `escritura.ts:49`, `importar-propuesta.service.ts:72`).

## Desvíos de T11 (revisar en T13/T23)
- `GET /acceso/escritura-sire` es `@SinEstudio` (no `@SoloEstudio`) porque D-11 y la prueba piden 404 sin estudio activo; el controlador exige él mismo `estudioRevocado` → 403 `estudio_requerido` y la membresía vigente (`miembroActual`).
- `confirmar` revisa la credencial `sire_api` (409 `credencial_no_configurada` / `credencial_invalida`) dentro de la misma transacción que el encolado, después de `envio_sire_confirmar`: un fallo deshace la confirmación y el envío.
- `generar` ignora un `incierto` verificado sin coincidencia en su 409 `envio_en_curso` (D-4; el periodo `generado` da `estado_invalido`), pero reabrir lo cuenta porque el trigger de BD (D-2, T2) lo cuenta: la prueba «un incierto ya verificado sin coincidencia no bloquea: reabrir es 200» de `test/soporte-envios-r7.ts` contradice P-11 y `tests/aislamiento/envios-032.int.spec.ts` («sigue bloqueando reabrir»). Decisión del orquestador (P-11, decidida por el usuario): un `incierto`, verificado o no, bloquea reabrir y generar; solo lo libera `confirmar` del reenvío. La prueba de `soporte-envios-r7.ts` se corrige y `generar` también cuenta el `incierto`.
- `EstadoPeriodo` del dominio sigue con tres estados: `escrituraEnPeriodo` (en `ventas/apoyo.ts`) trata `enviado` como `generado` (409 `periodo_generado`) para las escrituras de compras y ventas. `packages/db` aún no lista `enviado` en `EstadoPeriodoVentas` (la tabla sí lo admite): `EstadoVentasService` lo castea al llamar a `fijarEstadoPeriodoVentas`.
- Pendientes de pruebas ajenas (no se editan `*.spec.ts`): `archivos/envio-en-curso-032.int.spec.ts` («un incierto ya verificado sin coincidencia no cuenta como envío en curso», compras y ventas) espera `estado_invalido` y ahora da `envio_en_curso` por la decisión P-11; en `acceso` fallan 4 pruebas que cuentan permisos con el nuevo `sire.enviar` (`permisos.int.spec.ts:176` 24→25 del Dueño, `roles/roles.asignacion.int.spec.ts:220`, `roles/roles.crud.int.spec.ts:234`, `roles/roles.permisos.int.spec.ts:102` sin sonda para `sire.enviar`); `acceso/escritura-sire-032.int.spec.ts` trae un `eslint-disable` sin uso (1 warning de lint). Las tres las ajusta un tester.
- `soporte-envios-r7.ts`: el caso del `incierto` verificado pasa a 409 `envio_en_curso` (decisión del orquestador).
- `hu40-api.int.spec.ts`: 14 casos nuevos (`casosEnvios`: 12 rutas de envíos, `GET /acceso/escritura-sire`, `PUT /plataforma/estudios/:tenantId/escritura-sire`) por la prueba «toda ruta registrada tiene un caso».

## Desvíos de T12 (revisar en T13/T23)
- Componente extra `seccion-envio.tsx` (activo, historial y botones); `EstadoEnvio` con props opcionales `ofrecerReenvio` y `alCambiar`.
- La pantalla ofrece «Aceptar propuesta» y «Registrar preliminar» (CA-9, U-2).
- `enviado` en el frontend: etiquetas, solo lectura y bloqueo de generar; 9 acciones de auditoría en `lib/auditoria.ts`.
- Specs ajenas ajustadas (solo conteo 23→24): `pruebas/roles.ts`, `usuarios/roles/formulario.spec.tsx`.
- U-4 «ambiguo» se deduce en la UI (sin campo en la vista); una consulta ajena que termine justo tras «Verificar» podría confundirse.
- E2E de 012b no corridos (T19).

## Desvíos de T10 / T10b (revisar en T13/T23)
- D-22 y D-23 (plan) en la migración 0108: `envio_sire_encolar_consulta` (registrada en `escalada.adv.spec.ts`) y `envio_sire_transicionar` con el aviso `envio_finalizado`. La consulta encolada por el worker va sin creador.
- Tipo de notificación nuevo `envio_finalizado` en BD y en `shared` (`notificacionSchema`); el frontend lo muestra con el texto genérico hasta que T12 agregue el suyo.
- El aviso en vivo también sale del `cancelado` por escritura apagada (`marcarSubiendo`).
- Las tres escrituras las encola el backend `interactivo`: el trigger de 017 avisa `trabajo_terminado` al terminar el trabajo de escritura (antes del final del envío). D-23 no lo cambia.
- Listas cerradas de prefijos (D-10, 4 → 5 áreas) anotadas en `packages/storage/src/purga.spec.ts` y `apps/worker/src/trabajos/procesadores/purgar-clientes{,-barrido,.ramas}.spec.ts`, `purgar-clientes.int.spec.ts`.

## T13 / T16 · Rondas adversariales (adversario · opus)
- **Contexto**: T13 caja negra (spec, plan, interfaz pública); T16 caja blanca (más la implementación). Catálogo 04 §2.3: Aislamiento, Permisos, Cola, Formatos ZIP, Cifrado (secretos).
- **Hacer**: ≤ 15 pruebas cada una en `*.adv.spec.ts` / `*.adv.int.spec.ts` de los paquetes atacados.
- **Hecho cuando**: hallazgos `H-032-n-m` en el resultado. Commits `test(032): ronda adversarial n`.

## T14–T15 · T17–T18 · Correcciones
- T14 (ronda 1): cubierta por las pruebas ADV-1 a ADV-6 de `envios-r1.adv.int.spec.ts`, que ya fijan la regla general (el usuario siempre tiene salida) sin imponer la forma de corregir.
- T17 (ronda 2): cubierta por las pruebas de `escritura-r2.adv.spec.ts` y `envios-r2.adv.int.spec.ts`.
- Pruebas del tester (rojo) y corrección hasta verde, como en 026.

## T19 · E2E (tester · sonnet)
- **Contexto**: `spec.md` CA-14, `tests/e2e/` (un flujo de 012b como modelo).
- **Hecho cuando**: `tests/e2e/envio-sire.spec.ts` verde en local y en CI con `SIRE_ESCRITURA=mock`.

## T20 · Prueba manual con mock · T21 · Verificación (tester · sonnet)
- **Hecho cuando**: cada CA con evidencia (prueba o comando) o listado como faltante; suites de `sunat`, `db`, `shared`, `queue`, `worker`, `backend`, `frontend`.

## T22 · Piloto real (tester · sonnet, con el usuario)
- **Contexto**: `spec.md` P-2, P-4, P-8; guía de encendido del interruptor.
- **Hacer**: solo con orden explícita del usuario en ese momento: encender el interruptor de su estudio, enviar un archivo de su RUC y periodo elegidos, seguir el ticket, registrar preliminar si lo pide, apagar el interruptor. Anotar solo formas (estados, tiempos, nombre del reporte, códigos), nunca datos.
- **Hecho cuando**: el ticket llega a estado final y P-2/P-8 quedan confirmadas o corregidas con el usuario.

## T23 · Revisión final (arquitecto · opus) · T24 · Cierre (devops · haiku)
- Revisión contra la spec con evidencia; cierre `docs(032): cierre`.
