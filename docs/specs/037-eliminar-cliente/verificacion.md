# 037 · Verificación T19 (CA-1..CA-12, coberturas, lint y tipos)

BD `contapp_037t19`: migraciones 0095–0097 aplicadas dos veces (`migrar-037.sh t19`), la segunda sin cambios. PG16 local; los dos MERGE…RETURNING de PG17 (`compras-xml-tablas.spec.ts:906`, `credencial-r1a.adv.spec.ts:150`) no corrieron y no cuentan. H-1..H-4, H-6 y H-7 corregidos; H-5 es límite aceptado.

## 1. CA → pruebas → resultado

| CA | Pruebas (nombre de archivo) | Resultado |
|---|---|---|
| 1 quién | `backend/.../clientes/eliminacion.int.spec.ts`, `eliminacion-r1.adv.int.spec.ts`; `db/clientes/eliminacion.spec.ts`; `tests/aislamiento/cliente-eliminacion-funciones.spec.ts` | OK |
| 2 gracia | las mismas, más `cliente-eliminacion-r2.adv.spec.ts` | OK |
| 3 borrado total | `cliente-eliminacion-purga.spec.ts`, `-r1.adv`, `-r2.adv`; `db/clientes/purga.spec.ts` | OK |
| 4 inventario | `cliente-purga-inventario.spec.ts` (incluye H-7) | OK |
| 5 storage | `storage/purga*.spec.ts` (5 archivos); `worker/.../purgar-clientes.int.spec.ts`; `queue/.../sistema-037.spec.ts` | OK |
| 6 inmutables | `cliente-purga-triggers.spec.ts`, `cliente-purga-roles.spec.ts`; `escalada.adv.spec.ts` | OK |
| 7 auditoría | `cliente-eliminacion-anonimizar.spec.ts`; `shared/auditoria/acciones-037.spec.ts`; front `page.eliminacion.spec.tsx` (Historial «Cliente eliminado») y `auditoria-eliminacion.spec.ts` | OK |
| 8 concurrencia | `cliente-eliminacion-concurrencia.spec.ts`; `purgar-clientes.int.spec.ts` | OK |
| 9 credenciales | `eliminacion.int.spec.ts`, `purgar-clientes.int.spec.ts`, `cliente-eliminacion-purga.spec.ts` (centinelas) | OK |
| 10 re-alta y cupo | `cliente-eliminacion-purga.spec.ts`, `eliminacion.int.spec.ts` | OK |
| 11 retención | `cliente-eliminacion-retencion.spec.ts`; `purgar-clientes.int.spec.ts` | OK |
| 12 frontend | `eliminar-cliente.spec.tsx`, `banner-eliminacion.spec.tsx`, `page.eliminacion.spec.tsx`, `cliente-eliminacion.spec.tsx`; campanas: `shared/notificaciones/cliente-eliminacion.spec.ts` y P-7 de `cliente-eliminacion-funciones.spec.ts` | OK en unitarias; flujo completo **solo CI** (`tests/e2e/flujos/eliminar-cliente.e2e.ts`, no ejecutable aquí) |

Conteos (reporter dot): aislamiento `cliente-*` 10 archivos, 156 pruebas OK; aislamiento ajenas modificadas (acceso, escalada, archivos/auditoria/notificaciones-tablas, trabajos*, ventas-*, venta, catalogo) 11 archivos, 471 OK; `db/src/clientes` 74; `shared` 037 237; `storage/purga*` 126; `queue` 30; backend `clientes/eliminacion*` 27 y `hu40-api` 745; worker 52 unitarias y 13 de integración; frontend 037 71. Sin fallos.

Notas: `hu40-api` falló una vez por restos de una corrida mía cortada por un pipe (no por 037); limpié esos datos de mi BD y pasó 745/745. Un fallo aislado de `purgar-clientes.int.spec.ts` (CA-5, «aún sin marcar») no se repitió en 15 corridas posteriores; coincidió con un proceso mío anterior aún vivo.

## 2. Cobertura por archivo (umbral CI: 90 % en líneas, sentencias, funciones y ramas)

Comando de CI: `pnpm cobertura:{storage,db,backend,worker}` (config `vitest.cobertura*.config.mts`). Aquí corrí cada config con `--coverage.include` solo de los archivos de 037 y filtros de archivo, porque la suite completa excede la tarea; los archivos de 037 los ejercen solo estas pruebas.

- storage (suite completa, `pnpm cobertura:storage`): `purga.ts`, `mock.ts`, `ruta.ts` 100 %; `local.ts` líneas 100 / ramas 96,3; `index.ts` ramas 93,8. Cumple.
- worker: `purgar-clientes.ts` ramas 97,8; `iniciar.ts` líneas 98,4 / ramas 93,9; `queue/src/worker/index.ts` ramas 93,8. Cumple.
- backend, **bajo 90 %**:
  - `apps/backend/src/modules/clientes/eliminacion.service.ts`: líneas 89,5 y ramas 58,3. Sin cubrir líneas 25 y 27 (traducción de 42501 y P0002) y ramas 23–25 y 57 (`dto === null` tras cancelar). El glob `modules/**` es por archivo en CI: **fallaría** (resuelto en T19a, ee2d4ca8).
  - Cumplen: `en-eliminacion.interceptor.ts` (líneas 95,5; ramas 91,3; sin cubrir 58 y ramas 33, 51), `eliminacion.controller.ts`, `errores-eliminacion.ts`, `clientes.module.ts` (100 %).
  - `app.ts` ramas 72,7 en esta corrida filtrada (ramas 120, 124, 136–137, 146, 149; todas anteriores a 037). Las líneas de 037 sí están cubiertas. Solo se confirma con la suite completa de CI.
- db (los globs por archivo de CI no incluyen estos archivos; solo cuenta el umbral global):
  - `clientes/eliminacion.ts`: ramas 78,9 (líneas 41, 53, 55, 76; defensas de `traducir`, `aIso` y fila vacía).
  - `clientes/purga.ts`: ramas 81,5 (líneas 35–36, 58, 72; `aNumero` y `r?.`).
  - `clientes/repositorio.ts`: líneas 84,9 / funciones 76,9 / ramas 80,4. Las sin cubrir (33, 89, 105–107, 141–143 y `rucsExistentes`, `completarDatosRuc`) no son de 037; la parte de 037 (`dto.eliminacion`) está cubierta.
  - `schema/cliente-eliminacion.ts`: 0 % (declarativo; ninguna prueba de `db` lo importa, tampoco en CI). Los cambios de `schema/auditoria.ts` y `schema/notificaciones.ts` son de la misma clase.

## 3. Lint y typecheck (`pnpm --filter @contapp/<p> lint|typecheck`)

shared, storage, db, backend, worker y frontend: lint y typecheck con salida 0, cero advertencias.

## 4. Pendientes para T19a/T19b o decisión del orquestador

1. `eliminacion.service.ts` baja de 90 % y rompería `cobertura:backend`: faltan pruebas de 42501, P0002 y cancelación con cliente inexistente (resuelto en T19a, ee2d4ca8).
2. Ramas defensivas de `db/clientes/eliminacion.ts` y `purga.ts` (<90 %, no bloquean CI).
3. `tests/e2e/flujos/eliminar-cliente.e2e.ts` queda como evidencia solo CI para el recorrido de CA-12.

## 5. CA-13 (T24)

Barrido de seguridad de 30 días (D-9), `contapp_037t24` (migrada y sembrada; `db:migrate` ×2 sin cambios, 98 migraciones). Implementación `521ca0ec`; ajustes de pruebas `7722fdce`, `00697564` y el tipo del helper `apps/worker/test/purga.ts` (`barridos`, `reaparecidos`).

- Pruebas de CA-13, todas verdes: db `purga-barrido.spec.ts` 13/13; worker `purgar-clientes-barrido.spec.ts` 21/21 e `.int.spec.ts` 4/4; aislamiento `cliente-eliminacion-barrido.spec.ts` 13/13.
- Regresión verde: worker `purgar-clientes*` (incluye `r1.adv` y `r2.adv`) 17/17 int y `purgar-clientes*` + `iniciar*` 73/73 unitarias; db `src/clientes` 104/104; aislamiento `cliente-eliminacion*`, `cliente-purga*` y `escalada.adv` 182/182 (12 archivos).
- Cobertura por archivo (líneas / ramas / funciones), `--coverage.include` solo de estos archivos: `purgar-clientes.ts` 100 / 98,0 / 100; `iniciar.ts` 98,4 / 93,9 / 97,7; `db/clientes/purga.ts` 100 / 100 / 100 (sube del 81,5 % de ramas de la sección 2). Cumple.
- Alcance del barrido (diff de `521ca0ec`): solo borra los 3 prefijos `{area}/{tenant}/{cliente}` (`prefijosCliente`); la BD solo se lee (`barridosPendientes` es un `SELECT` en su propio `withTenant`; sin `INSERT`/`UPDATE`/`DELETE`); el storage se borra sin transacción abierta; los clientes ya procesados en la corrida se saltan. Logs y resultado solo con ids y conteos.
- Lint y typecheck de db y worker: salida 0, cero advertencias.
- Incidencia resuelta: el typecheck del worker fallaba (TS2339 en `purgar-clientes-r1.adv.int.spec.ts:131-132`) porque la interfaz del helper `test/purga.ts` no tenía `barridos` ni `reaparecidos`; se añadieron.
- Resultado: CA-13 cumplido.
