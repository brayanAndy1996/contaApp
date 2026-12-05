# Resultados 043 · Formatos oficiales de importación RCE/RVIE

<!-- Evidencias, salidas de pruebas, mediciones y notas de cada tarea. Ningún agente lo lee para trabajar (04-metodologia §7 regla 13). -->

## T1
- Apéndice del plan con posiciones, regla del CAR y encabezados (hecha antes de T2).

## T2
- **Rojo confirmado** con `pnpm --filter @contapp/domain test -- formatos`: 8 archivos nuevos fallan al cargar (`Cannot find module .../formatos/oficial-rce`, que T3 crea); los otros 183 archivos (4087 pruebas) siguen en verde. No hay stubs ni cambios en producción.
- Archivos (todos en `packages/domain`): `src/formatos/oficial-rce.spec.ts`, `oficial-rve.spec.ts`, `nombre-oficial.spec.ts`, `montos-oficial.spec.ts`, `car.spec.ts`, `prevalidacion-oficial.spec.ts`, `archivo-vacio.spec.ts`, `registro-oficial.spec.ts` y la ayuda `tests/ayudas/oficial.ts`. Unas 335 pruebas (conteo estático, con `it.each`).
- Cobertura: CA-1 (11 líneas RCE y 9 RVIE escritas campo por campo, más `POSICIONES` columna n = campo n, largo y tipo del apéndice), CA-2, CA-3, CA-4, CA-5 (R-4, C-2 a C-4), CA-6, CA-8, R-5 (bordes del periodo y 87/88), R-6 (CAR) y R-2 (parámetros).
- Comprobaciones aparte: cada línea esperada tiene exactamente 37 u 33 campos (script sobre el texto de las pruebas); las cifras de las filas sintéticas pasan hoy la prevalidación aritmética del provisional (cuadre, IGV, TC); lint de las pruebas sin avisos.
- Decisiones donde el plan no fija el contrato (T3 las implementa o las corrige con el arquitecto):
  1. La fila lleva los datos nuevos en la propiedad `datosOficiales` (tipo `DatosOficiales`); la cabecera, `razonSocialDeclarante`.
  2. `POSICIONES` es `Record<number, string>` (clave 1..n) y cada archivo (`oficial-rce.ts`, `oficial-rve.ts`) exporta el suyo.
  3. `armarCar(documento, tipo, serie, numero)` posicional, en `car.ts`; en 46 y 50–54 el llamador pasa el RUC del declarante.
  4. Un documento modificado ausente o incompleto da un `FALTA_DOC_MODIFICADO` por cada dato que falta (`modFecha`, `modTipo`, `modSerie`, `modNumero`).
  5. 91, 97 y 98 en el RCE: solo se fija un error en el campo `tipoComprobante` (el código lo elige T3).
  6. El nombre `.zip` va en minúsculas y el TXT oficial en `.TXT`; `generarTxt` sigue exigiendo `nombreZip = base + ".zip"`.
  7. El campo 9 (año DAM) solo se escribe en 50–54 y el 6 solo en 14, 46 y 50–54, aunque la fila traiga el dato en otro tipo.
  8. `MONTO_FUERA_DE_RANGO` no se puede producir con una fila válida: `Money` ya rechaza más de 12 enteros (`999999999999.99`). Las pruebas fijan el borde (12 enteros pasan, 13 no cumplen el patrón del campo) y no hay una prueba del código.

## T4
- 10 archivos nuevos, 178 pruebas: 145 en rojo (faltan 0100, `datosOficiales` en mapeo/persistidores/DTO/lecturas y el oficial en worker y previo) y 33 verdes (CA-12 base con los fixtures de 041/044, montos sin cambio, RLS intacto). Suites existentes: `sire-archivo` 409/409, worker 746/746, aislamiento (subconjunto) 197/197; `tsc` de worker y backend limpio.
- Archivos: `tests/aislamiento/formato-oficial-{tablas,repos}.spec.ts`; `packages/sire-archivo/src/txt/mapeo-oficial.spec.ts`, `src/fila-compras-oficial.spec.ts`; `apps/worker/src/trabajos/persistidores/formato-oficial.spec.ts`, `procesadores/formato-oficial.int.spec.ts`, `procesadores/generar-archivo-oficial.int.spec.ts`; `apps/backend/src/modules/{compras,ventas}/formato-oficial.int.spec.ts`, `archivos/previo-oficial.int.spec.ts`.
- Contrato fijado por las pruebas:
  - `datosOficiales` (tipo `DatosOficiales`) con el mismo nombre en la fila de la propuesta, `CompraNueva`/`VentaNueva`, `DatosVersion`, lecturas, DTO y persistidor; **ausente** (nunca `{}`) si no hay datos. `damAnio` es texto en todas las capas (la columna `smallint` se lee como texto).
  - La comparación de D-16/D-18 (`campos`) no mira los datos nuevos. Un dato nuevo ilegible → fila ilegible (`fila_invalida`); `nombreContraparte` de ventas > 200 se recorta a 200.
  - Edición de compras: `cambios.datosOficiales` mezcla por dato (`null` borra; `modificado` se reemplaza entero); `{}` → 400. Las demás acciones (clasificar, excluir, restaurar, editar montos, deshacer, R-HIS) arrastran los datos nuevos. Una versión es una foto completa.
  - Ventas: `car`, `damAnio`, `modificado.dam` → 400. Compras: `nombreContraparte` → 400.
  - Formato oficial y periodo sin filas: `SIN_FILAS` pasa a aviso sin `filaId`, con `apto` y `generable` verdaderos.
- Hallazgos para T5 (fuera del plan):
  1. `archivo_generado_nombre_txt_formato` (0040) solo acepta `.txt`: 0100 debe aceptar `.TXT`.
  2. `aplicar_reglas_historial` (0052) crea la versión 2 de R-HIS sin copiar los datos nuevos; también `datosDe`, `mismosDatos`, `aDatos` y `COLUMNAS_VERSION` (deshacer/rehacer).
  3. Pruebas existentes a ajustar según CA-12 (b): `venta.spec.ts:128` (lista exacta de columnas), `mapeo-compras.spec.ts` y `mapeo-ventas.spec.ts` (`toEqual(ESPERADAS)`, CAR y modificado «se ignoran»), «ningún `number` en la fila» de compras (`datosOficiales` es objeto).
  4. Cabeceras sin razón social del declarante en `apps/backend/.../previo.ts:317` y `ventas/exclusion.service.ts:103`; helpers `previoDe`, `comprasPlanas`, `ventasPlanas` de `apps/worker/test/archivos.ts`.
  5. `VentaDto` y `FilaCompraVista` no agregan claves sin datos nuevos.
- Abierto: alta manual de compras con datos nuevos (aprobada por el usuario 2026-12-05; sin pruebas de T4, las agrega T5 con TDD). Id del candidato libre (solo versión `-candidato`, id ≠ `PROVISIONAL`). Textos de avisos libres; códigos fijados.
- Entorno: Postgres 16 local en `/var/tmp/ctapp-pg` y Redis en 6379, con migraciones 0000–0099.
