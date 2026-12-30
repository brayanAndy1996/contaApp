# Cierre 060a · Exportaciones, IVAP y descuentos en ventas

En `main` (ef8a79d2, PR #44), con el CI en verde.

## Qué quedó (2026-12-28)
- Descargar o importar ventas con exportación, IVAP y descuentos: cada monto entra en su columna y llega a su campo del archivo (14, 16, 18, 22 y 23).
- FOB y gratuitas solo se ven en la lupa y el Excel. Una propuesta con rango se sigue rechazando, con su motivo (P-4).
- Alta, corrección, historial, resumen, grilla, lupa y Excel con las columnas nuevas. Corregir exige los 12 montos.
- Notas de crédito de periodos anteriores: se valida la suma de base y descuento (P-6).
- Descuento de base sin descuento de IGV: aviso, sin bloquear (P-7).
- Versión nueva si cambian las filas corregidas, excluidas o agregadas, aunque el TXT sea idéntico, en compras y ventas (P-8).
- El error de importar compras nombra la columna que ContApp aún no maneja.
- Migración 0116, sin reescribir filas. Siguiente libre: 0117.

## Criterios
- CA-1 a CA-8: cumplidos (`resultados.md`).
- CA-9: cumplido. El usuario validó el ZIP sintético en el PVSIRE: «válido» (2026-12-29).
- CA-10 y CA-11: 060b.

## Hallazgos
- H-060-1 a H-060-4, H-060-6, H-060-7, A-1 y A-2: corregidos.
- H-060-6 (alta) venía de la 012b: tras reabrir y excluir una fila nueva, «Aceptar propuesta» seguía adelante con «0 excluidas».
- Aceptados: H-060-5 (la migración puede abortar si coincide con una generación; se repite) y A-4.
- A-3 («-» en el rango): espera una propuesta real.

## Al desplegar
1. Sin generaciones ni descargas en curso: migración → backend y frontend juntos → worker al final.
2. Recargar las pestañas abiertas.
3. Un periodo reabierto para excluir algo y generado antes de esta versión: reabrir y generar otra vez antes de «Aceptar propuesta».
4. Vuelta atrás: solo si nadie usó las columnas nuevas ni hay trabajos con `rango_no_soportado`. Pasos en la guía 21.

## Supuestos sin comprobar con una propuesta real
- Las notas de periodos anteriores llegan en «Dscto» y en negativo.
- «Total CP» suma el IVAP y no las gratuitas. Si no es así, la venta «no cuadra» y bloquea.

## Pendiente
- 060b: exportaciones e IVAP en la prorrata. Va después del corte 2 de la 072. El contador entrega el art. 6 de la Ley 28211 antes de usarla con clientes.
- Posible 500 en la prorrata con un IGV de compras de más de 12 enteros (`ESTADO.md`).
- El arreglo del ancho del resumen y H-060-7 son posteriores a la suite E2E completa; se repitieron los flujos de exportación, archivo y envío (18 de 18).
