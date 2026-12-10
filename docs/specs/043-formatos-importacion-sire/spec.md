# Spec 043 · Formatos oficiales de importación RCE/RVIE

Estado: **hecha** (2026-12-07; sin merge ni PR; aprobada el 2026-12-05 por el usuario, con CA-12). Detalle: `cierre.md`. Preguntas de la investigación resueltas por el usuario: todas con la recomendación (al final). Correcciones C-1 a C-4 de T1 aplicadas con su visto bueno (2026-12-05).
Nivel de riesgo: **A**. Por 04 §2.1: (1) sí: el archivo reemplaza la propuesta del contribuyente ante SUNAT (032); un campo corrido es una declaración equivocada; (4) sí: formato de posiciones fijas con reglas condicionales (NC/ND, tipo 14, DAM, NC de periodos anteriores) y una fuente externa sin entorno de pruebas.
Cubre: RF-104 (prerrequisito) · HU-27. Base: 012 (formatos, prevalidación), 012b (generar), 013/014 (ventas, compras), 041/044 (propuesta e importación). Desbloquea 032 (P-1).
Investigación: `docs/investigacion/formatos-importacion-sire.md` (§ citados abajo).

## Objetivo
Que el archivo que genera 012b tenga la estructura oficial del reemplazo de la propuesta (RVIE Anexo 3 de la RS 112-2021, RCE Anexo 11 de la RS 040-2022) y su nombre oficial, validado sin escribir en SUNAT, para que 032 pueda enviarlo.

## Alcance
- `FORMATO_OFICIAL_RCE` (37 campos) y `FORMATO_OFICIAL_RVIE` (33 campos) en `packages/domain/src/formatos/`, con posiciones fijas (§4).
- Nombre oficial `LE{RUC}{AAAAMM}00{080400|140400}02{O}{I}{M}2.TXT` y su `.zip` (§3); `O=1`, `M=1`, `I` según haya filas.
- Reglas de serialización (§2): montos con 2 decimales, negativos, texto sin `|`, `/` ni `\`, CLU y campos 34–40 / 38–41 omitidos, CAR vacío en RVIE.
- Campos nuevos del modelo (decisión 3a): CAR, fecha de vencimiento o pago, año de la DAM, documento modificado (fecha, tipo, serie, número, código DAM) y, en ventas, nombre del cliente. Se guardan en compras y ventas y se llenan desde la propuesta (041) y la importación (044). En compras se cargan en el alta manual y se editan con la edición versionada que ya existe (alta manual aprobada por el usuario 2026-12-05). En ventas, que hoy no se editan, se escriben al agregar una venta a mano.
- Prevalidación de las reglas condicionales del formato (R-4).
- Prueba de contrato manual con el **PVSIRE**, apagada por defecto, que corre el usuario.

## Fuera de alcance
- Complementar (Anexos 2 y 8), no domiciliados (Anexo 9), tipo de cambio (Anexo 10), ajustes posteriores (Anexos 4 y 12): otra spec.
- Consolidados por rango (F-4): siempre detalle; campos de rango final vacíos.
- Campo 33 del RCE (clasificación) y operadores y partícipes (RCE 34–35, RVIE 33) (F-3): vacíos.
- Libros en dólares (`M=2`), baja de RUC o cierre (`O≠1`).
- Ventas con exportación o IVAP (RVIE 14, 22, 23): siguen en 0.00, como hoy en 013 y 044.
- El envío a SUNAT (032).

## Reglas
- **R-1 · Solo oficial después del PVSIRE**: los formatos nacen `oficial: false` («candidato»). Pasan a `oficial: true` solo en la tarea que registra un resultado válido del PVSIRE para un archivo sintético de cada libro. Hasta entonces, 032 sigue bloqueada y producción no genera con ellos (D2 de 012b).
- **R-2 · Parámetros por confirmar** (F-1): codificación, fin de línea, palote final y forma del negativo viven en un solo lugar del formato. Valores iniciales: `latin1`, `\r\n`, sin palote final, `-12.34`. El PVSIRE los confirma o corrige.
- **R-3 · Archivo sin operaciones**: con 0 filas generables, el formato oficial genera un TXT vacío con `I=0` y la pantalla de 012b lo advierte; el provisional mantiene `SIN_FILAS`.
- **R-4 · Condicionales** (errores de prevalidación, nunca un valor inventado):
  - Sin fecha de vencimiento o pago: tipo 14 en los dos libros; en el RCE también los tipos 46 y 50–54 (C-2).
  - NC/ND (07, 08, 87, 88) sin documento modificado completo. Los tipos 97 y 98 no se admiten en el reemplazo del RCE (C-4).
  - DAM o DSI (RCE) sin año válido (> 1981 y ≤ año del periodo).
  - Texto con `|`, `/` o `\`.
  - Venta sin documento y nombre del cliente cuando el formato lo exige: facturas, y boletas 03/12 de S/ 700.00 o más (C-3).
  - Monto con más de 12 enteros.
- **R-5 · NC de periodos anteriores (RVIE)**: si el documento modificado es de un periodo anterior, la base y el IGV negativos van a los campos 16 y 18; si no, a 15 y 17.
- **R-6 · CAR del RCE** (C-1, decisión del usuario 2026-12-05): el campo 4 se escribe según el parámetro `car: "vacio" | "propuesta"`, junto a los de R-2. Empieza en `vacio`, como dice el Anexo 11. Con `propuesta` se usa el CAR de la propuesta y, en una fila agregada, el armado por la Tabla 7. T9 genera las dos variantes y gana la que acepte el PVSIRE. La columna `car` se guarda igual (servirá a los ajustes). El campo 37 (CAR original) siempre va vacío.
- **R-8 · Completar datos de filas viejas** (H-043-1, H-043-3; decisión del usuario 2026-12-06):
  - Al volver a descargar o importar la propuesta, en las filas «iguales» se completan los datos nuevos que estén en `NULL`, sin pisar los que ya tienen valor. Los montos y la comparación D-16/D-18 no cambian.
  - Si un comprobante aparece varias veces en la propuesta, cada dato se completa con el primer valor no vacío. Si las apariciones traen valores distintos para un dato, ese dato no se completa (queda vacío y lo pide la prevalidación) (H-043-R2-3, H-043-R2-4; decisión del usuario 2026-12-06).
  - Límite aceptado: un dato que el contador borró con «Editar datos para SUNAT» vuelve en la siguiente re-descarga si SUNAT lo trae, sin auditoría (decisión del usuario 2026-12-06).
  - En ventas se pueden editar solo los «Datos para SUNAT» (nombre del cliente, vencimiento, documento modificado), con auditoría. Los montos de ventas siguen sin editarse.
- **R-9 · Producción cerrada** (decisión del usuario 2026-12-06): solo con `NODE_ENV` exactamente `development` o `test` se genera con un formato `oficial: false`; ausente, vacío o cualquier otro valor falla cerrado (H-043-R2-2) (corrige `permiteProvisional(undefined)` de 012b).
- **R-7 · Datos**: ningún RUC, nombre ni monto real en fixtures, pruebas ni resultados; solo sintéticos con RUC de dígito verificador válido inventado.

## Criterios de aceptación
- [x] CA-1: Pruebas de oro: una fila sintética por caso (factura, boleta, NC del periodo, NC de periodo anterior, ND, tipo 14, DAM, USD, ISC, ICBPER y DGNG en compras) produce la línea esperada campo por campo, en la posición del anexo.
- [x] CA-2: Nombre: `nombre()` devuelve `LE…0008040002{1}{1|0}{1}2.TXT` (RCE) y `…140400…` (RVIE). `validarNombreArchivo` acepta los oficiales y los provisionales, y rechaza RUC o periodo inválidos, libro cruzado y oportunidad ≠ `02`.
- [x] CA-3: Montos: 0.00 cuando no hay dato, 2 decimales, sin miles, negativo según R-2, tope de 12 enteros (R-4). Tipo de cambio con 3 decimales solo en USD.
- [x] CA-4: Ninguna línea contiene CLU ni campos de SUNAT (34–40 RVIE, 38–41 RCE). El número de separadores por línea es fijo: 32 en RVIE y 36 en RCE, más uno si R-2 fija palote final.
- [x] CA-5: R-4: cada condicional falta → `apto: false` con el código y el campo; nunca se genera.
- [x] CA-6: R-3: periodo sin filas → TXT de 0 bytes y nombre con `I=0`.
- [x] CA-7: Datos nuevos: la descarga (041) y la importación (044) guardan CAR, vencimiento, DAM, documento modificado y nombre del cliente cuando vienen. En compras, la edición los cambia con versión y auditoría como cualquier campo. En ventas los pide el alta manual. Las filas existentes quedan con `NULL` y prevalidan con error solo si el caso lo exige (R-4).
- [x] CA-8: Registro: `seleccionarFormato` devuelve el oficial para todo periodo desde su `vigenteDesde`. Las versiones viejas de `archivo_generado` conservan su formato y la marca `provisional`.
- [x] CA-9: Adversarial: texto con `|`, `/`, `\`, CR/LF, Unicode fuera de latin1, montos extremos, NC sin referencia, boleta sin documento, fechas límite, DAM con año 1981, filas mezcladas de libros. Nada genera un archivo inválido sin error.
- [x] CA-10: Contrato PVSIRE (manual, apagado por defecto): un script genera un ZIP sintético por libro con todos los casos de CA-1. El usuario lo valida en el PVSIRE y `resultados.md` guarda solo «válido» o el código de error. Con ambos válidos, R-1 pasa los formatos a `oficial: true` y se actualiza la 032.
- [x] CA-11: Aislamiento y secretos: las columnas nuevas quedan bajo el RLS existente (`ENABLE + FORCE`). No hay datos reales en el repo (R-7).
- [x] CA-12: Sin regresiones: con los mismos fixtures de 041 y 044, descargar e importar la propuesta da exactamente las mismas filas que hoy, más los datos nuevos cuando vienen. Las suites y los E2E existentes de 041, 044, 012b, 013, 014 y 015 pasan sin cambios, salvo: (a) las pruebas del provisional, que solo cambian de registro (D-1); (b) las que afirman que los datos nuevos no existen (lista de columnas, campos «ignorados», tipos de la fila), donde solo se agregan los datos nuevos sin cambiar ningún valor ya comprobado (ajuste aprobado por el usuario 2026-12-05). (c) los E2E solo donde dependen del formato provisional (nombre `.txt` del TXT interno y el aviso «Provisional: no subir a SUNAT»); todo otro fallo de E2E se corrige en el código (excepción aprobada por el usuario 2026-12-06); incluye el campo 9 del RCE entre serie y número en `archivo.e2e.ts:141`, aprobado 2026-12-07). (d) El fixture de ventas del mock (`fixtures/sire/20700000002-ventas-202610.json`) se completó con nombre del cliente y documento modificado sintéticos, como llega la propuesta real (aprobado por el usuario 2026-12-07).
- [x] CA-13: R-8: re-descargar un periodo previo a 0100 completa nombre del cliente, vencimiento y documento modificado en las filas existentes sin tocar montos ni datos ya cargados; editar los datos de una venta deja auditoría y desbloquea el archivo.
- [x] CA-14: R-9: con `NODE_ENV` ausente, generar con el candidato falla como en producción.
- [x] Casos reales aplicables: mixta 21.48-1.61 (DGNG en compras) y redondeo USD, con cifras sintéticas.

## Dependencias
- Specs: 012, 012b, 013, 014, 041, 044 (hechas).
- Externas: el PVSIRE en la máquina del usuario (CA-10). F-2 (versión más nueva de los anexos) queda como riesgo aceptado.

## Preguntas resueltas (2026-12-05, todas con la recomendación)
- F-1 → R-2 + CA-10. F-2 → se parte de RS 112-2021 / RS 040-2022; riesgo aceptado. F-3 → campo 33 vacío. F-4 → siempre detalle.
- Campos nuevos → columnas en el modelo, llenadas desde la propuesta y la importación, editables. Moneda → `M=1`.
- Provisionales → se conservan para versiones viejas y pruebas (D-1 del plan). Manuales API → opcionales aquí; cierran P-2 de la 032.
