# Tareas 037 · Eliminar cliente y retención de auditoría

Leyenda: rol `arquitecto` · `backend` · `frontend` · `tester` · `adversario` · `devops` | modelo `opus` · `sonnet` · `haiku` | `TDD` pruebas primero | `ADV` ronda adversarial | `∥` puede ir en paralelo con las indicadas (no comparten archivos) | estado `[ ]` pendiente · `[~]` en curso · `[x]` hecha

Nivel A (spec aprobada el 2026-11-29; P-1..P-7 = (a)). Flujo 04 §1.3 para A: pruebas primero (rojo) → implementar (verde) → atacar (ADV) → corregir → verificar → revisión final → cerrar. CA, D y P = `spec.md`; contratos = `plan.md#contratos`. Migración **0095**; rondas **0096**, **0097**; CA-13 (D-9) sin migración: siguiente libre al cerrar **0098**.

| #   | Tarea | Rol | Modelo | Depende de | TDD | ADV | Estado |
| --- | ----- | --- | ------ | ---------- | --- | --- | ------ |
| T1  | Pruebas de contratos: `shared`, `StoragePurga`, `cliente.purgar` (rojo) | tester | sonnet | — ∥ T2 | ✓ | — | [x] |
| T2  | Pruebas de BD (1): rol, grants, políticas, triggers, inventario (rojo) | tester | opus | — ∥ T1 | ✓ | — | [x] |
| T3  | Pruebas de BD (2): solicitar, cancelar, purgar, anonimizar, retención, concurrencia (rojo) | tester | opus | T2 ∥ T4–T6 | ✓ | — | [x] |
| T4  | Pruebas del worker `cliente.purgar` (rojo) | tester | sonnet | T1 ∥ T3, T5, T6 | ✓ | — | [x] |
| T5  | Pruebas HTTP de `/clientes/:id/eliminacion` y del 409 en plazo (rojo) | tester | sonnet | T1 ∥ T3, T4, T6 | ✓ | — | [x] |
| T6  | Pruebas de componentes: modal, banner, Historial, campanas (rojo) | tester | sonnet | T1 ∥ T3–T5 | ✓ | — | [x] |
| T7  | Contratos `shared`, `storage`, `queue` | backend | sonnet | T1 ∥ T8 | ✓ | — | [x] |
| T8  | Migración 0095 (1): rol `contapp_purgador`, grants, políticas, triggers, tabla, CHECK | backend | opus | T2 ∥ T7 | ✓ | — | [x] |
| T9  | Migración 0095 (2): funciones, `interno.cliente_purgar`, anonimización, retención; drizzle y repositorios | backend | opus | T3, T8 | ✓ | — | [x] |
| T10 | Worker: procesador `cliente.purgar` | backend | sonnet | T4, T7, T9 ∥ T11, T12 | ✓ | — | [x] |
| T11 | Backend: rutas, interceptor del 409, `ClienteDto.eliminacion` | backend | sonnet | T5, T7, T9 ∥ T10, T12 | ✓ | — | [x] |
| T12 | Frontend: modal, banner, Historial, campanas | frontend | sonnet | T6, T7 ∥ T10, T11 | ✓ | — | [x] |
| T13 | Casos HU-40 de las 2 rutas (**requiere aprobación del usuario**) | tester | sonnet | T11 ∥ T12, T14 | — | — | [x] |
| T14 | E2E: archivar → solicitar → banner → cancelar | tester | sonnet | T11, T12 | — | — | [x] |
| T15 | Ronda adversarial 1 (~15 pruebas) | adversario | opus | T10, T11, T12 ∥ T13, T14 | — | ✓ | [x] |
| T16 | Corregir ronda 1 | backend / frontend | opus en SQL 0096; sonnet el resto | T15 | — | ✓ | [x] |
| T17 | Ronda adversarial 2 (solo con hallazgos media/alta en T15) | adversario | opus | T16 | — | ✓ | [x] |
| T18 | Corregir ronda 2 (si hubo T17) | backend / frontend | como T16 (0097) | T17 | — | ✓ | [x] |
| T19 | Verificar CA-1..CA-12; coberturas de CI; `db:migrate` ×2 | tester | sonnet | T13, T14, T16 (T18) | — | — | [x] |
| T19a | Cobertura de `eliminacion.service.ts` (O-1, `ee2d4ca8`) | tester | sonnet | T19 | — | — | [x] |
| T20 | Revisión final contra la spec (1.ª pasada: `revision.md`, O-1..O-6; 2.ª tras T24) | arquitecto | opus | T19 (2.ª: T24) | — | — | [x] |
| T22 | Pruebas del barrido de 30 días (CA-13, D-9) (rojo) | tester | sonnet | T20 (1.ª) | ✓ | — | [x] |
| T23 | Barrido de 30 días en worker y `db` (verde) | backend | opus | T22 | ✓ | — | [x] |
| T24 | Verificar CA-13 y coberturas por archivo | tester | sonnet | T23 | — | — | [x] |
| T21 | Cierre: coberturas, `cierre.md`, `ESTADO.md`, `HALLAZGOS.md`, commit y push | devops | haiku | T20 (2.ª) | — | — | [x] |

Paralelismo (dentro de una oleada no se comparten archivos):
- **Oleada 1**: T1 (`packages/{shared,storage,queue}`) ∥ T2 (`tests/aislamiento/cliente-purga-{soporte.ts,roles,triggers,inventario}.spec.ts` y ajenas de BD aprobadas).
- **Oleada 2**: T3 (`tests/aislamiento/cliente-eliminacion-*.spec.ts`, `packages/db/src/clientes/{eliminacion,purga}.spec.ts`) ∥ T4 (`apps/worker`) ∥ T5 (`apps/backend`) ∥ T6 (`apps/frontend`); a la vez T7 tras T1 ∥ T8 tras T2. T9 tras T3 y T8 (comparten 0095, diario y esquema).
- **Oleada 3**: T10 (`apps/worker`) ∥ T11 (`apps/backend`) ∥ T12 (`apps/frontend`, contra el contrato con la API simulada).
- **Oleada 4**: T13 (solo `hu40-api.int.spec.ts`) ∥ T14 (`tests/e2e/`) ∥ T15 (`*.adv.spec.ts` nuevos).
- **Final** en serie: T16 → (T17 → T18) → T19 → T19a → T20 (1.ª) → T22 → T23 → T24 → T20 (2.ª) → T21. Sin paralelo: T22–T24 comparten `purgar-clientes*` y `packages/db/src/clientes/purga*`.

Escalamientos: T2, T3, T8, T9 y el SQL de T16/T18 nacen en `opus` (rol nuevo, RLS, `SECURITY DEFINER`, triggers de solo inserción, anonimización y purga de auditoría; 04 §3.2). T7, T10–T12 pasan a `opus` si fallan 2 veces; T23 nace en `opus` (borrado de storage fuera de la transacción). T21 pasa a `sonnet` si `haiku` falla una vez. Si T19 encuentra defectos: T19a (pruebas en rojo, tester · sonnet) y T19b (corrección, rol y modelo del archivo).

Reglas comunes:
- Un commit por tarea (`test(037): …`, `feat(037): …`, `chore(037): …`) con el trailer `Co-Authored-By` del modelo que la ejecutó; `git add <rutas>` explícitas, nunca `-A` ni `.`. Push a `claude/keen-hawking-90vup4` (nunca a `spec/*`) al terminar cada tarea de T1–T18; **T19, T20 y T22–T24 hacen commit sin push** (salvo que el orquestador lo pida) y T21 hace el push final (un solo CI completo). Sin `reset`, `stash` ni `clean`; nunca leer ni imprimir `.env`.
- BD propia por tarea `contapp_037tN` (la crea devops antes de cada tarea con `/tmp/claude-0/env037.sh`; no es una tarea). Migrar con `migrar-037.sh <tag>` (**superusuario**, 0059 lo exige); integración con `correr-int-037.sh <tag> <paquete> <args>` (`runuser -u postgres`), scripts en el scratchpad.
- **Pruebas ajenas**: no se editan sin aprobación del usuario. Las previstas están marcadas «requiere aprobación del usuario» con `archivo:línea`; solo se cambia el literal, la lista o el conteo indicado, sin quitar aserciones. Cualquier otra que falle por 037: parar e informar `requiere usuario` con `archivo:línea`.
- **Si a un rol del backend, del worker o al purgador le falta una función, un grant o una política**: parar, reabrir T8 (o T9) en `opus` con la prueba en rojo; nunca dar escritura directa ni rodearlo desde la app.
- El tester no toca producción; backend y frontend no editan `*.spec.ts` ajenos; el adversario solo escribe `*.adv.spec.ts`. `apps/frontend` no toca backend ni `packages/*`. `apps/backend` no lee credenciales ni llama a SUNAT.
- Centinelas en todas las pruebas: RUC, razón social, clave SOL y `client_secret` de A; nunca en logs, errores, respuestas, `resultado` ni `datos` (D-7, CA-9).
- Rendimiento: si se mide, razón de escala con tiempo de CPU (nunca topes de reloj).
- Checks: responder solo fallos (`archivo:línea · mensaje`) o «OK» + conteo; suites completas solo en T19.

Puntos críticos para el adversario (spec): ids ajenos en URL y cuerpo; `set_config` falsificado (`app.cliente_purga`, `app.tenant_id`, `app.purga_modo`, `app.user_id`) desde backend, worker y migrator; huérfanos y tablas futuras (inventario); triggers de solo inserción y `TRUNCATE … CASCADE`; anonimización incompleta (filas sin `cliente_id` que lo nombran, filas creadas por los triggers durante el borrado); objetos tardíos y rutas con `..` o enlaces simbólicos; trabajos en vuelo (`ejecutando`, despachados en BullMQ); solicitar/cancelar/reactivar/purgar en carrera (40P01); escalada a Dueño (Administrador, rol propio con todos los permisos, super-admin, membresía desactivada); secretos en logs.

## T1 · [x] Pruebas de contratos (tester · sonnet · TDD · ∥ T2 · dep —)
- **Contexto**: `plan.md#contratos` (Shared, Storage, Cola), `packages/shared/src/clientes/esquemas.ts`, `packages/shared/src/auditoria/acciones-035.spec.ts` (modelo), `packages/shared/src/notificaciones/esquemas.ts`, `packages/storage/src/{puerto,local,mock,ruta}.ts`, `packages/storage/src/contrato.spec.ts`, `packages/queue/src/worker/{index.ts,sistema-028.spec.ts}`.
- **Hacer**: nuevos `packages/shared/src/clientes/eliminacion.spec.ts`, `auditoria/acciones-037.spec.ts`, `notificaciones/cliente-eliminacion.spec.ts`; `packages/storage/src/purga.spec.ts` (3 prefijos; B intacto; `..`, absolutos, `%2e`, enlace simbólico fuera de la raíz → error sin borrar; idempotente; mock y local con el mismo contrato); `packages/queue/src/worker/sistema-037.spec.ts`. **Requiere aprobación del usuario**: `toHaveLength(68)` → `70` en `packages/shared/src/auditoria/acciones.spec.ts:72`, `acciones-026.spec.ts:21`, `acciones-027.spec.ts:30`, `acciones-028.spec.ts:21`, `acciones-035.spec.ts:21`, `acciones-reglas.spec.ts:21`; y en `acciones.spec.ts:62-66` la lista `CLIENTES_037` y su uso en el `toEqual`.
- **Hecho cuando**: nuevas en rojo por ausencia (no por sintaxis); resto de `shared`, `storage` y `queue` verde (CA-5, CA-7 base).

## T2 · [x] Pruebas de BD (1) (tester · opus · TDD · ∥ T1 · dep —)
- **Contexto**: `spec.md` (D-1, D-2, D-6, CA-4, CA-6), `plan.md#contratos` (BD), `packages/db/migrations/{0041_auditoria,0065_prorrata_tablas,0093_catalogo_r2}.sql`, `tests/aislamiento/{catalogo-global-soporte.ts,archivos-catalogo.ts,auditoria-r1.adv.spec.ts}`, `tests/aislamiento/escalada.adv.spec.ts` (~60–200).
- **Hacer**: nuevos `tests/aislamiento/cliente-purga-soporte.ts` (siembra A, B en E y C en F en **todas** las tablas clasificadas; hash por tabla; `CLASIFICACION` purga/conservada), `cliente-purga-roles.spec.ts` (atributos del rol, sin miembros, nadie hace `SET ROLE`), `cliente-purga-triggers.spec.ts` (CA-6 completo con backend, worker y migrator; `set_config` falso) y `cliente-purga-inventario.spec.ts` (D-6 desde `pg_constraint` e `information_schema`; una tabla nueva en una tx revertida la rompe). **Requiere aprobación del usuario**: `escalada.adv.spec.ts:66-67` (`const PURGADOR`), `:98` (`FUNCIONES_037` con las 5 públicas y su `ejecuta`), `:112-184` (2 `interno.*` con dueño PURGADOR y `...FUNCIONES_037` antes de `:184`); `auditoria-tablas.spec.ts:68-75` y `:77-84` y `notificaciones-tablas.spec.ts:246-260` (excluir las políticas `TO contapp_purgador`); `acceso.spec.ts:170-171` (asignacion: `+ contapp_purgador`); `trabajos.spec.ts:373-377` y `trabajos-encolar-xml.spec.ts:367-371` (job_registro: `+ contapp_purgador`); `archivos-tablas.spec.ts:201-204`, `ventas-exclusion.spec.ts:263-266` y `:311-314`, `ventas-periodo.spec.ts:194-197` (`contapp_purgador: ["DELETE", "SELECT"]`). `catalogo.spec.ts` no cambia (si T8 agrega una política fuera de `TABLAS_017`/`TABLAS_028`: `:104-111`, requiere usuario).
- **Hecho cuando**: en rojo contra `contapp_037t2`; las ajenas aprobadas solo fallan por lo nuevo (CA-4, CA-6).

## T3 · [x] Pruebas de BD (2) (tester · opus · TDD · ∥ T4–T6 · dep T2)
- **Contexto**: `spec.md` (D-3, D-5, D-7, D-8, CA-1..CA-3, CA-7..CA-11), `plan.md#contratos` (BD), `tests/aislamiento/cliente-purga-soporte.ts`, `tests/aislamiento/{venta-cruce-funcion,auditoria-correcciones}.spec.ts` (modelo), `packages/db/src/clientes/repositorio.ts`, `packages/db/src/trabajos/registro.ts` (~545–575).
- **Hacer**: nuevos `tests/aislamiento/cliente-eliminacion-{funciones,purga,anonimizar,concurrencia,retencion}.spec.ts`: Dueño sí / Administrador, rol propio total y desactivado no; RUC ≠ → 22023 sin cambios; repetir = misma fecha; cancelar en/fuera de plazo; reactivar en plazo → P0001; CA-3 (0 filas de A, hash de B y C iguales); CA-7 (anonimizado, centinelas ausentes, 3 acciones con actor); CA-8 (`ejecutando` → `esperando`; carreras con `Promise.all` sin 40P01; dos purgas = una); CA-9; CA-10 (RUC reusable, cupo igual); CA-11 (solo > 5 años); despacho de un archivado → cancelado. `packages/db/src/clientes/{eliminacion,purga}.spec.ts` con tx falsa.
- **Hecho cuando**: en rojo contra `contapp_037t3` por ausencia de las funciones (CA-1..CA-3, CA-7..CA-11).

## T4 · [x] Pruebas del worker (tester · sonnet · TDD · ∥ T3, T5, T6 · dep T1)
- **Contexto**: `spec.md` (D-3, D-4, D-8, CA-5, CA-8, CA-9, CA-11), `apps/worker/src/trabajos/procesadores/{auth-purgar.ts,auth-purgar.int.spec.ts}` (modelo), `apps/worker/src/trabajos/iniciar.ts` (~395–450), `apps/worker/test/{xml,bd}.ts`.
- **Hacer**: nuevos `apps/worker/test/purga.ts` (doble de `StoragePurga` con fallo programable), `procesadores/purgar-clientes.spec.ts` y `purgar-clientes.int.spec.ts`: storage solo tras el commit; fallo → sin marcar y reintento al día siguiente hasta marcar; `esperando` no toca storage; dos ejecuciones = una; retención; logs con ids y conteos, sin centinelas. **Requiere aprobación del usuario**: `apps/worker/src/trabajos/iniciar.spec.ts:13-19` (agregar `programarPurgaClientes: vi.fn(async () => undefined)` al doble de la cola de sistema).
- **Hecho cuando**: en rojo por ausencia; suite del worker verde salvo lo nuevo (CA-5, CA-8, CA-11).

## T5 · [x] Pruebas HTTP (tester · sonnet · TDD · ∥ T3, T4, T6 · dep T1)
- **Contexto**: `spec.md` (Alcance, CA-1, CA-2, CA-9, CA-10), `plan.md#contratos` (API), `apps/backend/src/modules/clientes/{clientes-archivado.int.spec.ts,clientes.controller.ts}`, `apps/backend/src/modules/credenciales/credenciales.controller.ts`, `apps/backend/test/{soporte-clientes,soporte-acceso}.ts`.
- **Hacer**: nuevos `apps/backend/test/soporte-eliminacion.ts` y `modules/clientes/eliminacion.int.spec.ts`: CA-1 (403 a Administrador, asistente, rol propio total, super-admin; 404 ajeno/otro estudio; 422; 409 `cliente_no_archivado`); CA-2 (misma fecha; cancelar en plazo deja archivado; fuera de plazo 409); en plazo `reactivar`, `PATCH`, `PUT …/asignaciones/:u`, `PUT …/credenciales/:tipo`, `POST …/verificar` y un POST que encola → 409 `cliente_en_eliminacion`; `GET` con `eliminacion`; auditoría y campanas a Dueños; centinelas ausentes.
- **Hecho cuando**: en rojo por ausencia de rutas; suite de `clientes` verde (CA-1, CA-2, CA-9).

## T6 · [x] Pruebas de componentes (tester · sonnet · TDD · ∥ T3–T5 · dep T1)
- **Contexto**: `spec.md` (CA-7, CA-12), `plan.md#contratos` (Shared, API), `apps/frontend/app/(app)/clientes/[clienteId]/{page.tsx,page.spec.tsx}`, `apps/frontend/lib/{clientes,auditoria,acceso}.ts`, `apps/frontend/components/notificaciones/texto-notificacion.tsx`, `apps/frontend/pruebas/soporte.ts`.
- **Hacer**: nuevos `components/clientes/{eliminar-cliente,banner-eliminacion}.spec.tsx`, `app/(app)/clientes/[clienteId]/page.eliminacion.spec.tsx` y `components/notificaciones/cliente-eliminacion.spec.tsx`: solo el Dueño ve «Eliminar definitivamente» (archivado); modal deshabilitado hasta escribir el RUC exacto, 422 mostrado; banner con fecha y «Cancelar» (solo Dueño); fila `{"anonimizado": true}` y «Cliente eliminado» en el Historial; 3 fases de campana; `<script>` como texto. Mocks con el contrato real de `plan.md#contratos`.
- **Hecho cuando**: nuevas en rojo por ausencia; pruebas existentes de `clientes/` y de notificaciones verdes (CA-7 UI, CA-12).

## T7 · [x] Contratos (backend · sonnet · TDD · ∥ T8 · dep T1)
- **Contexto**: pruebas de T1, `plan.md#contratos` (Shared, Storage, Cola), `packages/shared/src/{clientes,auditoria,notificaciones}/*.ts` (no spec), `packages/storage/src/{puerto,local,mock,ruta,index}.ts`, `packages/queue/src/worker/index.ts`, `packages/storage/vitest.config.mts`.
- **Hacer**: DTOs y `ClienteDto.eliminacion?`; 2 acciones; tipo `cliente_eliminacion`; `StoragePurga`, `prefijosCliente`, `crearStoragePurga`; `cliente.purgar` y `programarPurgaClientes`.
- **Hecho cuando**: T1 verde; suites de `shared`, `storage`, `queue`; `pnpm cobertura:storage` ≥ 90 % por archivo; typecheck y lint OK (CA-5).

## T8 · [x] Migración 0095 (1) (backend · opus · TDD · ∥ T7 · dep T2)
- **Contexto**: `plan.md#contratos` (BD), pruebas de T2, `packages/db/migrations/{0000_roles,0018_trabajos_rls,0041_auditoria,0043_notificacion,0065_prorrata_tablas,0092_catalogo_r1,0093_catalogo_r2}.sql`, `meta/_journal.json`, `packages/db/src/schema/{clientes,auditoria,notificaciones}.ts`.
- **Hacer**: confirmar 0095 libre; `0095_cliente_eliminacion.sql` repetible: rol, grants, políticas, tabla, trigger de reactivar, `CREATE OR REPLACE` de las funciones de solo inserción (lista desde `pg_trigger` de las tablas de purga) y de `auditoria`, TRUNCATE por sentencia donde falte, CHECK (70 y tipo); drizzle.
- **Hecho cuando**: T2 verde en `contapp_037t8` (incluidas las ajenas aprobadas); `db:migrate` ×2 sin cambios (CA-4, CA-6).

## T9 · [x] Migración 0095 (2) y repositorios (backend · opus · TDD · dep T3, T8)
- **Contexto**: `plan.md#contratos` (BD), pruebas de T3, `0095_cliente_eliminacion.sql`, `packages/db/migrations/{0045_auditoria_ronda_r1,0089_venta_cruce,0091_catalogo_funciones}.sql`, `packages/db/src/clientes/repositorio.ts`, `packages/db/src/notificaciones/escritura.ts`, `packages/db/src/index.ts`.
- **Hacer**: las 5 públicas y las 2 `interno.*` (orden de bloqueo del plan; anonimizar al final; `app.*` LOCAL); `packages/db/src/clientes/{eliminacion,purga}.ts` y export; `eliminacion` en `leerClienteDto`. Medir la purga de un cliente con 20 000 compras y anotar.
- **Hecho cuando**: T2 y T3 verdes en `contapp_037t9`; suites de `db` y aislamiento verdes salvo ajenas ya aprobadas; `db:migrate` ×2 (CA-1..CA-3, CA-7..CA-11).

## T10 · [x] Worker (backend · sonnet · TDD · ∥ T11, T12 · dep T4, T7, T9)
- **Contexto**: pruebas de T4, `apps/worker/src/trabajos/{iniciar.ts,procesadores/auth-purgar.ts}`, `packages/db/src/clientes/purga.ts`, `packages/storage/src/purga.ts`, `apps/worker/vitest.cobertura.config.mts`.
- **Hacer**: `procesadores/purgar-clientes.ts`; en `iniciar.ts`, rama `cliente.purgar`, `programarPurgaClientes()` y `deps.storagePurga ?? crearStoragePurga(env)` perezoso; incluir el archivo en la cobertura. Si falta un grant → reabrir T9.
- **Hecho cuando**: T4 verde en `contapp_037t10`; suite del worker; typecheck y lint OK (CA-5, CA-8, CA-11).

## T11 · [x] Backend (backend · sonnet · TDD · ∥ T10, T12 · dep T5, T7, T9)
- **Contexto**: pruebas de T5, `apps/backend/src/modules/clientes/{clientes.controller,clientes.module,clientes.service}.ts`, `apps/backend/src/modules/acceso/{errores.ts,guards/cliente-scope.guard.ts}`, `apps/backend/src/app.ts`, `apps/backend/src/comun/filtro-errores.ts`, `packages/db/src/clientes/eliminacion.ts`.
- **Hacer**: `eliminacion.controller.ts`, `eliminacion.service.ts`, `errores-eliminacion.ts` (HttpException propia) y `comun/en-eliminacion.interceptor.ts` registrado en `app.ts`; sin tocar `clientes.service.ts`. Si falta función o grant → reabrir T9.
- **Hecho cuando**: T5 verde en `contapp_037t11`; suites de `clientes`, `credenciales` y `acceso` verdes salvo «toda ruta tiene caso» (T13); typecheck y lint OK (CA-1, CA-2, CA-9, CA-10).

## T12 · [x] Frontend (frontend · sonnet · TDD · ∥ T10, T11 · dep T6, T7)
- **Contexto**: pruebas de T6, `apps/frontend/app/(app)/clientes/[clienteId]/page.tsx`, `apps/frontend/lib/{clientes,auditoria,acceso}.ts`, `apps/frontend/components/notificaciones/texto-notificacion.tsx`, `apps/frontend/components/auditoria/filtros-auditoria.tsx`, `packages/shared/src/clientes/eliminacion.ts`.
- **Hacer**: `components/clientes/{eliminar-cliente,banner-eliminacion}.tsx`; `lib/clientes.ts` (`solicitarEliminacion`, `cancelarEliminacion`); etiquetas (+2; `cliente.eliminado` → «Cliente eliminado»; «Datos anonimizados»); campana `cliente_eliminacion`.
- **Hecho cuando**: T6 verde; `diseno.estatico` y pruebas existentes verdes sin modificarlas; typecheck y lint OK (CA-7 UI, CA-12).

## T13 · [x] Casos HU-40 (tester · sonnet · ∥ T12, T14 · dep T11) — requiere aprobación del usuario
- **Contexto**: `apps/backend/src/aislamiento/hu40-api.int.spec.ts` (casos de clientes ~2804–2815 y «toda ruta registrada tiene un caso» ~3691), `modules/clientes/eliminacion.controller.ts`.
- **Hacer**: con la aprobación registrada, 2 casos (`POST` y `DELETE /clientes/:clienteId/eliminacion`) con ids de B desde A como los de `archivar`; sin tocar otros.
- **Hecho cuando**: `hu40-api.int.spec.ts` verde en `contapp_037t13`; commit `test(037): … (aprobado por el usuario)` (CA-1).

## T14 · [x] E2E (tester · sonnet · dep T11, T12)
- **Contexto**: `spec.md` (CA-12), `tests/e2e/flujos/{clientes,soporte,notificaciones}.e2e.ts` (modelo), componentes de T12, `eliminacion.controller.ts`.
- **Hacer**: nuevo `tests/e2e/flujos/eliminar-cliente.e2e.ts`: Dueño archiva → «Eliminar definitivamente» → escribe el RUC → banner con fecha → campana → «Cancelar» → sigue archivado.
- **Hecho cuando**: verde local o, sin Playwright, revisado línea por línea contra los componentes reales (selectores acotados por rol/región) y contra el controller real (forma de cada respuesta igual a la del mock); typecheck y lint OK; lo corre el CI del PR (CA-12).

## T15 · [x] Ronda adversarial 1 (adversario · opus · ADV · ∥ T13, T14 · dep T10, T11, T12)
- **Contexto**: Puntos críticos (arriba), `plan.md#contratos`; caja blanca después: `0095_cliente_eliminacion.sql`, `packages/storage/src/{local,purga}.ts`, `procesadores/purgar-clientes.ts`, `eliminacion.service.ts`, `en-eliminacion.interceptor.ts`.
- **Hacer**: ~15 pruebas en `tests/aislamiento/cliente-eliminacion-r1.adv.spec.ts`, `packages/storage/src/purga-r1.adv.spec.ts`, `apps/worker/src/trabajos/procesadores/purgar-clientes-r1.adv.int.spec.ts` y `apps/backend/src/modules/clientes/eliminacion-r1.adv.int.spec.ts`; severidad por hallazgo.
- **Hecho cuando**: pruebas comprometidas; hallazgos (id, severidad, `archivo:línea`) al orquestador.

## T16 · [x] Corregir ronda 1 (backend/frontend · opus en SQL 0096, sonnet el resto · dep T15)
- **Contexto**: hallazgos de T15, sus `*.adv.spec.ts`, solo los archivos señalados.
- **Hacer**: corregir sin tocar las `*.adv.spec.ts`; SQL en `0096_cliente_eliminacion_r1.sql` (repetible); si un hallazgo exige cambiar la spec, parar y pedir al usuario.
- **Hecho cuando**: `*.adv.spec.ts` de T15 verdes; suites tocadas verdes.

## T17 · [x] Ronda adversarial 2 (adversario · opus · ADV · dep T16) — solo si T15 dejó hallazgos media/alta
- **Contexto**: hallazgos y correcciones de T15–T16, mismos archivos de T15.
- **Hacer**: ≤ 10 pruebas en `*-r2.adv.spec.ts` sobre lo corregido y su vecindad.
- **Hecho cuando**: hallazgos listados; si no hay media/alta, no hay T18.

## T18 · [x] Corregir ronda 2 (como T16 · dep T17)
- **Contexto**: hallazgos de T17 y sus pruebas.
- **Hacer**: corregir; SQL en `0097_cliente_eliminacion_r2.sql`.
- **Hecho cuando**: pruebas de T17 verdes; suites tocadas verdes.

## T19 · [x] Verificar (tester · sonnet · dep T13, T14, T16, T18 si hubo)
- **Contexto**: `spec.md` (criterios), `tasks.md`, pruebas nuevas de T1–T18, `.github/workflows/ci.yml` (jobs `cobertura-backend`, `cobertura-worker`, `cobertura-paquetes` y pasos `cobertura:*` del job `ci`), `docs/specs/033-catalogo-global-icb/resultados.md` (forma).
- **Hacer**: `verificacion.md` CA-1..CA-12 → prueba → resultado; `pnpm typecheck`, `pnpm lint`, suites tocadas, `test:aislamiento`, `db:migrate` ×2 en `contapp_037t19`; **coberturas de CI** `pnpm cobertura:{storage,db,backend,worker}` listando todo archivo nuevo < 90 % o fuera del `include`; centinelas en logs (CA-9). Commit sin push.
- **Hecho cuando**: todo verde y tabla al orquestador; CA y archivos < 90 % listados. Hecha: `36f0c994`; O-1 corregido en T19a (`ee2d4ca8`).

## T20 · [x] Revisión final (arquitecto · opus · dep T19; 2.ª pasada dep T24)
- **Contexto**: `spec.md`, `plan.md`, `verificacion.md`, `revision.md`, diff de 037 (`git diff origin/main...HEAD -- <rutas de 037>`).
- **Hacer**: 1.ª pasada hecha (`revision.md`, `67912aff`): O-1 → T19a; O-2 → H-5 reescrito en `spec.md#límites-aceptados`; O-3 → P-8, D-9, CA-13 (T22–T24); O-4 → D-1 y D-4; O-5 → D-10; O-6 informativo. **2.ª pasada** tras T24: D-9 y CA-13 contra evidencia (prueba o comando), O-1..O-5 cerrados, ninguna prueba ajena cambiada fuera de las aprobadas; anexar a `revision.md`. Commit sin push.
- **Hecho cuando**: veredicto final y faltantes al orquestador (≤ 10 líneas).

## T22 · [x] Pruebas del barrido (tester · sonnet · TDD · dep T20 1.ª)
- **Contexto**: `spec.md` (D-9, CA-13, CA-5), `plan.md#contratos` (Worker, Barrido), `apps/worker/src/trabajos/procesadores/{purgar-clientes.ts,purgar-clientes.spec.ts,purgar-clientes.int.spec.ts}`, `apps/worker/test/purga.ts`, `packages/db/src/clientes/{purga.ts,purga.spec.ts}`, `tests/aislamiento/cliente-eliminacion-soporte.ts`.
- **Hacer**: nuevos
  - `apps/worker/src/trabajos/procesadores/purgar-clientes-barrido.spec.ts` (doble de BD y de `StoragePurga`): orden pendientes → barrido → retención; los 3 prefijos exactos de `prefijosCliente`; un cliente purgado o borrado en la misma corrida no se barre dos veces; fallo de storage → `cliente_barrido_pendiente` (warn) sin escribir en BD y el resto sigue; fallo de la lectura no detiene la retención; `barridos`, `reaparecidos` y logs solo con ids y conteos, sin centinelas; dos corridas = una.
  - `purgar-clientes-barrido.int.spec.ts` (BD `contapp_037t22` y storage local en tmp): A (estudio E) purgada y marcada con `purgada_en` hace 29 días y un objeto plantado en `xml/{E}/{A}/…` → borrado en la corrida; D (E) purgada hace 31 días con objeto → intacto; B (E, activo) y C (F, activo) con objetos → intactos; `cliente_eliminacion`, `auditoria` y `notificacion` iguales (hash) antes y después.
  - `packages/db/src/clientes/purga-barrido.spec.ts` (tx falsa): SQL sin parámetros con el corte `30 days` en el texto; mapeo a `{clienteId}`; error → `AccesoRepoError`.
  - `tests/aislamiento/cliente-eliminacion-barrido.spec.ts` (BD, rol worker): `barridosPendientes` solo devuelve clientes del estudio de `app.tenant_id`; excluye > 30 días, sin `archivos_purgados_en`, sin purgar y canceladas; frontera 30 días ± 1 min (fechas movidas como superusuario); el worker sigue sin UPDATE/DELETE en `cliente_eliminacion` (42501).
  - Ajuste de pruebas propias de 037 solo si el contrato nuevo lo exige: `purgar-clientes.spec.ts:255` (`toEqual` + `barridos: 0, reaparecidos: 0`) y respuesta vacía del doble de BD a la consulta del barrido; sin quitar aserciones. Las `*.adv*.spec.ts` no se tocan: si alguna falla por esto, parar (`requiere usuario`, `archivo:línea`).
- **Hecho cuando**: nuevas en rojo por ausencia de `barridosPendientes` y del barrido (no por sintaxis); resto de suites de `worker` y `db` verdes (CA-13).

## T23 · [x] Barrido de 30 días (backend · opus · TDD · dep T22)
- **Contexto**: pruebas de T22, `plan.md#contratos` (Barrido), `apps/worker/src/trabajos/procesadores/purgar-clientes.ts`, `packages/db/src/clientes/purga.ts`, `packages/db/src/index.ts`, `packages/storage/src/purga.ts` (solo lectura), `apps/worker/vitest.cobertura.config.mts`.
- **Hacer**: `barridosPendientes(tx)` y su export; el paso de barrido en `purgarClientes` (propio `withTenant` para leer, storage sin transacción abierta, sin marcar ni escribir en BD); `barridos` y `reaparecidos` en `ResultadoPurgarClientes`. **Sin migración**: si T22 prueba que al worker le falta un grant o una política, parar y reabrir con `0098_cliente_eliminacion_barrido.sql` (repetible, con `meta/_journal.json` y snapshot), nunca rodearlo desde la app.
- **Hecho cuando**: T22 verde en `contapp_037t23`; suites de `worker` (incluidas `purgar-clientes*.spec.ts` y las `*.adv*.spec.ts` r1/r2 sin cambios) y `db` verdes; typecheck y lint OK; `db:migrate` ×2 sin cambios (CA-13).

## T24 · [x] Verificar CA-13 (tester · sonnet · dep T23)
- **Contexto**: `spec.md` (CA-13, CA-5), `verificacion.md`, pruebas de T22, `.github/workflows/ci.yml` (pasos `cobertura:*`).
- **Hacer**: fila CA-13 → prueba → resultado en `verificacion.md`; suites de `worker`, `db` y `test:aislamiento` de `cliente-eliminacion-*` en `contapp_037t24`; `pnpm cobertura:{worker,db,backend,storage}` y listar todo archivo de 037 < 90 % (líneas o ramas) o fuera del `include`; centinelas ausentes de los logs del barrido. Commit sin push.
- **Hecho cuando**: CA-13 verde con evidencia; `purgar-clientes.ts`, `eliminacion.service.ts` y los archivos nuevos ≥ 90 % por archivo; lo que no llegue, listado al orquestador.

## T21 · [x] Cierre (devops · haiku · dep T20 2.ª pasada)
- **Contexto**: `docs/specs/_plantilla/cierre.md`, `docs/specs/ESTADO.md` (fila 037 y notas [siguientes]), `docs/specs/HALLAZGOS.md`, `tasks.md`, `verificacion.md`, `revision.md`.
- **Hacer**: correr de nuevo `pnpm cobertura:{storage,db,backend,worker}` y listar archivos < 90 %; `cierre.md` (P-1..P-8, CA-1..CA-13, rondas ADV, desvíos D-1/D-4/D-10, aprobaciones de ajenas); mover H-1..H-4, H-6 y H-7 (corregidos) a `HALLAZGOS.md` (H-5 queda en la spec como límite); ESTADO: 037 «verificada» y corregir la nota [siguientes] «Próxima migración libre: 0095» → **0098**; tareas `[x]`; commit `chore(037): cierre`.
- **Hecho cuando**: coberturas ≥ 90 % por archivo; push a `claude/keen-hawking-90vup4` de los commits pendientes; `git status` limpio en rutas de 037.
