# Cierre 058a · Grilla de compras: ver y excluir

## Qué quedó (2026-12-26)
- Columnas nuevas, con «—» sin dato: vencimiento, tipo de cambio (solo en USD), glosa (primer ítem del XML, «y N más»), estado y origen. Se ocultan y se recuerdan por navegador; tipo de cambio, glosa y origen empiezan ocultas (R-1, P-6).
- Orden en el servidor por cualquier columna, con cursor que lleva orden y sentido. Los vacíos van al final; los empates, por fecha, serie, número e id (R-3).
- Totales al pie de lo filtrado, aunque no esté cargado, con el cálculo del resumen. Las excluidas suman solo en su vista; las «por confirmar» se convierten y se avisa cuántas son; sin tipo de cambio no suman y se avisa (R-2). Ruta `GET …/compras/totales`.
- Motivo obligatorio al excluir fila o lote, también en la API: de 1 a 200 caracteres, sin ser solo espacios ni caracteres invisibles (R-4, H-058-2). R-GP escribe «Gasto personal (R-GP): <palabra>». Las exclusiones antiguas dicen «Sin motivo registrado» y no bloquean.
- Sin migración.

## Criterios
- Cumplidos: CA-1 a CA-5, CA-12 (al excluir y en los totales), CA-13 y los casos reales de R-GP y de ISC. Evidencia en `resultados.md`.
- Quedan para la 058b: CA-6 a CA-11, CA-12 al corregir fecha o TC, y los casos reales de mixta y de redondeo en USD.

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
1. Sin migración. La 0114 sigue libre para la 058b.
2. Backend y frontend juntos, porque el motivo pasa a ser obligatorio: una pestaña vieja que excluya sin motivo recibe 400 y se recarga (plan, «Exclusiones antiguas y despliegue»).

## Pendiente
- 058b, en espera de P-2 (usuario) y de P-8 y P-9 (contador). Lista en `tasks.md`.
- Nota para la 058b: con una fila del SIRE sin TC y marca `PEN` (hoy imposible), el pie la suma y `resumirCompras` no, porque descarta la fila si la versión 1 no convierte.
- Capturas viejas de la guía (`docs/guia/web/img/compras.png` y `compras-movil.png`): rehacerlas con la 058b.
- Observaciones que no bloquean:
  - En acciones masivas, un rechazo distinto de `version_obsoleta` actualiza el pie, pero no esa fila.
  - El motivo de exclusión de ventas admite solo caracteres invisibles (`packages/shared/src/ventas/exclusion.ts`). Lo lee la 059.
  - `<fecha>` sin escapar en la guía web (preexistente).
