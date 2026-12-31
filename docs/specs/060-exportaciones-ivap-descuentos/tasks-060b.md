# Tareas 060b · Exportaciones e IVAP en la prorrata

Nivel **A** (04 §2.1): un error mueve el crédito fiscal, no se nota a simple vista y hay muchas combinaciones (origen, notas, USD, versiones).

Leyenda: la de `docs/specs/_plantilla/tasks.md`. Todas leen además `spec.md` (060b) y `plan-060b.md`. «Dueño de» = nadie más toca esas rutas mientras tanto. Evidencias en `resultados.md`, las anota el orquestador. Datos inventados; RUC solo de `fixtures/rucs-prueba.json`. Una prueba vieja la cambia solo el tester, con el motivo anotado.

| # | Tarea | Rol | Modelo | Depende de | TDD | ADV | CA | Estado |
|---|---|---|---|---|---|---|---|---|
| U1 | Pedir el art. 6 de la Ley 28211 ∥ todo | usuario | — | — | — | — | — | [ ] |
| B1 | Pruebas de dominio y contratos (rojo) | tester | sonnet | P-9 | ✓ | — | 10, 11 | [ ] |
| B2 | Pruebas de la consulta (rojo) ∥ B1 | tester | sonnet | — | ✓ | — | 10 | [ ] |
| B3 | Dominio y contratos | backend | opus | B1 | ✓ | — | 10, 11 | [ ] |
| B4 | Consulta de la BD ∥ B3 | backend | opus | B2 | ✓ | — | 10 | [ ] |
| B5 | Pruebas de backend, worker y pantalla (rojo) | tester | sonnet | B3, B4 | ✓ | — | 10, 11 | [ ] |
| B6 | Backend | backend | sonnet | B5 | ✓ | — | 10, 11 | [ ] |
| B7 | Pantalla ∥ B6 | frontend | sonnet | B5 | ✓ | — | 11 | [ ] |
| B8 | Ronda adversarial ∥ B7 | adversario | opus | B6 | — | ✓ | 10, 11 | [ ] |
| B9 | Corregir hallazgos | backend | opus | B8 | — | — | — | [ ] |
| B10 | E2E, criterios y captura | tester | sonnet | B7, B9 | — | — | 10, 11 | [ ] |
| B11 | Guía, curso y requerimientos ∥ B10 | devops | sonnet | B7, B9 | — | — | — | [ ] |
| B12 | Revisión final contra la spec | arquitecto | opus | B10, B11 | — | — | 10, 11 | [ ] |
| B13 | Cierre | devops | haiku | B12 | — | — | — | [ ] |

P-10 no bloquea: con (b) se amplían B1 a B7. **Publicar para clientes espera a U1**; fusionar, no. Escalamientos: —

## U1 · Pedir el artículo al contador (usuario)
- **Hacer**: pedir el texto oficial del art. 6 de la Ley 28211 y confirmar que la base del IVAP cuenta como venta no gravada en la prorrata.
- **Hecho cuando**: «sí» anotado en `cierre.md`. Si es «no», vuelve al arquitecto: cambia `desdeSire`, la guía, RF-131 y CA-10.

## B1 · Pruebas de dominio y contratos
- **Contexto**: en `packages/domain`: `src/prorrata/{meses,meses-060,coeficiente,coeficiente.propiedades}.spec.ts`, `src/prorrata/*.adv.spec.ts`, `tests/ayudas/prorrata.ts` y lo de `git grep -lE "resolverMes|sire_sin_exportaciones" -- '*.spec.ts'`; `packages/shared/src/prorrata/vistas-026.spec.ts`
- **Hacer**: CA-10 (2900.00 / 3700.00, 78.38 %); la tabla de casos del plan; notas de exportación e IVAP; el impuesto IVAP fuera; agregada USD con solo exportación; manual con SIRE: cuenta solo lo manual y sale `sire`; mes declarado, igual; SIRE sin caber en NUMERIC(14,2). Oráculo con exportaciones en meses SIRE.
- **Dueño de**: pruebas y ayudas de `packages/{domain,shared}`.
- **Hecho cuando**: rojo solo por lo nuevo; motivos anotados.

## B2 · Pruebas de la consulta
- **Contexto**: `packages/db/src/prorrata/{ventas.spec,soporte-prueba}.ts`, `tests/aislamiento/{venta-exportacion-repos-060,venta-moneda-072-repos,venta-versiones-repos-059b,ventas-indice-059b}.spec.ts`
- **Hacer**: exportación y base IVAP en `pen` y `usd`, vigentes tras corregir, poner en 0.00 y volver; excluida y restaurada; un periodo con todas las ventas excluidas sigue «cargado»; otro estudio, nada. CA-11 (150 ms) sin tocar el umbral.
- **Hecho cuando**: rojo solo por lo nuevo.

## B3 · Dominio y contratos
- **Contexto**: `packages/domain/src/prorrata/{meses,coeficiente,index}.ts`, `packages/domain/src/ventas/moneda-montos.ts`, `packages/shared/src/prorrata/vistas.ts`
- **Hacer**: «Contratos» del plan. `montosVentaPorConfirmar` recibe también exportación y base IVAP. La moneda la decide solo `monedaDeMontosVenta`. Junto a la suma del IVAP, un comentario con D-12 y U1.
- **Dueño de**: esas rutas.
- **Hecho cuando**: B1, typecheck y lint en verde en los dos paquetes; cobertura ≥ 90 %.

## B4 · Consulta de la BD
- **Contexto**: `packages/db/src/prorrata/ventas.ts`, `packages/db/src/ventas/{lectura,montos}.ts`, `packages/db/src/compras/por-indice.ts`
- **Hacer**: «Consulta» del plan. Medir antes y después en la misma máquina: 30 lecturas por versión, alternadas.
- **Hecho cuando**: B2 en verde; el mejor tiempo no pasa de 1.05 × el de antes. Si no, parar y volver al arquitecto.

## B5 · Pruebas de backend, worker y pantalla
- **Contexto**: `apps/backend/src/modules/prorrata/*.spec.ts`, `apps/backend/src/modules/ventas/ventas-usd-072.int.spec.ts`, `apps/backend/test/soporte-{060,prorrata}.ts`, `apps/worker/src/trabajos/procesadores/{corregir-ventas-059b,generar-archivo-059}.adv.int.spec.ts`, `apps/frontend/components/prorrata/*.spec.tsx`, `apps/frontend/pruebas/prorrata.ts`
- **Hacer**: por HTTP, CA-10 con `filasCA1()` e IGV de ventas igual (162.00); CA-11 completo: a mano → aviso → eliminar → SIRE, con el historial intacto; crédito DGNG con el coeficiente nuevo; boleta 291 agregada a mano, que suma en su mes. En pantalla: avisos, cifras del SIRE, solo lectura y archivado.
- **Hecho cuando**: rojo solo por lo nuevo.

## B6 · Backend
- **Contexto**: `apps/backend/src/modules/prorrata/{vistas,lectura.service}.ts`
- **Hacer**: pasar las dos columnas y `sire` a la vista. El IGV estimado no cambia.
- **Hecho cuando**: B5 (backend y worker) en verde y `prorrata.rendimiento` < 300 ms.

## B7 · Pantalla
- **Contexto**: `apps/frontend/lib/prorrata.ts`, `apps/frontend/components/prorrata/{tabla-meses,mes-manual,coeficiente}.tsx`
- **Hacer**: «Pantalla» del plan, con el texto exacto de R-11. Aviso del IVAP: «El SIRE trae ventas con IVAP en este mes. Comprueba que su base esté en “Ventas no gravadas”.»
- **Hecho cuando**: B5 (pantalla) en verde; revisado a 1366 y 390 px.

## B8 · Adversarial (1 ronda, ~15 pruebas)
- **Contexto**: spec y contratos; en caja blanca, lo de B3, B4 y B6
- **Hacer**: exportación contada dos veces por cualquier ruta (a mano, agregada, SIRE, USD); IVAP más su impuesto; notas mayores que las ventas del mes o de la ventana; agregada USD por confirmar, sin tipo de cambio o ya convertida; corregida, en 0.00 y excluida a la vez; PDT que llega sobre un mes manual con aviso; mes manual cuyo SIRE no cabe; otro estudio.
- **Hecho cuando**: hallazgos registrados. 2.ª ronda solo con hallazgos de severidad media o alta.

## B9 · Corregir hallazgos
- **Contexto**: los `*.adv.spec.ts` en rojo y los archivos que nombren
- **Hecho cuando**: en verde sin relajar pruebas.

## B10 · E2E, criterios y captura
- **Contexto**: `tests/e2e/flujos/{prorrata,exportacion-060,ventas-usd}.e2e.ts`, `tests/e2e/soporte/selectores/prorrata.ts`, `docs/guia/web/img/prorrata.png`
- **Hacer**: importar 202610 → 78.38 %; ingresarlo a mano → aviso y cifras → eliminar → 78.38 %. `pnpm cobertura:prorrata` y la suite completa, una vez. Captura nueva sin el aviso retirado.
- **Hecho cuando**: CA-10, CA-11 y boleta 291, cada uno con su prueba en `resultados.md`.

## B11 · Guía, curso y requerimientos
- **Contexto**: `docs/guia/{15-prorrata-igv,21-desplegar-en-vps}.md`, `docs/guia/07-ventas.md` (líneas 164 y 386), `docs/curso/21-prorrata-y-gastos-no-deducibles.md`, `docs/02-requerimientos.md` (RF-131)
- **Hacer**: qué cuenta y qué no; cambiar un mes manual por el del SIRE; límites del plan (gratuitas y mes declarado con IVAP). En la 15, la base legal del IVAP; en la 21, antes de publicar: U1 y anotar los coeficientes; después: recargar pestañas y compararlos. No tocar specs cerradas.
- **Hecho cuando**: `pnpm guia:web` y `pnpm curso:web` regenerados; nadie dice ya «ingrésalo a mano» por exportaciones.

## B12 · Revisión final
- **Contexto**: `spec.md`, `plan-060b.md`, `resultados.md` y el diff
- **Hecho cuando**: cada criterio verificado o en la lista de faltantes; el IVAP se decide en un solo sitio; la consulta, dentro de su límite.

## B13 · Cierre
- **Hacer**: PR, `cierre.md` (sección 060b, con U1 pendiente o resuelta) y `ESTADO.md`; CA-10 y CA-11 marcados en `spec.md`.
- **Hecho cuando**: CI en verde, con CA-11 de prorrata (150 ms) en PostgreSQL 17.
