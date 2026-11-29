# Plan 037 · Eliminar cliente y retención de auditoría

Nivel A, TDD + ADV. D, CA y P = `spec.md`. Migración **0095** (rondas: 0096, 0097).

## Archivos
| Acción | Ruta | Para qué |
|---|---|---|
| crear | `packages/shared/src/clientes/eliminacion.ts` (+ `index.ts`); modificar `clientes/esquemas.ts`, `auditoria/acciones.ts`, `notificaciones/esquemas.ts` | DTOs, 2 acciones, tipo de campana |
| crear | `packages/storage/src/purga.ts`; modificar `local.ts`, `mock.ts`, `ruta.ts`, `index.ts` | `StoragePurga` (D-4) |
| modificar | `packages/queue/src/worker/index.ts` | trabajo de sistema `cliente.purgar` |
| crear | `packages/db/migrations/0095_cliente_eliminacion.sql`, diario, snapshot; `packages/db/src/schema/clientes.ts`, `auditoria.ts`, `notificaciones.ts` | rol, tabla, triggers, funciones, CHECK |
| crear | `packages/db/src/clientes/{eliminacion,purga}.ts`; modificar `clientes/repositorio.ts` (`eliminacion` en el DTO), `src/index.ts` | repositorios backend / worker |
| crear | `apps/worker/src/trabajos/procesadores/purgar-clientes.ts`; modificar `iniciar.ts` | purga diaria (D-3, D-4, D-8) |
| crear | `apps/backend/src/modules/clientes/{eliminacion.controller,eliminacion.service,errores-eliminacion}.ts`, `apps/backend/src/comun/en-eliminacion.interceptor.ts`; modificar `clientes.module.ts`, `app.ts` | rutas y 409 |
| crear | `apps/frontend/components/clientes/{eliminar-cliente,banner-eliminacion}.tsx`; modificar `lib/clientes.ts`, `app/(app)/clientes/[clienteId]/page.tsx`, `lib/auditoria.ts`, `components/notificaciones/texto-notificacion.tsx` | modal, banner, Historial, campanas |

## Contratos
**Shared**: `solicitarEliminacionSchema = {ruc: /^\d{11}$/}.strict()`; `EliminacionClienteDto = {solicitadaEn, purgaEn}` (ISO); `ClienteDto.eliminacion?: EliminacionClienteDto` (solo si hay una pendiente; ausente si no). Acciones `cliente.eliminacion_solicitada`, `cliente.eliminacion_cancelada` (68 → 70), `datos = {purgaEn}`. Tipo de notificación `cliente_eliminacion`, `datos = {fase: "solicitada"|"cancelada"|"completada", purgaEn?}`; la de `completada` va sin `cliente_id` ni RUC.

**Storage** (puerto aparte, como 035): `interface StoragePurga { eliminarPrefijo(prefijo: string): Promise<number> }`; `prefijosCliente(tenantId, clienteId)` → los 3 prefijos `archivos|xml|buzon/{t}/{c}/`; solo acepta `^(archivos|xml|buzon)/<uuid>/<uuid>/$`, sin `..`, sin seguir enlaces (lstat) y dentro de la raíz real; idempotente (0 si no hay nada). `LocalStorage` y `MockStorage` lo implementan; `crearStoragePurga(env)`.

**Cola**: `payloadSistemaSchema` + `{tipo: "cliente.purgar"}` estricto; `ColaSistema.programarPurgaClientes()` = repetible id fijo, `"10 4 * * *"` America/Lima. Sin `job_registro`.

**BD (0095)**:
- Rol `contapp_purgador` NOLOGIN NOINHERIT NOBYPASSRLS, sin miembros. GRANT SELECT, DELETE en las tablas de purga; en `auditoria`, SELECT, UPDATE(datos), DELETE; en `auditoria_descifrado`, SELECT, DELETE. Políticas `purgador` TO contapp_purgador por `app.tenant_id` solo donde no alcanza `tenant_isolation FOR ALL` (auditoria: SELECT/UPDATE/DELETE; notificacion: SELECT/DELETE).
- `cliente_eliminacion(tenant_id, id, cliente_id sin FK, solicitada_en, solicitada_por, purga_en, cancelada_en, cancelada_por, purgada_en, archivos_purgados_en)`; única parcial `(tenant_id, cliente_id) WHERE cancelada_en IS NULL`; RLS FORCE `tenant_isolation`; backend y worker solo SELECT.
- Trigger `cliente_reactivar_en_eliminacion` BEFORE UPDATE OF archivado_at ON cliente → P0001 `cliente_en_eliminacion`.
- Triggers de solo inserción (D-2): `CREATE OR REPLACE` de sus funciones con la excepción del purgador (DELETE por fila del cliente de `app.cliente_purga`; hijas sin cliente_id, por su padre); BEFORE TRUNCATE por sentencia donde falte. Funciones de trigger: dueño contapp_migrator, `search_path` fijo. `auditoria`: UPDATE solo a `{"anonimizado": true}` con `app.purga_modo = cliente`; DELETE solo > 5 años con `app.purga_modo = retencion`.
- Funciones (`SECURITY DEFINER`, `search_path = pg_catalog, pg_temp`, sin PUBLIC):
  - `cliente_eliminacion_solicitar(uuid, text)` · backend: Dueño activo de `app.user_id`; archivado o 409; RUC ≠ → 22023; repetida → la misma fila; audita y notifica.
  - `cliente_eliminacion_cancelar(uuid)` · backend: en plazo o 409 `eliminacion_vencida`; audita y notifica.
  - `cliente_eliminacion_purgar(uuid)` · worker → `{estado: purgada|esperando|ya_purgada|cancelada|no_vencida, conteos}`; notifica `completada`.
  - `cliente_eliminacion_archivos_purgados(uuid)` · worker; `auditoria_retencion_purgar()` · worker → `{auditoria, descifrado}`.
  - `interno.cliente_purgar(uuid)` e `interno.auditoria_retener()`: dueño `contapp_purgador`, EXECUTE solo contapp_migrator (las llaman las dos públicas del worker).
- CHECK de `auditoria` (70) y de `notificacion.tipo` recreados.

**API** (`ClienteScopeGuard`; `@Permiso("clientes.archivar")` + `acceso.efectivo.rolSistema === "dueno"`, si no 403):
- `POST /clientes/:clienteId/eliminacion` `{ruc}` → 200 `EliminacionClienteDto`; 409 `cliente_no_archivado`; 422 `ruc_no_coincide`.
- `DELETE /clientes/:clienteId/eliminacion` → 200 `ClienteDto`; 409 `eliminacion_vencida` | `eliminacion_inexistente`.
- `GET /clientes/:clienteId` → `ClienteDto` con `eliminacion` opcional.
- Interceptor global: en rutas con `:clienteId`, `cliente_archivado` o P0001 `cliente_en_eliminacion` con eliminación pendiente → 409 `cliente_en_eliminacion`.

**Worker** `purgarClientes({db, storage, reloj, logger})`: por estudio (`sistema.estudios_ids`), cada eliminación vencida o con archivos pendientes → `cliente_eliminacion_purgar` → tras el commit `eliminarPrefijo` ×3 → `…_archivos_purgados`; al final `auditoria_retencion_purgar`. Logs: ids y conteos.

## Decisiones
- `interno.*` con EXECUTE de contapp_migrator vía 2 públicas del worker — `auditoria-r1.adv.spec.ts:81` exige que el worker no tenga USAGE en `interno`, y la pública notifica con `interno.notificar` sin ampliar su EXECUTE. Se aparta de D-1 en el GRANT, no en el rol: confirmar con el usuario.
- `StoragePurga` aparte del `StorageProvider` — un método obligatorio nuevo rompe el typecheck de los dobles ajenos (`apps/worker/test/xml.ts`, `iniciar.spec.ts`).
- `ClienteDto.eliminacion` en vez de un GET nuevo — las pruebas ajenas del frontend fallan con «ruta no simulada».
- El despacho ya cancela los trabajos de un archivado (`revalidarEncolado`, `archivado_at is null`): sin cambio, solo prueba.
- Orden de bloqueo único: `cliente` → `cliente_eliminacion` → `job_registro` del cliente (FOR UPDATE por id); un `ejecutando` → `esperando` sin cambios.
- Anonimizar al final de la purga: alcanza filas que escriben los triggers durante el borrado. `cliente.eliminado` con actor = quien solicitó (`app.user_id` LOCAL).
- Asignación masiva (`/asignaciones/por-*`) sigue con 409 `cliente_archivado` (sin `:clienteId`).
- Plazo y corte en SQL (`7 days`, `5 years`), nunca por parámetro; las pruebas mueven fechas como superusuario.

## Riesgos
- Pruebas ajenas con listas cerradas o ACL exactas: marcadas en `tasks.md` «requiere aprobación del usuario».
- Purga grande en una transacción: medir en T9 (anotar), sin topes de reloj.
- Objetos tardíos de un trabajo en vuelo: bloqueo de sus filas y reintento del storage hasta marcar.
- Plazo legal (10 días hábiles) sin verificar: lo confirma el equipo.
