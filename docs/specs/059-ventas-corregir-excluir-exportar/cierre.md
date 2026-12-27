# Cierre 059a · Ventas: excluir y exportar

## Qué quedó (2026-12-27)
- Excluir cualquier venta del SIRE (P-1), con motivo de 1 a 200 caracteres (regla de compras). Una agregada a mano se quita, no se excluye.
- Numeración: la excluida cuenta como presente («Numeración completa · 1 excluida: F001-11»). Diálogo y previo avisan del salto ante SUNAT.
- Cruce con SOL: la excluida no sale como faltante; la tarjeta muestra «Emitidas y excluidas por ti: N» (P-4).
- Anuladas y de baja: el diálogo avisa de que van en 0.00 (P-5). El botón «Poner en 0.00» es de la 059b.
- Excel del periodo entero, sin filtros: hojas «Ventas» y «Excluidas»; montos tal como llegaron; en USD, «Sin comprobar».
- Aviso de notas (P-6): una nota vigente que modifica una venta excluida avisa en el diálogo y en el previo, sin bloquear ni cambiar sumas.
- Sin migración; ninguna venta se reescribe. La nota [059] de `ESTADO.md` queda resuelta (CA-3).

## Criterios
- Cumplidos: CA-1 a CA-5, CA-14 y la boleta 291 (evidencia en `resultados.md`, T7).
- Quedan para la 059b: CA-6 a CA-13. Del CA-13 se midió el Excel de 5.000 filas: 206 a 228 ms (límite, 2 s).

## Hallazgos
- H-059-1 (baja): una excluida que SOL listaba dos veces contaba dos veces.
- H-059-2 (baja): un motivo de U+FFFE o U+FFFF salía vacío en el Excel.
- Corregidos en T6 y revisados en T10 (`HALLAZGOS.md`).
- R-1 a R-4 (revisión final, T9). R-1 (media): la guía decía que la excluida se restauraba «cuando llegue corregida», y no es así. R-2 a R-4: textos y comentarios. Corregidos en `ee29b091`.
- Ninguno abierto.

## Decisiones del usuario
- P-1 (2026-12-26): excluir cualquier venta del SIRE, sabiendo que deja fuera ventas válidas.
- P-2 (2026-12-27): corregir cualquier venta en soles, marcada «corregida» (059b).
- P-3 (2026-12-26): cortes en 059a y 059b.
- P-4 (2026-12-26): tarjeta de SOL con «Emitidas y excluidas por ti».
- P-5 (2026-12-27): anuladas o de baja, avisar y ofrecer «Poner en 0.00» (059b).
- P-6 (2026-12-26): aviso de notas en el diálogo y el previo, sin bloquear.

## Verificación
- Sobre `ee29b091`. La rama ya contenía `origin/main`: no hubo mezcla nueva.
- Lint, typecheck y build: 14, 24 y 13 tareas en verde.
- Unitarias: `shared` 5403; dominio 4936 (3 `todo`; las de tiempo van en `test:rendimiento`).
- H-059-1 y H-059-2: 13 pruebas de integración en verde.
- E2E de 7 flujos (`ventas-excluir`, `ventas`, `cruce-sol`, `archivo`, `prorrata`, `grilla-058`, `grilla-compras`), con correo en consola y sin trazas: 43 pasan.
- Suite completa en T7: 144 E2E pasan; 2 fallos conocidos, ajenos a la 059.
- Entorno: Node 24, PostgreSQL 16 y Redis locales.

## Al desplegar
1. Sin migración.
2. Worker primero; después backend y frontend juntos.
3. Una pestaña abierta antes del despliegue recibe 400 si excluye con un motivo solo invisible. Si su previo trae el aviso de notas, muestra «Ocurrió un error. Inténtalo de nuevo.»: hay que recargar la página, reintentar no basta. Volver atrás no daña nada.

## Pendiente
- 059b: aprobada (P-2 y P-5), por planificar, después de la 058b. Migración 0114, o 0115 si la 058b llega antes.
- Fuera de la 059 (spec): avisar al excluir solo la nota, o al quitar una factura a mano.
- Notas de más de 10 por venta: el diálogo nombra 10 y cuenta el resto («y N más»).
- Capturas de la guía de ventas: pendientes.
- Sin verificar: CA-6 a CA-13 (059b); PostgreSQL 17 y el CI (con el PR); SOL y SIRE reales; táctil y lector de pantalla reales.
