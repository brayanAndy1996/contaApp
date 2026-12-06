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

## T5
- Commit 2dd6258. Migración 0100 (columnas de `compra_version` y `venta`, CHECK de `car` y `dam_anio`, `.TXT` en `archivo_generado_nombre_txt_formato` hasta 96 caracteres, R-HIS copia los datos nuevos). RLS y grants sin cambios.
- Pruebas: T4 en verde (aislamiento 48, sire-archivo 454, worker 15 int + 18 unit, backend 52 int). db 2688/2688, shared 4735/4735, domain 4433/4433, worker unit 778/778, worker int (subconjunto) sin fallos, backend int de archivos/compras/ventas 172/172. Aislamiento completo 4785/4787: fallan `credencial-r1a.adv` (`MERGE … RETURNING` exige PG17; local es PG16, CI usa 17) y `planes.spec` (restos de corridas interrumpidas). Pendiente: CI completo con E2E (T12).
- Alta manual de compras: 28 pruebas nuevas, escritas después del código (sin rojo previo demostrado: desvío de TDD).
- Fuera de lo pedido: en `packages/domain` (`ventaAFila`/`compraLeidaAFila` pasan `datosOficiales`; consumidor final «0»/«-» sin tipo; aviso `SIN_FILAS` en `prepararArchivo`); `packages/sunat/empaquetar.ts` acepta `.TXT`.
- Pruebas existentes tocadas (CA-12): (b) listas de columnas en `packages/db/src/schema/{compras,ventas}.spec.ts` y `tests/aislamiento/{venta,compras-tablas}.spec.ts`; `mapeo-{compras,ventas}.spec.ts`; «ningún number en la fila»; relleno `CAR SUNAT` → `Detracción` en `sunat/src/http/{ronda2.adv,registro-presentado.http}.spec.ts`. (a) registro provisional en `sunat/src/formatos/{fixture-012,ronda1a.adv,ronda1b.adv}.spec.ts`, 7 int del worker y `apps/worker/test/archivos.ts`, backend `previo.int`, `generar.int`, `exclusion.int` (mock con `apps/backend/test/dominio-provisional.ts`) e `integracion-012.int`. Cuatro `*.adv.spec.ts` tocados solo por registro o relleno, sin cambiar aserciones (el usuario aceptó dejarlos así, 2026-12-06).
- Contrato para T6: rutas existentes. Editar compra `POST …/compras/:id/editar` `{ versionBase, cambios: { …, datosOficiales? } }` (mezcla por dato, `null` borra, `{}` → 400). Alta compra `POST …/compras` con `datosOficiales?` (`car`, `fechaVencimiento`, `damAnio`, `modificado{fecha,tipo,serie,numero,dam?}`). Alta venta `POST …/ventas` con `datosOficiales?` (`fechaVencimiento`, `modificado` sin `dam`, `nombreContraparte` ≤ 200). Lectura `FilaCompraVista.datosOficiales?`, `VentaDto.datosOficiales?` (ausente sin datos). Previo: aviso `SIN_FILAS` («Sin operaciones: se enviará un archivo vacío»); errores `FALTA_VENCIMIENTO`, `FALTA_DOC_MODIFICADO`, `DAM_ANIO`, `FALTA_NOMBRE_CLIENTE`.
- Riesgos para T7: formato real de las columnas nuevas del export (una celda rara tumba toda la descarga con `fila_invalida`); nombre del cliente de ventas no editable (un `|` bloquea el archivo); documento modificado parcial del export guardado con «»; `datosOficiales` que evite el DTO; escrituras por rol del DTO de ventas; filas viejas sin datos (R-4); consumidor final en el adaptador del dominio.

## T7
- 2 rondas, ~85 pruebas. Archivos: `packages/domain/src/formatos/oficial-043{,-r2}.adv.spec.ts`, `packages/shared/src/datos-oficiales-043.adv.spec.ts`, `packages/sire-archivo/src/txt/mapeo-oficial-043.adv.spec.ts`, `apps/worker/src/trabajos/procesadores/formato-oficial-043.adv.int.spec.ts`. En rojo: domain 10, shared 9, sire-archivo 3, worker int 2.
- Hallazgos:
  - **H-043-1 · alta** · `apps/worker/src/trabajos/persistidores/ventas.ts:72`: la re-descarga no completa datos nuevos en filas «iguales» y las ventas no se editan → facturas, NC y tipo 14 de periodos previos a 0100 quedan bloqueados (solo se desbloquean excluyendo).
  - **H-043-2 · media** · `packages/domain/src/archivos/huella.ts:23-55,73`: `canonDeCopias` no incluye `datosOficiales` ni razón social del declarante → el previo y el archivo generado pueden diferir con la misma huella (P-2 de 012b).
  - **H-043-3 · media** · `packages/shared/src/datos-oficiales.ts:17,73` y `packages/sire-archivo/src/datos-oficiales.ts:106-111`: `nombreContraparte` acepta `/`, `\`, `’`, NFD, NBSP, emoji, solo espacios → RVIE bloqueado sin remedio (no editable).
  - **H-043-4 · media** · `packages/domain/src/formatos/valores.ts:53-56`, `prevalidacion/oficial.ts:51`, `formatos/condiciones.ts:56`: fechas nuevas en DD/MM/AAAA pasan sin validar (31/02, límite del tipo 14, R-5 no se activa). Solo por la API pública del dominio.
  - **H-043-5 · baja** · `prevalidacion/estructura.ts:93-96`: RUC del cliente (tipo 6) en ventas sin dígito verificador.
  - **H-043-6 · baja** · `archivos/adaptadores.ts:65-67`, `formatos/valores.ts:188-192`: contraparte `{tipo:"1", numero:"-"}` escribe tipo sin número.
  - **H-043-7 · baja** · `prevalidacion/oficial.ts:113`: nombre del cliente solo con espacios cumple R-4.
  - **H-043-8 · baja** · `formatos/valores.ts:195-198`: NC de periodo anterior con montos positivos escribe descuento positivo.
  - **H-043-9 · baja [B]** · `sire-archivo/src/datos-oficiales.ts:98,101`, `txt/mapeo-compras.ts:116`: relleno en columnas que no aplican al tipo («Año»=«0», «00/00/0000») tumba toda la descarga.
- Sin defecto: caracteres hostiles en textos, conteo de separadores y columnas con datos extremos, DAM, fechas límite, C-2/C-4, CAR corto en modo `propuesta`, umbral USD, cabecera y libros cruzados, D-2 (candidato no genera), DTO (tipos, `{}`, `null`, claves extra, `__proto__`), RLS, concurrencia (409), R-HIS y deshacer/rehacer.
- Observación previa a 043 (012b): `permiteProvisional(undefined)` devuelve `true`; sin `NODE_ENV` en producción se generaría con el candidato.

## T6
- Frontend: sección «Datos para SUNAT» (`components/datos-sunat/seccion-datos-sunat.tsx`, `lib/datos-sunat.ts`) en el alta de compras y de ventas; edición de compras como diálogo «Editar datos para SUNAT» desde el menú de la fila (la edición en celdas solo cubre montos); CAR de solo lectura. Previo: aviso `SIN_FILAS` y explicación de los errores nuevos con aviso de filas viejas.
- 35 pruebas nuevas en 5 archivos; suite del frontend 2172/2172 (217 archivos); `tsc` y lint limpios. E2E de 012b y 014 sin correr aquí (Playwright): pendiente de T12.
- Desvíos: sin React Hook Form ni TanStack Query (no están en el frontend; se siguió `useState` + zod de shared). El nombre del cliente en ventas se marca obligatorio pero no bloquea el alta (bloquear rompería `ventas/page.spec`, `agregar-venta.prellenado.spec` y probablemente `cruce-sol.e2e.ts`); el previo lo exige con `FALTA_NOMBRE_CLIENTE`.

## T8b
- Botón en línea «Datos SUNAT» por fila de ventas (la grilla no tiene menú por fila) y diálogo `components/ventas/editar-datos-sunat-venta.tsx`: nombre del cliente, vencimiento (14) y documento modificado (07, 08, 87, 88, sin DAM); mezcla por dato, `null` borra, nunca `{}`; reemplaza la fila con el `VentaDto` y recarga el previo. Permiso `sire.clasificar` y estado editable, como el alta manual.
- 18 pruebas nuevas, 1 existente ajustada (aviso de filas viejas ahora menciona ventas); frontend 2190/2190, `tsc` y lint limpios.
- Por confirmar con T8: esquema de edición de ventas local (TODO(043)) hasta que `packages/shared` lo exporte; códigos 403/409 existentes de ventas; ventas excluidas no se bloquean en la UI.

## T8
- Commit 5dd8499. H-043-1 a H-043-9 corregidos; R-8 (CA-13) y R-9 (CA-14) en verde.
- R-8: re-descarga/importación completan solo datos en NULL (modificado entero solo si todas sus columnas eran NULL). Migración `0101_datos_sunat_completar.sql`: `venta_inmutable` admite UPDATE solo de las 6 columnas de datos para SUNAT (worker solo NULL → valor); `compra_version` sigue sin UPDATE para ningún rol (RNF-052) y el worker completa con la función SECURITY DEFINER `completar_datos_compras` (solo las 8 columnas, NULL → valor, versión vigente). Ruta `POST …/ventas/:ventaId/datos-sunat` (`ventaDatosSunatSchema`, permiso `sire.clasificar`, auditoría `venta.datos_sunat_editados` con `{periodo, campos}`; 400 → 409/403 → 404).
- H-043-2: huella `h2` con datos oficiales normalizados y razón social del declarante. H-043-4: `FECHA_INVALIDA` en la prevalidación. H-043-8: `PATRON` en `descuentoBase`/`descuentoIgv`. R-9: `permiteProvisional` `false` con `undefined` y con `""`.
- Pruebas existentes cambiadas: `formato-oficial.int.spec.ts` del worker (R-8 invierte la segunda descarga), `h1` → `h2` en `huella.spec.ts` y `preparar.spec.ts`, inventario de `escalada.adv.spec.ts` (+2 funciones).
- Suites: domain 4502, shared 4753, sire-archivo 462, db 2688, worker unit 778, worker int afectada 321, backend int 1691 (+642), backend unit 1715, aislamiento 4782 (fallan las 2 conocidas: PG17 y `planes.spec`).
- Riesgos para ronda 2: UPDATE abierto en `venta` (trigger con `to_jsonb`, purgador, carrera edición/generación); función SECURITY DEFINER nueva (filtro por estudio con RLS FORCE, filas descartadas/excluidas); claves repetidas al completar; previos abiertos antes del despliegue darán `resumen_cambiado` una vez; frontend aún con esquema local (TODO(043)).

## T8b (continuación)
- El diálogo y el alta de ventas validan con `ventaDatosSunatSchema`/`ventaAgregarSchema` de shared (sin esquema local); nombre recortado, solo espacios o `|`, `/`, `\` → error junto al campo y no se envía. Prueba nueva del 403 `periodo_revisado`. Frontend 2203/2203, `tsc` y lint limpios.

## T7 · ronda 2
- 58 pruebas (16 + 31 + 9 + 2; el informe decía 63) (11 en rojo): `packages/domain/src/archivos/huella-entorno-043-r2.adv.spec.ts`, `tests/aislamiento/datos-sunat-043-r2.adv.spec.ts`, `apps/backend/src/modules/ventas/datos-sunat-043-r2.adv.int.spec.ts`, `apps/worker/src/trabajos/procesadores/completar-datos-043-r2.adv.int.spec.ts`.
- Hallazgos:
  - **H-043-R2-1 · media** · `apps/backend/src/modules/ventas/ventas.service.ts:353-358` + `packages/db/src/datos-oficiales.ts:127-130`: editar solo el nombre de una venta con modificado parcial reescribe el modificado con `""` (`?? null` no convierte «» en NULL): 500 si falta la fecha (`""::date`), o tipo/serie/número pasan de NULL a «» y la re-descarga ya no los completa. Corrección: usar la regla `aNulo` («» → NULL).
  - **H-043-R2-2 · baja** · `packages/domain/src/archivos/entorno.ts:6`: `NODE_ENV` mal escrito (« production », «PRODUCTION», «prod», espacios) permite el candidato. Corrección: lista permitida exacta `development`/`test`.
  - **H-043-R2-3 · baja** · `packages/db/src/propuestas/complemento.ts:93-104` (`igualesDe`): con la clave repetida solo se mira la primera aparición; el dato de la segunda se pierde. Corrección: primer valor no vacío de cada dato entre las apariciones.
  - **H-043-R2-4 · baja (decisión de producto)** · mismo `igualesDe`: apariciones con nombres distintos → se guarda el primero en silencio.
- Sin defecto: trigger `venta_inmutable` (otras columnas, UPDATE vacío, worker solo NULL → valor, RLS, superusuario, columna futura, `DISABLE TRIGGER`, `session_replication_role`, purgador); `completar_datos_compras` (SECURITY DEFINER con `search_path` fijo, EXECUTE solo worker, otro estudio, versión vigente, descartadas, sin pisar, sin mezclar modificado); ruta de ventas (claves extra, `__proto__`, reenvío idempotente); carrera edición/generación serializada por advisory + `resumen_cambiado` (revisada en código); huella `h2` sin colisiones.
- Observaciones: `completar_datos_compras` con clave repetida elegiría de forma no determinista (hoy el worker deduplica antes); un dato borrado a propósito con `null` vuelve en la siguiente re-descarga (conforme a R-8 tal como está escrita).

## T8c
- Commit 92528e9. H-043-R2-1: `editarDatosSunat` arma columnas con `columnasDeVenta` («» → NULL); compras no tenía el patrón. H-043-R2-2: `permiteProvisional` solo con `development`/`test` exactos. H-043-R2-3/4: `igualesDe` agrupa por clave y `fusionarDatosOficiales` toma el primer valor no vacío; valores distintos → no se completa; modificado como bloque; una fila por clave hacia `completar_datos_compras`.
- Ronda 2 en verde (58). domain 4518, db 2688, backend int ventas+compras 1516, worker int 760, aislamiento 4817 (fallan las 2 conocidas). `tsc` y lint limpios.
- Prueba existente cambiada: `packages/domain/src/archivos/entorno.spec.ts` (012b) esperaba `true` con `staging` y `local`; R-9 lo invierte. Un despliegue con otro `NODE_ENV` ya no genera con formatos `oficial: false`.

## T9
- Generador: `packages/sunat/src/pvsire/generar-sintetico.ts` (y `cli.ts`), en `packages/sunat` y no en `packages/domain` porque el ZIP lo arma `empaquetar` de sunat y domain no puede depender de sunat. Script `pvsire:sintetico` de ese paquete. Prueba unitaria: `generar-sintetico.spec.ts` (carpeta temporal, 3 ZIP con nombre oficial, RUC inválido, salida dentro del repo). Ningún CI lo ejecuta.
- Sin RUC en el código: el del declarante llega por `--ruc`; los de proveedores y clientes se calculan (dígito verificador válido, distintos del declarante). Todo es sintético; nada se envía a SUNAT.
- Casos del RCE (13 líneas, en los dos ZIP): factura 01; DGNG; mixta (BI 8.97 + no gravado 12.51); ISC; ICBPER; USD con TC 3.300; NC del periodo; NC de periodo anterior; NC que modifica una DAM (campo 31); ND; tipo 14 con vencimiento; DAM 50 (aduana en la serie, año en el campo 9, fecha de pago); y una fila agregada a mano (F009-9001) sin CAR de la propuesta, para el CAR armado por la Tabla 7. En `car: "propuesta"` las demás filas llevan el CAR de la Tabla 7 simulando el de la propuesta.
- Casos del RVIE (9 líneas): factura con RUC y nombre; boleta al consumidor final; boleta de 700.00 con DNI y nombre; NC del periodo; NC de periodo anterior; ND de periodo anterior; tipo 14 con vencimiento; USD con TC 3.300; ISC, ICBPER, exonerada, inafecta y otros.
- No incluidos: boleta en el RCE (los casos de T2 no la traen y una boleta como compra mezcla otra regla); DAM y DGNG en el RVIE (solo existen en compras); la boleta en USD sin cliente para el punto [B] 6 (el dominio la rechaza con R-4, así que no se puede generar sin saltarse la prevalidación).

### Instrucciones para el usuario (T10)
Usa un RUC de prueba y nada de datos reales. Nada de esto envía información a SUNAT.

1. **Genera los ZIP.** Desde la raíz del repo, con `pnpm install` ya hecho:
   ```
   pnpm --filter @contapp/sunat pvsire:sintetico --ruc <RUC de prueba> --periodo AAAAMM
   ```
   El periodo es el que usarás en el PVSIRE (AAAAMM, desde 202301). La primera vez compila los paquetes y tarda un poco. Los ZIP quedan en `~/contapp-pvsire/`; con `--salida <carpeta>` eliges otra, pero nunca dentro del repo (el script se niega). Imprime la ruta de cada ZIP y su SHA-256.
2. **Revisa lo que dejó.** Tres ZIP con el nombre oficial de cada libro:
   - `~/contapp-pvsire/rce-car-vacio/LE{RUC}{AAAAMM}00080400021{I}12.zip` (compras, campo 4 vacío).
   - `~/contapp-pvsire/rce-car-propuesta/LE{RUC}{AAAAMM}00080400021{I}12.zip` (compras, campo 4 con el CAR). Tiene el mismo nombre que el anterior: por eso van en carpetas distintas. Cárgalos uno por vez.
   - `~/contapp-pvsire/rvie/LE{RUC}{AAAAMM}00140400021{I}12.zip` (ventas).
3. **Cárgalos en el PVSIRE**, con el RUC de prueba y el periodo del paso 1, solo para validar (no confirmes ni envíes nada a SUNAT):
   - Los dos ZIP de `rce-car-vacio` y `rce-car-propuesta`: opción de reemplazo de la propuesta del Registro de Compras (RCE).
   - El ZIP de `rvie`: opción de reemplazo de la propuesta del Registro de Ventas e Ingresos (RVIE).
   El nombre exacto del menú puede variar según la versión del PVSIRE.
4. **Copia de vuelta, por cada ZIP, solo una de estas dos cosas** (sin RUC, nombres, montos ni líneas del archivo):
   - `válido`; o
   - el código de error y el campo (y el número de línea si lo muestra). Ejemplo: `rce-car-propuesta: error 1234, campo 4`.
   Si te muestra varios errores, copia todos los códigos con su campo. Si un ZIP falla, igual prueba los otros dos.
5. **Qué confirma cada resultado** (puntos [B] de A.6 del plan):

| [B] | Qué es | Dónde se confirma |
|---|---|---|
| 1 · C-1 | Campo 4 del RCE: vacío o con CAR (Tabla 7) | Comparar `rce-car-vacio` con `rce-car-propuesta`. La fila F009-9001 prueba el CAR armado. Gana el que sea válido; si son válidos los dos, queda `vacio` (lo que dice la norma) |
| 2 · R-2 | Latin1, CRLF, sin palote final y negativo pegado (`-12.34`) | Los tres ZIP: las NC traen montos negativos. Un error en un monto o en el fin de línea apunta aquí |
| 3 | Tipo de cambio en PEN vacío (en lugar de `1.000`) | Cualquier fila en PEN de los tres ZIP; el formato `3.300` de las filas en USD |
| 4 | RCE campo 36 (IMB) en `0.00` | Los dos RCE |
| 5 | Patrones de serie y número | Serie `0001` del tipo 14, serie `118` de la DAM, `FC01` de la NC y `F001`/`F009`/`B001` en los tres ZIP |
| 6 | Umbral de 700.00 de la boleta en USD (RVIE 11 a 13) | No lo cubre este generador (ver «No incluidos»); queda para T11 si hace falta |
| 7 | RCE campo 6 de la DAM: «menor» o «menor o igual» al periodo | La DAM trae fecha de pago dentro del periodo: `válido` confirma «menor o igual»; un error en el campo 6 de esa fila indica «menor» |
| 8 | Extensión `.TXT` en mayúsculas dentro del ZIP | Los tres ZIP (el nombre del ZIP es `.zip`; el TXT interno, `.TXT`) |
| 9 | Valores reales de las columnas nuevas del export | No pasa por el PVSIRE: se confirma con una propuesta real en la prueba de contrato de 041 |

Con los dos libros en `válido` (el RCE en la variante que gane), T11 pasa los formatos a `oficial: true` y quita `-candidato` (R-1).

## T10
- 2026-12-06, el usuario validó en el PVSIRE los tres ZIP de T9 (RUC de prueba y periodo de prueba; no se registran aquí). Nada se envió a SUNAT.
  - `rce-car-vacio`: **válido**.
  - `rce-car-propuesta`: **válido**.
  - `rvie`: **válido**.
- Puntos [B] de A.6:
  - **1 · C-1:** las dos variantes son válidas. Queda `car: "vacio"`, como dice la norma.
  - **2 · R-2:** NC con negativo pegado (`-100.00`) válidas. Se confirman sin palote final, el separador y el formato de las líneas tal como se generan. La codificación y el fin de línea son los del generador, `latin1` y CRLF, y el PVSIRE los aceptó.
  - **3:** el tipo de cambio va vacío en PEN y como `3.300` en USD.
  - **4:** el campo 36 del RCE va en `0.00`.
  - **5:** se aceptan las series `0001`, `118`, `FC01`, `F001`, `F009` y `B001`.
  - **7:** «menor o igual» al periodo (la DAM con fecha de pago dentro del periodo fue válida).
  - **8:** `.TXT` en mayúsculas.
  - **6** (boleta USD sin cliente) y **9** (valores reales del export): siguen sin confirmar. El 9 se confirma con la prueba de contrato de 041.
- Límite: el PVSIRE valida la estructura sin conexión. Las validaciones que SUNAT hace al recibir el archivo (cruce con la propuesta y el CAR, estado de los comprobantes) se prueban recién en el piloto de 032 (P-4).

## T11
- Commit 6e2c79e. `FORMATO_OFICIAL_RCE` y `FORMATO_OFICIAL_RVIE` con `oficial: true`, versiones `anexo11-rs040-2022` y `anexo3-rs112-2021`, `car: "vacio"` y R-2 sin cambios. El generador sintético ya no pasa `permitirProvisional`. `generar-archivo.ts` y `previo.ts` siguen pasando `permiteProvisional(NODE_ENV)` (filtro general que protege al provisional).
- Pruebas ajustadas: domain (`registro-oficial`, `oficial-rce`, `oficial-rve`, `archivo-vacio`, `registro`, `generar`, `prevalidacion/ventas-txt`), worker (`generar-archivo-oficial.int` +2 casos en producción, `generar-archivo.int`, `test/archivos.ts`), backend (`previo-oficial.int`). Adversariales: `oficial-043.adv` («no oficial no genera» con el provisional y con un oficial registrado `oficial: false`, más estricta), `huella-entorno-043-r2.adv` (solo texto), `ronda2b.adv` (superficie pública con `armarCar`/`emisorCar` de T9; ya fallaba). Aislamiento: `formato-oficial-repos.spec.ts` acotado al cliente de la prueba (colisión con datos de otras suites).
- Suites en verde: domain 4519, sunat 1034, shared 4753, sire-archivo 462, worker int 87 + unit 37, backend int archivos 184 + compras/ventas 1516 + unit 331, aislamiento afectado 186. `tsc` y lint limpios.
- Nota: solo datos de desarrollo y pruebas tienen `formato_version` con `-candidato`; producción nunca generó con el candidato.
