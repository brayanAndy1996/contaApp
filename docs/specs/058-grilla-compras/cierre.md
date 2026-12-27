# Cierre 058a · Grilla de compras: ver y excluir

## Qué quedó (2026-12-26)
- Columnas nuevas, con «—» sin dato: vencimiento, tipo de cambio (solo en USD), glosa (primer ítem del XML, «y N más»), estado y origen. Se ocultan y se recuerdan por navegador; tipo de cambio, glosa y origen empiezan ocultas (R-1, P-6).
- Orden en el servidor por cualquier columna, con cursor que lleva orden y sentido. Los vacíos van al final; los empates, por fecha, serie, número e id (R-3).
- Totales al pie de lo filtrado, aunque no esté cargado, con el cálculo del resumen. Las excluidas suman solo en su vista; las «por confirmar» se convierten y se avisa cuántas son; sin tipo de cambio no suman y se avisa (R-2). Ruta `GET …/compras/totales`.
- Motivo obligatorio al excluir fila o lote, también en la API: de 1 a 200 caracteres, sin ser solo espacios ni caracteres invisibles (R-4, H-058-2). R-GP escribe «Gasto personal (R-GP): <palabra>». Las exclusiones antiguas dicen «Sin motivo registrado» y no bloquean.
- Sin migración.

## Criterios
- Cumplidos: CA-1 a CA-5, CA-12 (al excluir y en los totales), CA-13 y los casos reales de R-GP y de ISC. Evidencia en `resultados.md`.
- Quedaban para la 058b, cumplidos allí (ver «Cierre 058b»): CA-6 a CA-11, CA-12 al corregir fecha o TC, y los casos reales de mixta y de redondeo en USD.

## Hallazgos
- H-058-1 a 5: corregidos en T11 (`HALLAZGOS.md`). Ninguno abierto.
- D-1: corregido en T14b (`eedc744`).
- D-2: corregido en T14b. Los RUC nuevos no tienen dígito verificador válido o son del catálogo sintético `fixtures/rucs-prueba.json`.
- D-3 (CI, preexistente): el listado tardaba segundos. La causa no era solo la compilación JIT, como se cerró primero: con `jit=off` volvió a fallar en `main`. Tras borrar muchas filas, el índice de `compra_version` queda inflado y PostgreSQL recorría la tabla entera por cada compra. Corregido: esas lecturas corren con `enable_seqscan` apagado mientras leen (`packages/db/src/compras/por-indice.ts`). `jit=off` se mantiene. Detalle y lo que queda sin cubrir, en `HALLAZGOS.md`.

## Decisiones del usuario
- Aprobación de la 058a (2026-12-26) y partir la 058 en 058a y 058b (P-1).
- Entre 1024 y 1440 px solo quedan fijas la casilla, el comprobante y el total (2026-12-26; cambia 015 P-8 solo ahí). A ese ancho, «Acciones», «Historial» y la lupa exigen desplazar a lo ancho.
- Motivo obligatorio (P-4), columnas ocultables (P-6) y totales de lo filtrado (P-7).

## Verificación
- `apps/frontend`: 248 ficheros y 2564 pruebas. `packages/shared`: 98 ficheros y 5378 pruebas.
- Lint, typecheck y build: 14, 24 y 13 tareas en verde (algunas desde caché de turbo).
- E2E de los ocho flujos de compras: 51 pruebas, todas pasan, sin trazas.
- Entorno: Node 24, PostgreSQL 16, Redis, adaptadores en `mock`, correo en consola (sin Docker ni Mailpit).
- Sin verificar: PostgreSQL 17 y el CI (pendiente del PR), táctil y lector de pantalla reales, glosas de XML reales.

## Al desplegar
1. Sin migración. La 0114 la usa la 058b.
2. Backend y frontend juntos, porque el motivo pasa a ser obligatorio: una pestaña vieja que excluya sin motivo recibe 400 y se recarga (plan, «Exclusiones antiguas y despliegue»).

## Pendiente
- 058b: verificada, con P-2, P-8, P-9 y P-11 aprobadas (2026-12-27). Ver «Cierre 058b»; quedan el PR y el CI.
- Nota para la 058b, resuelta allí: `resumirCompras` suma una fila del SIRE sin TC original si su versión vigente convierte (`plan-058b.md`, «`packages/domain/src`»).
- Capturas de la guía (`docs/guia/web/img/compras.png` y `compras-movil.png`): rehechas en la 058b.
- Observaciones que no bloquean:
  - En acciones masivas, un rechazo distinto de `version_obsoleta` actualiza el pie, pero no esa fila.
  - Resuelta en la 059a: el motivo de exclusión de ventas usa la regla de compras, que rechaza el que tiene solo caracteres invisibles (`packages/shared/src/ventas/exclusion.ts`).
  - `<fecha>` sin escapar en la guía web (preexistente).

# Cierre 058b · Corregir fecha y tipo de cambio

## Qué quedó (2026-12-27)
- Corregir fecha y tipo de cambio (TC) de una compra desde el menú de la fila: «Corregir fecha y tipo de cambio» (en PEN, «Corregir fecha»). Cada corrección es una versión nueva, con deshacer. `compra` y la versión 1 conservan el original (R-5, migración 0114).
- Antes de guardar, el diálogo muestra cada monto, antes → después. El TC recalcula los soles por componente desde los dólares. Con un TC anterior de 1.000 o más, los dólares no cambian aunque se encadenen correcciones (R-6, R-7).
- Un solo cálculo (`corregirCompra`) para la vista y para guardar; el navegador no calcula.
- Al cambiar el TC de una fila con soles corregidos a mano o confirmados, hay que elegir «Recalcular los soles» o «Dejar los soles como están». Una fila del SIRE sin TC pide «Convertir a soles» o «Ya están en soles» (R-7).
- Corregir el TC escribe `PEN`. Corregir la fecha no saca la fila de «por confirmar» ni de «por revisar»; reevalúa reglas y tasas (053), avisa si el IGV deja de cuadrar y, si cambia la fecha de una fila en USD (salvo notas) sin corregir también el TC, avisa de revisarlo (R-8, R-9, P-9).
- Cuadre, resumen, Excel y archivo usan lo vigente. El previo avisa, sin bloquear, de cada fila del SIRE con fecha o TC distintos de la propuesta. La re-descarga no pisa la corrección (R-10, R-11, P-2).
- Historial con antes → después; auditoría sin valores. Guía, curso y RF-177 («hecho en 058b») actualizados (B11).

## Criterios
- Cumplidos: CA-6 a CA-12, CA-14 y los casos reales de mixta y de redondeo en USD. Evidencia en `resultados.md` (B10 y B12).
- CA-9, con una nota: el navegador no genera 202701 antes de enero de 2027 (el previo y el archivo rechazan un periodo posterior al mes en curso, 012b). La línea con la fecha corregida se comprueba en la integración del worker.

## Hallazgos
- H-058b-1 (media): una versión ya deshecha servía de referencia: unos soles dejados a mano, deshechos y vueltos a teclear se recalculaban sin preguntar. Corregido en B9 (`fix(058)`).
- H-058b-2 (baja): editar solo el vencimiento rehacía un total del SIRE que no cuadraba. Corregido en B9 (`fix(058)`).
- Sin ID, de la ronda de B8: tras «Ya están en soles» o «Dejar», el siguiente cambio de TC recalculaba unos soles ya dados por buenos. Corregido en B9; extiende P-11.
- Sin ID: volver al TC original daba 117.99 donde debía dar 118.00 (3.700 → 3.750 → 3.700). Corregido en `e1a56af8`.

## Decisiones del usuario
- P-2 (2026-12-27): (a), enviar la fecha o el TC distintos de la propuesta con aviso. Es la recomendada; se confirma en el primer envío real.
- P-11 (2026-12-27): (a), obligar a elegir solo en esas filas. El orquestador la extendió a los soles confirmados a mano (B9).
- P-8 y P-9 (2026-12-27): (a) en ambas. Recalcular los soles al cambiar el TC; avisar al cambiar la fecha en USD.

## Verificación
- Suite completa en base limpia (B10): domain 5055 (3 `todo`), shared 5442, sunat 1521, sire-archivo 467; db 2773, crypto 291, storage 427, correo 118, queue 1105, sunat-sol 570, limites 347.
- Aislamiento 5451 verdes; backend 1888 unitarias y 6113 de integración; worker 1005 y 1071, queue int 123; frontend 2692. E2E, 153 verdes y 2 rojas conocidas; volumen, 3. Rojas conocidas, las mismas que en la 058a: `credencial-r1a.adv:150` (PG 16), `correo:226` y `cuenta-segura:138`.
- E2E `corregir-058b`: 9 de 9, incluido el diálogo a 390 px con teclado. Revisión final (B12): sin cambios de código y sin hallazgos nuevos de severidad alta, media o baja.
- Al cerrar, `pnpm lint` (14 tareas) y `pnpm typecheck` (24), sin fallos. Build, en verde en B10.
- Rendimiento (B4): listado de 5.000 filas, 1,05× lo de antes; página de 1.000, 1,27× (+20 ms), por encima del límite de 1,2×. Lo aceptó el orquestador, porque ordenar por la fecha vigente obliga a leer las versiones.
- Cobertura: `corregir.ts` al 100 %; backend, en los archivos tocados, mínimo 92 % de ramas; frontend, líneas tocadas, 93,7 % de sentencias y 91,6 % de ramas.
- Capturas con datos sintéticos: `compras.png` y `compras-movil.png` rehechas; nuevas, `compras-corregir.png` y `ventas-excluida.png`.

## Al desplegar
1. Migración 0114 primero. Con la versión anterior en marcha es seguro: lo que escriba queda vacío.
2. Después, el worker. Un worker anterior no genera con correcciones (otra huella).
3. Después, backend y frontend juntos. `actualizar.sh` reinicia todo junto.
4. Tras la primera corrección no se vuelve a la versión anterior: perdería el TC y dejaría los soles recalculados.
5. Revisar el primer envío real con una compra corregida: no está comprobado que SUNAT lo acepte (P-2).

## Pendiente
- PR y CI: los abre el orquestador. B13 queda `[ ]` hasta que el CI esté en verde.
- Sin verificar: PostgreSQL 17 y el CI (con el PR); táctil y lector de pantalla reales; SUNAT real (P-2).
- P-10, spec aparte tras la 058b: una compra en otra moneda, o en USD sin TC, hace fallar la descarga del SIRE. Mientras, el TC que falte se completa en SUNAT (Anexo 10).
- Anteriores a la 058b, sin tocar (notas de `ESTADO.md`): `fechaCorta` escribe «5/1/2027» en el diálogo y el historial, y «05/01/2027» en el previo; el previo de un periodo futuro dice «Revisa los datos: la solicitud no es válida.», sin motivo.
- Límite de la guía: volver al TC original devuelve los soles del SIRE, salvo que una edición, clasificación o sugerencia haya movido montos; ahí pueden diferir en céntimos. «Deshacer» devuelve lo exacto. Con un TC anterior menor de 1.000, los dólares pueden variar céntimos.
- Revisar: un RUC con dígito verificador válido, fuera de `fixtures/rucs-prueba.json`, aparece en 184 archivos de `main` (preexistente; B10).
