# Cierre 043 · Formatos oficiales de importación RCE/RVIE

- **Estado**: hecha (2026-12-07). Nivel A. Aprobada por el usuario el 2026-12-05, con CA-12.
- **Merge**: pendiente. Rama `spec/043-formatos-importacion-sire` sin PR (se abre solo si el usuario lo pide). Commits clave: 2dd6258 (T5), 5dd8499 (T8), 92528e9 (T8c), 6e2c79e (T11), e174849 (T12), 8db05cb (T12b).
- **CI**: run 47703094714 sobre 8db05cb, 7/7 jobs en verde (T12b).
- **Revisión**: nivel A por el arquitecto (T13): aprobada, sin hallazgos de severidad media o alta.

## Resumen

El RCE (Anexo 11, RS 040-2022) y el RVIE (Anexo 3, RS 112-2021) se generan con la estructura oficial del reemplazo de la propuesta: 37 y 33 campos en posiciones fijas, y el nombre oficial `LE{RUC}{AAAAMM}00{080400|140400}02{O}{I}{M}2` (`.TXT` y `.zip`). Los datos nuevos (CAR, vencimiento, DAM, documento modificado y nombre del cliente) se guardan en compras y ventas (migraciones 0100 y 0101) y se completan al re-descargar o importar.

El usuario validó en el PVSIRE los tres ZIP sintéticos el 2026-12-06 (`válido`), y los formatos pasaron a `oficial: true` (T11). Con esto la 032 queda desbloqueada (P-1). Producción no genera con un formato `oficial: false` (R-9). No se envió nada a SUNAT.

## Criterios de aceptación

Detalle de pruebas y conteos en `resultados.md#T12`. Todos cumplidos.

| CA | Evidencia (resumen) |
|---|---|
| CA-1 | domain `oficial-rce.spec` (67), `oficial-rve.spec` (59), `oficial-t8.spec` (4): línea esperada campo por campo |
| CA-2 | domain `nombre-oficial.spec` (50), `registro-oficial.spec` (23) |
| CA-3 | domain `montos-oficial.spec` (31) y `montos-oficial-t12b.spec` (ramas) |
| CA-4 | domain `oficial-rce.spec` y `oficial-rve.spec` (separadores y columnas) |
| CA-5 | domain `prevalidacion-oficial.spec` (85) |
| CA-6 | domain `archivo-vacio.spec` (12), `sin-filas.spec` (3); worker `generar-archivo-oficial.int` (8) |
| CA-7 | sire-archivo (mapeo y fila, 48); worker persistidores (18) e int (9); backend compras, ventas y previo; 7 de frontend `*datos-sunat*` |
| CA-8 | domain `registro-oficial.spec` (23), `registro.spec`; worker `generar-archivo-oficial.int` |
| CA-9 | adversariales: domain `oficial-043.adv` (55), `oficial-043-r2.adv` (10), `huella-entorno-043-r2.adv` (16); shared (15); sire-archivo (5); worker (2); backend (9); aislamiento (31) |
| CA-10 | sunat `pvsire/generar-sintetico.spec` (11); PVSIRE `válido` en los tres ZIP (T10); `oficial: true` (T11) |
| CA-11 | aislamiento `formato-oficial-tablas` (37), `formato-oficial-repos` (11), `compras-tablas` (62), `venta` (29), `escalada.adv` (15); RLS `ENABLE + FORCE` sin cambios |
| CA-12 | suites de arriba y CI completo con E2E: run 47703094714 en verde tras T12b (cerrado 2026-12-07) |
| CA-13 | worker `completar-datos-043.int` (7), `-r2.adv.int` (2); backend `datos-sunat.int` (6), `datos-sunat-043-r2.adv.int` (9); aislamiento (31) |
| CA-14 | domain `archivos/entorno.spec` (R-9 con `undefined` y `""`); worker `generar-archivo.int` (caso «043 CA-14») |
| Casos reales | mixta y redondeo USD en `oficial-rce.spec`, `oficial-rve.spec`, `montos-oficial.spec` (cifras sintéticas) |

## Decisiones del usuario

- **Preguntas F-1 a F-4 y campos nuevos** (2026-12-05): R-2 y CA-10 (F-1); riesgo aceptado (F-2); campo 33 del RCE y RCE 34–35 / RVIE 33 vacíos (F-3); siempre detalle (F-4). Campos nuevos como columnas editables; moneda `M=1`. Formatos provisionales conservados para versiones viejas y pruebas (D-1). Alta manual de compras con datos nuevos aprobada.
- **C-1** (2026-12-05): CAR del RCE (campo 4) en `vacio`, como dice el Anexo 11 (R-6). Las dos variantes fueron válidas en el PVSIRE; gana `vacio`.
- **C-2** (2026-12-05): sin fecha de vencimiento o de pago, error en tipo 14 (ambos libros) y en tipos 46 y 50–54 del RCE (R-4).
- **C-3** (2026-12-05): nombre del cliente obligatorio en facturas y en boletas 03/12 de S/ 700.00 o más (R-4).
- **C-4** (2026-12-05): tipos 97 y 98 no admitidos en el reemplazo del RCE (R-4).
- **CA-12** (cambios en pruebas existentes):
  - (a) registro provisional en 41 archivos, solo cambia el registro; los cuatro `*.adv.spec.ts` sin cambiar aserciones (2026-12-06).
  - (b) columnas nuevas agregadas a las pruebas que afirmaban que no existían, sin cambiar valores comprobados (2026-12-05).
  - (c) E2E solo donde dependen del provisional: `.txt` pasa a `.TXT`, aviso «Provisional» y el campo 9 del RCE en `archivo.e2e.ts:141` (excepción 2026-12-06; línea aprobada 2026-12-07).
  - (d) fixture de ventas del mock completado con nombre del cliente y documento modificado sintéticos (2026-12-07).
- **R-8** (2026-12-06): la re-descarga e importación completan solo datos en `NULL`. Si un comprobante aparece varias veces, cada dato toma el primer valor no vacío; con valores distintos no se completa.
- **R-9** (2026-12-06): solo con `NODE_ENV` exactamente `development` o `test` se genera con un formato `oficial: false`.
- **PVSIRE** (2026-12-06): los tres ZIP sintéticos son `válido`. Puntos [B] 1 a 5, 7 y 8 confirmados; 6 y 9 pendientes (ver Riesgos).
- **codLibro de la subida TUS** (2026-12-07): se mantiene `080000` / `140000`, según P-2 de la 032, y se confirma en el piloto de 032.
- **P-2, manuales de la API** (2026-12-07): quedan para el piloto de 032. La 043 no los cierra; no se leyeron aquí.

## Hallazgos

- **Ronda adversarial 1** (T7): H-043-1 (alta) a H-043-9 (media y baja). Corregidos en T8 (5dd8499).
- **Ronda adversarial 2** (T7 r2): H-043-R2-1 (media) a H-043-R2-4 (baja). Corregidos en T8c (92528e9).
- **Revisión final** (T13): H-043-T13-1, -2 y -4 corregidos en este cierre. H-043-T13-3 aceptado por el usuario (ver Límites).
- **CI** (T12): cobertura de `montos-oficial.ts` y `fecha.ts`, cwd de `generar-sintetico.spec`, caso de ruta de `hu40-api` y 6 E2E. Corregidos en T12b (8db05cb).
- Detalle de las rondas 1 y 2 en `docs/specs/HALLAZGOS.md`. Ningún hallazgo de 043 queda abierto en `ESTADO.md`.

## Límites aceptados

- **H-043-T13-3** (aceptado por el usuario, 2026-12-07): una columna opcional con otro nombre en el export de SUNAT (por ejemplo, con espacios alrededor de `/` o sin tilde) no rompe la descarga, pero el dato queda vacío en silencio. R-4 lo cubre en la prevalidación, pero no avisa del cambio de encabezado. Candidato para una spec futura (aviso de «columna opcional ausente»).
- **Dato borrado a propósito** (R-8, 2026-12-06): un dato que el contador borra con «Editar datos para SUNAT» vuelve en la siguiente re-descarga si SUNAT lo trae, sin auditoría.

## Riesgos

- **Excluidos del RCE (reporte 5.37)**, fuera de 043: trae el encabezado de 80 columnas de la propuesta 5.34, pero cada fila tiene solo 41 celdas. `leerTxt` (041) la rechazaría con `fila_invalida`. Una spec que use 5.37 debe aceptar filas que terminen después del campo 41 y fijar un plazo máximo: sin datos, el ticket se queda en `01`.
- **F-2** (aceptado en la spec): la versión más nueva de los anexos de SUNAT no se revisó; se partió de RS 112-2021 y RS 040-2022.
- **PVSIRE sin conexión**: valida solo la estructura. Las validaciones de SUNAT al recibir (cruce con la propuesta, CAR, estado de los comprobantes) se prueban en el piloto de 032 (P-4).
- **Puntos [B] sin confirmar**: el 6 (boleta en USD sin cliente) y el 9 (valores reales de las columnas nuevas del export). El 9 se confirma con la prueba de contrato de 041 y una propuesta real.

## Notas

- **Migraciones**: 0100 (formato oficial) y 0101 (completar datos de SUNAT). Solo agregan columnas y funciones, dan permisos de UPDATE por columna y ajustan el trigger `venta_inmutable`; ninguna tabla nueva ni cambio de RLS. Los previos abiertos antes del despliegue darán `resumen_cambiado` una vez (T8).
- **Siguiente migración libre: 0102.**
- El plan no recoge 0101 ni la ruta de R-8 de ventas (T8, ver `resultados.md#T8`). El generador PVSIRE está en `packages/sunat/src/pvsire/` (H-043-T13-2 corregido en el plan).
- Fuera de 043: `packages/domain/src/formatos/nombres.spec.ts` (ya en `main`) usa un RUC con dígito verificador inválido. Cambiarlo cuando se toque ese archivo (R-7).
- No se abrió PR ni se hizo merge; el usuario decide cuándo.
