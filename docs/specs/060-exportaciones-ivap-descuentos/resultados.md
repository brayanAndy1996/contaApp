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

## Criterios (T18)
Pruebas de `tests/e2e/flujos/exportacion-060.e2e.ts` (11, en verde), por importación; la descarga, en `descargar-propuesta.int.spec.ts` («060a», 4 en verde).

| CA | Resultado | Evidencia |
|---|---|---|
| 1 | Cumple | Resumen y grilla celda por celda, total 3882.00; IGV de ventas 162.00 |
| 2 | Cumple | Campos 14 a 26 del TXT; la nota a mano en base da la misma línea |
| 3 | Cumple | 2500.00, 1 modificada, IGV 0.00, sin «Aceptar propuesta»; vuelta al original; 7 montos, 400 y nada escrito |
| 4 | Cumple | Descuento positivo y -18.02 bloquean, -18.01 cuadra; total 2000.01, «No cuadra» y bloquea |
| 5 | Cumple | F001-2 sin cliente se genera y F001-1 no; nota de exportación -200.00 en el 14, también de un periodo anterior |
| 6 | Cumple | Texto de R-9 sin nada guardado; FOB 1950.00 y gratuitas 25.50 no cambian el total |
| 7 | Cumple | Migración real (datos y TXT con `9fedaea9`, luego la 0116): mismas filas, `xmin`, `relfilenode` y SHA-256; 0 nuevas y 0 distintas (recorrido de una vez, sin prueba en el repo) |
| 8 | Cumple | Excel celda por celda; otro estudio, 404; 5.000 ventas, Excel en 464 ms (`volumen.e2e.ts`, CA-13 de 059b) |

- P-8: versión 2 con 1 excluida, mismo TXT y sin «Aceptar propuesta». Paso 27 de la guía 07: coincide; la lupa escribe «1,950.00», no «1950.00».
- Casos reales: boleta 291 y redondeo USD en `ventas-excluir` y `corregir-059b`.
- Corregido en 89c9f772: a 1366 y 1280 px, con las 13 columnas, el resumen se ve sin desplazar la tabla; a 390 px la página no se desplaza (undécima prueba del archivo).
- Pruebas viejas al día (R-6): 12 montos en `corregir-059b` y `volumen`; columnas del Excel en `ventas-excluir`.
- Suite E2E (antes de la undécima): 171 en verde; fallan las dos locales ajenas (`correo.e2e.ts:226`, `cuenta-segura.e2e.ts:138`).

**Resultado de T17 (2026-12-29):** «válido», informado por el usuario.
