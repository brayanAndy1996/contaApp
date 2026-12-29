# Spec 060 · Exportaciones, IVAP y descuentos en ventas

Estado: aprobada (2026-12-28), con la opción (a) en P-1 a P-5; P-3 (c), P-6, P-7 y P-8 del mismo día
Nivel de riesgo: **A** — (1) sí: cambia lo declarado; (3) sí: un monto en otra columna no se nota; (4) sí: notas, USD, prorrata y versiones.
Cubre: RF-179 · cambia RF-131 (retira R-2b de la 026) · HU-11, HU-25, HU-35

## Objetivo
Hoy una venta con exportación, IVAP o descuento hace rechazar **toda** la descarga o importación (041 P-2, 044 P-7). Que entren, cada monto en su columna.

## Alcance

| Columna del SIRE | Trato | Anexo 3 |
|---|---|---|
| Valor Facturado Exportación | Entra y suma | 14 |
| Dscto BI, Dscto IGV / IPM | Entran en negativo y suman | 16, 18 |
| BI Grav IVAP, IVAP | Entran y suman | 22, 23 |
| Valor FOB Embarcado, Valor OP Gratuitas | Solo se ven en lupa y Excel; no suman ni se corrigen | No van (SUNAT completa 34 a 40) |
| Nro Final (Rango) | Rechaza todo, como hoy (P-4) | 10, vacío |

**060a · Modelo, pantalla y archivo** (migración 0116)
- **R-1 · Cuadre exacto:** total = base + descuento de base + IGV + descuento de IGV + exportación + exonerada + inafecta + ISC + base IVAP + IVAP + ICBPER + otros.
- **R-2 · Signos:** una nota de crédito va toda en negativo. Un descuento positivo bloquea (H-043-8); lo demás avisa, como en 059b.
- **R-3 · Nota de crédito de un periodo anterior:** campo 16 = base + su descuento; 18 = IGV + su descuento; 15 y 17, 0.00. Así vale llegada en descuentos o escrita a mano en base (043 R-5), y descargarla no la señala distinta. Exportación e IVAP siguen en 14, 22 y 23.
- **R-4 · IGV:** la base con su IGV y el descuento con el suyo se validan por separado (053, ±0.01); en una nota de crédito de un periodo anterior se valida la suma, que es lo que lleva el archivo (P-6). Un descuento de base sin descuento de IGV avisa, no bloquea (P-7). El IVAP, aparte (P-5).
- **R-5 · Cliente:** con exportación mayor que 0, los campos 11 a 13 son opcionales (043 C-3).
- **R-6 · Pantallas:** alta, corrección, historial, resumen y Excel llevan las 5 columnas; grilla y resumen, solo si el periodo las usa. Corregir exige los 12 componentes: si falta uno, 400, nunca 0.00. «Poner en 0.00» y «Volver al original» los incluyen.
- **R-7 · IGV y prorrata:** el IGV y las gravadas restan sus descuentos. El IVAP no suma al IGV. R-2b sigue hasta la 060b.
- **R-8 · Lupa:** compara base e IGV con su descuento. Exportación e IVAP, «sin comparar»: el lector de XML no los totaliza.
- **R-9 · Rechazo por rango:** «La propuesta trae comprobantes agrupados por rango (columna «Nro Final (Rango)»), que ContApp aún no maneja. No se guardó nada.»

**060b · Prorrata** (sin migración)
- **R-10:** un mes SIRE toma sus exportaciones; se retiran R-2b y sus dos avisos.
- **R-11 · Sin doble conteo:** el mes ingresado a mano sigue ganando **entero** (026 R-5). Si el SIRE trae exportaciones, avisa: «El SIRE ya trae las exportaciones de este mes. Compara y, si corresponde, quita el ingreso a mano.»
- **R-12 · IVAP:** su base cuenta como no gravada, en el denominador (P-3).

## Datos existentes y despliegue
- Las 5 columnas nacen en 0.00 en `venta` y `venta_version`, sin reescribir filas. En las del SIRE es cierto: el lector rechazaba otro valor. FOB y gratuitas, solo en `venta`, quedan «sin dato».
- Una exportación escrita a mano como «inafecta» no se reclasifica: la corrige el contador. Si llega del SIRE, sale distinta, no duplicada.
- Archivos y huellas anteriores no cambian. Un periodo generado o enviado se reabre para recibir datos.
- El coeficiente se calcula al leer: cambia en cada ventana con datos nuevos. Meses declarados y prorrata usada, no.
- Con estas columnas en uso no se vuelve atrás: la versión anterior escribiría 0.00.

## Fuera de alcance
- **IVAP en compras** (a la 064): el Anexo 11 lo mezcla en «no gravadas» y «otros»; reconocerlo exige leer el tributo 1016 del XML. No cambia montos ni archivo.
- Inafectas (063); liquidar el IVAP y casillas del 621 (064, D-10); corregir ventas USD (072); estas columnas en el cruce con SOL.

## Criterios de aceptación
202610: F001-1, 1000.00 + 180.00; F001-2, exportación 2000.00; F001-3, IVAP 500.00 + 20.00; B001-1, exonerada 300.00; FC01-1, nota de una factura de 202609, descuentos −100.00 y −18.00. Otros 11 meses, 0.00.

**060a**
- [ ] CA-1: descargar o importar → resumen: base 1000.00 y −100.00; IGV 180.00 y −18.00; exportación 2000.00; IVAP 500.00 y 20.00; total 3882.00. IGV de ventas estimado, 162.00.
- [ ] CA-2: archivo: F001-2, 2000.00 en 14 y 26; F001-3, 500.00 y 20.00 en 22 y 23; FC01-1, −100.00 en 16, −18.00 en 18 y 0.00 en 15 y 17. A mano, en base e IGV, da la misma línea.
- [ ] CA-3: corregir F001-2 a 2500.00 → 1 modificada, impacto en IGV 0.00, sin «Aceptar propuesta»; volver al original → 2000.00. Con 7 montos, 400 y nada escrito.
- [ ] CA-4: bloquean un descuento positivo, un descuento de IGV de −18.02 (−18.01 cuadra) y un total que difiere en 0.01.
- [ ] CA-5: F001-2 sin cliente se genera; F001-1, no. Una nota de exportación de −200.00 va en el 14, también de un periodo anterior.
- [ ] CA-6: con rango, R-9 y nada guardado; con FOB o gratuitas, el total no cambia.
- [ ] CA-7: tras migrar, filas, huellas y SHA-256 idénticos; descargar lo mismo, 0 nuevas y 0 distintas.
- [ ] CA-8: Excel con las 7 columnas; otro estudio, 404; 5.000 filas en < 2 s.
- [ ] CA-9: el PVSIRE da `válido` a un ZIP sintético con 14, 16, 18, 22 y 23.

**060b**
- [ ] CA-10: coeficiente de 202610, de 75.00 % a 78.38 % (2900.00 / 3700.00), con P-3 (c).
- [ ] CA-11: 202610 a mano → cuenta solo lo manual, con aviso; al quitarlo, el SIRE. Un mes declarado no cambia.
- [ ] Casos reales: boleta 291.

## Dependencias
- Specs: 026, 043, 053, 059; 072 corte 2 (P-2).
- Externas: PVSIRE (lo corre el usuario) y una propuesta real con estas columnas, para comprobar dos supuestos: las notas de periodos anteriores llegan en «Dscto» y en negativo, y «Total CP» suma el IVAP y no las gratuitas. Si el total no es así, la venta «no cuadra» y bloquea.

## Decisiones (el usuario aprobó la opción (a) en P-1 a P-5; P-3 cambió después)
- **P-1 · Cortes:** (a) 060a y después 060b; (b) todo junto. [(a): abre antes la descarga.]
- **P-2 · Exportaciones en USD:** la app las convierte sin saber si ya venían en soles (072 P-1); inflaría el coeficiente. (a) La 060b espera al corte 2 de la 072; (b) sale antes, con aviso. [(a)]
- **P-3 · IVAP en la prorrata mientras falte D-12:** (a) no cuenta, con aviso de supuesto; (b) sin coeficiente si hay IVAP; (c) como no gravada. [(c), cambiada el 2026-12-28 tras la respuesta del contador (D-12). Antes de usarla con clientes, él entrega el art. 6 de la Ley 28211.]
- **P-4 · Rango final:** aceptarlo contradice la 043 (F-4) y toca numeración y cruce. (a) Seguir rechazando; (b) otra spec. [(a), hasta ver un caso real.]
- **P-5 · IVAP distinto del 4 % de su base (±0.01):** tasa por confirmar con el contador. (a) Avisar; (b) bloquear. [(a)]
- **P-6 · Notas de un periodo anterior (2026-12-28):** (a) validar base + descuento contra IGV + descuento de IGV; (b) cada parte. [(a): la misma línea no puede aceptarse o bloquearse según el reparto.]
- **P-7 · Descuento de base sin descuento de IGV (2026-12-28):** (a) avisar; (b) bloquear. [(a)]
- **P-8 · Versiones del archivo (2026-12-28):** un TXT idéntico crea versión nueva si cambian las modificadas, excluidas o agregadas. Limita 012b P-5 y D6 a «sin cambios»; vale para compras y ventas.
- **Textos (2026-12-28):** el usuario pidió corregir aquí el aviso de la prorrata (T11) y el error de importar compras, que nombrará la columna (T22, T23).
