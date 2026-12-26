# Tareas 058a · Ver y excluir

Leyenda: la de `docs/specs/_plantilla/tasks.md`. Todas leen además `spec.md` y `plan.md`. «Dueño de» = nadie más toca esas rutas mientras tanto. Las evidencias van a `resultados.md`.

| # | Tarea | Rol | Modelo | Depende de | TDD | ADV | Estado |
|---|---|---|---|---|---|---|---|
| T1 | Pruebas de contratos y BD (rojo) | tester | sonnet | — | ✓ | — | [x] |
| T2 | Contratos en `shared` | backend | sonnet | T1 | ✓ | — | [x] |
| T3 | Lecturas en `packages/db` ∥ T2, T4, T6 | backend | opus | T1 | ✓ | — | [x] |
| T4 | Pruebas del backend y aislamiento (rojo) | tester | sonnet | T2 | ✓ | — | [x] |
| T5 | Backend: totales, orden y motivo | backend | opus | T3, T4 | ✓ | — | [x] |
| T6 | Pruebas del frontend (rojo) ∥ T4 | tester | sonnet | T2 | ✓ | — | [x] |
| T7 | Cliente HTTP, motivo e historial ∥ T5, T8 | frontend | sonnet | T6 | ✓ | — | [x] |
| T8 | Piezas de la grilla ∥ T5, T7 | frontend | sonnet | T6 | — | — | [x] |
| T9 | Integrar la grilla y la página ∥ T5, T10 | frontend | sonnet | T7, T8 | ✓ | — | [x] |
| T10 | Ronda adversarial ∥ T9 | adversario | opus | T5 | — | ✓ | [x] |
| T11 | Corregir hallazgos | backend | opus | T10 | — | — | [x] |
| T12 | E2E, volumen y criterios | tester | sonnet | T9, T11 | — | — | [x] |
| T13 | Guía, curso y requerimientos ∥ T12 | devops | haiku | T9, T11 | — | — | [x] |
| T14 | Revisión final contra la spec | arquitecto | opus | T12, T13 | — | — | [x] |
| T14b | Pie al día tras recargar una fila (D-1) | frontend | sonnet | T14 | ✓ | — | [x] |
| T15 | Cierre de la 058a | devops | haiku | T14b | — | — | [ ] |

Escalamientos: —

## T1 · Pruebas de contratos y BD
- **Contexto**: `packages/shared/src/compras/{esquemas,masivas,filtros,respuestas}.ts` y sus `*.spec.ts`; `packages/db/src/compras/lectura.ts`; `tests/aislamiento/{compras-soporte,compras-xml-soporte,compras-lectura.spec}.ts`
- **Hacer**: motivo en ambos esquemas (viejas: `esquemas`, `masivas` y `correcciones-t18`); estado, origen y valores por defecto. BD en `compras-grilla-058.spec.ts`: cada orden en ambos sentidos, con vacíos, empates y páginas de 2; `idsDelFiltro` igual al listado con cada filtro; `corregida` tras editar y deshacer; glosa sin XML, simulado y con varios ítems; RLS.
- **Dueño de**: pruebas de `packages/shared` y `tests/aislamiento`.
- **Hecho cuando**: rojo solo por lo nuevo.

## T2 · Contratos en `shared`
- **Contexto**: `packages/shared/src/compras/{esquemas,masivas,filtros,respuestas,index}.ts`
- **Hacer**: «Contratos · shared». El motivo, en un solo esquema para fila y lote.
- **Dueño de**: `packages/shared/src`, sin pruebas.
- **Hecho cuando**: T1 (`shared`), typecheck y lint en verde.

## T3 · Lecturas en `packages/db`
- **Contexto**: `packages/db/src/compras/{lectura,repositorio,tipos}.ts`, `packages/db/src/xml/documentos.ts` (identidad normalizada y XML vigente), `packages/db/src/index.ts`, `apps/frontend/lib/montos-compras.ts` (`destinoDe`)
- **Hacer**: «Contratos · db». No cambiar la sentencia del orden por defecto, `leerDetalleCompra` (la usa el worker) ni el resumen sin `ids`.
- **Dueño de**: `packages/db`.
- **Hecho cuando**: T1 (BD) en verde; con 5.000 filas, el listado por defecto no tarda más de 1,2 × lo de antes.

## T4 · Pruebas del backend y aislamiento
- **Contexto**: `apps/backend/src/modules/compras/{resumen,lectura,exportar,aceptar-gp,acciones,masivas}.int.spec.ts`, `cursor.spec.ts`, `apps/backend/src/aislamiento/hu40-api.int.spec.ts` (casos de compras), `apps/backend/test/soporte-compras.ts` y la lista del plan en `apps/backend`
- **Hacer**: `totales.int.spec.ts` con CA-1, CA-2 (con «Ya están en soles» y sin TC), cada filtro, CA-12 y tiempo. Orden y cursor ajeno; CA-4 en los tres caminos; CA-5, también en Excel; extras tras cada acción. En `hu40`: caso `GET /totales` y motivo en los dos `excluir`. Poner motivo donde falta en `compras` y `gastos`.
- **Dueño de**: pruebas de `apps/backend`.
- **Hecho cuando**: rojo solo por lo nuevo.

## T5 · Backend
- **Contexto**: `apps/backend/src/modules/compras/{compras.controller,compras.service,compras.module,cursor,vistas,resumen.service,transformar,acciones.service,masivas.service,desde-xml.service,exportar.service}.ts`
- **Hacer**: «Backend» y la ruta `totales`. Compartir `aCompraResumen` y los acumuladores con el resumen, sin copiar la suma.
- **Dueño de**: `modules/compras`, sin pruebas.
- **Hecho cuando**: T4 en verde, con «toda ruta tiene caso»; listado < 2 s y totales < 1 s con 5.000 filas.

## T6 · Pruebas del frontend
- **Contexto**: `apps/frontend/pruebas/compras.ts`, `apps/frontend/lib/{compras.spec.ts,filas-compras.spec.tsx}`, `apps/frontend/components/compras/{excluir-compra,barra-masiva,historial-compra}.spec.tsx`, los `grilla-compras*.spec.tsx`, los `page*.spec.tsx` de compras y la lista del plan en `apps/frontend`
- **Hacer**: respuesta de `/totales` en los simuladores; motivo obligatorio (vacío, espacios, 201) en fila y lote; CA-3 y CA-5 en pantalla; columnas ocultas al inicio; orden; pie con avisos y con error.
- **Dueño de**: las pruebas existentes de `apps/frontend` y `apps/frontend/pruebas`.
- **Hecho cuando**: rojo solo por lo nuevo.

## T7 · Cliente HTTP, motivo e historial
- **Contexto**: `apps/frontend/lib/{compras,filas-compras}.ts`, `apps/frontend/components/compras/{excluir-compra,barra-masiva,historial-compra}.tsx`
- **Hacer**: orden en listado y recarga, sin vaciar filas ni selección; `lib/totales-compras.ts` (hook con respuestas viejas descartadas); textos; «Motivo» obligatorio con su error; «Sin motivo registrado» en cada versión excluida sin motivo.
- **Dueño de**: esas rutas.
- **Hecho cuando**: T6 (cliente, motivo e historial) en verde.

## T8 · Piezas de la grilla
- **Contexto**: `apps/frontend/components/compras/columnas-compras.ts`, `apps/frontend/components/ui` (los que use), «Frontend» del plan
- **Hacer**: `lib/columnas-compras.ts` (preferencia, pura) y `components/compras/{selector-columnas,orden-compras,pie-compras}.tsx`, solo con propiedades y sus textos; no tocar `lib/compras.ts`.
- **Dueño de**: esos archivos nuevos y sus pruebas.
- **Hecho cuando**: pruebas de preferencia rota, versión 2, id desconocido, fijo y sin almacenamiento; de cada pieza, teclado y 44 px táctiles.

## T9 · Integrar la grilla y la página
- **Contexto**: `apps/frontend/components/compras/{grilla-compras.tsx,columnas-compras.ts}`, `apps/frontend/app/(app)/clientes/[clienteId]/compras/page.tsx` y lo de T7 y T8
- **Hacer**: columnas nuevas, encabezados que ordenan y pie dentro del desplazamiento, sin romper edición, teclado, lupa ni virtualización. «Editar» desde la lupa con todos los montos ocultos: aviso «Muestra una columna de montos para editar».
- **Dueño de**: esas rutas.
- **Hecho cuando**: T6 completo en verde; a 390 px, la página no se desplaza en horizontal.

## T10 · Adversarial (1 ronda, ~15 pruebas)
- **Contexto**: `spec.md` y contratos; en caja blanca, lo de T3 y T5
- **Hacer**: totales frente al resumen con notas, excluidas, por confirmar, sin TC, «Ya están en soles» y desborde; XML y totales de otro estudio o cliente; cursor alterado, de otro orden o con vacíos; empates; motivo invisible, con controles o de 201; lote con agregadas; R-GP antigua; glosa con HTML o fórmula.
- **Hecho cuando**: hallazgos registrados.

## T11 · Corregir
- **Contexto**: `*.adv.spec.ts` en rojo y los archivos que nombren
- **Hecho cuando**: en verde sin relajar pruebas. Lo que toque `apps/frontend` va al rol frontend.

## T12 · E2E, volumen y criterios
- **Contexto**: `tests/e2e/flujos/{grilla-compras,gastos,montos-usd,volumen,aislamiento}.e2e.ts`, `tests/e2e/soporte/{selectores/compras,siembra,siembra-usd}.ts`
- **Hacer**: adaptar motivo y `ORDEN_COLUMNAS`; flujo ordenar → excluir en lote → pie → «Excluidas»; ocultar una columna y recargar; capturas a 1366 y 390 px; tiempos de CA-13. Suite completa una vez.
- **Hecho cuando**: cada criterio de la 058a tiene su evidencia.

## T13 · Guía, curso y requerimientos
- **Contexto**: `docs/guia/{08-compras,16-gastos-no-deducibles}.md` («Motivo (opcional)», columnas, vistas, Excel), `docs/curso/{12-compras,17-rendimiento}.md`, `docs/02-requerimientos.md` RF-066, `docs/01-definiciones-base.md` (línea «No deducible / excluir»), `docs/curso/web/LEEME.md`
- **Hacer**: columnas, «Ordenar por», totales al pie, motivo obligatorio, ruta `totales` y cursor por orden. No tocar specs cerradas.
- **Hecho cuando**: `git grep -iE "motivo \(?opcional" docs/guia docs/curso docs/0*` sin compras y ambos `contenido.js` regenerados.

## T14 · Revisión final
- **Contexto**: `spec.md`, `plan.md`, `resultados.md` y el diff
- **Hecho cuando**: cada criterio de la 058a, verificado o en la lista de faltantes.

## T14b · Pie al día tras recargar una fila (D-1; antes de fusionar)
- **Contexto**: «T14» de `resultados.md`; `apps/frontend/app/(app)/clientes/[clienteId]/compras/page.tsx` (`guardarFila`, `ubicar`), `apps/frontend/components/compras/{accion-compras.ts,lupa-compra.tsx}`, `page.grilla-058-t9.spec.tsx`
- **Hacer**: donde hoy solo se llama a `recargarFila` por una fila vieja (409 o 404), llamar también a `recargarResumen`. Si se cambia la lupa, sin peticiones de más al cerrarla sin cambios.
- **Hecho cuando**: prueba en rojo y luego en verde: tras un 409 `version_obsoleta`, al editar en la grilla y desde una acción de la fila, el pie vuelve a pedirse y coincide con la fila recargada.

## T15 · Cierre de la 058a
- **Hacer**: PR, `ESTADO.md`, `cierre.md`. La spec sigue `en curso` por la 058b.
- **Hecho cuando**: CI en verde.

## 058b · pendiente de P-2, P-8 y P-9 (sin detallar)
- [ ] Migración: fecha y TC en `compra_version`.
- [ ] Dominio y API: validar, recalcular por componente y vista previa (R-5 a R-9).
- [ ] Resumen, Excel, archivo y re-descarga con lo vigente (R-10 y R-11). Ojo: con una fila del SIRE sin TC y marca `PEN` (hoy imposible), el pie la suma y `resumirCompras` no, porque descarta la fila si la versión 1 no convierte.
- [ ] Pantalla, origen «corregida» por fecha o TC, adversarial, E2E y documentos.
