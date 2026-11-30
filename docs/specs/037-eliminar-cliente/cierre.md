# Cierre 037 · Eliminar cliente y retención de auditoría

Nivel A · hecha · Pendiente de PR y merge: rama `claude/keen-hawking-90vup4` (sin PR). Cierre: 2026-11-30. Cubre RF-038, RNF-020 (borrado total) y RNF-021 (auditoría 5 años, 017 D-7). Evidencia por CA: `verificacion.md`. Revisión final: `revision.md` (APRUEBA, 2.ª pasada).

## Entregado
- **BD**: migraciones `0095_cliente_eliminacion.sql` (tabla `cliente_eliminacion` sin FK a cliente ni RUC; rol `contapp_purgador` NOLOGIN, sin BYPASSRLS; triggers de solo inserción que solo dejan borrar al purgador, por fila y del cliente fijado), `0096_cliente_eliminacion_r1.sql` (ronda 1) y `0097_cliente_eliminacion_r2.sql` (ronda 2).
- **Funciones**: 5 públicas SECURITY DEFINER de dueño `contapp_migrator` (`cliente_eliminacion_solicitar`, `_cancelar`, `_purgar`, `_archivos_purgados` y `auditoria_retencion_purgar`); 2 `interno.*` de dueño `contapp_purgador` (`cliente_purgar` y `auditoria_retener`).
- **Backend**: `POST` y `DELETE /clientes/:clienteId/eliminacion` (`apps/backend/src/modules/clientes/eliminacion.controller.ts`, `eliminacion.service.ts`, `errores-eliminacion.ts`); interceptor `apps/backend/src/comun/en-eliminacion.interceptor.ts` (409 `cliente_en_eliminacion` en plazo); `ClienteDto.eliminacion`.
- **Worker**: trabajo diario `cliente.purgar` (`apps/worker/src/trabajos/procesadores/purgar-clientes.ts`): purga en BD, borrado de storage tras el commit (`StoragePurga` en `packages/storage/src/purga.ts`), anonimización de la auditoría, retención de más de 5 años y barrido de 30 días (D-9).
- **Shared**: DTOs de eliminación; acciones `cliente.eliminacion_solicitada` y `cliente.eliminacion_cancelada` (`cliente.eliminado` se audita al completar); tipo de notificación `cliente_eliminacion`.
- **Frontend**: modal `apps/frontend/components/clientes/eliminar-cliente.tsx` (exige escribir el RUC exacto); banner `banner-eliminacion.tsx` con fecha y «Cancelar» (solo Dueño); «Cliente eliminado» en el Historial; campanas a Dueños (P-7).

## Decisiones del usuario
- **2026-11-29**, opción recomendada (a) según `tasks.md`: P-1 borrado físico con auditoría anonimizada · P-2 exige archivado y 7 días cancelables · P-3 auditoría del cliente 5 años, anonimizada · P-4 solo el Dueño, con el RUC · P-5 purga de más de 5 años (D-8) · P-6 borrar el estudio, spec propia (fuera de alcance) · P-7 campana a Dueños al solicitar, cancelar y completar.
- **2026-11-30** (O-3 de la revisión): P-8, barrido de seguridad de 30 días tras la purga (D-9, CA-13). Implementado en `521ca0ec`, sin migración.
- H-5 (baja) aceptado por el usuario; ver «Límites aceptados».
- Pruebas ajenas: solo las marcadas «requiere aprobación del usuario» en `tasks.md` (T1, T2, T4, T13) y `venta.spec.ts:391` (`d59689c6`). No se quitó ninguna aserción.

## Criterios de aceptación (CA-1..CA-13)

| CA | Prueba (archivos) | Resultado |
|---|---|---|
| CA-1 quién | `apps/backend/src/modules/clientes/eliminacion.int.spec.ts`, `eliminacion-r1.adv.int.spec.ts`; `packages/db/src/clientes/eliminacion.spec.ts`; `tests/aislamiento/cliente-eliminacion-funciones.spec.ts`; caso HU-40 en `apps/backend/src/aislamiento/hu40-api.int.spec.ts` | OK |
| CA-2 gracia | las mismas, más `tests/aislamiento/cliente-eliminacion-r2.adv.spec.ts` | OK |
| CA-3 borrado total | `tests/aislamiento/cliente-eliminacion-purga.spec.ts`, `-r1.adv.spec.ts`, `-r2.adv.spec.ts`; `packages/db/src/clientes/purga.spec.ts` | OK |
| CA-4 inventario D-6 | `tests/aislamiento/cliente-purga-inventario.spec.ts` (incluye H-7) | OK |
| CA-5 storage | `packages/storage/src/purga*.spec.ts` (5 archivos); `apps/worker/src/trabajos/procesadores/purgar-clientes.int.spec.ts`; `packages/queue/src/worker/sistema-037.spec.ts` | OK |
| CA-6 inmutables | `tests/aislamiento/cliente-purga-triggers.spec.ts`, `cliente-purga-roles.spec.ts`; `tests/aislamiento/escalada.adv.spec.ts` | OK |
| CA-7 auditoría | `tests/aislamiento/cliente-eliminacion-anonimizar.spec.ts`; `packages/shared/src/auditoria/acciones-037.spec.ts`; frontend `page.eliminacion.spec.tsx` (Historial) y `auditoria-eliminacion.spec.ts` | OK |
| CA-8 concurrencia | `tests/aislamiento/cliente-eliminacion-concurrencia.spec.ts`; `purgar-clientes.int.spec.ts` | OK |
| CA-9 credenciales | `eliminacion.int.spec.ts`, `purgar-clientes.int.spec.ts`, `tests/aislamiento/cliente-eliminacion-purga.spec.ts` (centinelas) | OK |
| CA-10 re-alta y cupo | `tests/aislamiento/cliente-eliminacion-purga.spec.ts`, `eliminacion.int.spec.ts` | OK |
| CA-11 retención | `tests/aislamiento/cliente-eliminacion-retencion.spec.ts`; `purgar-clientes.int.spec.ts` | OK |
| CA-12 frontend | `eliminar-cliente.spec.tsx`, `banner-eliminacion.spec.tsx`, `page.eliminacion.spec.tsx`, `cliente-eliminacion.spec.tsx`; campanas: `packages/shared/src/notificaciones/cliente-eliminacion.spec.ts` y P-7 de `cliente-eliminacion-funciones.spec.ts` | OK en unitarias; flujo completo solo en CI (`tests/e2e/flujos/eliminar-cliente.e2e.ts`, no ejecutado aquí) |
| CA-13 barrido (D-9) | db `packages/db/src/clientes/purga-barrido.spec.ts` 13/13; worker `purgar-clientes-barrido.spec.ts` 21/21 y `.int.spec.ts` 4/4; `tests/aislamiento/cliente-eliminacion-barrido.spec.ts` 13/13. Implementación `521ca0ec`; verificación T24 (`cdbdc216`) | OK |

## Hallazgos adversariales
- **Ronda 1** (T15, `c5cf5125`): 4 hallazgos (H-1 media; H-2, H-3 y H-4 bajas). Corregidos en T16: `8455fdf5` (H-1 con la migración 0096, H-3 y H-4) y `d946eec0` (H-2).
- **Ronda 2** (T17, `a367f454`): 3 hallazgos. H-5 (baja) aceptado como límite. H-6 corregido en `50407dd5` (migración 0097, `gnd_ciiu_guardar`); H-7 corregido en `4c73b1c0` (inventario D-6 ampliado). La severidad de H-6 y H-7 no consta en los documentos.
- Detalle por hallazgo en `docs/specs/HALLAZGOS.md`. H-5 queda en `docs/specs/ESTADO.md` como aceptado.

## Desvíos documentados
- **D-1**: `interno.cliente_purgar` tiene EXECUTE solo para `contapp_migrator`, llamado desde las funciones públicas del worker. El plan lo daba a `contapp_worker`; el worker no tiene USAGE en `interno`.
- **D-4**: el puerto de purga es `StoragePurga.eliminarPrefijo` (`packages/storage/src/purga.ts`), no `StorageProvider.eliminarPrefijo`, para no romper los dobles existentes.
- **D-10**: el Dueño activo lo exige la función SQL (42501 → 403), no una comprobación `rolSistema === "dueno"` en la API. Es equivalente y más estricto (CA-1).
- **I-1** (informativo, aceptable, `apps/worker/src/trabajos/procesadores/purgar-clientes.ts`): el barrido salta todo cliente ya visto en la corrida, no solo los borrados completos. Solo evita un borrado redundante.

## Límites aceptados
- **H-5** (baja, `packages/storage/src/local.ts`): comprobar el padre `{area}/{tenant}` y el `rename` a `.purga/` no es atómico. Requisito de despliegue: backend y worker, que ambos escriben en `STORAGE_DIR`, con el mismo usuario del SO, umask 077 o `STORAGE_DIR` en 0700, y nadie más con escritura. Riesgo residual: un backend comprometido podría explotar la carrera. La revisión (O-2) corrigió el texto original, que decía «solo el worker».
- Un objeto de A que reaparezca tras los 30 días de D-9 no se barre.

## Migraciones
`0095` (T8–T9), `0096` (T16, `8455fdf5`) y `0097` (T18, `50407dd5`). Sin migración para CA-13 (D-9). Siguiente libre: **0098**. `db:migrate` ×2 sin cambios (98 migraciones, T24).

## Conteos y cobertura
- Pruebas T19 (`36f0c994`): aislamiento `cliente-*` 10 archivos, 156 pruebas; ajenas modificadas 11 archivos, 471; `shared` 237; `storage/purga*` 126; `queue` 30; backend `clientes/eliminacion*` 27 y `hu40-api` 745/745; worker 52 unitarias y 13 de integración; frontend 71. Sin fallos.
- CA-13 (T24, `cdbdc216`): db 13/13; worker 21/21 unitarias y 4/4 de integración; aislamiento 13/13. Regresión: worker 17/17 de integración y 73/73 unitarias; `db/src/clientes` 104/104; aislamiento `cliente-eliminacion*`, `cliente-purga*` y `escalada.adv` 182/182.
- Lint y typecheck sin errores ni advertencias (T19; `db` y `worker` de nuevo en T24).
- Cobertura por archivo, umbral 90 % (cifras de T19, T19a, T24 y la 2.ª pasada de la revisión; el cierre no las volvió a correr):
  - Cumplen: `storage/purga.ts`, `mock.ts` y `ruta.ts` 100 %; `local.ts` 100 % en líneas y 96,3 % en ramas; `worker/.../purgar-clientes.ts` 100 / 98,0 / 100; `worker/.../iniciar.ts` 98,4 / 93,9 / 97,7 (líneas / ramas / funciones); `backend/.../eliminacion.service.ts` 100 % (`ee2d4ca8`, O-1); `db/src/clientes/{eliminacion,purga}.ts` 100 % (O-6).
  - Bajo 90 % sin bloqueo de CI: `db/src/schema/cliente-eliminacion.ts` (0 %, declarativo; el glob de `db` no lo cubre); `db/src/clientes/repositorio.ts` (84,9 % en líneas; las líneas sin cubrir no son de 037); `backend/src/app.ts` (ramas 72,7 % en la corrida filtrada; las líneas de 037 están cubiertas; solo mide la suite completa de CI).

## Pendientes
1. **Plazo**: confirmar que los 7 días de cancelación caben en los 10 días hábiles del Reglamento de la Ley 29733. La cifra no está verificada; la confirma el equipo.
2. **CI en PG17**: `compras-xml-tablas.spec.ts:906` y `credencial-r1a.adv.spec.ts:150` (MERGE…RETURNING) no corrieron en PG16 local; los corre el CI.
3. **CA-12**: el recorrido E2E `tests/e2e/flujos/eliminar-cliente.e2e.ts` solo corre en CI; aquí no hay Playwright.
4. **I-2** (baja, spec futura): el fallo de lectura del barrido y el barrido incompleto solo quedan en el log y no suman a `fallos`. Si la alerta se basa en `fallos`, añadir un contador `barridoFallos`.
5. **Índice** `compra(tenant_id, doc_numero)` si hace falta: `gnd_ciiu_guardar` (0097, derivado de H-6) lo busca sin índice en estudios con eliminaciones. No urgente.
6. **I-3** (informativo): `apps/worker/src/trabajos/procesadores/purgar-clientes-r1.adv.int.spec.ts:131` usa `barridos >= 1`; podría ser `toBe(1)`. Lo compensa el conteo exacto de eventos `cliente_barrido` de A.
7. **PR y merge**: pendientes; no se abrió PR.
8. **Spec**: `spec.md` no cambia en el cierre. Su estado sigue «aprobada» y sus casillas CA sin marcar; la evidencia está en este archivo y en `verificacion.md`.
