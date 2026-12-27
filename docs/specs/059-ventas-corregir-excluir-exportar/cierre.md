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
- 059b: aprobada (P-2 y P-5), por planificar, después de la 058b. Migración 0115 (la 058b usa la 0114).
- Fuera de la 059 (spec): avisar al excluir solo la nota, o al quitar una factura a mano.
- Notas de más de 10 por venta: el diálogo nombra 10 y cuenta el resto («y N más»).
- Capturas de la guía de ventas: pendientes.
- Sin verificar: CA-6 a CA-13 (059b); PostgreSQL 17 y el CI (con el PR); SOL y SIRE reales; táctil y lector de pantalla reales.

## 059b · Corregir ventas y «Poner en 0.00» (2026-12-27)

Estado: hecha, a falta de fusionar el PR. El CI en verde está pendiente, así que C14 sigue sin marcar.

### Qué entrega
- Corregir los montos de una venta en soles: 7 campos, y el total es la suma. La venta queda marcada «Corregida» (P-2).
- «Poner en 0.00» para ventas anuladas o de baja. La venta sigue en el archivo, con todos sus montos en 0.00. Avisa de las notas vigentes que la afectan (P-5, P-8).
- «Volver al original» e «Historial» de versiones. El historial también se ve en solo lectura.
- Avisos sin bloqueo: nota en positivo, y factura o boleta en negativo (P-10).
- Insignias «Corregida» e «IGV no cuadra». Excel con la columna «Versión».
- La `venta` original no cambia. Cada corrección, cero o vuelta al original es una fila nueva en `venta_version` (migración 0115). La Auditoría guarda `venta.corregida` con periodo y acción, sin montos.

### Orden de despliegue
1. Migración 0115 (`venta_version`). No cambia ninguna venta. Con la versión anterior en marcha es seguro.
2. Worker. Tiene cambios de código de C10 (H-059b-1 y H-059b-5). Un worker anterior no genera con correcciones: la huella cambia y sale `resumen_cambiado`.
3. Backend y frontend, juntos.
4. Tras desplegar, recargar las pestañas abiertas. Una pestaña antigua no abre la Auditoría que tenga `venta.corregida`.

### Vuelta atrás (R-3)
- Solo es segura si `venta_version` está **vacía**. «Ninguna venta corregida» no basta.
- Motivo: con versiones ya devueltas al original, la app anterior no puede quitar esa venta manual (la FK lo impide), y su Auditoría no abre la página con `venta.corregida`.
- Para comprobarlo, contar las filas como superusuario. Con RLS forzada, otro rol ve 0 y creería que la tabla está vacía.
- Con correcciones, la app anterior generaría con los montos originales **sin avisar**.

### Hallazgos
- H-059b-1 a H-059b-5: corregidos en C10 (`HALLAZGOS.md`).
- R-1, R-4, R-5 y R-7 de la revisión final: corregidos. R-3: corregido en el plan y aquí.
- Abiertos, ajenos a la 059b: R-2 (prueba intermitente de la 034) y R-6 (`docContraparte`, de la 043). Están en `HALLAZGOS.md`.

### Verificación
- Lint, typecheck y build en verde. Suite completa una vez, en C11 (Node 24, PostgreSQL 16).
- Fallos conocidos: E2E `correo:226` y `cuenta-segura:138`; aislamiento `credencial-r1a.adv:150`.
- CA-6 a CA-13: contrastados con pruebas y con el código (C11 y C13).

### Sin verificar: primer envío real pendiente
- Nada de esto se ha probado con un archivo aceptado por SUNAT ni con SIRE real.
- Tampoco: CI con el PR, PostgreSQL 17, cobertura, táctil y lector de pantalla reales, XML real.

### Pendiente
- CI en verde con el PR. Después, marcar C14.
- Primer envío real: comprobar que SUNAT acepta los montos corregidos.
- R-2 y R-6: ver «Hallazgos».
- Revisar aparte: algunos RUC con dígito válido, ya en `main`, parecen de entidades reales (revisión C13, punto 8). Son anteriores a la 059b.
- La vuelta atrás del curso (`docs/curso/11-ventas-y-correlatividad.md`, línea 386) sigue con la condición vieja. Corregirla y regenerar su `contenido.js`.
