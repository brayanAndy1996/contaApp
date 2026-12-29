# Plan 060a · Exportaciones, IVAP y descuentos en ventas

Verificado contra `071982f1`. Cubre R-1 a R-9 y CA-1 a CA-9. Migración **0116**.

## Idea
Los componentes pasan de 7 a 12 y son obligatorios en los tipos: quien olvide uno no compila. Huella y comparación solo los nombran si alguno no es 0.00, así lo viejo no cambia.

| BD | Dominio y API | Anexo 3 |
|---|---|---|
| `descuento_base`, `descuento_igv` | `descuentoBase`, `descuentoIgv` | 16, 18 |
| `exportacion` | `exportacion` | 14 |
| `base_ivap`, `ivap` | `baseIvap`, `ivap` | 22, 23 |
| `valor_fob`, `op_gratuitas` (solo `venta`) | `valorFob`, `opGratuitas` | — |

## BD · `0116_venta_exportacion_ivap`
- `venta` y `venta_version`: las 5, `numeric(14,2) NOT NULL DEFAULT 0.00`. El valor constante no reescribe filas (mismo `relfilenode`). FOB y gratuitas, anulables.
- `venta_version_cero_en_cero` y `venta_version_total_es_suma`, con 12 componentes; `venta_version_valida` compara los 5 en `original`.
- `job_registro_motivo_valido` suma `rango_no_soportado` (`NOT VALID`). Hoy una descarga fallida solo muestra «Datos inválidos»: sin motivo propio, R-9 no llega a la pantalla (como la 0105).
- No cambian: RLS; GRANT (INSERT es de tabla; UPDATE sigue en las 6 columnas de la 0101); `venta_inmutable`, que compara la fila entera; índices. No hay vistas SQL.

## Lo anterior queda idéntico (CA-7)
- **Huella `h2`:** `filaVenta` usa su propia lista fija de 8 y agrega los 5, juntos, solo si alguno no es 0.00. T1 congela huellas y SHA-256 con el código actual.
- **Comparación y `propuesta.hash`:** en `campos` no viaja un componente nuevo en 0.00; ausente = 0.00. El backend escribe «0.00» al mostrar la diferencia. FOB y gratuitas no se comparan ni completan.
- **Celda vacía** (hoy pasa): 0.00 en las 5; nulo en FOB y gratuitas.

## Equivalencia de R-3
- **Archivo** (`valores.ts`): en una nota de crédito de periodo anterior, 16 = base + descuento y 18 = IGV + descuento; 15 y 17, 0.00. En las demás, cada monto en su campo. Una suma fuera de rango es error `PATRON`, no excepción.
- **Comparación:** `planificarComplemento` gana un tercer parámetro opcional, que corre solo si algo difiere. `notaEquivalente(periodo)` (`ventas/equivalencia.ts`) descarta base y descuento si suman lo mismo; el IGV, aparte. Solo en esas notas: manda la fecha del modificado guardada y, si falta, la recibida, que es la que `completar` escribirá. Viaja como `modFecha`, fuera de `campos`.

## Dominio
- `igvAceptable` dos veces: base con IGV y descuento con descuento.
- Descuento positivo: `PATRON` en cualquier tipo. Sigue la regla de base o IGV positivos en notas de periodo anterior.
- Exportación mayor que 0 exime del cliente.
- «venta_en_negativo» ignora los dos descuentos. Aviso nuevo del IVAP (4 %, ±0.01): `ivap_no_cuadra` en la vista, `IVAP_NO_CUADRA` en el previo, antes de los saltos.

## Consumidores
| Consumidor | Cambio |
|---|---|
| Lector (`mapeo-ventas.ts`) | Lee las 7; `rango_no_soportado` si hay rango. Compras no cambia |
| Importación y descarga | 5 más en `aFilaTabla`; `modFecha`; clase `rango` en `clasificar-fallo` |
| Layout provisional y mocks | 5 opcionales, ausente = 0.00: los JSON actuales siguen valiendo |
| Alta, corrección, 0.00, volver, historial | 12 componentes, desde `MONTOS_VENTA` |
| Exclusión, estado, correlatividad, notas | Nada: usan clave, estado o la lista completa |
| Resumen | 12, y `columnasEnUso` |
| Previo, archivo, envío, «Aceptar propuesta» | El dominio; impacto = IGV + su descuento |
| Prorrata e IGV estimado | `leerTotalesVentasProrrata` da los descuentos aparte; el dominio los suma. R-2b sigue |
| Cruce con SOL y su mock | Nada (fuera de alcance); al prellenar, el usuario completa |
| Lupa | Base e IGV con su descuento; exportación e IVAP con `sinComparar`; FOB y gratuitas, informativos |
| Excel | 7 columnas, siempre; nulo, celda vacía |
| Auditoría, purga | Nada: sin montos y por filas |
| RVIE provisional | Nada: solo pruebas |
| Generador PVSIRE | Casos con 14, 16, 18, 22 y 23 |

## HTTP
- `corregir` y su vista: `montos` estricto con los 12; si falta uno, 400 `solicitud_invalida` y nada escrito. Sin rutas nuevas.
- Alta: los 5 opcionales, ausente = 0.00; el cuadre exacto impide perder un monto.
- `resumen.columnasEnUso`: del periodo entero, excluidas incluidas. Decide las columnas de resumen y grilla (una página no basta).
- Importar con rango: 422 `rango_no_soportado`.
- **Compatibilidad:** backend y frontend van juntos. Una pestaña antigua envía 7 montos y recibe 400: hay que recargarla.

## Pantalla
En alta y corrección, grupo «Exportación, IVAP y descuentos», plegado si todo está en 0.00. Nombre del cliente no obligatorio con exportación. Fila de 36 px.

## Despliegue
Migración, backend con frontend y **worker al final**, al revés que la 059b. Hasta entonces la descarga sigue rechazando, y un worker anterior no genera con montos nuevos (`resumen_cambiado`). Con el worker primero, el backend anterior podría corregir una exportación y dejarla en 0.00.
**Vuelta atrás:** solo si ninguna fila de `venta` ni `venta_version` usa las 5 y ningún trabajo tiene `rango_no_soportado`. Contar como superusuario. Las columnas se quedan.

## Rendimiento
Mismas consultas e índices, con más columnas. 5.000 ventas corregidas: grilla, resumen, previo y Excel < 2 s; vista < 100 ms; importar y volver a importar, medido, hasta 1,3 × lo actual.

## Qué conserva la 060a para la 060b
R-2b con sus dos avisos (`sire_sin_exportaciones`, `exportaciones_en_sire`); la precedencia de la 026; el IVAP y las exportaciones fuera de la consulta de prorrata.

## Riesgos
- **Monto en otra columna:** pruebas con doce valores distintos, por cada consumidor.
- **Supuestos del SIRE** (signo de «Dscto», «Total CP»): si fallan, «no cuadra» y bloquea; falta una propuesta real.
