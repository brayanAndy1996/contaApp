# Tareas 058b · Corregir la fecha y el tipo de cambio

Leyenda: la de `docs/specs/_plantilla/tasks.md`. Todas leen además `spec.md` (R-5 a R-11, CA-6 a CA-12 y CA-14) y `plan-058b.md`. Un solo dueño por archivo a la vez. Evidencias en `resultados.md`. Datos inventados; RUC solo de `fixtures/rucs-prueba.json`. Una prueba vieja la cambia solo el tester, con el motivo anotado; un `*.adv.spec.ts`, solo de datos u oráculo.

| # | Tarea | Rol | Modelo | Depende de | TDD | ADV | Estado |
|---|---|---|---|---|---|---|---|
| B1 | Pruebas de dominio y contratos (rojo) | tester | sonnet | — | ✓ | — | [x] |
| B2 | Dominio y `shared` ∥ B3 | backend | opus | B1 | ✓ | — | [x] |
| B3 | Pruebas de BD, backend y worker (rojo) ∥ B2 | tester | sonnet | B1 | ✓ | — | [x] |
| B4 | Migración 0114 y `packages/db` | backend | opus | B2, B3 | ✓ | — | [ ] |
| B5 | Backend y worker ∥ B6 | backend | opus | B4 | ✓ | — | [ ] |
| B6 | Pruebas del frontend (rojo) ∥ B4, B5 | tester | sonnet | B2, B3 | ✓ | — | [x] |
| B7 | Frontend ∥ B5, B8 | frontend | sonnet | B6 | ✓ | — | [x] |
| B8 | Ronda adversarial ∥ B7 | adversario | opus | B5 | — | ✓ | [ ] |
| B9 | Corregir hallazgos | backend | opus | B7, B8 | — | — | [ ] |
| B10 | E2E, criterios y capturas | tester | sonnet | B9 | — | — | [ ] |
| B11 | Guía, curso y requerimientos ∥ B10 | devops | haiku | B9 | — | — | [ ] |
| B12 | Revisión final contra la spec | arquitecto | opus | B10, B11 | — | — | [ ] |
| B13 | Cierre | devops | haiku | B12 | — | — | [ ] |

El CI se mira con B5 y B7 hechas: antes no compila todo. Escalamientos: —

## B1 · Pruebas de dominio y contratos
- **Contexto**: `packages/domain/src/{comprobante/convertir,compras/moneda-montos,compras/edicion,compras/resumen,prevalidacion/resumen,archivos/preparar}.ts` y sus pruebas; `packages/domain/src/ronda2b.adv.spec.ts` (exports); `packages/shared/src/compras/{esquemas,respuestas}.ts`
- **Hacer**: CA-6 a CA-10 y CA-14 en `corregirCompra`, con notas negativas y total que no cuadra. Propiedad: con TC de 1.000 a 9.999, soles → dólares devuelve los dólares de partida tras varias correcciones. Fila sin TC original en los dos resúmenes. Avisos del previo, sin tocar la huella. Mixta 21.48/1.61 y redondeo en USD.
- **Dueño de**: pruebas de `packages/domain` y `packages/shared`.
- **Hecho cuando**: rojo solo por lo nuevo.

## B2 · Dominio y `shared`
- **Contexto**: los de B1; `packages/domain/src/dinero/{cociente,decimal,tipo-cambio}.ts`, `packages/domain/src/archivos/tipos.ts`, `packages/shared/src/archivos/respuestas.ts`
- **Hacer**: «`packages/domain/src`» y los esquemas de «HTTP».
- **Dueño de**: `packages/{domain,shared}/src`, sin pruebas.
- **Hecho cuando**: B1, typecheck y lint de los dos paquetes en verde.

## B3 · Pruebas de BD, backend y worker
- **Contexto**: `tests/aislamiento/{compras-soporte,compras-tablas.spec,compras-deshacer.spec,compras-grilla-058.spec,compras-indice-058r.spec,compras-existentes-022.spec}.ts`; en `apps/backend`: `test/soporte-compras.ts`, `src/modules/compras/{totales,formato-oficial}.int.spec.ts`, `src/aislamiento/hu40-api.int.spec.ts`; en `apps/worker/src/trabajos/procesadores`: `{generar-archivo-oficial,moneda-montos-072}.int.spec.ts`
- **Hacer**: CHECK (también con marca vacía), columnas inmutables, orden y cursor por lo vigente, `corregida`, deshacer y rehacer, «Según historial». Rutas: CA-6 a CA-12 y CA-14, Excel, resumen igual al pie, `resumen_cambiado`, dos personas a la vez, masiva sobre fila corregida; las dos rutas en `hu40`. Worker: línea del archivo, 0 nuevas y 0 distintas, mock del XML.
- **Dueño de**: `tests/aislamiento` y pruebas de `apps/{backend,worker}`.
- **Hecho cuando**: rojo solo por lo nuevo.

## B4 · Migración y `packages/db`
- **Contexto**: `packages/db/src/schema/compras.ts`, `packages/db/src/compras/*.ts` (sin `importacion` ni `periodo`), `packages/db/src/index.ts`, `packages/db/migrations/0113_moneda_montos.sql` y `meta/_journal.json`
- **Hacer**: «BD» y «`packages/db/src`». Cabecera de la migración con el costo y el porqué de `NOT VALID`.
- **Dueño de**: `packages/db`.
- **Hecho cuando**: BD de B3 en verde; se migra con datos sin cambiar una versión; con 5.000 filas, el listado no pasa de 1,2 × lo de antes.

## B5 · Backend y worker
- **Contexto**: `apps/backend/src/modules/compras/{acciones.service,compras-acciones.controller,transformar,evaluable,escritura,errores,acumulado,resumen.service,totales.service,vistas}.ts`; `apps/worker/src/trabajos/procesadores/obtener-xml.ts`
- **Hacer**: «Backend y worker».
- **Dueño de**: esas rutas, sin pruebas.
- **Hecho cuando**: B3 completo en verde, con «toda ruta tiene caso».

## B6 · Pruebas del frontend
- **Contexto**: `apps/frontend/pruebas/compras.ts`, `apps/frontend/components/compras/{acciones-fila-compras,historial-compra,editar-datos-sunat}.spec.tsx`, `apps/frontend/lib/compras.spec.ts`
- **Hacer**: diálogo: vista vieja descartada, elección, avisos, por confirmar, 409, sin cambios, solo lectura, teclado y 390 px; en PEN sin TC; historial antes → después; avisos del previo.
- **Dueño de**: pruebas de `apps/frontend`.
- **Hecho cuando**: rojo solo por lo nuevo.

## B7 · Frontend
- **Contexto**: `apps/frontend/components/compras/{acciones-fila-compras,editar-datos-sunat,confirmar-montos,historial-compra,accion-compras}.ts*`, `apps/frontend/lib/{alta-soles,compras,archivos}.ts`
- **Hacer**: «Pantalla». El diálogo se cierra y recarga fila, resumen y pie como `editar-datos-sunat`.
- **Dueño de**: `apps/frontend`, sin pruebas.
- **Hecho cuando**: B6, typecheck y lint en verde.

## B8 · Adversarial (1 ronda, ~15 pruebas)
- **Contexto**: `spec.md` y contratos; en caja blanca, lo de B2, B4 y B5
- **Superficies**: doble conversión (soles editados, por confirmar, sin TC, deshacer y volver a corregir); TC en los bordes, cadenas raras y desborde; notas y filas con todos los tributos; fecha en bordes de periodo y de tasa, 29 de febrero; correcciones y masivas simultáneas; deshacer ajeno; otro estudio, cliente o periodo; asistente en periodo revisado; resumen, pie, previo y archivo iguales; re-descarga y completar datos; marca vacía por SQL.
- **Hecho cuando**: hallazgos registrados. Segunda ronda solo con hallazgos de severidad media o alta.

## B9 · Corregir
- **Contexto**: `*.adv.spec.ts` en rojo y los archivos que nombren
- **Hecho cuando**: en verde sin relajar pruebas. Lo de `apps/frontend` va al rol frontend.

## B10 · E2E, criterios y capturas
- **Contexto**: `tests/e2e/flujos/{grilla-058,montos-usd,archivo,volumen}.e2e.ts`, `tests/e2e/soporte/{siembra-usd,siembra-grilla,selectores/compras}.ts`; `docs/guia/web/img/compras*.png`
- **Hacer**: corregir TC → resumen y pie → previo con aviso → archivo → historial → deshacer; corregir fecha con IGV de 10.50; 1366 y 390 px. Rehacer las capturas de la guía con datos inventados. Suite completa una vez.
- **Dueño de**: `tests/e2e` y `docs/guia/web/img`.
- **Hecho cuando**: cada criterio de la 058b tiene su evidencia.

## B11 · Guía, curso y requerimientos
- **Contexto**: `docs/guia/{08-compras,10-generar-archivo}.md`, `docs/curso/{08-dinero-y-dominio,12-compras}.md`, `docs/02-requerimientos.md` RF-177, `docs/curso/web/LEEME.md`
- **Hacer**: cómo corregir, qué recalcula, la elección, los avisos y deshacer. En la guía, sin términos técnicos.
- **Hecho cuando**: RF-177 dice «hecho en 058b» y ambos `contenido.js` están regenerados.

## B12 · Revisión final
- **Contexto**: `spec.md`, `plan-058b.md`, `resultados.md` y el diff
- **Hecho cuando**: cada criterio de la 058b, verificado o en la lista de faltantes.

## B13 · Cierre
- **Hacer**: PR, `cierre.md` (orden de despliegue, sin vuelta atrás, primer envío real), `ESTADO.md` (058 hecha; la 059b usa la 0115).
- **Hecho cuando**: CI en verde.
