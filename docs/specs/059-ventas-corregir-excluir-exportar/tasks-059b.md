# Tareas 059b · Corregir ventas y «Poner en 0.00»

Leyenda: la de `docs/specs/_plantilla/tasks.md`. Todas leen además `spec.md` (R-7 a R-12, CA-6 a CA-13) y `plan-059b.md`. «Dueño de» = nadie más toca esas rutas mientras tanto. Evidencias en `resultados.md`, las anota el orquestador. Datos inventados; RUC solo de `fixtures/rucs-prueba.json`. Una prueba vieja la cambia solo el tester, con el motivo anotado.

| # | Tarea | Rol | Modelo | Depende de | TDD | ADV | Estado |
|---|---|---|---|---|---|---|---|
| C1 | Pruebas de dominio y contratos (rojo) | tester | sonnet | — | ✓ | — | [x] |
| C2 | Dominio y `shared` ∥ C3 | backend | opus | C1 | ✓ | — | [x] |
| C3 | Pruebas de BD (rojo) ∥ C2 | tester | sonnet | C1 | ✓ | — | [x] |
| C4 | Migración 0115 y `packages/db` ∥ C5, C7 | backend | opus | C2, C3 | ✓ | — | [x] |
| C5 | Pruebas de backend y worker (rojo) ∥ C4, C7 | tester | sonnet | C2, C3 | ✓ | — | [x] |
| C6 | Backend ∥ C7, C8 | backend | sonnet | C4, C5 | ✓ | — | [x] |
| C7 | Pruebas del frontend (rojo) ∥ C4 a C6 | tester | sonnet | C2 | ✓ | — | [x] |
| C8 | Frontend ∥ C6, C9 | frontend | sonnet | C7 | ✓ | — | [x] |
| C9 | Ronda adversarial ∥ C8 | adversario | opus | C6 | — | ✓ | [x] |
| C10 | Corregir hallazgos | backend | opus | C8, C9 | — | — | [ ] |
| C10b | Aviso de venta en negativo (P-10): pruebas y después código | tester, frontend | sonnet | C10 | ✓ | — | [ ] |
| C11 | E2E, criterios y capturas | tester | sonnet | C10 | — | — | [ ] |
| C12 | Guía, curso y requerimientos ∥ C11 | devops | sonnet | C10 | — | — | [ ] |
| C13 | Revisión final contra la spec | arquitecto | opus | C11, C12 | — | — | [ ] |
| C14 | Cierre | devops | haiku | C13 | — | — | [ ] |

El CI se mira con C6 y C8 hechas: antes no compila todo. C5 y C7 van seguidas si solo hay un tester. C12 va con sonnet: en la 059a, la guía dejó un hallazgo medio. P-8 cerrada: el diálogo de 0.00 avisa de las notas vigentes (C5 a C8). Escalamientos: —

## C1 · Pruebas de dominio y contratos
- **Contexto**: `packages/domain/src/ventas/{resumen,layout}.spec.ts`, `packages/domain/src/prevalidacion/{ventas,ventas-resumen,tasas-053}.spec.ts`, `packages/domain/src/archivos/preparar.spec.ts`, `packages/domain/src/ronda2b.adv.spec.ts` (exports), `packages/shared/src/ventas/exclusion.spec.ts`, `packages/shared/src/auditoria/acciones.spec.ts`
- **Hacer**: `corregirVenta` con las cifras de CA-6, CA-7 (99.01, 99.02; 57.75 en las dos fechas) y CA-12; notas en negativo y en positivo; mismos 7 montos con total que no cuadraba; USD, desborde, sin cambios. `modificadas`: corregida, devuelta al original, manual, excluida. Huella: igual sin correcciones, distinta con ellas. Esquemas estrictos y `venta.corregida`.
- **Dueño de**: pruebas de `packages/{domain,shared}`.
- **Hecho cuando**: rojo solo por lo nuevo.

## C2 · Dominio y `shared`
- **Contexto**: `packages/domain/src/ventas/{index,columnas,layout}.ts`, `packages/domain/src/prevalidacion/{index,ventas,resumen}.ts`, `packages/domain/src/dinero/tasas-igv.ts`, `packages/shared/src/ventas/{index,esquemas,exclusion}.ts`, `packages/shared/src/auditoria/acciones.ts`, `packages/shared/src/xml/detalle-venta.ts`
- **Hacer**: «Dominio» y los esquemas de «HTTP» en `packages/shared/src/ventas/correccion.ts`; `cabecera.corregida` en la lupa.
- **Dueño de**: `packages/{domain,shared}/src`, sin pruebas.
- **Hecho cuando**: C1, typecheck y lint de los dos paquetes en verde.

## C3 · Pruebas de BD
- **Contexto**: `tests/aislamiento/{ventas-soporte,ventas-exclusion.spec,venta-repos.spec,cliente-purga-soporte,cliente-purga-inventario.spec,auditoria-capturas.spec,compras-indice-058r.spec,catalogo.spec}.ts`, `packages/db/src/prorrata/{ventas.spec,soporte-prueba}.ts`, `packages/db/src/archivos/migraciones.spec.ts`
- **Hacer**: cada CHECK y trigger, por rol y con superusuario; RLS, otro estudio, cliente o periodo; volver al original exacto, también con total que no cuadra; `n` repetida; quitar una manual con versiones y no una del SIRE; purga; auditoría sin montos. Vigentes en listar, contar, filtrar, por id, reemplazo y prorrata; `leerExistentes`, el original. Plan sin Seq Scan de `venta_version`, en `ventas-indice-059b.spec.ts`.
- **Dueño de**: `tests/aislamiento` y pruebas de `packages/db`.
- **Hecho cuando**: rojo solo por lo nuevo.

## C4 · Migración y `packages/db`
- **Contexto**: `packages/db/src/ventas/{lectura,filas-reemplazo,escritura,exclusion,tipos,errores}.ts`, `packages/db/src/{index,datos-sunat}.ts`, `packages/db/src/prorrata/ventas.ts`, `packages/db/src/compras/por-indice.ts`, `packages/db/src/schema/{ventas,auditoria}.ts`, `packages/db/migrations/{0039,0042,0101,0114}*.sql`, la purga de la 0095 y la 0106, y `meta/_journal.json`
- **Hacer**: «BD» y «`packages/db/src`». Cabecera de la migración con el costo y el porqué de `NOT VALID`.
- **Dueño de**: `packages/db`, sin pruebas.
- **Hecho cuando**: C3 en verde; migrar con datos no cambia ninguna `venta`; tiempos del plan («Lentitud») medidos y anotados.

## C5 · Pruebas de backend y worker
- **Contexto**: `apps/backend/test/{soporte-ventas,soporte-archivos}.ts`; en `apps/backend/src/modules`: `ventas/{excluir-ca1,exclusion,exportar,lupa-lectura,datos-sunat,cruce-sol}.int.spec.ts`, `archivos/previo.int.spec.ts`, `prorrata/prorrata.rendimiento.int.spec.ts`; `apps/backend/src/aislamiento/hu40-api.int.spec.ts`; en `apps/worker/src/trabajos/procesadores`: `{generar-archivo,aceptar-propuesta,descargar-propuesta}.int.spec.ts`
- **Hacer**: CA-6 a CA-13 con sus cifras; las 5 rutas en `hu40`; orden de rechazos; la vista no escribe; `cero` y `original` en USD; Excel con «Versión». Worker: línea en 0.00, `resumen_cambiado`, archivo 2 con el SHA-256 del 1 intacto, 0 nuevas y 0 distintas, y «Aceptar propuesta» → `hay_cambios` con una sola corrección.
- **Dueño de**: pruebas y `test/` de `apps/{backend,worker}`.
- **Hecho cuando**: rojo solo por lo nuevo.

## C6 · Backend
- **Contexto**: `apps/backend/src/modules/ventas/{exclusion.service,ventas.controller,ventas.module,apoyo,errores,exportar.service,detalle-venta}.ts`, `apps/backend/src/modules/compras/autor.ts`, `apps/backend/src/modules/archivos/previo.ts` (cabecera)
- **Hacer**: «HTTP», «Bloqueo y lectura» y el Excel, en `ventas/correccion.{controller,service}.ts`. Sin aritmética ni SQL propio.
- **Dueño de**: `apps/backend/src/modules/ventas`, sin pruebas.
- **Hecho cuando**: C5 completo en verde, con «toda ruta tiene caso», typecheck y lint; `apps/worker` sin cambios de código.

## C7 · Pruebas del frontend
- **Contexto**: `apps/frontend/pruebas/{ventas,archivos,lupa-ventas}.ts`; `apps/frontend/components/ventas/{excluir-venta,grilla-ventas.tactil,lupa-venta}.spec.tsx`, `apps/frontend/components/compras/corregir-compra.spec.tsx`; en `ventas/`: `page.excluir-exportar-059.spec.tsx`, `page.archivo-t15.spec.tsx`
- **Hacer**: menú según moneda, estado, permiso y exclusión; vista vieja descartada; guardar con bloqueo; 0.00 desde la grilla, desde el diálogo de excluir y desde el previo sin la fila en la página; historial; insignias; cada texto; recarga tras 200, 403, 404 y 409; teclado y 390 px.
- **Dueño de**: pruebas de `apps/frontend` y `apps/frontend/pruebas`.
- **Hecho cuando**: rojo solo por lo nuevo.

## C8 · Frontend
- **Contexto**: `ventas/page.tsx`, `apps/frontend/components/ventas/{grilla-ventas,excluir-venta,lupa-venta}.tsx`, `apps/frontend/components/lupa/comparacion-xml.tsx`, `apps/frontend/components/compras/{corregir-compra,historial-compra}.tsx`, `apps/frontend/components/ui/dropdown-menu.tsx`, `apps/frontend/lib/{ventas,archivos,auditoria,corregir-compra,lupa-ventas}.ts`
- **Hacer**: «Pantalla». Nuevos: `components/ventas/{corregir-venta,version-venta,historial-venta}.tsx` y `lib/corregir-venta.ts`. La lupa de compras no cambia.
- **Dueño de**: `apps/frontend`, sin pruebas.
- **Hecho cuando**: C7, typecheck y lint en verde; fila de 36 px y sin desplazamiento horizontal de la página a 390 px.

## C9 · Adversarial (1 ronda, ~15 pruebas)
- **Contexto**: `spec.md` y contratos; en caja blanca, lo de C2, C4 y C6
- **Superficies**: corregir a la vez que corregir, excluir, quitar, generar, revisar y descargar; mismo conjunto y mismas sumas en resumen, previo, archivo, Excel y prorrata; cadenas largas de corregir, 0.00 y volver; −0.00, desborde y montos raros; notas; aceptar la propuesta con correcciones; ids de otro estudio, cliente, periodo o venta; SQL directo con cada rol; auditoría, errores y logs sin montos; estadísticas viejas.
- **Dueño de**: `*.adv.spec.ts` y `*.adv.int.spec.ts` nuevos.
- **Hecho cuando**: hallazgos entregados, con severidad. Segunda ronda solo con hallazgos de severidad media o alta.

## C10 · Corregir hallazgos
- **Contexto**: las pruebas de C9 en rojo y los archivos que nombren
- **Dueño de**: lo de C2, C4 y C6. Lo de `apps/frontend` va al rol frontend.
- **Hecho cuando**: en verde sin relajar pruebas.

## C11 · E2E, criterios y capturas
- **Contexto**: `tests/e2e/flujos/{ventas-excluir,corregir-058b,envio-sire,volumen}.e2e.ts`, `tests/e2e/soporte/{siembra-ventas,selectores/ventas}.ts`, `docs/guia/web/img/ventas*.png`
- **Hacer**: corregir F001-12 → resumen, previo, prorrata y archivo; F001-10 en 0.00 desde el diálogo de excluir → volver → historial; enviado → reabrir → archivo 2; boleta de 708.00 → pide cliente; dos personas; 390 y 1366 px. Capturas con datos inventados. Suite completa una vez.
- **Dueño de**: `tests/e2e` y `docs/guia/web/img`.
- **Hecho cuando**: CA-6 a CA-13, la boleta 291 y el redondeo USD, uno por uno, con prueba o comando.

## C12 · Guía, curso y requerimientos
- **Contexto**: `docs/guia/{07-ventas,10-generar-archivo,12-un-mes-de-punta-a-punta}.md`, `docs/curso/{02-postgresql,10-prevalidacion-y-archivo-sire,11-ventas-y-correlatividad}.md`, `docs/02-requerimientos.md` RF-178, `docs/curso/web/LEEME.md`; textos, de `apps/frontend/lib/{ventas,corregir-venta,archivos}.ts`
- **Hacer**: corregir, 0.00 frente a excluir, volver, historial, límites (USD, excluida, periodo cerrado). Quitar todo «las ventas no se editan». No tocar specs cerradas.
- **Dueño de**: `docs/{guia,curso}` (sin `img`) y `docs/02-requerimientos.md`.
- **Hecho cuando**: `git grep -n "059b" docs/guia docs/curso` sale vacío; RF-178, «hecho en 059b»; ambos `contenido.js`, regenerados.

## C13 · Revisión final
- **Contexto**: `spec.md`, `plan-059b.md`, `resultados.md` y el diff
- **Hecho cuando**: CA-6 a CA-13, verificados o en la lista de faltantes; ninguna lectura de montos de `venta` fuera de la tabla del plan; textos de la guía iguales a los del código.

## C14 · Cierre
- **Hacer**: PR, `cierre.md` (orden de despliegue, límite de la vuelta atrás, primer envío real), `HALLAZGOS.md`, `ESTADO.md` (059 hecha; siguiente migración libre: 0116).
- **Hecho cuando**: CI en verde.
