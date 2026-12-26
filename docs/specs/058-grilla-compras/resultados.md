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
