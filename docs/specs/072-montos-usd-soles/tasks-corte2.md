# Tareas 072 · Corte 2: ventas en dólares y XML convertido

Leyenda: la de `docs/specs/_plantilla/tasks.md`. Todas leen además `spec.md` (corte 2) y `plan-corte2.md`. «Dueño de» = nadie más toca esas rutas mientras tanto. Evidencias en `resultados.md`, las anota el orquestador. Datos inventados; RUC solo de los catálogos de `fixtures/`. Una prueba vieja la cambia solo el tester, con el motivo anotado.

**Entrega A** (compras, sin migración) y **entrega B** (ventas) van en ramas y PR distintos si se aprueba P-7 (a).

| # | Tarea | Rol | Modelo | Depende de | TDD | ADV | CA | Estado |
|---|---|---|---|---|---|---|---|---|
| V0 | Comparar una venta USD real con su PDF ∥ todo | usuario | — | — | — | — | 18 | [ ] |
| A1 | Pruebas del XML convertido (rojo) | tester | sonnet | P-7 | ✓ | — | 15, 16 | [x] |
| A2 | Reglas y lupa de compras | backend | opus | A1 | ✓ | — | 15, 16 | [x] |
| A3 | Pantalla de la lupa de compras ∥ A4 | frontend | sonnet | A2 | — | — | 15 | [x] |
| A4 | Ronda adversarial de A | adversario | opus | A2 | — | ✓ | 15, 16 | [x] |
| A5 | Corregir hallazgos de A4 | backend | opus | A4 | — | — | — | [x] |
| A6 | E2E y criterios de A | tester | sonnet | A3, A5 | — | — | 15, 16 | [x] |
| A7 | Guía, curso y PR de A | devops | haiku | A6 | — | — | — | [x] |
| B1 | Pruebas de dominio (rojo) | tester | sonnet | A2 | ✓ | — | 10 a 14 | [x] |
| B2 | Pruebas de BD y contratos (rojo) ∥ B3 | tester | sonnet | B1 | ✓ | — | 11 a 13, 17 | [x] |
| B3 | Dominio ∥ B2 | backend | opus | B1 | ✓ | — | 10 a 14 | [x] |
| B4 | Migración 0117 y `packages/db` ∥ B3, B5 | backend | opus | B2 | ✓ | — | 12, 13, 17 | [x] |
| B5 | Contratos en `shared` ∥ B3, B4 | backend | sonnet | B2 | ✓ | — | 11 a 13 | [x] |
| B6 | Fixtures y pruebas de backend y worker (rojo) | tester | sonnet | B3, B4, B5 | ✓ | — | 10 a 15, 17 | [x] |
| B7 | Backend, worker y mock | backend | opus | B6 | ✓ | — | 10 a 15, 17 | [x] |
| B8 | Pantallas de ventas y prorrata ∥ B6, B7 | frontend | sonnet | B5 | — | — | 10 a 15 | [x] |
| B9 | Ronda adversarial de B | adversario | opus | B7 | — | ✓ | 10 a 17 | [x] |
| B10 | Corregir hallazgos de B9 | backend | opus | B9 | — | — | — | [~] |
| B11 | E2E, datos antiguos y criterios | tester | sonnet | B8, B10 | — | — | 10 a 17 | [ ] |
| B12 | Guía y curso ∥ B11 | devops | haiku | B8, B10 | — | — | — | [ ] |
| B13 | Revisión final contra la spec | arquitecto | opus | A7, B11, B12 | — | — | 10 a 18 | [ ] |
| B14 | Cierre y publicación | devops | haiku | **V0**, P-8, B13 | — | — | 18 | [ ] |

La 060b espera a B14. Escalamientos: —

## V0 · Comparar una venta real (usuario, 5 minutos; se puede hacer hoy, con la versión actual)
- **Elegir**: en «Ventas», una factura con «Moneda» USD, «T. cambio» escrito, bajada del SIRE (no agregada a mano) y sin corregir. Abrir su PDF.
- **Mirar**: (1) la base del PDF, en dólares; (2) la base de ContApp; (3) base del PDF × «T. cambio». Repetir con el IGV y, si se puede, con una nota de crédito.
- **Contestar solo**: «En soles» si (2) es igual a (3), salvo un céntimo; «En dólares» si (2) es igual a (1); «Ninguna de las dos» si no coincide con ninguna. Y sí o no: ¿base más IGV y lo demás suman exactamente el total de ContApp?
- **No enviar**: PDF, capturas, RUC, nombre, serie, número ni montos.
- **Hecho cuando**: hay respuesta. «En dólares» o «ninguna»: B14 se detiene y vuelve al arquitecto.

## A1 · Pruebas del XML convertido
- **Contexto**: `packages/domain/src/reglas/{r-isc,r-icb,r-mix,r-red}.spec.ts`, `packages/domain/src/montos-usd-072.spec.ts`, `packages/domain/tests/ayudas/{filas,ubl}.ts`, `apps/backend/src/modules/compras/*detalle*.spec.ts`, `packages/shared/src/xml/*.spec.ts`
- **Hacer**: CA-15 y CA-16; ICBPER y mixta en USD; diferencia de 0.01 que no se mueve; R-RED igual que hoy; TC corregido (058b); por confirmar, XML ajeno, monedas mezcladas y desborde; aceptar exige confirmar y no entra en lote; F001-4062 no difiere.
- **Hecho cuando**: rojo solo por lo nuevo.

## A2 · Reglas y lupa de compras
- **Contexto**: `packages/domain/src/reglas/{entrada,r-isc,r-icb,r-mix,r-red,explicaciones}.ts`, `packages/domain/src/ubl/{index,tipos,resumen}.ts`, `packages/domain/src/compras/{evaluar,aceptar}.ts`, `apps/backend/src/modules/compras/detalle.ts`, `packages/shared/src/xml/detalle.ts`
- **Hacer**: «Entrega A · Contratos». La explicación dice los dólares, el TC y los soles. Un XML en PEN no se convierte (`null`). En R-MIX, una diferencia de hasta 0.01 tampoco se mueve.
- **Dueño de**: esas rutas, `compras/hallazgo-vista.ts` y `reglas/aplicar.ts`.
- **Hecho cuando**: A1, typecheck, lint y `pnpm cobertura:dominio` en verde.

## A3 · Pantalla de la lupa de compras
- **Contexto**: `apps/frontend/components/compras/{lupa-compra,cabecera-lupa,estado-xml}.tsx`, `apps/frontend/lib/lupa-compras.ts`
- **Hacer**: columna del XML en soles con sus dólares debajo; «Convertido con el tipo de cambio 3.750»; sin TC, el aviso de hoy.
- **Hecho cuando**: pruebas de cada estado a 1366 y 390 px.

## A4 · Adversarial de A (1 ronda, ~10 pruebas)
- **Contexto**: spec y contratos; en caja blanca, lo de A2
- **Hacer**: TC 0.001 y 9999.999; notas; varios destinos; medio céntimo; fila por revisar; sugerencia guardada antes del despliegue; XML simulado; total del XML que no cuadra; San Juan, zapatilla y mixta 21.48/1.61 en USD.
- **Hecho cuando**: hallazgos registrados.

## A5 · Corregir hallazgos de A4
- **Contexto**: `*.adv.spec.ts` en rojo y los archivos que nombren
- **Hecho cuando**: en verde sin relajar pruebas.

## A6 · E2E y criterios de A
- **Contexto**: `tests/e2e/flujos/{lupa,montos-usd,reglas}.e2e.ts`, `tests/e2e/soporte/siembra-usd.ts`
- **Hecho cuando**: CA-15 (compras) y CA-16 con evidencia.

## A7 · Guía, curso y PR de A
- **Contexto**: `docs/guia/{08-compras,09-lupa-y-xml}.md`, `docs/curso/13-lupa-xml.md`, `docs/curso/web/LEEME.md`
- **Hacer**: textos y `contenido.js`; PR con la nota «Volver a evaluar» en los periodos abiertos.
- **Hecho cuando**: CI en verde.

## B1 · Pruebas de dominio
- **Contexto**: en `packages/domain/src`: `ventas/{resumen,corregir,venta-060}.spec.ts`, `prevalidacion/{ventas,ventas-fila,ventas-resumen,ventas-txt}.spec.ts`, `prorrata/meses.spec.ts`, `archivos/{huella-congelada-060,adaptadores,ventas-corregidas,preparar}.spec.ts`; `packages/domain/tests/ayudas/{filas-venta,ventas,ventas-060,prorrata}.ts`
- **Hacer**: tabla de `monedaDeMontosVenta`; CA-10 a CA-14 con sus cifras; doce componentes distintos; IVAP en USD; huella PEN congelada. Propiedad: el TC de una venta del SIRE no altera ningún total.
- **Dueño de**: pruebas y ayudas de `packages/domain`.
- **Hecho cuando**: rojo solo por lo nuevo; motivos anotados.

## B2 · Pruebas de BD y contratos
- **Contexto**: `tests/aislamiento/{ventas-soporte,venta-version-soporte,venta-version-tablas-059b.spec,venta-versiones-repos-059b.spec,moneda-montos-072.spec,moneda-montos-072-archivos.spec}.ts`, `packages/db/src/prorrata/{ventas.spec,soporte-prueba}.ts`, `packages/db/src/archivos/migraciones.spec.ts`, `packages/shared/src/ventas/{agregar,correccion,estado-resumen}.spec.ts`
- **Hacer**: 0117 sobre datos previos (CA-17, mismo `relfilenode`); CHECK y trigger por acción, rol y marca, también lo que escribe la versión anterior; otro estudio; avisos de archivo; esquemas nuevos.
- **Hecho cuando**: rojo solo por lo nuevo.

## B3 · Dominio
- **Contexto**: en `packages/domain/src`: `ventas/{resumen,conversion,corregir,igv,index}.ts`, `prevalidacion/{ventas,oficial,resumen,entrada,tipos,aritmetica,explicaciones}.ts`, `prorrata/meses.ts`, `archivos/{adaptadores,huella,preparar,tipos}.ts`, `dinero/{tasas-igv,ivap}.ts`, `compras/moneda-montos.ts`, `ronda2b.adv.spec.ts` (R2b-1)
- **Hacer**: «Entrega B · Dominio». P-1 se supone solo en `monedaDeMontosVenta`.
- **Dueño de**: `packages/domain/src`, sin pruebas (salvo la lista de R2b-1).
- **Hecho cuando**: B1, typecheck, lint y cobertura ≥ 90 % en verde.

## B4 · Migración 0117 y `packages/db`
- **Contexto**: `packages/db/migrations/{0113,0115,0116}*.sql`, `packages/db/src/schema/ventas.ts`, `packages/db/src/ventas/{tipos,lectura,escritura,versiones,filas-reemplazo}.ts`, `packages/db/src/prorrata/ventas.ts`, `packages/db/src/archivos/avisos-moneda.ts`
- **Hacer**: «BD» del plan. Confirmar que 0117 sigue libre en `origin/main`. La inserción del SIRE no escribe marca.
- **Dueño de**: `packages/db`, sin pruebas.
- **Hecho cuando**: B2 (BD) en verde; listar 5.000 ventas no tarda más de 1.2 × lo de antes.

## B5 · Contratos en `shared`
- **Contexto**: `packages/shared/src/ventas/{esquemas,exclusion,correccion,index}.ts`, `packages/shared/src/compras/esquemas.ts` (`vistaSolesSchema`), `packages/shared/src/xml/detalle-venta.ts`, `packages/shared/src/prorrata/vistas.ts`
- **Hacer**: «HTTP» del plan.
- **Dueño de**: `packages/shared`, sin pruebas.
- **Hecho cuando**: B2 (`shared`) en verde.

## B6 · Fixtures y pruebas de backend y worker
- **Contexto**: `fixtures/LEEME.md`, `fixtures/sire/` (ventas con F002-1); de `git grep -lE "USD|F002" -- '*.spec.ts'`, las de `apps/backend/src/modules/{ventas,archivos,envios,prorrata}`, `apps/worker/src/trabajos` y `packages/{sunat,sire-archivo}`
- **Hacer**: F002-1 en 660.00 + 118.80. CA-10 a CA-15 y CA-17 por HTTP; las mismas cifras en resumen, previo, archivo, prorrata, IGV, Excel y lupa; dos rutas nuevas (permiso, estado, versión obsoleta, ajena); previo abierto → `resumen_cambiado`; `hu40`.
- **Hecho cuando**: rojo solo por lo nuevo; `pnpm rucs:control` en verde.

## B7 · Backend, worker y mock
- **Contexto**: `apps/backend/src/modules/ventas/{ventas.service,ventas.controller,apoyo,errores,correccion.service,correccion.controller,detalle-venta,exportar.service,importar-propuesta.service}.ts`, `modules/prorrata/vistas.ts`, `modules/archivos/{previo,archivos.service}.ts`, `apps/worker/src/trabajos/procesadores/{generar-archivo,desborde-resumen}.ts`, `packages/sunat/src/pvsire/generar-sintetico.ts`
- **Hacer**: altas con `ventaEnSoles`; las dos rutas; corregir en USD; lupa con `totalesEnSoles`; `montosEnSoles: true` en los dos libros; Excel: «Soles», «Por confirmar» o «Dólares (sin tipo de cambio)».
- **De B5**: enviar siempre `estadoMontos` (ausente se lee «en soles»); B6 lo prueba en cada ruta.
- **De B6** (decidido): `corregida` es falsa tras convertir o confirmar, como en compras. Campo nuevo `VentaDto.puedeVolverAlOriginal`: verdadero si los montos o la marca vigentes difieren de `venta`; la grilla lo usa para «Volver al original». Decidir sobre una que no está por confirmar: 409 `montos_ya_confirmados`, como en compras.
- **De B4**: `crearVentaManual` marca `PEN` siempre: el alta USD debe pasar antes por `ventaEnSoles`. Rótulo «corregida» de una convertida o confirmada: como en compras.
- **De B3**: compilar domain antes; `corregirVenta` no devuelve la marca: guardar `PEN` y pasarla a la fila que se valida después; `ventaEnSoles` no detecta una segunda conversión. No compilan además: pruebas `desborde*`, `desborde-resumen*`, `corregir-ventas-059b.adv`, `generar-archivo-059.adv`, `ronda2-060.adv`, worker `test/archivos.ts` (B6) y `sire-archivo/mapeo-ventas-060.adv` (B6).
- **Hecho cuando**: B6 en verde; `git grep "desde(.*\.moneda" apps/` sin casos de ventas.

## B8 · Pantallas de ventas y prorrata
- **Contexto**: `apps/frontend/components/ventas/{agregar-venta,cruce-sol,grilla-ventas,corregir-venta,historial-venta,resumen-ventas,lupa-venta,editar-datos-sunat-venta}.tsx`, `components/compras/{alta-en-soles,confirmar-montos}.tsx`, `components/prorrata/{tabla-meses,igv-estimado}.tsx`, `app/(app)/clientes/[clienteId]/ventas/importar/`, `lib/{ventas,cruce-ventas,corregir-venta,lupa-ventas,alta-soles,datos-sunat,prorrata,auditoria}.ts`
- **Hacer**: vista en soles antes de guardar; marca y dos acciones «Por confirmar» con antes → después; «en soles» en grilla y corrección; cliente obligatorio según el total en soles; aviso de la importación; quitar «sin comprobar».
- **Dueño de**: esas rutas.
- **Hecho cuando**: pruebas de cada estado a 1366 y 390 px, y con solo lectura.

## B9 · Adversarial de B (1 ronda, ~15 pruebas)
- **Contexto**: spec y contratos; en caja blanca, lo de B3, B4 y B7
- **Hacer**: doble conversión por cualquier ruta; marca perdida al corregir, poner en 0.00, volver o confirmar; dos a la vez; SIRE sin TC; notas de periodo anterior con base y descuento; 699.99 y 700.00; TC extremos y desborde; otro estudio; inserción directa por SQL; lo que escribe la versión anterior tras la 0117.
- **Hecho cuando**: hallazgos registrados.

## B10 · Corregir hallazgos de B9
- **Contexto**: `*.adv.spec.ts` en rojo y los archivos que nombren
- **Además**: CA-11 de `packages/db/src/prorrata/ventas.spec.ts` (150 ms) ya iba al límite (124 → 128 ms de mediana; 150-174 en local): mirar el CI y, si falla, optimizar la consulta, no subir el umbral.
- **Hecho cuando**: en verde sin relajar pruebas.

## B11 · E2E, datos antiguos y criterios
- **Contexto**: `tests/e2e/flujos/{ventas,ventas-excluir,cruce-sol,montos-usd,prorrata,archivo}.e2e.ts`, `tests/e2e/soporte/{siembra-ventas,siembra-usd}.ts`
- **Hacer**: alta USD → resumen → TXT; antigua → bloqueada → convertir → apta → volver al original; corregir una del SIRE; desde el cruce SOL. Suite completa una vez.
- **Hecho cuando**: CA-10 a CA-17, redondeo USD y boleta 291, cada uno con su prueba en `resultados.md`.

## B12 · Guía y curso
- **Contexto**: `docs/guia/{07-ventas,10-generar-archivo,12-un-mes-de-punta-a-punta,15-prorrata-igv}.md`, `docs/curso/{11-ventas-y-correlatividad,24-catalogo-lupa-ventas-y-cruce-sol}.md` (líneas con USD), `docs/curso/web/LEEME.md`
- **Hacer**: ventas USD en soles, alta, por confirmar, corrección, prorrata y archivo importado. Quitar «sin comprobar» y «todavía no se corrigen». No tocar specs cerradas.
- **Hecho cuando**: `contenido.js` regenerado.

## B13 · Revisión final
- **Contexto**: `spec.md`, `plan-corte2.md`, `resultados.md` y el diff
- **Hecho cuando**: cada criterio verificado o en la lista de faltantes; P-1 aparece en un solo sitio.

## B14 · Cierre y publicación
- **Hacer**: comprobar V0 «en soles» **antes de fusionar**; PR, `cierre.md`, `ESTADO.md`. Nota: respaldo, backend y worker juntos, confirmar las agregadas USD, mirar el coeficiente de los meses con ventas USD, sin vuelta atrás.
- **Hecho cuando**: CI en verde y V0 anotada, sin datos del cliente.
