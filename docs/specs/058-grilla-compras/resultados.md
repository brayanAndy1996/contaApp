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
