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
