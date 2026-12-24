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

## T6 · Fixtures y pruebas de backend, worker y mock (rojo)

| Para | En rojo |
|---|---|
| T7 | worker 10 (7 unitarias, 3 de integración); `sunat` 9: 4 nuevas y 5 de `pvsire` (ya rojas desde T2: a `generar-sintetico.ts` le falta `moneda`) |
| T8 | 33 nuevas (21 en `compras/moneda-montos-072.int`, 5 `detalle.spec`, 5 `transformar.spec`, 1 `resumen.service`, 1 `igv-compras.int`), las expectativas viejas de abajo y las suites que hoy dan 500 por el 4.º argumento de `aplicarEdicion` |
| T9 | 3 en `envios/avisos-moneda-072.int`; con avisos nuevos, 6 de `domain` (ventas y prorrata) y 4 de integración del backend |

- Suites completas: backend unitarias 26 rojas de 1837 y, de integración, 319 de 5803; con un arreglo provisional solo del 500 (luego retirado) las suites viejas quedan verdes salvo las expectativas de abajo.
- `db` (2740) y las pruebas 072 de aislamiento y columnas (101): verdes.
- Único código de producción: `ReferenciaXml.montosEn?` en `puertos.ts`.

Expectativas viejas cambiadas:
- F001-4062 en el SIRE pasa de 0.15 / 0.03 / 0.18 a 0.50 / 0.10 / 0.60 (fixtures JSON y TXT, `LEEME.md` y sus lectores); su XML no cambia.
- Alta en USD (`acciones.int`, `desde-xml.int`): se guarda convertida (R-2).
- Lupa: SIRE USD con XML USD ya no se compara (`comparable: false`); el contrato suma la clave `comparable`.
- Resumen e IGV estimado: la conversión se prueba con agregadas por confirmar; la del SIRE suma tal cual (R-1).
- `integracion-012`: la fila USD del SIRE tiene montos `PEN` y `moneda` `USD`. Humo: el XML en dólares se compara convertido.
- Mock de volumen: las filas USD van en soles y su IGV admite la tolerancia R-5.
- Ventas y prorrata: suman el aviso `usd_sin_comprobar` / `ventas_usd_sin_comprobar`.
- Listas de columnas: `archivo_generado` 28 → 29 y `compra_version` suma `moneda_montos`.
- `*.adv`: `ronda1a` pasa los montos a soles; `ronda1b` y `desborde.adv` solo añaden `moneda`.

Supuestos que fijan las pruebas:
- El aviso de ventas sale solo si hay una USD convertida (con TC); sin TC queda solo `usd_sin_tipo_cambio`.
- La referencia del XML sintético usa la marca de la versión 1, no la de la vigente.
- Excel: los 11 títulos de monto llevan «(S/)» y la columna se llama «Moneda del comprobante».
- Lote: una compra en soles o ya marcada se rechaza con `montos_ya_confirmados`.

## T7 · Mock y worker

- `sunat` 1518, `sire-archivo` 467 y worker de integración 1052: verdes. Worker unitarias: 1004 verdes y 1 roja por la prueba, no por el código.
- Pendiente del tester: en `compras-historial.spec.ts`, `beforeEach(() => vi.mocked(...).mockClear())` devuelve el doble y vitest lo llama sin argumentos como limpieza. Con llaves (`{ ...; }`) pasa. T7 queda sin marcar hasta ese cambio.
- Fuera de `sunat` y el worker: `leerDetalleCompra` (`db`) entrega `monedaMontos` en cada versión; el worker necesita la de la versión 1.

## T13 · Ajustes de pruebas (H-072-3 y R-5 a 0.015 × TC + 0.01)

Datos de entrada corregidos (las 25 rojas de H-072-3):
- `filaReemplazo`: una fila USD con TC que no es agregada lleva los montos en soles por defecto (R-1); `montosEn: "USD"` para lo contrario.
- `resumen.spec` y `ronda1a.adv` (conversión por componente de `resumirCambios`) piden `montosEn: "USD"`: conservan cifras y expectativas.
- `prevalidar.spec` («origenUsd en una fila USD»): `montosEn: "USD"`; sin él pasaba por otra razón.
- `aritmetica.spec`: solo cambia el título (el IGV se evalúa en soles, sin reconvertir).
- `tasas-ronda1.adv` (bordes de año): base 14.33 → 143.30 e IGV en proporción; con la base chica, R-5 confundía 10 % con 10.5 %.

Expectativas viejas cambiadas por R-5:
- `tolerancia-usd-072`: ±0.07 (3.750), ±0.06 (3.300 y 3.000), ±0.03 (1.000), ±150.01 (9999.999); se suma TC 3.755.
- CA-3 (dominio y backend): 67.58 y 67.59 cuadran, 67.60 no; por abajo 67.45 sí, 67.44 no.
- `correcciones-072-t13`: rango USD de 21.48 / 1.61 pasa a 8.53 a 9.36.
- `montos-usd-072.adv`: IGV escondido 0.06 → 0.08 (solo datos y comentarios).
- `generador-compras.spec` (sunat): el mock admite ±0.06 (seguía verde).
- Nueva propiedad: lo que cuadra a ±0.01 en dólares cuadra convertido (18 %, 10.5 %, 15 %).

Rojo por R-5: `domain` 11 y backend de integración 1.
Con el factor puesto de forma provisional (ya revertido): `domain`, `sunat`, unitarias de backend y worker en verde; integración de backend 5846 verdes y 1 roja ajena; de worker 1051 y 1 de rendimiento, que sola pasa.

Pendiente, ajeno a estos ajustes: `aislamiento/hu40-api.int.spec.ts` (CA-12) no tiene caso para `POST …/compras/masivas/moneda-montos` ni `POST …/compras/vista-soles`.

## Segunda ronda adversarial

10 pruebas (`*-072-ronda2.adv*`): 8 verdes y 2 rojas, las dos por H-072-5 (baja). R-MIX, R-5, `MONTOS_EN_DOLARES` y «por revisar», sin fallos.
