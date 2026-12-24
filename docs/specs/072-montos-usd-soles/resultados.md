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

## T1 · Pruebas del dominio (rojo)

`pnpm --filter @contapp/domain test`: 66 rojas, 4823 verdes (antes, 4829 verdes). `typecheck`, build y `lint`, limpios.

| Pruebas | Rojas | Causa del rojo |
|---|---|---|
| `compras/moneda-montos.spec.ts` | 18 | stubs de `monedaDeMontos`, `montosPorConfirmar` y `altaEnSoles` sin implementar |
| `dinero/tolerancia-usd-072.spec.ts` | 10 | stub de `toleranciaIgv` sin implementar |
| `montos-usd-072.spec.ts` (CA-1 a CA-6, CA-8, casos reales) | 22 | se convierte otra vez (IGV 253.13); el XML en USD mueve dólares; sin tolerancia R-5, `MONTOS_POR_CONFIRMAR` ni moneda del documento |
| `adaptadores`, `preparar`, `fila-reemplazo`, `generar`, `prevalidar` y `casos-reales/prevalidacion` | 16 | F001-4062 en soles con TC da `TC_INVALIDO`: la moneda aún se lee de los montos |

Expectativas viejas cambiadas:
- F001-4062 pasa de 0.15 / 0.03 / 0.18 a 0.50 / 0.10 / 0.60 (ayuda `filaUsd`, TXT de `casos-reales` y `huella`): el SIRE la trae en soles.
- `adaptadores.spec`: la compra USD del SIRE con TC lleva montos `PEN` y `moneda` `USD`.
- `fila-reemplazo.spec`: las filas sin TC se filtran por la moneda del documento, no por la de los montos.
- `ronda2b.adv` (R2b-1): suma los tres exports. `ronda1b.adv` (Proxy): 17 lecturas pasan a 18, por `moneda`.
- El resto de cambios en pruebas viejas solo añade los campos nuevos a los literales.

Para T2 (los stubs dejan los campos nuevos como opcionales; al hacerlos obligatorios solo falla código de producción):
- `CompraEvaluable` necesita además `tipoCambio`; `CompraParaReemplazo`, además `moneda`, con `montos` ya en la moneda de `monedaDeMontos`.
- `planificarHistorial` (`reglas/r-his.ts`) tiene su propia lista de claves y debe aceptar `documento`.
- `altaEnSoles` lanza `DineroError` si es USD sin TC válido.
- La ayuda `filaReemplazo` pone los montos en la moneda del documento salvo `montosEn: "PEN"`.
- Quitar los `eslint-disable` de los stubs.
- Para T6: `packages/sunat/src/formatos/fixture-012.spec.ts` arma `FilaReemplazo` sin `moneda`.

## T11 · Alta en dólares y avisos

- Expectativa vieja cambiada: en `agregar-compra.spec.tsx` y `agregar-desde-xml.spec.tsx`, el alta en USD ahora simula `vista-soles` y espera la vista antes de guardar (P-3).

## T4 · Migración 0113 y repositorios

- `moneda-montos-072*` (27) y `migraciones.spec.ts`: verdes. La 0113 sobre 400.000 versiones tarda 3 ms en total; no reescribe ni recorre.
- Pendientes de cambiar la expectativa (tester): 4 pruebas anteriores fijan la lista exacta de columnas y no contemplan las dos nuevas: `packages/db/src/archivos/esquema.spec.ts` (28 columnas), `packages/db/src/schema/compras.spec.ts` (columnas y opcionales de `compra_version`) y `tests/aislamiento/archivos-tablas.spec.ts` (28 columnas).
- 5.000 compras, nuevo entre anterior (mediana de 25): listar 1,00 a 1,09 (1,09 a 1,20 en el peor caso: 1.500 en dólares sin marca y con sugerencia); resumir 0,94 a 1,07.
- `impactoInexacto` solo si cambió el IGV de algún destino o se excluyó una fila con IGV: sin cambio de IGV el impacto era 0.00 también convertido.
