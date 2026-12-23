# Resultados 072 · Montos en soles para comprobantes en dólares

## T3 · Pruebas de BD y contratos (rojo)

| Suite | Resultado | Causa del rojo |
|---|---|---|
| `tests/aislamiento/moneda-montos-072*.spec.ts` | 23 rojas, 3 sin correr, 1 verde (RLS ya activo) | faltan las columnas 0113, la marca en los repositorios, `contarMontosUsd` y `avisosMonedaDeArchivos`; las 3 sin correr fallan en su siembra |
| `packages/db/src/archivos/migraciones.spec.ts` | 3 rojas | no existe `0113_moneda_montos` |
| `packages/shared` | 62 rojas, 5194 verdes | esquemas, valores por defecto y códigos nuevos |

- Suites anteriores de compras, archivos y formato oficial: 455 verdes con el soporte cambiado.
- La siembra y CA-6 (base temporal) se comprobaron con una 0113 provisional, luego retirada.
- Expectativa vieja cambiada: `correcciones-t22.spec.ts`, la lista de rechazos de masiva suma `montos_ya_confirmados`.
- `compras-soporte.ts`: la columna `moneda_montos` solo se nombra si la prueba la pide; `transformarFalso` conserva la marca y suma `ya_en_soles` y `convertir`.
