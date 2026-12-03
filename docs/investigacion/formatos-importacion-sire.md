# Formatos oficiales de importación SIRE (reemplazo de la propuesta)

Investigación previa a la spec «formatos oficiales RCE/RVIE de importación», que desbloquea la 032 (P-1). No cambia código. Notación de `conexiones-sol.md`: **[V]** verificado en la fuente oficial, **[I]** inferido, **[B]** por confirmar.

## 1. Dónde está cada estructura

| Archivo | Norma | Anexo | Fuente |
|---|---|---|---|
| Reemplazo de la propuesta **RVIE** (ventas) | RS 112-2021/SUNAT | **Anexo 3**: «archivo plano que permita la comparación con la propuesta RVIE o reemplazar esa última» | [anexo-112-2021.pdf](https://www.sunat.gob.pe/legislacion/superin/2021/anexo-112-2021.pdf) [V] |
| Reemplazo de la propuesta **RCE** (compras) | RS 040-2022/SUNAT (modifica la 112-2021) | **Anexo 11**: «archivo plano que permita la comparación con la propuesta del RCE o reemplazar esta última» | [anexo-040-2022.pdf](https://www.sunat.gob.pe/legislacion/superin/2022/anexo-040-2022.pdf) [V] |
| Nombre del archivo | Las mismas | RVIE: tabla del Anexo 1 (código 140400). RCE: **Tabla 13** del Anexo 1 (código 080400). | Las mismas [V] |
| Tablas de códigos (tipo de CP, documento de identidad, moneda, etc.) | Las mismas | Anexo 1 (RVIE: tablas 2, 3, 5 y 6; RCE: tablas 11 y 12) | Las mismas [V] |

Otros anexos que **no** son el reemplazo: RVIE Anexo 2 (complementar la propuesta) y Anexo 4 (ajustes posteriores). RCE Anexo 8 (complementar), 9 (no domiciliados), 10 (tipo de cambio), 12 (ajustes posteriores) y 13 (ajustes de registros anteriores al RCE).

- No encontré modificaciones posteriores a estos anexos [B]. La RS 000145-2024/SUNAT solo posterga la obligación y no toca anexos [V].
- SUNAT sí cambia las **validaciones** sin cambiar la norma. Por ejemplo, el control de cambios del aplicativo SIRE agregó las validaciones 818, 819, 390 y 391 al reemplazo del RCE en sus versiones 3.41 y 3.42 ([controlCambios-sire.pdf](https://www.sunat.gob.pe/orientacion/librosRegistros-Electronicos/descarga2/migeLibros/controlCambios/controlCambios-sire.pdf)) [V].
- La página `cpe.sunat.gob.pe/estructura-de-archivos` respondió 403 desde este entorno, así que queda por revisar si publica una versión más nueva [B].

## 2. Reglas generales (RCE Tabla 12; el RVIE tiene la equivalente en su Anexo 1)

- Archivo **TXT**, campos separados por `|` (palote), comprimido en **ZIP** para la subida (manual API 5.3: error 1348 si no es .zip, 1350 si pesa 0 KB, máximo 6 GB) [V].
- **Monto negativo**: formato `- #.##`. Montos de hasta 12 enteros y 2 decimales, sin comas de miles [V]. Hay que confirmar con un archivo real si la norma escribe `- #.##` con espacio por error tipográfico [B].
- **Texto**: libre, sin los caracteres `|`, `/` ni `\` [V].
- **Alfanumérico**: A–Z, a–z, dígitos y `( ) , . -` [V].
- **Fechas**: `DD/MM/AAAA` [V].
- **Archivo vacío**: está permitido cuando no hay operaciones en el periodo (indicador de contenido `0` en el nombre) [V].
- **Campos de libre utilización** (CLU): si no se usan, no se escribe ni el dato ni el palote [V].
- **Comprobantes anulados o rechazados** (CDR no aceptado, dados de baja): en el RVIE van con importe 0.00. En el RCE no se anotan los dados de baja, los revertidos ni los anulados con NC tipo 02 (RCE nota 2) [V].
- **No dice nada** sobre codificación (UTF-8 o ISO-8859-1), fin de línea ni si la línea termina en `|`. Hay que fijarlo con el validador PVSIRE (§5) o con un archivo aceptado [B].

## 3. Nombre del archivo [V]

`LE` + RUC (11) + AAAA + MM + `00` + libro (6) + oportunidad (2) + O + I + M + G + `.TXT` (y `NN` en ajustes)

| Posición | Valor para el reemplazo |
|---|---|
| 01–02 | `LE` |
| 03–13 | RUC del contribuyente |
| 14–19 | Periodo AAAAMM |
| 20–21 | `00` |
| 22–27 | `140400` RVIE · `080400` RCE |
| 28–29 | `02` = «cuando reemplaza la propuesta» (`01` acepta, `03` ajustes posteriores) |
| 30 | O: `1` empresa operativa (`0` baja de RUC, `2` cierre del libro) |
| 31 | I: `1` con información, `0` sin información |
| 32 | M: `1` soles, `2` dólares |
| 33 | G: `2` fijo («generado por el SIRE») |

Ejemplos:
- Reemplazo RVIE: `LE{RUC}{AAAAMM}0014040002{O}{I}{M}2.TXT`
- Reemplazo RCE: `LE{RUC}{AAAAMM}0008040002{O}{I}{M}2.TXT`

Esto resuelve la duda de P-1 de la 032: el ejemplo del manual de compras traía `140400` por error; según la norma, el RCE usa `080400`. Que la extensión del TXT dentro del ZIP vaya en mayúsculas lo tomo de la norma; el manual muestra `.txt` en minúsculas [B].

## 4. Campos

### 4.1 RVIE · Anexo 3 [V]

- Campos **1 a 33**: los llena el contribuyente.
- Campos **34 a 40**: no van en el archivo; SUNAT los completa con la propuesta (nota 4).
- Campos **41 a 57**: de libre utilización, hasta 200 caracteres cada uno.

| # | Campo | Largo / formato | Notas |
|---|---|---|---|
| 1 | RUC del generador | 11 N | Obligatorio |
| 2 | Razón social del generador | ≤ 1500 | Debe corresponder al RUC |
| 3 | Periodo | 6 N AAAAMM | Tipo 14: periodo de vencimiento o de pago |
| 4 | CAR | — | **Vacío**: lo completa SUNAT |
| 5 | Fecha de emisión | 10 DD/MM/AAAA | ≤ periodo |
| 6 | Fecha de vencimiento o pago | 10 | Obligatoria si el tipo es 14 |
| 7 | Tipo de CP | 2 | Tabla 3 |
| 8 | Serie | ≤ 20 | Tablas 3 y 5 |
| 9 | Número, o número inicial del rango | ≤ 20 | |
| 10 | Número final del rango | ≤ 20 | Solo tipos 00, 03, 12, 13, 18, 87, 88. Boletas de S/ 700 o más van en detalle |
| 11 | Tipo de documento del cliente | 1 | Tablas 2 y 6. Opcional según el tipo de CP, exportación, boleta < 700 o rango |
| 12 | Número de documento del cliente | ≤ 15 | Mismas excepciones |
| 13 | Nombre o razón social del cliente | ≤ 1500 | Mismas excepciones |
| 14 | Valor facturado de exportación | 12,2 | Negativo en tipos 07 y 87. Anulado: 0.00 |
| 15 | Base imponible gravada | 12,2 | Sin ISC. Negativo en NC del periodo |
| 16 | Descuento de la base imponible | 12,2 | Negativo. NC de periodos anteriores |
| 17 | IGV / IPM | 12,2 | |
| 18 | Descuento del IGV / IPM | 12,2 | Negativo. NC de periodos anteriores |
| 19 | Monto exonerado | 12,2 | |
| 20 | Monto inafecto | 12,2 | |
| 21 | ISC | 12,2 | |
| 22 | Base imponible del IVAP | 12,2 | |
| 23 | IVAP | 12,2 | |
| 24 | ICBPER | 12,2 | |
| 25 | Otros tributos y cargos | 12,2 | |
| 26 | Total del CP | 12,2 | |
| 27 | Moneda | 3 | Tabla 2 |
| 28 | Tipo de cambio | 3 decimales | [B] precisión exacta |
| 29 | Fecha de emisión del documento modificado | 10 | NC y ND |
| 30 | Tipo de CP modificado | 2 | |
| 31 | Serie modificada | ≤ 20 | Varias separadas por coma (hasta 1500) |
| 32 | Número modificado | ≤ 20 | Ídem |
| 33 | ID de proyecto (operadores y partícipes) | ≤ 50 | Consorcios, joint ventures |

### 4.2 RCE · Anexo 11 [V]

- Campos **1 a 37**: los llena el contribuyente.
- Campos **38 a 41**: SUNAT los completa con la propuesta (nota 6).
- Campos **42 a 80**: de libre utilización, hasta 200 caracteres cada uno.

| # | Campo | Largo / formato | Notas |
|---|---|---|---|
| 1 | RUC del generador | 11 N | |
| 2 | Razón social del generador | ≤ 1500 | |
| 3 | Periodo | 6 N | |
| 4 | CAR | 27 | Código de anotación de registro (tabla 7) |
| 5 | Fecha de emisión | 10 | |
| 6 | Fecha de vencimiento o pago | 10 | Tipo 14 (art. 21 de la Ley del IGV) |
| 7 | Tipo de CP | 2 | Tabla 11. Restringe 91, 97 y 98 |
| 8 | Serie | ≤ 20 | DAM: código de aduana |
| 9 | Año de la DAM o DSI | 4 N | > 1981 |
| 10 | Número, o número inicial del rango | ≤ 20 | |
| 11 | Número final del rango | ≤ 20 | Consolidado diario de lo que no da crédito fiscal (nota 9) |
| 12 | Tipo de documento del proveedor | 1 | |
| 13 | Número de documento del proveedor | ≤ 15 | |
| 14 | Razón social del proveedor | ≤ 1500 | |
| 15 | Base imponible DG | 12,2 | Destino gravado |
| 16 | IGV / IPM DG | 12,2 | |
| 17 | Base imponible DGNG | 12,2 | Destino gravado y no gravado (prorrata) |
| 18 | IGV / IPM DGNG | 12,2 | |
| 19 | Base imponible DNG | 12,2 | Destino no gravado |
| 20 | IGV / IPM DNG | 12,2 | |
| 21 | Valor de adquisiciones no gravadas | 12,2 | Incluye el valor del IVAP (nota 3) |
| 22 | ISC | 12,2 | |
| 23 | ICBPER | 12,2 | |
| 24 | Otros tributos y cargos | 12,2 | Incluye el IVAP (nota 3) |
| 25 | Total del CP | 12,2 | |
| 26 | Moneda | 3 | |
| 27 | Tipo de cambio | — | |
| 28 | Fecha de emisión del documento modificado | 10 | |
| 29 | Tipo de CP modificado | 2 | |
| 30 | Serie modificada | ≤ 20 | |
| 31 | Código de DAM o DSI | 3 | |
| 32 | Número modificado | ≤ 20 | |
| 33 | Clasificación de bienes y servicios | 1 N | Tabla 23 |
| 34 | ID de proyecto (operadores y partícipes) | ≤ 50 | `1-…` operador, `2-…` partícipe |
| 35 | Porcentaje de participación | 2,2 | Si el campo 34 empieza con 1 y el tipo ≠ 25 |
| 36 | Impuesto materia de beneficio (Ley 31053) | 12,2 | Negativo en 07 y 87 |
| 37 | CAR original | 27 | **Vacío** en el reemplazo (solo para ajustes) |

Reglas de suma del RCE (nota 3):
- Base imponible del CP = campo 15 + campo 17 + campo 19.
- IGV del CP = campo 16 + campo 18 + campo 20.
- El ISC de un ítem gravado va en la base imponible; el de un ítem no gravado, en el campo 21.
- Si no hay dato en un monto, se pone 0.00.

## 5. Cómo probarlo sin escribir en SUNAT

SUNAT publica el **PVSIRE** ([Programa Validador SIRE](https://cpe.sunat.gob.pe/programa-validador-sire-pvsire)) [I] (descripción tomada del buscador; la página no se pudo abrir desde aquí):
- Es un programa de escritorio que valida un archivo de reemplazo, en .txt o .zip, **sin enviarlo**.
- Revisa la estructura, el nombre y el formato, y que el RUC coincida.

Es la vía «solo lectura» para la spec de formatos:
1. Generar un archivo con datos sintéticos.
2. Pasarlo por el PVSIRE.
3. Guardar en el repositorio solo el resultado (válido o el código de error), sin datos reales.

Esto también despeja las dudas [B] de §2: codificación, fin de línea y palote final.

## 6. Diferencias con el formato provisional actual

`packages/domain/src/formatos/provisional-rce.ts` y `provisional-rve.ts` (`oficial: false`):
- **Orden y número de campos**: el provisional tiene unos 18 campos con otro orden. El oficial tiene 37 (RCE) y 33 (RVIE), con posiciones fijas.
- **Faltan en el provisional**:
  - RUC y razón social del generador.
  - CAR (vacío).
  - Fecha de vencimiento.
  - Rango inicial y final.
  - Año de la DAM.
  - Datos del documento modificado.
  - Clasificación de bienes y servicios.
  - Datos de operadores.
  - Ley 31053.
- **Montos**: en el provisional son 16 caracteres con signo. En el oficial son hasta 12 enteros y 2 decimales, con el negativo escrito como `- #.##`.
- **Columnas de compras**: la regla DG/DGNG/DNG de las columnas 15 a 20 ya existe en el dominio (`COLUMNAS_COMPRA`). Hay que mapearla a las posiciones oficiales.
- **Nombre**: hay que reemplazar `nombreProvisional` por el de §3.

## 7. Borrador de alcance de la spec «formatos oficiales de importación» (nivel A)

Es nivel A porque un archivo mal armado reemplaza la propuesta del contribuyente en SUNAT.

1. `FORMATO_OFICIAL_RVIE` (Anexo 3) y `FORMATO_OFICIAL_RCE` (Anexo 11) en `packages/domain/src/formatos/`, con `oficial: true` y versión «RS 112-2021 / RS 040-2022».
2. Nombre oficial (§3) con los indicadores O, I y M calculados: archivo vacío → `I=0`; moneda del libro.
3. Reglas de serialización: negativos, texto prohibido, CLU omitidos, CAR vacío, montos con 2 decimales.
4. Mapeo desde el modelo actual de compras y ventas. Hay que decidir de dónde salen los campos nuevos (CAR y fecha de vencimiento ya vienen en la propuesta que lee la 041).
5. Pruebas:
   - Pruebas de oro por campo.
   - Pruebas adversariales: texto con `|`, montos extremos, NC de periodos anteriores, boletas en rango, IVAP.
   - Prueba de contrato manual con el PVSIRE, apagada por defecto.
6. Fuera de alcance: complementar (Anexos 2 y 8), no domiciliados (Anexo 9) y ajustes posteriores (Anexos 4 y 12).

## 8. Preguntas abiertas

- **F-1**: ¿Codificación, fin de línea y palote final? Se resuelve con el PVSIRE o con un archivo aceptado por SUNAT.
- **F-2**: ¿Hay una versión más nueva de los anexos en `cpe.sunat.gob.pe/estructura-de-archivos` (403 desde aquí)? El usuario puede abrirla en su navegador.
- **F-3**: ¿De dónde sale el campo 33 del RCE (clasificación de bienes y servicios)? Solo aplica a ciertos contribuyentes: ¿perfil fiscal del cliente?
- **F-4**: ¿Se incluyen los consolidados por rango (boletas < S/ 700 en el RVIE, campo 11 del RCE), o siempre se escribe el detalle?
- **F-5**: El largo y la precisión del tipo de cambio no se leen bien en el PDF (campo 28 del RVIE, campo 27 del RCE).
