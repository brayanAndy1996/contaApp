# Tareas 059a · Excluir y exportar

Leyenda: la de `docs/specs/_plantilla/tasks.md`. Todas leen además `spec.md` y `plan.md`. «Dueño de» = nadie más toca esas rutas mientras tanto. Cada agente devuelve su evidencia; el orquestador la anota en `resultados.md`.

| # | Tarea | Rol | Modelo | Depende de | TDD | ADV | Estado |
|---|---|---|---|---|---|---|---|
| T1 | Pruebas de `shared`, dominio y backend (rojo) | tester | sonnet | — | ✓ | — | [x] |
| T2 | Pruebas del frontend (rojo) ∥ T1, T3 | tester | sonnet | — | ✓ | — | [x] |
| T3 | `shared`, dominio y backend | backend | sonnet | T1 | ✓ | — | [x] |
| T4 | Pantalla de ventas y Excel ∥ T5, T6 | frontend | sonnet | T2, T3 | ✓ | — | [x] |
| T5 | Ronda adversarial ∥ T4 | adversario | opus | T3 | — | ✓ | [x] |
| T6 | Corregir hallazgos ∥ T4 | backend | sonnet | T5 | — | — | [x] |
| T6b | Pruebas del aviso de notas (rojo) | tester | sonnet | T4, T6 | ✓ | — | [x] |
| T6c | Aviso de notas: servidor | backend | sonnet | T6b | ✓ | — | [x] |
| T6d | Aviso de notas: pantalla | frontend | sonnet | T6c | ✓ | — | [x] |
| T7 | E2E y criterios | tester | sonnet | T6d | — | — | [x] |
| T8 | Guía, curso y requerimientos ∥ T7 | devops | haiku | T6d | — | — | [x] |
| T9 | Revisión final contra la spec | arquitecto | opus | T7, T8 | — | — | [x] |
| T10 | Cierre de la 059a | devops | haiku | T9 | — | — | [ ] |

Escalamientos: —

## T1 · Pruebas de `shared`, dominio y backend
- **Contexto**: `packages/shared/src/ventas/{exclusion,cruce}.spec.ts`, `packages/domain/src/cruce-ventas/cruce.spec.ts`; en `apps/backend/src/modules/ventas`: `{exclusion,exclusion-oficial,correlatividad,cruce-sol}.int.spec.ts`, `{exclusion-por-id,exclusion.service}.spec.ts`; `compras/exportar.int.spec.ts` (modelo), `prorrata/lectura.int.spec.ts`; `apps/backend/src/aislamiento/hu40-api.int.spec.ts` (ventas y `exportar.xlsx`); `apps/backend/test/soporte-ventas.ts`
- **Hacer**: CA-1 con sus cifras en resumen, previo y prorrata; CA-2 a CA-5; las viejas del plan. Excel en `ventas/exportar.int.spec.ts`: columnas, hojas, fórmulas, consumidor final, USD, motivo invisible, cliente archivado, una sola lectura y 5.000 filas en < 2 s. `hu40`: caso `GET …/ventas/exportar.xlsx`.
- **Dueño de**: pruebas de `packages/{shared,domain}`, `apps/backend` y `apps/worker`.
- **Hecho cuando**: rojo solo por lo nuevo. En `apps/worker`, un archivo sin la venta excluida que no tenía error (CA-1, 3 líneas) ya pasa.

## T2 · Pruebas del frontend
- **Contexto**: `apps/frontend/app/(app)/clientes/[clienteId]/ventas/page*.spec.tsx`, `apps/frontend/components/{ventas,archivos}/*.spec.tsx`, `apps/frontend/components/compras/exportar-compras.spec.tsx`, `apps/frontend/lib/compras.spec.ts` («exportar»), `apps/frontend/pruebas/{ventas,cruce-ventas,archivos}.ts`
- **Hacer**: «Excluir» en toda venta del SIRE y en ninguna manual ni excluida; motivo vacío, invisible y de 201; cada texto del plan; serie con 1, 2 y 12 excluidas y con faltantes; tarjeta de SOL; Excel feliz y con error; tras 200, 404 y 409 al excluir, restaurar y quitar, se vuelven a pedir grilla, resumen, correlatividad, SOL y previo.
- **Dueño de**: pruebas de `apps/frontend` y `apps/frontend/pruebas`.
- **Hecho cuando**: rojo solo por lo nuevo.

## T3 · `shared`, dominio y backend
- **Contexto**: `packages/shared/src/ventas/{exclusion,cruce,esquemas}.ts`, `packages/shared/src/compras/esquemas.ts` (motivo), `packages/domain/src/cruce-ventas/cruce.ts`; `apps/backend/src/modules/ventas/{exclusion.service,ventas.service,cruce.service,apoyo,ventas.module}.ts`, `archivos/previo.ts`, `compras/{exportar.service,exportar.controller,escritor-xlsx}.ts`
- **Hacer**: «Contratos», «Dominio», «Backend» y «Excel». Sin migración, sin tocar `packages/db`, el worker ni ninguna suma.
- **Dueño de**: esas rutas y `ventas/exportar.{controller,service}.ts`, sin pruebas.
- **Hecho cuando**: T1 en verde, «toda ruta tiene caso», typecheck y lint.

## T4 · Pantalla de ventas y Excel
- **Contexto**: `ventas/page.tsx` de T2, `apps/frontend/components/ventas/{excluir-venta,correlatividad-ventas,cruce-sol,grilla-ventas}.tsx`, `components/archivos/panel-generar.tsx`, `components/compras/exportar-compras.tsx`, `lib/{ventas,compras,archivos,cruce-ventas}.ts`
- **Hacer**: «Frontend» y «Textos». Una sola función de recarga. Compras exporta igual que antes.
- **Dueño de**: `apps/frontend`, sin pruebas.
- **Hecho cuando**: T2 en verde; a 390 px la página no se desplaza en horizontal y la fila sigue en 36 px.

## T5 · Adversarial (1 ronda, ~15 pruebas)
- **Contexto**: `spec.md` y contratos; en caja blanca, lo de T3
- **Hacer**: atacar (1) excluir y restaurar a la vez que generar, y entre previo y `POST`; (2) id de otro estudio, cliente, periodo o de una manual; (3) resumen, previo, archivo y prorrata con notas, USD con y sin TC, 0.00 y todas excluidas: siempre el mismo conjunto; (4) motivo invisible, con controles o medio emoji, y uno antiguo ya guardado; (5) Excel con fórmulas en nombre, documento, serie y motivo, otro estudio y permisos; (6) SOL: ceros a la izquierda, minúsculas, anulada y excluida, clave repetida; (7) series con números no evaluables.
- **Dueño de**: `*.adv.spec.ts` y `*.adv.int.spec.ts` nuevos.
- **Hecho cuando**: hallazgos entregados al orquestador, con severidad.

## T6 · Corregir
- **Contexto**: las pruebas de T5 en rojo y los archivos que nombren
- **Dueño de**: lo de T3. Lo que toque `apps/frontend` va al rol frontend, tras T4.
- **Hecho cuando**: en verde sin relajar pruebas.

## T6b · Pruebas del aviso de notas (R-13)
- **Contexto**: «Notas de una venta excluida» del plan; `packages/domain/src/archivos/preparar.spec.ts`, `packages/shared/src/archivos/previo.spec.ts`, `apps/backend/src/modules/archivos/previo.int.spec.ts`, `apps/backend/src/modules/ventas/correlatividad.int.spec.ts`, `apps/worker/src/trabajos/procesadores/generar-archivo.int.spec.ts`; en `apps/frontend`, `components/ventas/excluir-venta.spec.tsx`, `ventas/page.excluir-exportar-059.spec.tsx` y `components/archivos/previo-archivo.codigos.spec.tsx`
- **Hacer**: CA-14. Pares: crédito y débito, `f001`/`0011`, varias notas, nota ya excluida, manual, sin serie o sin número, de otro periodo, varios comprobantes en una nota. Previo: generable, huella igual a la de `canonHuella`, conteo en la versión. Diálogo: 1, 2 y 12 notas, manual, venta fuera de la página o abierta desde el previo; sin petición de más; recarga tras «Datos SUNAT».
- **Dueño de**: todas las pruebas, menos E2E.
- **Hecho cuando**: rojo solo por lo nuevo.

## T6c · Aviso de notas: servidor
- **Contexto**: `packages/domain/src/{index.ts,formatos/condiciones.ts,clave-comprobante/index.ts,archivos/preparar.ts,archivos/tipos.ts}`, `packages/shared/src/{archivos/respuestas,ventas/esquemas}.ts`, `apps/backend/src/modules/ventas/ventas.service.ts`
- **Hacer**: dominio, aviso y `notas` en la correlatividad. Sin migración, sin tocar `packages/db`, sumas ni huella.
- **Dueño de**: esas rutas y `packages/domain/src/notas-venta/`, sin pruebas.
- **Hecho cuando**: T6b de servidor en verde, typecheck y lint.

## T6d · Aviso de notas: pantalla
- **Contexto**: `apps/frontend/components/ventas/excluir-venta.tsx`, `ventas/page.tsx` (`correlatividad`, `alEditarDatosGuardados`), `apps/frontend/lib/{ventas,archivos}.ts`
- **Hacer**: aviso en el diálogo (también en `aria-describedby`), nombre del código y recarga tras «Datos SUNAT».
- **Dueño de**: esas rutas.
- **Hecho cuando**: T6b completo en verde.

Sin otra ronda ADV: el aviso no mueve montos ni bloquea; lo cubren los casos de T6b, T7 y T9.

## T7 · E2E y criterios
- **Contexto**: `tests/e2e/flujos/{ventas,cruce-sol,archivo,prorrata}.e2e.ts`, `tests/e2e/soporte/{selectores/ventas,siembra-ventas,fixtures}.ts`
- **Hacer**: un flujo con las cifras de CA-1: excluir F001-11 sin error desde la grilla → resumen, serie, SOL, previo, prorrata y TXT de 3 líneas → Excel con filtro puesto → restaurar. Otro con las de CA-14: aviso en el diálogo y en el previo, excluir la nota y restaurarla. Adaptar textos. Capturas a 390 y 1366 px. Suite completa una vez.
- **Dueño de**: `tests/e2e`.
- **Hecho cuando**: CA-1 a CA-5, CA-14 y la boleta 291, uno por uno, con prueba o comando.

## T8 · Guía, curso y requerimientos
- **Contexto**: `docs/guia/{07-ventas,10-generar-archivo,12-un-mes-de-punta-a-punta}.md` (excluir, SOL y `no_excluible`), `docs/curso/{10-prevalidacion-y-archivo-sire,11-ventas-y-correlatividad,24-catalogo-lupa-ventas-y-cruce-sol}.md`, `docs/02-requerimientos.md` RF-178, `docs/curso/web/LEEME.md`
- **Hacer**: excluir cualquiera del SIRE, motivo, serie con excluidas, SOL, anuladas en 0.00, aviso de notas, Excel y la ruta nueva. RF-178: «excluir y Excel, hecho en 059a; corregir, pendiente, 059b». Los montos siguen sin editarse. No tocar specs cerradas.
- **Dueño de**: `docs/{guia,curso}` y `docs/02-requerimientos.md`.
- **Hecho cuando**: `git grep -n "solo las ventas del SIRE con un error" docs/guia docs/curso` sale vacío y ambos `contenido.js` están regenerados.

## T9 · Revisión final
- **Contexto**: `spec.md`, `plan.md`, `resultados.md` y el diff
- **Hecho cuando**: cada criterio de la 059a, verificado o en la lista de faltantes; sin archivos nuevos en `packages/db/migrations`.

## T10 · Cierre de la 059a
- **Hacer**: PR, `ESTADO.md` (fila 059 y quitar la nota [059] del motivo), `HALLAZGOS.md`, `cierre.md`. La spec sigue `en curso` por la 059b.
- **Hecho cuando**: CI en verde.

## 059b · pendiente de P-2 y P-5 (sin detallar)
- **Lecturas que deben pasar a la versión vigente**: `packages/db/src/ventas/{lectura,filas-reemplazo}.ts`, `packages/db/src/prorrata/ventas.ts` y, a través de ellas, resumen, filtro por monto, lupa, previo, worker y Excel. `leerExistentes` y el «original» de `leerFilasReemplazoVentas` siguen en la 1.
- `resumirCopiasVentas` devuelve `modificadas: 0` fijo: hay que contarlas.
- La tabla nueva entra en la purga del cliente (última versión en la 0106), en el catálogo de RLS y en «Quitar» una manual con versiones (`venta_inmutable`).
- Migración 0114, compartida con la 058b: la segunda usa la siguiente. Worker antes que backend.
- «Poner en 0.00» depende de P-5; al llegar, el aviso de anuladas del diálogo lleva a ese botón.
- El Excel gana la columna «Versión». Una venta en USD no se corrige (R-11).
