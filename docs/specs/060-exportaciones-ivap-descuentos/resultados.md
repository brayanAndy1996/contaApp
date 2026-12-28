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

## PVSIRE (T16 y T17)

ZIP sintético de ventas (RVIE, periodo 202610) con el RUC de prueba `20700000002` de `fixtures/rucs-prueba.json`. Datos inventados. **Nada se envía a SUNAT**: la validación se queda en tu equipo.

**Comando** (desde la raíz del repositorio, con `pnpm install` ya hecho):

```
pnpm --filter @contapp/sunat pvsire:sintetico --ruc 20700000002 --periodo 202610 --salida ~/contapp-pvsire
```

El script se niega a escribir dentro del repositorio. Genera tres ZIP; el de esta prueba está en la carpeta `rvie`. Las carpetas `rce-car-vacio` y `rce-car-propuesta` son de compras y no se usan aquí.

**Resultado de la corrida de T16**

- Ventas: `rvie/LE2070000000220261000140400021112.zip`
- Líneas del TXT de ventas: 13 (una por comprobante).
- SHA-256 del TXT dentro del ZIP: `5cfa9055bc90c7a9f08694b0a9e8aeee064266cc7d7222564109f937cbb1f63a` (igual en dos corridas; es el que se compara).
- SHA-256 del ZIP: `647566efc06835843c93b9fa97fde68232e39b766b2f7168c49bf464e253c201` (cambia en cada corrida porque lleva la hora de los archivos).
- Campos (campo 1 = RUC; números = línea del TXT):
  - Campo 14 (valor de exportación): línea 10 (2000.00; exportación sin cliente).
  - Campo 16 (descuento de la base): líneas 6, 12 y 13 (−30.00, −100.00, −100.00).
  - Campo 18 (descuento del IGV): líneas 6, 12 y 13 (−5.40, −18.00, −18.00).
  - Campos 22 y 23: línea 11 (500.00 y 20.00; caso IVAP, 20.00 sobre 500.00).
  - Nota de crédito de periodo anterior: líneas 6 y 13 (documento modificado de septiembre de 2026). Nota de débito de periodo anterior: línea 7.

**Pasos para validar en el PVSIRE (T17)**

Para quien tiene el repositorio (una vez):

1. Abre una terminal en la carpeta del proyecto y pega el comando de arriba. La primera vez tarda un poco.
2. Al terminar verás tres rutas. Para esta prueba usa solo la de `rvie`.

Para quien valida:

1. En tu carpeta personal (`~`), entra en `contapp-pvsire` y luego en `rvie`. Ahí está el archivo `LE2070000000220261000140400021112.zip`: ese es el que eliges en el PVSIRE. No lo descomprimas ni lo cambies.
2. Abre el PVSIRE con el RUC de prueba `20700000002` y el periodo `202610`.
3. En el menú, elige la opción de reemplazo de la propuesta del Registro de Ventas e Ingresos (RVIE). El nombre exacto puede variar según la versión del PVSIRE.
4. Elige el archivo del punto 1 y espera a que termine la validación.
5. Debe decir **«válido»**. No confirmes ni envíes nada: nada se envía a SUNAT.

**Si no sale «válido»**, reporta solo, por cada error, el código y el campo (y el número de línea si lo muestra). Ejemplo: `rvie: error 1234, campo 14`. No copies RUC, nombres, montos ni líneas del archivo. Si el PVSIRE no deja elegir el archivo o no abre, copia el mensaje exacto que muestra.
