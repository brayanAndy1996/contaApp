# Resultados 058a

## T1 · Pruebas de contratos y BD (rojo)

| Para | Comando | Resultado | Motivo del rojo |
|---|---|---|---|
| T2 | `pnpm --filter @contapp/shared test` | 110 rojas, 5254 verdes | 104 de 108 en `compras/grilla-058.spec.ts` (faltan exportaciones, campos y el motivo obligatorio) y 6 viejas |
| T3 | `vitest run compras-grilla-058` en `tests/aislamiento` | 76 rojas, 3 verdes | faltan `idsDelFiltro` y `leerExtrasGrilla`; `listarCompras` ignora `orden` y `sentido`; el lote ignora `ids` |

Las 3 verdes de BD fijan lo de hoy: fecha ascendente, el orden por defecto y RLS al ordenar. Typecheck y lint de `shared`, en verde.

**Expectativas viejas cambiadas**
- Motivo obligatorio (P-4): `esquemas.spec.ts`, `masivas.spec.ts`, `correcciones-t18.spec.ts`.
- `orden` y `sentido` con valor por defecto: `filtros.spec.ts` (2), `filtros-regla.spec.ts`.

**Supuestos que fijan las pruebas** (el plan no los dice)
- `totalesComprasSchema.sinConvertir` es un contador entero, como `porConfirmar`.
- `idsDelFiltro` devuelve `string[]`; `leerLoteParaResumen` recibe `ids` como sexto argumento.
- `leerExtrasGrilla` trae una entrada por cada compra visible, y corta la glosa a 200.
- En `alertas`, una fila sin reglas cuenta como vacía.

## T4 · Pruebas del backend y aislamiento (rojo)

Con T3 en `df98414`, base propia. `test:int` de `compras`, `gastos` y `aislamiento`: 60 rojas, 2212 verdes. Unitarias del backend: 3 rojas, 1840 verdes. `shared`: 5364 verdes.

| Archivo | Rojas | Motivo |
|---|---|---|
| `compras/totales.int.spec.ts` (nuevo) | 38 | no existe `GET …/compras/totales` |
| `compras/grilla-058.int.spec.ts` (nuevo) | 15 | el listado ignora `orden`, el cursor no lleva `o,d,k`, sin `glosa` ni `corregida`, Excel sin «Sin motivo registrado» |
| `aislamiento/hu40-api.int.spec.ts` | 5 | falta la ruta `totales` |
| `compras/{lectura,aceptar-gp}.int.spec.ts` | 2 | claves nuevas de la fila; motivo de R-GP |
| `compras/transformar.spec.ts` | 3 | R-GP guarda `motivo: null` |

El 400 por motivo ausente o inválido ya está en verde por los contratos de T2. `typecheck` del backend falla solo en `vistas.ts` (faltan `glosa` y `corregida`, T5).

**Expectativas viejas cambiadas**
- Motivo obligatorio (P-4): `motivo` en los `excluir` de `compras`, `gastos` y `hu40`; `acciones.int` «el motivo es opcional» pasa a 400 sin motivo.
- Motivo de R-GP (R-4): `transformar.spec.ts` esperaba `null`.
- Fila con `glosa` y `corregida` (R-1): `CLAVES_FILA` de `lectura.int`.
- `orden` y `sentido` por defecto: `shared/compras/historial.spec.ts`.

**Supuestos y límites**
- `totales.n` cuenta lo filtrado; no se fija si incluye las filas sin TC.
- R-GP antigua sin palabra: por HTTP siempre da `revisar_de_nuevo` (027); se prueba en `transformarSugerencia`, sin pedir confirmación.
- El motivo de R-GP se espera desde `transformar.ts`.

## T6 · Pruebas del frontend (rojo)

`vitest` de `apps/frontend`: 41 rojas de 2513 (T7 12, T8 14, T9 15). `tsc` y `lint`, en verde. `t22a.spec.tsx` (prorrata, ajena) falló una vez con la suite entera y pasa sola.

| Para | Archivos | Rojas |
|---|---|---|
| T7 | `lib/{compras,filas-compras,totales-compras}`, `{excluir-compra,barra-masiva,historial-compra}` | 12 |
| T8 | `lib/columnas-compras`, `{selector-columnas,orden-compras,pie-compras}` | 14 |
| T9 | `compras/page.grilla-058.spec.tsx` | 15 |

**Expectativas viejas cambiadas**
- Motivo obligatorio (P-4): `excluir-compra` (antes enviaba sin la clave), y las exclusiones ahora lo escriben en `acciones-fila-compras.aprender`, `aprender-palabras`, `lupa-gastos` y `page.integracion`.
- Columnas nuevas (R-1): `grilla-compras` toma la última columna de `aria-colcount`; el ancho simulado pasa de 3200 a 6000.
- `pruebas/compras.ts`: filas con `glosa` y `corregida`; simula `/totales` y el orden.

**Contratos que fijan las pruebas** (stubs creados)
- `lib/totales-compras.ts`: `useTotalesCompras({clienteId, periodo, activo, filtros})` → `{totales, estado: "cargando"|"listo"|"error", recargar}`.
- `lib/compras.ts`: `OrdenListado {orden, sentido}`, opción `orden` de `cargarPeriodo` y de `useFilasCompras`.
- `lib/columnas-compras.ts`: `leerColumnasOcultas()` y `guardarColumnasOcultas(ids)`, clave `contapp.compras.columnas`.
- `SelectorColumnas {ocultas, alCambiar}`, `OrdenarPor {orden, sentido, alCambiar}`, `PieCompras {columnas, totales, estado, alReintentar}`.
- DOM: pie con `data-pie` y `role="row"` dentro de la grilla, celdas `data-col`; encabezado que ordena, con botón y `aria-sort`.
- Textos: «Motivo», «Escribe el motivo de la exclusión.», «Columnas» (grupo «Columnas visibles»), «Ordenar por», «Sentido», «Ascendente», «Descendente», «Totales», «N por confirmar», «N sin tipo de cambio», «No se pudieron calcular los totales».
- Sin totales, `GrillaCompras` no pinta pie (su prueba de `aria-rowcount` no cambia).

## T8 · Piezas de la grilla

Pruebas de T8: 14 de T6 y 4 propias (`components/compras/piezas-grilla.tactil.spec.tsx`), en verde. `tsc` del frontend y `eslint` de las piezas, en verde.

**Para T9**
- Qué es fijo se define solo en `COLUMNAS_FIJAS` (`lib/columnas-compras.ts`). `components/compras/columnas-compras.ts` (ruta de T9) aún repite `IDS_INICIO` e `IDS_FIN`: deben salir de ahí. `COLUMNAS_GRILLA` y `NOMBRES_COLUMNAS` dan el orden y los nombres.
- `PieCompras` recibe todas las columnas visibles (sin virtualizar), con el estilo de las fijas, y va dentro del desplazamiento, tras las filas. `indiceFila` (opcional) es su `aria-rowindex`; sumarlo a `aria-rowcount`. Sin totales, la grilla no lo monta.
- La preferencia se lee en un efecto, no en el primer render (hidratación).

## T7 · Cliente HTTP, motivo e historial

- Las 12 rojas de T7, en verde; `compras` y `gastos` del frontend: 448 de 448. Suite completa: 2502 de 2517, las 15 restantes son de T9. `tsc` y `lint`, en verde.
- Además del plan: al reordenar, la barra masiva se deshabilita mientras falten cargar compras seleccionadas (texto `M.seleccionSinCargar`), para no aplicar la acción solo a una parte.
- Para T9: `useTotalesCompras().recargar` usa siempre los filtros vigentes (sirve dentro de `recargarResumen`).

## T5 · Backend

`test:int` de `compras`, `gastos`, `archivos`, `prorrata` y `aislamiento`: 2793 verdes, 1 roja. Unitarias, `typecheck` y `lint`, en verde.

**Roja por la prueba, no por el código:** `grilla-058.int.spec.ts` «una agregada es «a mano»» exige 200 al agregar (`accion(c, "", …)`), pero el alta responde 201 desde la 014 (D-7; lo fija `acciones.int.spec.ts`). Con 201 en esa línea, pasa entera (comprobado en una copia).

**CA-13** (HTTP, 5.000 compras con XML, mediana de 5)

| Petición | ms |
|---|---|
| Listar, primera página de 1.000 / de 5.000 | 67 / 172 |
| Siguiente página de 1.000: por fecha / total / glosa | 61 / 60 / 148 |
| Ordenar, 1.000 filas, las 23 columnas | 58 a 97 |
| Ordenar por glosa, 5.000 filas | 206 |
| Totales sin filtro / resumen | 280 / 256 |

## T9 · Integrar la grilla y la página

- `vitest` de `apps/frontend`: 2522 de 2522 (las 15 rojas de T9 y 5 propias en `compras/page.grilla-058-t9.spec.tsx`). `typecheck` y `lint`, en verde.
- **Barra masiva al reordenar:** integrada no se bloqueaba (la página descartaba de la selección lo aún no cargado y habría aplicado a una parte). Corregido en `page.tsx`; la prueba propia falla sin el arreglo.
- **Motivo en blanco** (exclusiones antiguas con `""`): grilla e historial lo tratan como sin motivo.
- Sin la propiedad `columnasOcultas`, la grilla usa las ocultas al inicio de la spec (TC, Glosa y Origen).
- Cambiar las columnas visibles guarda antes la fila en edición, igual que ordenar.
- **Chromium con los dobles, 1366 y 390 px:** pie y cabecera alineados con las filas (también desplazando y con columnas ocultas), la página no se desplaza en horizontal y la fila activa no queda bajo el pie.
- **Para el usuario (015 P-8):** a 1366 px las fijas suman 946 de 1060 px y quedan 114 para las demás. Glosa (240), Estado (200), Origen (148) y Alertas (300) nunca se ven enteras; el motivo completo queda en el `title` y en Historial.

## T12 · E2E, volumen y criterios

E2E con backend, worker y base reales (PostgreSQL 16, adaptadores en `mock`). Nuevas: `tests/e2e/flujos/grilla-058.e2e.ts` (12 pruebas, E-19) y CA-13 en `volumen.e2e.ts`. No se tocó código de producción.

| Criterio | Estado | Evidencia (E2E = `grilla-058`; int = backend) |
|---|---|---|
| CA-1 | cumple | E2E «cifras de CA-1»: 420.00 / 75.60 / 495.60, 236.00, 795.00 / 143.10 / 938.10, «1 por confirmar»; `totales.int` «CA-1» |
| CA-2 | cumple | E2E «el pie es «Vigente»…» (dos pruebas: editar, excluir, deshacer, filtrar; por confirmar y sin TC, 11 casilleros); `totales.int` «CA-2» |
| CA-3 | cumple | E2E «columnas nuevas con y sin dato»; deshacer devuelve «SUNAT» |
| CA-4 | cumple | E2E «motivo obligatorio en fila, en lote de 12 y en la API» (400 y sin versión nueva) e historial; `grilla-058.int` «R-4 · CA-4»; R-GP en «casos reales» |
| CA-5 | cumple | E2E con motivo `NULL` y en blanco: «Sin motivo registrado», restaurar y deshacer; `grilla-058.int` «CA-5» (revisado y Excel) |
| CA-12 | cumple | `totales.int` «CA-12»; `acciones.int` (matriz estado × permiso, 409 `periodo_generado` y `version_obsoleta`, 403 lectura); `hu40-api.int` (404 ajeno). Sin E2E propio |
| CA-13 | cumple | Tiempos abajo; E2E «a 390 px solo se desplaza la grilla» |
| Casos reales | cumple | E2E: «Gasto personal (R-GP): zapatilla» y San Juan con ISC 770.00 en el pie |

**CA-13** (5.000 filas con XML sembradas por SQL; mediana de 3 salvo ordenar en navegador; rango de tres corridas)

| Medida | ms | Tope |
|---|---|---|
| HTTP: primera página de 1.000 / de 5.000 | 56 a 81 / 267 a 327 | 2.000 |
| HTTP: totales | 171 a 187 | 1.000 |
| HTTP: ordenar por las 23 columnas (1.000 filas) | 49 a 282 (máximo: origen y estado) | 500 |
| Navegador: primeras filas / pie | 389 a 495 / 438 a 490 | 2.000 |
| Navegador: totales al cambiar de vista | 226 a 250 | 1.000 |
| Navegador: ordenar desde el encabezado | 116 a 151 | 500 |

**Otras comprobaciones:** 2.300 filas ordenadas por Total (ambos sentidos) y Proveedor, leídas enteras de la grilla; reordenar con todo seleccionado bloquea la barra hasta cargar y el lote aplica a las 2.300; a 1366×768 fijas solo casilla, comprobante y total, sin celdas tapadas con el teclado.

**E2E viejos cambiados**
- Motivo obligatorio (P-4): `grilla-compras`, `gastos` y `montos-usd`.
- Orden y columnas nuevas: `ORDEN_COLUMNAS`; a 1440 px «Total» es la última, y «Ver comprobante», «Acciones» y los montos quedan fuera de la ventana y virtualizados (`mostrarAcciones`, `desplazarA`, `irAlInicio`) en `archivo`, `grilla-compras`, `montos-usd`, `reglas` y el selector de la lupa.

**Suite completa**

| Suite | Resultado |
|---|---|
| domain · shared · sunat · sire-archivo | 4910 (3 todo) · 5378 · 1521 · 467 |
| db · crypto · storage · correo · queue · sunat-sol · limites | 2761 · 291 · 427 · 118 · 1105 · 570 · 347 |
| aislamiento | 5383 verdes, 1 roja conocida (`credencial-r1a.adv:150`, PG 16), 2 expected fail |
| backend (unitarias · integración) | 1855 · 5960 (1 expected fail) |
| worker (unitarias · integración) · queue int | 1005 · 1053 · 123 |
| frontend | 2558 |
| E2E · volumen | 140 verdes, 2 rojas conocidas (`correo:226`, `cuenta-segura:138`) · 3 |
| lint, typecheck, build | en verde |

Los intermitentes conocidos no fallaron.

**Cobertura** (configuraciones de `backend` y `db`; `shared` y `frontend` con `--coverage` puntual)
- Backend, db y shared: todos los archivos tocados ≥ 90 % (mínimo 92 %). `totales.service.ts` estaba en 83,33 % de ramas y habría hecho fallar `cobertura:backend`; se añadió `totales.service.spec.ts` (100 %).
- Frontend (sin configuración de cobertura): líneas nuevas o cambiadas, 97,7 % de sentencias y 95,3 % de ramas. Por archivo entero quedan bajo 90 %: `page.tsx` 76,1 (funciones), `columnas-compras.ts` 70,6, `filas-compras.ts` 77,0, `excluir-compra.tsx` 80,8, `barra-masiva.tsx` 87,1 y `grilla-compras.tsx` 88,0.

**Repositorio público:** en `58fcb93...HEAD` no hay credenciales, rutas de máquina, correos ni nombres de clientes. Los RUC nuevos son secuencias inventadas en pruebas y ninguno tiene dígito verificador válido (dos lo tenían por azar y se cambiaron).

**Para saber**
- El teclado desplaza la grilla, no la página (de 015): con la grilla a medias en la ventana, la celda activa puede quedar fuera. Se verificó con la grilla entera a la vista.
- Sin verificar: PostgreSQL 17 y el CI, dispositivo táctil y lector de pantalla reales, XML reales (glosa).

## T14 · Revisión final contra la spec

**Aprobada con un cambio (D-1), a corregir antes de fusionar (T14b).** Los criterios de la 058a se cumplen; se contrastó el código, no solo los informes.

**Pruebas corridas aquí, en verde:** backend int de `totales`, `grilla-058`, `acciones`, `aceptar-gp`, `masivas` y `hu40` (1.214); `shared` compras (771), `db` compras (50), aislamiento `compras-grilla-058` (79), frontend compras (506); `typecheck` de los cuatro paquetes.

| Tema | Comprobado en el código |
|---|---|
| Dinero | El pie suma con `resumirCompras` y `Money`; `aCompraDelPie` solo quita la versión 1 y la marca de excluida. El navegador no suma |
| Misma regla | `interior` + `FILTRO` son el `WHERE` del listado, de cada orden y de `idsDelFiltro`; `seleccionDe` da los mismos filtros |
| Cursor | Clave + fecha, serie, número e id; otro orden, sentido o tipo de clave, 400 |
| Aislamiento | Todo en `withTenant()` tras `exigirCliente`; `GET /totales` y los dos `excluir` en `hu40` |
| Motivo | Un esquema para fila y lote; R-GP en `transformarSugerencia`, único otro camino que excluye. La lectura admite versiones sin motivo |
| H-058-1 a 5 | Resueltos de raíz. Sin segunda ronda: ninguno es de severidad media o alta (metodología) |
| Fijas de 1024 a 1440 px | `COLUMNAS_FIJAS.media`, con pruebas en 1023, 1024, 1366, 1440 y 1441 |

**Defectos**
- **D-1 (media-baja, frontend):** tras un 409 `version_obsoleta` se recarga la fila pero no el pie (`page.tsx:362`, `accion-compras.ts:41`). Reproducido: otra persona deja la compra de 119.50 en 354.00; la fila muestra 354.00 y el pie sigue en 320.19, sin aviso, hasta la siguiente acción. El resumen ya se quedaba igual antes de la 058.
- **D-2 (baja, tester; no bloquea):** T12 dice que ningún RUC nuevo tiene dígito verificador válido, y no es exacto: `shared/src/compras/grilla-058.spec.ts:98` y `texto-linea-058.spec.ts:7` repiten uno válido, y `desde-xml-058.spec.ts:10`, otro de una secuencia inventada. Los dos ya estaban en `main`. Conviene usar uno inventado en los archivos nuevos.

**Corregido (T14b):** D-1, con «058a · T14b» de `page.grilla-058-t9.spec.tsx` (409 al editar en la grilla y desde la fila, 404, cierre de la lupa) y «Ubicar» de `page.integracion.spec.tsx`; D-2, en `grilla-058.spec.ts` y `texto-linea-058.spec.ts` de `shared`.

**Puntos vistos**
1. «(solo USD)» es del tipo de cambio: consta. Vencimiento vale para toda moneda.
2. Aviso «sin TC» distinto en resumen y pie: consta. Cada uno cuenta lo que le falta, y la guía lo explica.
3. Alerta dentro de «+N» sin explicación: consta. Exige dos marcas de más peso, y la explicación está en la columna «Alertas» y en la lupa.
4. Fila editada que queda sin IGV: consta. El pie es lo correcto; es de la 015 y está en la guía.
5. Cobertura del frontend: consta. El 90 % se exige al módulo crítico (backend, db y shared), y lo cambiado lo supera.
6. CA-12 sin E2E: suficiente. Permisos y estados los decide el servidor, y están en integración y en `hu40`.
7. Capturas de la guía: no bloquean; rehacerlas con la 058b, que vuelve a cambiar la grilla.

**Sin verificar:** no se repitieron los E2E, los tiempos ni la suite completa (vale T12); faltan PostgreSQL 17 y el CI, táctil y lector de pantalla reales, y glosas de XML reales.

## T15 · Verificación de cierre (2026-12-26)

Rama `claude/blissful-brown-8xbn0x`, tras `eedc744` (T14b). Entorno: Node 24.24.0, PostgreSQL 16 (online), Redis (PONG) y adaptadores en `mock`. E2E con `E2E_CORREO=consola` (sin Docker) y `--trace off`.

| Suite | Resultado |
|---|---|
| `apps/frontend` (vitest) | 248 ficheros, 2564 pruebas: 2564 pasan (EXIT 0) |
| `packages/shared` (vitest) | 98 ficheros, 5378 pruebas: 5378 pasan (EXIT 0) |
| lint (turbo) | 14 tareas, 0 fallos; 12 desde caché de turbo |
| typecheck (turbo) | 24 tareas, 0 fallos; 4 desde caché |
| build (turbo) | 13 tareas, 0 fallos; 10 desde caché |
| E2E `grilla-058`, `grilla-compras`, `lupa`, `montos-usd`, `gastos`, `aprendizaje`, `reglas`, `archivo` | 51 pruebas: 51 pasan, 0 fallan, 0 omitidas |

Ningún fallo ajeno apareció en estas suites. No se corrieron `aislamiento`, `backend`, `worker` ni `db` en T15.

**RUC de prueba (D-2):** en las líneas añadidas de pruebas (sin los `contenido.js` generados de las guías), 6 de 40 literales tipo RUC tienen dígito verificador válido según `packages/shared/src/clientes/ruc.ts`. Están en `desde-xml-058.spec.ts` (2), `grilla-058.adv.int.spec.ts` (2) y `tests/e2e/flujos/grilla-058.e2e.ts` (2). Los 6 son del catálogo sintético del repositorio (`fixtures/rucs-prueba.json`): D-2 queda cerrado.

**Sin verificar:** PostgreSQL 17 y el CI (pendiente del PR), táctil y lector de pantalla reales, glosas de XML reales.

# Resultados 058b · Corregir la fecha y el tipo de cambio

- **B1** (pruebas de dominio y contratos): 127 nuevas; las cifras de CA-6, CA-7 y CA-14, calculadas a mano, cuadran.
- **B2** (ff462c53): `shared` 5442, dominio 5043; `corregir.ts` con 100 % de cobertura. Bordes decididos, en `plan-058b.md`.
- **B3** (0debca1d): BD 23, índice +15, backend 40, worker 6, `hu40` +2 rutas.
- **B4** (4be79609): migración 0114, 3 a 4 ms con 133.333 versiones, sin reescribir. `packages/db` 2.773. Listado de 5.000: 1,05×. Página de 1.000: 1,27× (+20 ms), sobre el límite de 1,2×: aceptado por el orquestador, porque ordenar por la fecha vigente obliga a leer las versiones.
- **B5** (59b2cd14): int del backend 3239 y del worker 293. Toda acción que crea una versión conserva la corrección (`conserva-correccion-058b.int.spec.ts`).
- **Borde del céntimo** (e1a56af8): 3.700 → 3.750 → 3.700 daba 117.99 por 118.00. Ahora volver al TC original devuelve los soles del SIRE, salvo que una edición, clasificación o sugerencia haya movido montos.
- **B6 y B7** (11b95da0, 482f077d): frontend 2680; diálogo visto a 390, 1366 y 1440 px con respuestas simuladas. Auditoría con nombre para cada operación (2b3f294e).

## B10 · E2E, criterios y capturas (2026-12-27)

E2E con backend, worker y base reales (PostgreSQL 16, adaptadores en `mock`). Nueva: `tests/e2e/flujos/corregir-058b.e2e.ts` (9 pruebas, E-20); `siembra-grilla.ts` admite la fecha de la fila. No se tocó código de producción. «int» = `corregir-058b.int.spec.ts` (backend) salvo que diga worker.

| Criterio | Estado | Evidencia |
|---|---|---|
| CA-6 | cumple | E2E «CA-6 · TC 3.700 → 3.750»: 375.00 / 67.50 / 442.50 en grilla, pie, resumen (436.60, 442.50, +5.90), Excel, archivo e historial; previo con el aviso e impacto 0.90; deshacer. Agregada 375.11: int «de 3.750 a 3.700 → 370.11 + 66.64» |
| CA-7 | cumple | E2E «CA-7»: sin elegir no escribe; «Convertir» y «Ya están en soles»; deshacer la deja sin TC y en dólares. int «CA-7» |
| CA-8 | cumple | E2E «CA-8»: TC rechazado (diálogo y 409), fecha guardada, siguen en «por confirmar» y «por revisar». int «CA-8» |
| CA-9 | cumple, con nota | E2E «202701 con IGV 10.50» (teclado; se va R-MIX; Excel e historial) y «previo y archivo» (2025-12-28 → 2026-01-05: se va el error, avisa, la línea lleva la fecha). La línea con `28/12/2026`: int del worker. Aviso en USD: E2E «lupa» |
| CA-10 | cumple | E2E «202701»: 2027-02-01 y TC en PEN, 400 en las dos rutas y sin versión. TC 0, 0.375, 10.000 y 3.7501: int «CA-10» y `corregir.spec.ts` |
| CA-11 | cumple | E2E «lupa»: tras re-descargar, 0 nuevas y 0 distintas, original y versión 1 iguales. int del worker «re-descargar no pisa» |
| CA-12 | cumple | E2E «CA-12»: 409 de otra persona en el diálogo, excluida, generado, lectura 403, ajeno 404. int «CA-12», `hu40` |
| CA-14 | cumple | E2E «CA-14»: «Dejar» 375.00 + 67.50, «Recalcular» 380.06 + 68.40; tras «Dejar» y «Ya están en soles» (E2E «CA-7») vuelve a pedir; tras «Recalcular», no |
| Casos reales | cumple | E2E «lupa»: F001-4062 → 0.56 + 0.11 = 0.67; mixta 21.48 / 1.61 intacta al cambiar la fecha y 80.55 + 6.04 en USD a 3.750 |
| 390 px y teclado | cumple | E2E «390 px»: el diálogo cabe, la página no se desplaza, Tab no sale, Enter guarda y devuelve el foco |

**Nota de CA-9:** el previo y el archivo rechazan un periodo posterior al mes en curso (012b), así que 202701 no se genera en el navegador antes de enero de 2027.

**Capturas** (datos del catálogo sintético, revisadas una por una): `compras.png` y `compras-movil.png` rehechas; nuevas `compras-corregir.png` y `ventas-excluida.png`.

**Suite completa** (base limpia)

| Suite | Resultado |
|---|---|
| domain · shared · sunat · sire-archivo | 5055 (3 todo) · 5442 · 1521 · 467 |
| db · crypto · storage · correo · queue · sunat-sol · limites | 2773 · 291 · 427 · 118 · 1105 · 570 · 347 |
| aislamiento | 5451 verdes, 1 roja conocida (`credencial-r1a.adv:150`, PG 16), 2 expected fail |
| backend (unitarias · integración) | 1888 · 6113 (1 expected fail) |
| worker (unitarias · integración) · queue int | 1005 · 1071 · 123 |
| frontend | 2692 |
| E2E · volumen (un worker) | 153 verdes, 2 rojas conocidas (`correo:226`, `cuenta-segura:138`) · 3 |
| lint, typecheck, build | en verde |

**Cobertura:** umbrales por archivo cumplidos en `domain` (`corregir.ts` 100 %), `db` (la corrida solo falla por `credencial-r1a`), `backend` (tocados: mínimo 92 % de ramas) y `worker`. `shared`, líneas tocadas 100 %. Frontend (sin configuración), líneas tocadas: 93,7 % de sentencias y 91,6 % de ramas.

**Diff contra `origin/main`:** sin credenciales, rutas de máquina, correos ni nombres. `20100070970` (dígito verificador válido, fuera del catálogo) ya estaba en 184 archivos de `main`; se cambió en la prueba nueva de aislamiento y sigue en dos líneas de pruebas que dependen de la convención anterior.

**Para saber** (anterior a la 058b): el diálogo e historial escriben «5/1/2027» y el previo «05/01/2027»; el previo de un periodo futuro dice «Revisa los datos: la solicitud no es válida.».

**Sin verificar:** PostgreSQL 17 y el CI, táctil y lector de pantalla reales, XML reales, y que SUNAT acepte lo corregido (P-2).

## B12 · Revisión final contra la spec (2026-12-27)

**Aprobada, sin correcciones de código.** CA-6 a CA-12, CA-14 y los casos reales de la 058b se cumplen; se contrastó el código, no solo la evidencia. Ningún hallazgo nuevo de severidad alta, media o baja en lo construido.

**Corrido aquí, en verde:** dominio (compras, archivos, prevalidación, dinero y comprobante: 1.680), `shared` (compras y archivos), frontend (compras, archivos, auditoría y fechas: 428), backend int `corregir-058b*` y `conserva-correccion` (82), `hu40` (841), worker int 058b (13), aislamiento de la 058b, índice, deshacer y 072 (110), `typecheck` y E2E `corregir-058b` (9 de 9). Además, una prueba propia que no se guardó: 4.000 filas al azar con cadenas de hasta 5 TC de 1.000 a 9.999 contra una cuenta aparte en enteros. Cada paso da lo mismo, los dólares no cambian desde la primera corrección y volver al TC original devuelve los soles del SIRE.

| Tema | Comprobado en el código |
|---|---|
| Cálculo | Una sola función (`corregirCompra`) para la vista y para guardar; el navegador no calcula. Redondeo alejándose de cero, también en notas |
| P-11 (a) | Tras «Ya están en soles» o «Dejar», vuelve a pedir elegir, también si en medio se excluye, se restaura o se corrige la fecha; tras «Recalcular», no; lo deshecho no cuenta |
| Consistencia | Procedencia leída tras bloquear la fila, en la misma `withTenant()`; toda versión nueva arrastra la corrección; las funciones SQL que insertan versiones solo parten de la 1, que nunca la lleva |
| Original | `compra`, la versión 1, la comparación al re-descargar y `ESTADO_MONTOS` usan los valores originales; el resto, los vigentes |
| Permisos y rastro | `sire.clasificar` y estado del periodo en las dos rutas; auditoría sin valores |
| Repositorio público | Sin secretos, correos ni rutas de máquina en el diff; capturas con datos sintéticos |

**Guía:** textos literales comprobados contra `lib/corregir-compra.ts`, `lib/compras.ts`, `lib/archivos.ts` y `preparar.ts`; quitadas las dos marcas. Volver al TC original: exacto, salvo que se haya clasificado en otro destino, editado o aceptado una sugerencia que movió montos (reproducido: 117.99 por 118.00). «Modificadas» cuenta también las filas con solo la fecha o el TC corregidos (`difiere`, `prevalidacion/resumen.ts`). Enlazadas las dos capturas nuevas y corregido el pie de `compras.png`, que describía la anterior.

**Anteriores a la 058b**, anotados en las notas de `ESTADO.md` (`HALLAZGOS.md` es solo de cerrados): fecha sin ceros y mensaje del previo de un periodo futuro.

**Para saber:** en `compras-corregir.png` el campo de fecha sale en mes/día (idioma del Chromium de pruebas); el pie de la imagen lo explica.

**Sin verificar:** no se repitieron la suite completa ni los tiempos (valen B4 y B10); PostgreSQL 17 y el CI, táctil y lector de pantalla reales, y que SUNAT acepte lo corregido (P-2, primer envío real).
