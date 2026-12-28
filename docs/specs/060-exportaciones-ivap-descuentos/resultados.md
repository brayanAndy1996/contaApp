# 060 · Resultados

## Rendimiento (T9 y T13)
5.000 ventas, máquina local tranquila, 7 corridas intercaladas con el código anterior a la 060a (mediana; rango).

| Operación | Antes | Ahora | Tope (1,3×) |
|---|---|---|---|
| Importar | 371 ms | 377 ms (353 a 398) | 462 ms |
| Volver a importar | 211 ms | 221 ms (215 a 240) | 273 ms |

- El tope es absoluto: con otra carga en la máquina, 2 de 7 corridas pasaron de 273 ms (275 y 297). La prueba no corre en el CI.
- Optimización (532318ef): 400.000 filas al azar contra el código anterior, sin diferencias en códigos, orden, montos ni cuadre.
- Migración 0116: 262 ms con 305.000 ventas.
