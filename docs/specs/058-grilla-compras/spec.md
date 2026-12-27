# Spec 058 · Grilla de compras: columnas, totales y correcciones

Estado: 058a hecha (2026-12-26); 058b aprobada (usuario, 2026-12-27)
Nivel de riesgo: **A** — (1) sí: fecha y tipo de cambio (TC) van a SUNAT y al IGV; (3) sí: un TC mal aplicado no se nota; (4) sí: origen, monedas y re-descarga.
Cubre: RF-176, RF-177 (cambia RF-066), RNF-052 · HU-14, HU-16, HU-17

## Objetivo
Ver más datos, corregir fecha y TC sin perder el original y que toda exclusión diga por qué. Hoy los montos están en soles, salvo en agregadas «por confirmar» (072); fecha y TC solo existen en `compra`, inmutable.

## Alcance
**058a · Entrega 1 · Ver y excluir** (aprobada; `plan.md` y `tasks.md`)
- **R-1 · Columnas** nuevas; sin dato, «—». Sin «Total S/»: «Total» ya está en soles.
  - Vencimiento y TC (solo USD).
  - Glosa: primer ítem del XML no simulado «y N más».
  - Estado: Excluida; Con observación (hallazgos, o montos por confirmar o revisar); OK.
  - Origen: A mano; SUNAT; SUNAT · corregida (montos distintos de la versión 1; fecha y TC, desde la 058b).
- **R-2 · Totales al pie** de todo lo filtrado, aunque no esté cargado, con el cálculo del resumen. Las excluidas solo suman en su vista; las «por confirmar», convertidas y con aviso de cuántas son; una sin TC no suma y se avisa.
- **R-3 · Ordenar** por cualquier columna y **ocultar** las no fijas (P-6).
- **R-4 · Motivo obligatorio** (1 a 200 caracteres, no solo espacios) al excluir fila o lote, también en la API. R-GP escribe «Gasto personal (R-GP): <palabra>». Descartar una agregada no lo pide.

**058b · Entrega 2 · Corregir** (`plan-058b.md` y `tasks-058b.md`)
- **R-5 · Fecha y TC** se guardan con la fila: una versión, un deshacer (015 P-3). `compra` conserva el original (migración).
- **R-6 · Validación:** fecha de 2000-01-01 a fin del periodo; TC de 1.000 a 9.999, hasta 3 decimales (Anexo 11), solo en USD. Con menos de 1.000, el redondeo haría perder céntimos al volver a corregir.
- **R-7 · Corregir el TC.** Antes de guardar se ve cada monto, antes → después:

| Fila USD | Efecto |
|---|---|
| Del SIRE con TC, o agregada en soles | Recalcula (P-8): soles ÷ TC anterior = dólares a 2 decimales; × TC nuevo, por componente; total = suma |
| La misma, con los soles corregidos a mano (cambió la suma de sus columnas) o confirmados («Ya están en soles», «Dejar los soles como están») desde la última conversión; lo deshecho no cuenta | Obliga a elegir «Recalcular los soles» o «Dejar los soles como están» (P-11) |
| Del SIRE sin TC (en dólares; hoy no entra, P-10) | Obliga a elegir «Convertir a soles» o «Ya están en soles» |
| «Por confirmar» o «por revisar» | Se rechaza: primero se confirma la moneda (072) |

- **R-8 · Marca (072 R-3):** corregir el TC escribe `PEN`; corregir la fecha no saca a la fila de «por confirmar» ni «por revisar». Sin marca, la moneda se decide con el TC **original**: la BD no admite un TC corregido sin marca.
- **R-9 · Corregir la fecha:** reevalúa reglas y tasas (053); no toca TC ni montos. Avisa sin bloquear si el IGV deja de cuadrar y, en USD salvo notas y si no se corrige también el TC, «revisa el TC» (P-9).
- **R-10 · Efectos:** cuadre, resumen, IGV estimado, Excel y archivo usan lo **vigente**; «Original», la versión 1. Sin TC original, suma solo en «Vigente». El previo avisa, sin bloquear, de cada fila del SIRE con fecha o TC distintos de la propuesta (P-2).
- **R-11 · Rastro:** Historial con antes → después; auditoría sin valores (017 D-4). La re-descarga no pisa la corrección (014 D-18).

## Fuera de alcance
065, 068, 059; qué errores bloquean (061); fuente del TC (D-11); corregir en lote; P-10.

## Criterios de aceptación
**058a**
- [x] CA-1: factura 100.00 + 18.00; nota −50.00 − 9.00; USD del SIRE 370.00 + 66.60; excluida de 236.00 → pie 420.00, 75.60 y 495.60; en «Excluidas», 236.00. Con una «por confirmar» de 100.00 + 18.00 y TC 3.750: 795.00, 143.10, 938.10 y «1 por confirmar».
- [x] CA-2: sin filtros (en pantalla, «Con IGV» más «Sin IGV»), el pie es igual a «Vigente» del resumen en sus 11 casilleros, también con filas por confirmar o sin TC.
- [x] CA-3: cada columna, con y sin dato; al deshacer, el origen vuelve a «SUNAT».
- [x] CA-4: sin motivo o con espacios, 400 y nada escrito; un lote de 12 lo guarda en las 12; R-GP deja el suyo.
- [x] CA-5 (P-4): una exclusión antigua dice «Sin motivo registrado» y no bloquea.
- [x] CA-12: estado, permiso, versión obsoleta y compra ajena, como editar hoy (014); aquí, al excluir y en los totales.
- [x] CA-13: con 5.000 filas, carga < 2 s, totales < 1 s y ordenar < 500 ms; a 390 px solo se desplaza la grilla.
- [x] Casos reales: zapatilla (motivo de R-GP) y San Juan (ISC en el pie).

**058b**
- [x] CA-6 (P-8): SIRE 370.00 + 66.60, TC de 3.700 a 3.750 → 375.00 + 67.50; resumen 436.60, 442.50 y +5.90; aviso en el previo; archivo con `3.750`. Agregada 375.11 + 67.54, de 3.750 a 3.700 → 370.11 + 66.64; de vuelta, 442.65.
- [x] CA-7: SIRE sin TC, 100.00 + 18.00, TC 3.750 → sin elegir, nada escrito; «Convertir», 375.00 + 67.50; «Ya están en soles», igual. Deshacer la deja sin TC y en dólares.
- [x] CA-8: en una «por confirmar» o «por revisar», el TC se rechaza y la fecha se guarda; sigue en su lista.
- [x] CA-9: base 100.00 e IGV 10.50 en 202701; fecha de 2027-01-05 a 2026-12-28 → se van R-MIX y el error `IGV`; archivo con `28/12/2026`. En USD, sale el aviso; TC y montos no cambian.
- [x] CA-10: en 202701 se rechazan, sin versión nueva, la fecha 2027-02-01, un TC en PEN y los TC 0, 0.375, 10.000 y 3.7501.
- [x] CA-11: tras corregir, `compra` y la versión 1 no cambian; re-descargar da 0 nuevas y 0 distintas.
- [x] CA-12, al corregir fecha y TC.
- [x] CA-14 (P-11): SIRE 370.00 + 66.60 con TC 3.700, soles editados a 375.00 + 67.50; TC a 3.750 → sin elegir, nada escrito; «Dejar», 375.00 + 67.50; «Recalcular», 380.06 + 68.40. Tras «Dejar» o «Ya están en soles», el siguiente cambio de TC vuelve a pedir elegir; tras «Recalcular», no.
- [x] Casos reales: mixta 21.48/1.61 y redondeo USD.

## Dependencias
072 corte 1 en `main`; XML reales (glosa); primer envío real (P-2).

## Decisiones (usuario, 2026-12-26)
- **P-1 · Partir:** 058a = entrega 1 y 058b = entrega 2.
- **P-4 · Motivo:** obligatorio; cambia RF-066, 014 D-6 y 015 D-8 y D-10. Las exclusiones antiguas quedan marcadas y no bloquean. En lote, un motivo para todas.
- **P-5 · Glosa:** del XML, solo lectura. El contador puede confirmarla después.
- **P-6 · Columnas:** ocultables y recordadas; TC, Glosa y Origen, ocultas al inicio. Cambia 015 P-8 en eso. 2026-12-26: de 1024 a 1440 px quedan fijas solo la casilla, el comprobante y el total (lo que se puede ocultar no cambia).
- **P-7 · Totales al pie:** lo filtrado, en soles. El contador puede confirmarla después.
- **P-10 · Descarga que falla por una compra sin TC o en otra moneda:** spec aparte, tras la 058b. Mientras, el TC que falte se completa en SUNAT (Anexo 10).

## Preguntas abiertas (solo 058b; recomendación entre corchetes)
- **P-2 · Fecha o TC distintos de la propuesta (usuario):** (a) enviarlos con aviso; (b) enviar el original; (c) esperar. [(a), a confirmar en el primer envío real. RS 040-2022: el reemplazo es «para modificarla» (8-A.2.1 c); si el TC no corresponde, el generador «deberá modificar la propuesta» (Anexo 8, nota 4); las inconsistencias son «meramente ilustrativo» (8-A.2.1).] **Aprobada (a)** (usuario, 2026-12-27).
- **P-8 · TC de una fila cuyos soles calculó SUNAT (contador):** (a) recalcula los soles; (b) cambia solo el TC; (c) elige en cada fila. [(a): el campo 27 es el TC «utilizado para la conversión a soles»; con (b) se contradicen.] **Aprobada (a)** (usuario, 2026-12-27).
- **P-9 · Cambiar la fecha en USD (contador):** SUNAT usa el TC de la emisión (en notas, el del documento modificado). (a) Avisar; (b) exigir confirmar el TC; (c) nada. [(a): la app no tiene fuente de TC.] **Aprobada (a)** (usuario, 2026-12-27).
- **P-11 · Corregir el TC cuando los soles ya se corrigieron a mano (usuario y contador):** recalcular los convertiría dos veces (CA-14). (a) Obligar a elegir, solo en esas filas; (b) recalcular siempre y avisar; (c) no recalcular nunca esas filas. [(a): sin elegir no se guarda nada; el resto sigue recalculando solo, como se decidió en P-8.] **Aprobada (a)** (usuario, 2026-12-27). Extendida a los soles confirmados a mano (orquestador, 2026-12-27, B9).
