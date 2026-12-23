# Spec 058 · Grilla de compras: columnas, totales y correcciones

Estado: borrador
Nivel de riesgo: **A** — (1) sí: la fecha y el tipo de cambio (TC) van al archivo de SUNAT y al IGV; (3) sí: un TC mal aplicado no se nota; (4) sí: monedas, filtros y re-descarga.
Cubre: RF-176, RF-177 (cambia RF-066), RNF-052 · HU-14, HU-16, HU-17 · Origen: contador, §1.2, §1.4 y §1.6

## Objetivo
Ver más datos en la grilla, corregir fecha y TC sin perder lo que trajo SUNAT, y que toda exclusión nueva diga por qué.

## Código actual
Ya existen el vencimiento editable (043) y el TC bajo «Moneda». Fecha y TC solo están en `compra`, inmutable, y el resumen usa un único TC para «Original» y «Vigente».

## Alcance
**Entrega 1 · Ver y excluir**
- **R-1 · Columnas** calculadas en el servidor; sin dato, «—»:
  - Vencimiento y TC (solo USD): de la versión vigente.
  - Total S/: en USD, conversión por componente (010).
  - Glosa: primer ítem del XML vigente, no simulado, y «y N más».
  - Estado: Excluida; Con observación (tiene hallazgos); OK.
  - Origen: A mano; SUNAT; SUNAT · corregida (fecha, TC o montos distintos de la versión 1).
- **R-2 · Totales al pie** por columna de monto, en soles, de todo lo filtrado aunque no esté cargado. Los calcula el servidor con `Money`. Las excluidas solo suman en su vista. Una fila USD sin TC no suma y se avisa.
- **R-3 · Ordenar** por cualquier columna y **ocultar** las no fijas (P-6).
- **R-4 · Motivo obligatorio** (1 a 200 caracteres, no solo espacios) al excluir una fila o un lote, también en la API. Aceptar R-GP, que hoy excluye sin motivo, escribe «Gasto personal (R-GP): <palabra>». Descartar una agregada no lo pide (014 DU-16).

**Entrega 2 · Corregir**
- **R-5 · Fecha y TC** se editan como celdas y se guardan con la fila: una versión, un deshacer (015 P-3). `compra` conserva el original; lo corregido va en la versión (migración).
- **R-6 · Validación:** fecha hasta el último día del periodo; TC mayor que cero, hasta 3 decimales y solo en USD.
- **R-7 · Efectos:** reglas, tasas de IGV (053), cuadre, orden, resumen, IGV estimado (026), Excel y archivo usan el valor **vigente**; «Original», el original (sin TC original, la fila suma solo en «Vigente»). Los montos en USD no cambian.
- **R-8 · Rastro:** el Historial muestra antes → después, autor y fecha; la auditoría registra la operación, sin valores (017 D-4, D-5).
- **R-9 · Re-descarga:** compara con la versión 1 y no pisa la corrección (014 D-18).

## Fuera de alcance
- Forma de pago y detracciones (065); CUO (068); ventas (059); qué errores bloquean (D-1, 061); fuente automática del TC (D-11); corregir fecha o TC en lote.

## Criterios de aceptación
- [ ] CA-1: factura 100.00 + 18.00; nota de crédito −50.00 − 9.00; factura USD 100.00 + 18.00 con TC 3.700; excluida de 236.00 → al pie: base 420.00, IGV 75.60, total 495.60; en «Excluidas», 236.00.
- [ ] CA-2: sin filtros, el pie es igual a «Vigente» del resumen en sus 11 casilleros.
- [ ] CA-3 (R-1): cada columna con y sin dato; una fila corregida y deshecha vuelve a «SUNAT».
- [ ] CA-4 (R-4): sin motivo o con espacios, 400 y nada escrito (fila y lote); un lote de 12 lo guarda en las 12; R-GP «zapatilla» deja el suyo.
- [ ] CA-5 (P-4): una exclusión antigua sin motivo dice «Sin motivo registrado», no bloquea el archivo y se puede restaurar y rehacer.
- [ ] CA-6: USD 118.00, TC de 3.700 a 3.750 → Total S/ de 436.60 a 442.50; resumen: original 436.60, vigente 442.50, diferencia +5.90; el archivo lleva `3.750`.
- [ ] CA-7: base 100.00 e IGV 10.50 en 202701; fecha de 2027-01-05 a 2026-12-28 → se van R-MIX y el error `IGV`, y el archivo lleva `28/12/2026`. Al deshacer, vuelven.
- [ ] CA-8: en 202701 se rechazan, sin crear versión, la fecha 2027-02-01, un TC en PEN, un TC 0 y uno con 4 decimales.
- [ ] CA-9: tras corregir, `compra` y la versión 1 no cambian, y el Historial muestra ambos valores con una sola `compra.operacion`.
- [ ] CA-10: re-descargar lo mismo da 0 nuevas y 0 distintas, y la corrección sigue.
- [ ] CA-11: estado, permiso, versión obsoleta y compra ajena responden como editar hoy (014 D-2, D-9).
- [ ] CA-12: con 5.000 filas, carga < 2 s (RNF-031), totales < 1 s y ordenar < 500 ms.
- [ ] CA-13: a 1366 y 390 px solo se desplaza la grilla, con el pie alineado (038).
- [ ] Casos reales: San Juan ISC, mixta 21.48/1.61, redondeo USD y zapatilla.

## Dependencias
- Specs: las citadas, todas hechas. Externas: XML reales (glosa) y datos de SUNAT (P-2, P-3).

## Preguntas abiertas (recomendación entre corchetes)
- **P-1 · Partir (usuario):** (a) 058a = entrega 1 y 058b = entrega 2; (b) una sola. [(a): unas 8 y 9 tareas.]
- **P-2 · ¿SUNAT acepta en el reemplazo una fecha o un TC distintos de su propuesta? (usuario, con un caso real):** el formato lleva ambos, pero el repo no dice si los contrasta; el TC tiene además un Anexo 10 aparte. (a) Enviarlos con aviso; (b) enviar el original; (c) esperar la respuesta. [(c) para la entrega 2; si acepta, (a).]
- **P-3 · ¿Los montos USD del SIRE vienen en dólares o en soles? (usuario, en un archivo real, sin compartir cifras):** 014 no lo confirmó; la app supone dólares. (a) Dólares; (b) soles: resumen e IGV estimado ya estarían mal. [Confirmarlo antes de aprobar; si es (b), otra spec primero.]
- **P-4 · Motivo (usuario):** 014 D-6 y 015 D-8 y D-10 lo dejaron opcional; RF-177 lo cambia. Antiguas: (a) quedan marcadas; (b) bloquean el archivo. Lote: (c) un motivo; (d) uno por fila. [(a) y (c).]
- **P-5 · Glosa (contador):** (a) del XML, solo lectura; (b) nota a mano; (c) esperar a 054 o 055. [(a).]
- **P-6 · Columnas (usuario):** 015 P-8 decidió «todas visibles». (a) Ocultables y recordadas en el navegador; TC, Glosa y Origen, ocultas al inicio; (b) todas visibles. [(a): la grilla ya mide unos 2.670 px.]
- **P-7 · Totales al pie (contador):** (a) lo filtrado, en soles; (b) todo el periodo; (c) lo filtrado, por moneda. [(a).]
