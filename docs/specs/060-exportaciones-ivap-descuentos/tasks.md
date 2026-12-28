# Tareas 060a · Exportaciones, IVAP y descuentos en ventas

Leyenda: la de `docs/specs/_plantilla/tasks.md`. Todas leen además `spec.md` (060a) y `plan.md`. «Dueño de» = nadie más toca esas rutas mientras tanto. Evidencias en `resultados.md`, las anota el orquestador. Datos inventados; RUC solo de `fixtures/rucs-prueba.json` o `fixtures/rucs-inventados.json`. Una prueba vieja la cambia solo el tester, con el motivo anotado. Opus y sonnet, esfuerzo high; haiku, max. La 060b no se planifica aquí.

| # | Tarea | Rol | Modelo · esfuerzo | Depende de | ∥ con | TDD | ADV | CA | Estado |
|---|---|---|---|---|---|---|---|---|---|
| T1 | Pruebas de dominio (rojo) | tester | sonnet · high | — | T2, T6 | ✓ | — | 1 a 5, 7 | [x] |
| T2 | Pruebas de lector, contratos, cola y PVSIRE (rojo) | tester | sonnet · high | — | T1, T6 | ✓ | — | 1, 3, 6, 7, 9 | [x] |
| T3 | Dominio | backend | opus · high | T1 | T4, T7 | ✓ | — | 1 a 5, 7 | [x] |
| T4 | Lector, contratos y cola | backend | sonnet · high | T2 | T3, T7 | ✓ | — | 1, 3, 6, 7 | [x] |
| T5 | Generador sintético del PVSIRE | backend | sonnet · high | T3, T4 | T7, T8, T10 | ✓ | — | 9 | [x] |
| T6 | Pruebas de BD (rojo) | tester | sonnet · high | — | T1, T2 | ✓ | — | 3, 7, 8 | [x] |
| T7 | Migración 0116 y `packages/db` | backend | opus · high | T6 | T3, T4, T5, T8, T10 | ✓ | — | 3, 7, 8 | [x] |
| T8 | Pruebas de backend y worker (rojo) | tester | sonnet · high | T3, T4, T6 | T5, T7 | ✓ | — | 1 a 8 | [x] |
| T9 | Backend y worker | backend | opus · high | T5, T7, T8 | T10, T11 | ✓ | — | 1 a 8 | [x] |
| T10 | Pruebas del frontend (rojo) | tester | sonnet · high | T4 | T5, T7, T9 | ✓ | — | 1, 3, 5, 6 | [x] |
| T11 | Frontend | frontend | sonnet · high | T10 | T9, T12 a T14 | ✓ | — | 1, 3, 5, 6 | [x] |
| T12 | Ronda adversarial 1: dominio y archivo | adversario | opus · high | T3, T4 | T7 a T11 | — | ✓ | 2, 4, 5, 7 | [x] |
| T13 | Corregir hallazgos de T12 | backend | opus · high | T9, T12 | T11 | — | — | 2, 4, 5, 7 | [x] |
| T14 | Ronda adversarial 2: migración, API y RLS | adversario | opus · high | T13 | T11 | — | ✓ | 1, 3, 6 a 8 | [x] |
| T15 | Corregir hallazgos de T14 | backend | opus · high | T11, T14 | — | — | — | según hallazgo | [x] |
| T16 | ZIP sintético y pasos para el usuario | devops | haiku · max | T5, T15 | T18, T19 | — | — | 9 | [x] |
| T17 | Validar el ZIP en el PVSIRE | usuario | — | T16 | T18, T19 | — | — | 9 | [ ] |
| T18 | E2E, criterios y capturas | tester | sonnet · high | T23, T25 | T16, T17, T19 | — | — | 1 a 8 | [x] |
| T19 | Guía, curso y requerimientos | devops | sonnet · high | T23 | T16 a T18 | — | — | — | [x] |
| T20 | Revisión final contra la spec | arquitecto | opus · high | T18, T19 | T17 | — | — | 1 a 9 | [x] |
| T21 | Cierre | devops | haiku · max | T17, T20 | — | — | — | — | [~] |
| T22 | Pruebas del error de importar compras (rojo) | tester | sonnet · high | T9, T11 | T12 a T14 | ✓ | — | — | [x] |
| T23 | Error de importar compras con su columna | backend | sonnet · high | T15, T22 | — | ✓ | — | — | [x] |
| T24 | Pruebas de P-6, P-7 y P-8 (rojo) | tester | sonnet · high | T14 | — | ✓ | — | 2, 4 | [x] |
| T25 | P-6, P-7 y P-8 | backend | opus · high | T24 | — | ✓ | — | 2, 4 | [x] |
| T26 | Ronda adversarial 3: P-6 a P-8 (~10 pruebas) | adversario | opus · high | T25 | T16, T18 | — | ✓ | 2, 4 | [x] |

Con un solo tester, el orden es T1, T2, T6, T8, T10. El CI se mira con T9 y T11 hechas: antes no compila todo. T9 va con opus: mueve montos en unos diez servicios. Escalamientos: —

## T1 · Pruebas de dominio
- **Contexto**: en `packages/domain/src`: `ventas/{layout,resumen,corregir}.spec.ts`, `prevalidacion/{ventas,ventas-fila,ventas-resumen,ventas-txt}.spec.ts`, `formatos/{oficial-rve,prevalidacion-oficial}.spec.ts`, `archivos/{huella,preparar,ventas-corregidas,adaptadores}.spec.ts`, `prorrata/meses.spec.ts`; `packages/domain/tests/ayudas/{filas-venta,oficial,ventas,prorrata}.ts`
- **Hacer**: primero, congelar como literales la huella y el SHA-256 del TXT de un periodo sin columnas nuevas, con el código sin tocar. Después, cifras de CA-1 a CA-5; doce valores distintos, uno por campo; equivalencia de notas (guardada sin fecha, periodo en curso, base con otra suma, IGV con otra suma); IVAP con 20.00, 20.01 y 20.02 sobre 500.00; suma de los campos 16 y 18 fuera de rango; USD.
- **Dueño de**: pruebas y `tests/ayudas` de `packages/domain`.
- **Hecho cuando**: lo congelado pasa hoy; el resto, rojo solo por lo nuevo.

## T2 · Pruebas de lector, contratos, cola y PVSIRE
- **Contexto**: `packages/sire-archivo/src/txt/mapeo-ventas.spec.ts`, `packages/shared/src/ventas/{correccion,agregar,estado-resumen}.spec.ts`, `packages/shared/src/xml/detalle-venta.spec.ts`, `packages/shared/src/trabajos/esquemas.spec.ts`, `packages/queue/src/reintentos.spec.ts`, `packages/sunat/src/pvsire/generar-sintetico.spec.ts`, `packages/sunat/src/http/{pruebas/contrato-sire.ts,ronda1.adv.spec.ts}`, `fixtures/sire/http/ventas-propuesta-202610.txt`
- **Hacer**: `ventas-propuesta-202610-060.txt` con las cinco ventas de CA-1. Las 7 columnas leídas, vacías, en «-0.00» e ilegibles; rango, también con ceros a la izquierda y con letras; compras, igual que hoy. Corregir sin cada uno de los 12: rechazo. ZIP con los campos 14, 16, 18, 22 y 23 distintos de 0.00.
- **Dueño de**: pruebas de `packages/{sire-archivo,shared,queue,sunat}` y `fixtures/sire`.
- **Hecho cuando**: rojo solo por lo nuevo; `pnpm rucs:control` en verde.

## T3 · Dominio
- **Contexto**: en `packages/domain/src`: `ventas/{columnas,layout,resumen,corregir,index}.ts`, `prevalidacion/{ventas,oficial,resumen,entrada,explicaciones}.ts`, `formatos/{valores,oficial-rve,condiciones}.ts`, `archivos/{huella,adaptadores,preparar,tipos}.ts`, `complemento/index.ts`, `prorrata/meses.ts`, `dinero/{igv,tasas-igv}.ts`
- **Hacer**: «Dominio», «Lo anterior queda idéntico» y «Equivalencia de R-3» del plan. Los nuevos, obligatorios en `ColumnaVenta`; la lista de la huella, propia. El RVIE provisional no cambia.
- **Dueño de**: `packages/domain/src`, sin pruebas.
- **Hecho cuando**: T1, typecheck, lint y `pnpm cobertura:dominio` en verde.

## T4 · Lector, contratos y cola
- **Contexto**: `packages/sire-archivo/src/{filas,errores}.ts`, `packages/sire-archivo/src/txt/{mapeo-ventas,valores}.ts`, `packages/shared/src/ventas/{exclusion,correccion,esquemas}.ts`, `packages/shared/src/xml/detalle-venta.ts`, `packages/shared/src/archivos/respuestas.ts`, `packages/shared/src/trabajos/esquemas.ts`, `packages/queue/src/reintentos.ts`
- **Hacer**: `FilaVentaSire` con los 5 obligatorios; `rango_no_soportado` solo en ventas; esquemas de «HTTP» y de la lupa (`sinComparar`), `columnasEnUso`, `ivap_no_cuadra` e `IVAP_NO_CUADRA`. Las columnas de comparación de compras no cambian.
- **Dueño de**: `packages/{sire-archivo,shared,queue}/src`, sin pruebas.
- **Hecho cuando**: T2 en verde salvo el PVSIRE, con typecheck y lint.

## T5 · Generador sintético del PVSIRE
- **Contexto**: `packages/sunat/src/pvsire/generar-sintetico.ts`, `packages/domain/src/ventas/columnas.ts`
- **Hacer**: casos de exportación sin cliente, IVAP, factura con descuento y nota de periodo anterior con descuentos; actualizar `filaVenta`. Los RUC se siguen calculando. También el mock SIRE de `packages/sunat`: rellenar los 5 y quitar el cast a `FilaVentaSire`.
- **Dueño de**: `packages/sunat/src`, sin pruebas.
- **Hecho cuando**: `generar-sintetico.spec.ts`, typecheck y lint de `packages/sunat` en verde.

## T6 · Pruebas de BD
- **Contexto**: `tests/aislamiento/{ventas-soporte,venta-version-soporte,venta-version-tablas-059b.spec,venta-versiones-repos-059b.spec,venta-repos.spec,ventas-indice-059b.spec,trabajos-soporte,cliente-purga-soporte}.ts`, `packages/db/src/ventas/preparacion.spec.ts`, `packages/db/src/prorrata/{ventas.spec,soporte-prueba}.ts`, `packages/db/src/archivos/migraciones.spec.ts`
- **Hacer**: en una BD con datos hasta la 0115, aplicar la 0116: mismas filas y mismo `relfilenode`. Cada CHECK y el trigger con los 12, por rol; los 7 campos nuevos de `venta` no se actualizan; RLS y otro estudio; purga; motivo nuevo. Cada monto en su columna al insertar, agregar, corregir, volver, listar, reemplazar y sumar en prorrata; `propuesta.hash` igual; plan sin Seq Scan.
- **Dueño de**: `tests/aislamiento` y pruebas de `packages/db`.
- **Hecho cuando**: rojo solo por lo nuevo.

## T7 · Migración 0116 y `packages/db`
- **Contexto**: `packages/db/src/ventas/{lectura,escritura,preparacion,versiones,filas-reemplazo,tipos}.ts`, `packages/db/src/prorrata/ventas.ts`, `packages/db/src/propuestas/complemento.ts`, `packages/db/src/schema/{ventas,trabajos}.ts`, `packages/db/src/trabajos/registro.ts`, `packages/db/migrations/{0101,0105,0115}*.sql` y `meta/_journal.json`
- **Hacer**: «BD» del plan, con el costo y los bloqueos en la cabecera de la migración. `MONTOS_VENTA` con 13; `modFecha` en `leerExistentes` y en lo recibido, y su paso por `aplicarComplemento`; FOB y gratuitas solo al insertar y leer.
- **Dueño de**: `packages/db`, sin pruebas.
- **Hecho cuando**: T6 en verde y tiempos de «Rendimiento» medidos en BD.

## T8 · Pruebas de backend y worker
- **Contexto**: `apps/backend/test/{soporte-ventas,soporte-correccion,soporte-prorrata,soporte-archivos}.ts`; en `apps/backend/src/modules`: `ventas/{corregir,correccion-efectos,importacion-sire-044,resumen,exportar,lupa-lectura,agregar,correccion.rendimiento}.int.spec.ts`, `ventas/{detalle-venta,correccion.service,importar-propuesta.service}.spec.ts`, `archivos/previo.int.spec.ts`, `prorrata/lectura.int.spec.ts`; `apps/backend/src/aislamiento/hu40-api.int.spec.ts`; `apps/worker/test/ventas.ts`; en `apps/worker/src/trabajos`: `persistidores/ventas.spec.ts`, `procesadores/{descargar-propuesta,generar-archivo}.int.spec.ts`
- **Hacer**: CA-1 a CA-8 con sus cifras, por descarga y por importación. Sin cada uno de los 12: 400 y ninguna versión. `columnasEnUso` con sumas que se anulan y con una excluida. Descargar una nota guardada en base: 0 distintas. Rango: motivo del trabajo y 422, sin propuesta. Excel, celda por celda. Ramas nuevas también en unitarias. Incluye el rango al importar y arreglar el typecheck de `packages/shared/src/ventas/cuadra-t22b.spec.ts`.
- **Dueño de**: pruebas y `test/` de `apps/{backend,worker}`.
- **Hecho cuando**: rojo solo por lo nuevo.

## T9 · Backend y worker
- **Contexto**: en `apps/backend/src/modules`: `ventas/{apoyo,correccion.service,ventas.service,importar-propuesta.service,detalle-venta,exportar.service,errores}.ts`, `prorrata/vistas.ts`; en `apps/worker/src/trabajos`: `persistidores/{ventas,tipos}.ts`, `procesadores/descargar-propuesta.ts`, `clasificar-fallo.ts`
- **Hacer**: «Consumidores» y «HTTP» del plan. Sin aritmética ni SQL propio: el dominio decide la equivalencia, los avisos y `columnasEnUso`. También `rango_no_soportado` en `apps/worker/src/trabajos/procesadores/importar-propuesta.ts` (`traducir`) y en el backend de ventas.
- **Ojo**: FOB y gratuitas no están en `FilaVentaValida`: tomarlos de la fila cruda (`FilaVentaSire`), o se pierden sin error de tipos. Pasar `descuentoIgvVentas` a `estimarIgv` y `notaEquivalente(periodo)` a `planificarComplemento`.
- **Dueño de**: `apps/{backend,worker}/src`, sin pruebas.
- **Hecho cuando**: T8, typecheck y lint en verde; `pnpm cobertura:backend` y `pnpm cobertura:worker` con 90 % o más por archivo (las pruebas que falten las agrega el tester).

## T10 · Pruebas del frontend
- **Contexto**: `apps/frontend/pruebas/{ventas,lupa-ventas,importar-sire,trabajos}.ts`; en `apps/frontend/app/(app)/clientes/[clienteId]/ventas/`: `page.corregir-059b.spec.tsx`, `page.cero-historial-059b.spec.tsx`, `page.spec.tsx`, `importar/page.sire-044.spec.tsx`; `apps/frontend/components/ventas/{agregar-venta.datos-sunat,grilla-ventas.tactil,lupa-venta}.spec.tsx`
- **Hacer**: columnas solo si `columnasEnUso` las trae; grupo plegado, y abierto si algo no es 0.00; corregir envía los 12 siempre; historial; diferencias; lupa «sin comparar» y «sin dato»; R-9 en la descarga y al importar; nombre opcional con exportación; avisos del IVAP; teclado y 390 px.
- **Dueño de**: pruebas de `apps/frontend` y `apps/frontend/pruebas`.
- **Hecho cuando**: rojo solo por lo nuevo.

## T11 · Frontend
- **Contexto**: `apps/frontend/components/ventas/{agregar-venta,corregir-venta,version-venta,historial-venta,grilla-ventas,resumen-ventas,diferencias-ventas,descarga-ventas,lupa-venta}.tsx`, `apps/frontend/components/lupa/comparacion-xml.tsx`, `apps/frontend/components/notificaciones/texto-notificacion.tsx`, `apps/frontend/app/(app)/clientes/[clienteId]/ventas/page.tsx`, `apps/frontend/app/(app)/trabajos/page.tsx`, `apps/frontend/lib/{ventas,corregir-venta,lupa-ventas,compras,auditoria,importar-sire,datos-sunat,archivos}.ts`
- **Hacer**: «Pantalla» del plan. Una sola lista de columnas y etiquetas para todas las vistas de ventas. El texto de R-9, literal; «Datos inválidos» sigue para el resto. Aviso `sire_sin_exportaciones` (`lib/prorrata.ts`), literal: «La prorrata aún no toma las exportaciones del SIRE: si el cliente exportó este mes, ingrésalo a mano».
- **Dueño de**: `apps/frontend`, sin pruebas.
- **Hecho cuando**: T10, typecheck y lint en verde; fila de 36 px y sin desplazamiento horizontal de la página a 390 px.

## T12 · Adversarial 1: dominio y archivo (1 ronda, ~15 pruebas)
- **Contexto**: `spec.md` y contratos del plan; en caja blanca, lo de T3 y T4
- **Superficies**: montos cruzados entre columnas; notas con base y descuento a la vez, con signos opuestos o sin fecha; diferencia real que la equivalencia oculte; huellas que colisionen (8 y 13 montos); desborde de sumas que el total compensa; −0.00; USD con descuento; exportación negativa y cliente; IVAP sin base; celdas hostiles en las 7 columnas y en el rango.
- **Dueño de**: `*.adv.spec.ts` nuevos de `packages/{domain,sire-archivo}`.
- **Hecho cuando**: hallazgos entregados, con severidad. Segunda ronda solo con hallazgos de severidad media o alta.

## T13 · Corregir hallazgos de T12
- **Contexto**: las pruebas de T12 en rojo y los archivos que nombren
- **Dueño de**: lo de T3, T4, T5 y T9.
- **Hecho cuando**: en verde sin relajar pruebas; huellas congeladas, iguales.

## T14 · Adversarial 2: migración, API y RLS (1 ronda, ~15 pruebas)
- **Contexto**: `spec.md` y contratos del plan; en caja blanca, lo de T7 y T9; `apps/backend/src/modules/ventas/corregir-059b.adv.int.spec.ts`, `tests/aislamiento/venta-version-059b.adv.spec.ts`
- **Superficies**: SQL de la versión anterior sobre la 0116; UPDATE de los 7 campos con cada rol; ids de otro estudio, cliente o periodo; montos ausentes, nulos, como número o con claves de más; corregir a la vez que descargar, generar o volver; mismas sumas en grilla, resumen, previo, archivo, Excel y prorrata; volver a descargar tras corregir una exportación; aceptar la propuesta con solo la exportación corregida; logs, errores y auditoría sin montos; estadísticas viejas.
- **Dueño de**: `*.adv.spec.ts` y `*.adv.int.spec.ts` nuevos de `apps/{backend,worker}` y `tests/aislamiento`.
- **Hecho cuando**: hallazgos entregados, con severidad. Segunda ronda solo con hallazgos de severidad media o alta.

## T15 · Corregir hallazgos de T14
- **Contexto**: las pruebas de T14 en rojo y los archivos que nombren
- **Dueño de**: lo de T7, T9 y T13. Lo de `apps/frontend` va al rol frontend.
- **Hecho cuando**: en verde sin relajar pruebas; cobertura de T9 y tiempos del plan, otra vez.

## T16 · ZIP sintético y pasos para el usuario
- **Contexto**: `packages/sunat/src/pvsire/cli.ts`, `docs/specs/043-formatos-importacion-sire/resultados.md` líneas 100 a 135
- **Hacer**: correr `pnpm --filter @contapp/sunat pvsire:sintetico` con un RUC de `fixtures/rucs-prueba.json` y salida fuera del repositorio; comprobar que el TXT de ventas trae 14, 16, 18, 22 y 23 distintos de 0.00. Entregar al orquestador los pasos para que el usuario lo repita en su equipo: comando, carpeta `rvie/`, menú del PVSIRE y qué reportar.
- **Hecho cuando**: ZIP generado, con SHA-256 y líneas; pasos en `resultados.md`; ningún ZIP en el repositorio.

## T17 · Validar el ZIP en el PVSIRE (usuario)
- **Hacer**: seguir los pasos de T16 y reportar «válido» o el código de error con su campo. Nada se envía a SUNAT.
- **Hecho cuando**: «válido». Si no, se repiten T13 (opus) y T16.

## T18 · E2E, criterios y capturas
- **Contexto**: `tests/e2e/flujos/{corregir-059b,importar-sire,ventas-excluir,volumen}.e2e.ts`, `tests/e2e/soporte/{siembra-ventas,selectores/ventas}.ts`, `docs/guia/web/img/{ventas,ventas-corregir,ventas-historial,lupa-ventas}.png`
- **Hacer**: `tests/e2e/flujos/exportacion-060.e2e.ts`: importar el TXT de T2 → resumen, lupa, Excel y archivo; corregir F001-2 y volver; volver a importar (0 nuevas, 0 distintas); archivo con rango; nota a mano en base; periodo sin columnas nuevas, igual que antes; 390 y 1366 px. Capturas afectadas, con datos inventados, y una nueva de exportación. Suite completa una vez.
- **Dueño de**: `tests/e2e` y `docs/guia/web/img`.
- **Hecho cuando**: CA-1 a CA-8 y los casos reales de ventas (boleta 291, redondeo en USD), uno por uno, con prueba o comando.

## T19 · Guía, curso y requerimientos
- **Contexto**: `docs/guia/{07-ventas,08-compras,09-lupa-y-xml,10-generar-archivo,12-un-mes-de-punta-a-punta,19-sire-real}.md`, `docs/curso/{10-prevalidacion-y-archivo-sire,11-ventas-y-correlatividad,13-lupa-xml,25-sire-real}.md`, `docs/02-requerimientos.md` RF-179, `docs/curso/web/LEEME.md`; textos, de `apps/frontend/lib/{ventas,corregir-venta,lupa-ventas,importar-sire,archivos}.ts`
- **Hacer**: las 7 columnas, notas de periodo anterior, IVAP, rango y sus mensajes; quitar «hoy no se puede importar» y «la descarga falla» donde ya no sea cierto. Decir que la prorrata aún no toma las exportaciones del SIRE. RF-131 no cambia hasta la 060b.
- **Dueño de**: `docs/{guia,curso}` (sin `img`) y `docs/02-requerimientos.md`.
- **Hecho cuando**: `git grep -n "060a" docs/guia docs/curso` sale vacío; RF-179, «hecho en 060a»; `pnpm guia:web` y `pnpm curso:web` corridos.

## T20 · Revisión final
- **Contexto**: `spec.md`, `plan.md`, `resultados.md` y el diff
- **Hecho cuando**: CA-1 a CA-9, verificados o en la lista de faltantes; cada fila de «Consumidores», contrastada con el código; R-2b intacta; textos de la guía iguales a los del código.

## T21 · Cierre
- **Hacer**: PR, `cierre.md` (orden de despliegue, vuelta atrás, supuestos del SIRE sin comprobar, qué espera la 060b), `HALLAZGOS.md`, `ESTADO.md` (060a hecha; siguiente migración libre: 0117).
- **Hecho cuando**: `pnpm rucs:control` y CI en verde.

## T22 · Pruebas del error de importar compras
- **Contexto**: decisión del 2026-12-28; `packages/sire-archivo/src/{errores.ts,txt/mapeo-compras.ts,txt/valores.ts}`, `apps/backend/src/modules/compras/{errores,importar-propuesta.service}.ts` y sus pruebas, `apps/frontend/lib/importar-sire.ts`, `apps/frontend/app/(app)/clientes/[clienteId]/compras/importar/`
- **Hacer**: 422 `{ codigo: "columna_sin_equivalente", columna }`, con `columna` solo «IMB» o «Nro Final (Rango)», nunca datos del archivo. Texto en compras: «El archivo trae importes o datos en la columna «{columna}», que ContApp aún no maneja en compras. No se importó nada.»; sin `columna`, el mismo sin nombrarla. Ventas no cambia.
- **También (dudas de T11)**: en el alta, la ayuda del nombre dice «Obligatorio en facturas y en boletas de S/ 700.00 o más, salvo en exportaciones»; y los montos del alta admiten «-» en el teclado del celular, como al corregir (notas de crédito).
- **Dueño de**: las pruebas de esas rutas.
- **Hecho cuando**: rojo solo por lo nuevo.

## T23 · Error de importar compras con su columna
- **Contexto**: el de T22.
- **Hacer**: lo que piden las pruebas de T22, de `sire-archivo` a la pantalla.
- **Dueño de**: el código de esas rutas.
- **Hecho cuando**: T22, typecheck y lint en verde.

## T24 · Pruebas de P-6, P-7 y P-8
- **Contexto**: `spec.md` R-3, R-4, P-6 a P-8; `packages/domain/src/prevalidacion/{ventas,oficial}.ts`; `apps/worker/src/trabajos/procesadores/{generar-archivo,aceptar-propuesta}.ts` y sus pruebas
- **Hacer**: P-6, un solo error `IGV`: campo `igv`, o `descuentoIgv` si base e IGV propios son 0.00. P-7, aviso nuevo como el del IVAP (P-5), con descuento de base distinto de 0.00 y sin descuento de IGV (en notas de periodo anterior, si la suma del IGV es 0.00). P-8, en ventas y compras: tras excluir una fila nueva, «Aceptar propuesta» no sigue.
- **Dueño de**: `*.spec.ts`. **Hecho cuando**: rojo solo por lo nuevo.

## T25 · P-6, P-7 y P-8
- **Contexto**: T24; `h0602-opcion-A` descrita en `ESTADO.md` (H-060-2, H-060-6).
- **Hecho cuando**: T24 y ronda 2 en verde; huellas congeladas, iguales; guía 10 y curso 10 al día; typecheck y lint.

## T26 · Adversarial 3
- **Superficies**: signos cruzados y redondeos en la suma; periodo de la nota al corregir y volver al original; versiones y aceptación con cada mezcla de conteos, en compras y ventas.
- **Dueño de**: `*.adv.spec.ts`. **Hecho cuando**: hallazgos con severidad.
