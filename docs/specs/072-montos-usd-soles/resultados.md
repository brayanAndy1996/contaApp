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

## T14 · E2E con el backend real, datos antiguos y criterios

E2E nuevos: `tests/e2e/flujos/montos-usd.e2e.ts` (E-18, 7 pruebas; los datos antiguos se siembran con la marca vacía en `soporte/siembra-usd.ts`), a 1366 px y la grilla, convertir y alta a 390 px. Ningún defecto de producción encontrado en los flujos.

| Criterio | Cumple | Evidencia (cifras afirmadas) |
|---|---|---|
| CA-1 | Sí | `montos-usd-072.spec` (resumen 375.00 / 67.50 / 442.50, impacto −67.50, línea exacta del TXT); `igv-compras.int` (crédito 67.50, resultado 112.50); E-18 «filas del SIRE» |
| CA-2 | Sí | `moneda-montos-072.int` (backend, a mano y desde XML: 375.11 / 67.54 / 442.65, `USD`, `3.750`); E-18 «alta» (vista previa, grilla y TXT) |
| CA-3 | Sí | `montos-usd-072.spec` (67.54, 67.58, 67.59 y 67.45 cuadran; 67.60 y 67.44 no, en regla, edición y previo; PEN 67.53 sí, 67.54 no); `moneda-montos-072.int` |
| CA-4 | Sí | `montos-usd-072.spec` (R-ISC sigue en 1000.00, nunca 50.00; R-GP «zapatilla»); `moneda-montos-072.int` |
| CA-5 | Sí | `moneda-montos-072.int`, worker `moneda-montos-072.int`; E-18 «agregada antigua» y «en lote» (previo bloqueado, convertir, deshacer, «Ya están en soles», versión 1 intacta) |
| CA-6 | Sí | `aislamiento/moneda-montos-072.spec` (filas idénticas al migrar) y `-archivos.spec`; E-18 «archivo anterior» (avisos en versión, confirmación y envío; SHA-256 igual). Además, con `db:migrate` real sobre una base en 0112 con datos: 113 → 114 migraciones, versiones, archivo y SHA-256 idénticos, columnas vacías |
| CA-7 | Sí | `persistidor-compras.int` (0 nuevas y 0 distintas, con y sin marca); E-18 «alta» |
| CA-8 | Sí | `montos-usd-072.spec` (propiedad, 200 corridas) |
| CA-9 | Sí | `generador-compras.spec`, `ubl-sintetico.spec`; E-18 «alta» (grilla «en soles», edición «Montos en soles», lupa sin «Difiere»); Excel con «(S/)» en `moneda-montos-072.int` |
| CA-10 | Pendiente | Corte 2 |
| Casos reales | Sí | `montos-usd-072.spec`: redondeo USD, San Juan ISC, mixta 21.48 / 1.61 y zapatilla |

Pruebas añadidas para la cobertura: `ubl-sintetico.spec` (+3; sin ellas la cobertura del worker quedaba en 87 % de ramas en `ubl-sintetico.ts` y el job `cobertura-worker` fallaba), `confirmar-montos.spec.tsx` (7) y un caso en `moneda-montos-072-archivos.spec`.

Cobertura de los archivos de producción de la 072 (unión de las corridas; sentencias / ramas mínimas): domain 90.0 / 90.9, shared 100 / 93.3, sunat 98.3 / 90.8, backend 96.7 / 92.6, worker 95.4 / 91.1. Los umbrales de las configuraciones existentes pasan.
- Bajo 90 % por líneas anteriores a la 072 (sus líneas nuevas sí se ejecutan): `db/compras/repositorio.ts` (83.3 % de ramas) y `operaciones.ts` (88.1 % de ramas, 88.9 % de funciones); la config de `db` no les fija umbral por archivo.
- El frontend no tiene configuración de cobertura (medido con `--coverage`): bajo 90 % en alguna métrica `acciones-fila-compras` (ramas 88.7), `agregar-compra` (84.7), `barra-masiva` (86.0), `grilla-compras` (87.7), `cabecera-lupa`, `columnas-compras`, `historial-compra`, `lupa-compra`, `confirmar-envio` y `lib/{archivos,lupa-compras,prorrata,ventas}`. De la 072 quedan sin ejecutar solo guardas defensivas (envío doble, alta sin vista lista, cuerpo de lote inválido y alguna alternativa de mensaje).

Suite completa (PostgreSQL 16):

| Suite | Resultado |
|---|---|
| lint, typecheck, build | limpios |
| domain, shared, sunat, sire-archivo, db | 4910, 5256, 1521, 467, 2740 verdes; rendimiento de domain verde |
| aislamiento | 5297 verdes y 1 roja conocida (`credencial-r1a.adv.spec.ts:150`, PG 16) |
| backend unitarias / integración | 1841 / 5861 verdes |
| worker unitarias / integración / cierre | 1005 / 1052 / 3 verdes |
| frontend | 2462 verdes (+ 7 nuevas) |
| crypto, storage, queue, sunat-sol, límites | 291, 427, 1105, 570, 347 verdes |
| E2E | 127 verdes y 3 rojas ajenas: `correo.e2e.ts:226` y `cuenta-segura.e2e.ts:138` (correo en consola), `bandeja.e2e.ts:300` (intermitente; sola pasa). `@volumen` 2 verdes |

`sunat-sol` necesita `PLAYWRIGHT_BROWSERS_PATH`, que `turbo` no hereda: se corrió con `pnpm --filter`.

Repositorio público: en `git diff f999293...HEAD` y en los archivos nuevos no hay RUC reales nuevos (solo sintéticos `207000000xx`), nombres ni montos de clientes, credenciales ni rutas de máquina.

No verificado: PostgreSQL 17 y el correo por Mailpit (quedan para el CI); una venta USD real (P-1); el archivo aceptado por SUNAT.

## T16 · Revisión final contra la spec

**Veredicto: aprobado el corte 1** (segunda vuelta, tras corregir H-072-6 y H-072-7; ver «T16c»). Lo que sigue es la primera vuelta.

- **R-1 a R-5, cumplen.** Conversión al entrar solo en `altaEnSoles`; toda lectura de compras usa `monedaDeMontos`. Los dólares no llegan al archivo (`MONTOS_POR_CONFIRMAR`, `MONTOS_EN_DOLARES`). La marca de cada versión nueva sale de `conMarca`, `marcaAlEntrar` o la copia de deshacer; la del historial queda vacía y vale soles.
- **0113, cumple:** solo catálogo; permisos, RLS y triggers cubren las columnas nuevas; lo que escriba la versión anterior queda vacío.
- **IGV, ventas y prorrata:** `igvAceptable` sigue siendo la única decisión; ventas pasa ±0.01 y solo suma avisos.
- **Pruebas viejas:** cada cambio viene de la spec; ninguna aserción se relajó. En `tasas-ronda1.adv`, la base 143.30 solo hacía falta en USD (baja).
- **H-072-6 (media), bloquea CA-6:** el aviso de una versión vieja no se puede quitar tras «Ya están en soles». Reproducido: regenerar devuelve la versión 1 y el aviso sigue. No debe contar la agregada cuya vigente lleve `PEN` y los mismos montos; en ese caso avisar `impactoInexacto`, porque aquel impacto se convirtió de más.
- **H-072-7 (media):** `montos_en_soles = true` también en ventas. Debe quedar vacío en ese libro.
- **Bajas:** `holguraRango` compara por identidad del objeto; `xml/detalle.ts` quita `estadoMontos` con un `void`. No sobra nada importante.
- **Cobertura:** se acepta; no hay lógica nueva sin cubrir. No se repitió la suite.

## T16b · Pruebas de H-072-6 y H-072-7 (rojo)

| Suite | Resultado | Causa del rojo |
|---|---|---|
| `aislamiento/moneda-montos-072-archivos.spec` | 2 rojas, 12 verdes | la confirmada con los mismos montos sigue contando como agregada en dólares |
| backend `envios/avisos-moneda-072.int` | 1 roja («ya_en_soles»), 5 verdes | igual, en la versión y en su envío |
| worker `moneda-montos-072.int` | 1 roja, 3 verdes | el archivo de ventas queda con `montos_en_soles = true` |

- Expectativa vieja cambiada: en «convertida después sí», la versión posterior ahora cambia los montos (375.00 / 67.50). Con los mismos montos era «Ya están en soles», que ya no avisa. Ninguna prueba fijaba `true` en ventas.
- Con el periodo generado la decisión da 409 `periodo_generado`: la prueba HTTP lo reabre antes, como haría el contador.
- Sin fijar: si una confirmada sin IGV también deja `impactoInexacto` (la prueba usa IGV 18.00).

## T16c · Segunda vuelta: aprobado

- **H-072-6 y H-072-7, corregidos.** El aviso de agregadas se apaga si la vigente lleva `PEN` con los mismos montos que tenía al generar; queda `impactoInexacto` solo si tiene IGV. Ventas deja la marca vacía. Las pruebas 072 de aislamiento, envíos y worker, y las de dominio afectadas, en verde.
- **CA-6, confirmado `[x]`.**
- **Límite aceptado:** si después de «Ya están en soles» se cambian los montos, el archivo viejo vuelve a avisar. El TXT ya no coincide con los datos: hay que generar otro, que nace sin aviso. Es un aviso de más en una versión superada, nunca uno de menos.
- **Tiempo aceptado:** 109 ms en el extremo de 50 versiones × 2.000 compras en dólares; solo se paga con archivos anteriores a la 072.

## Entrega A · A6: E2E y criterios (corte 2, compras)

E2E nuevos en `tests/e2e/flujos/montos-usd.e2e.ts` (E-18b, 5 pruebas, con backend y worker reales); datos inventados.

| Criterio | Cumple | Evidencia |
|---|---|---|
| CA-15 (compras) | Sí | E-18b «CA-15» (375.11 y 375.12 no difieren; con 375.13 solo difiere la base); `xml-en-soles-072.int`, `ubl/en-soles.spec`, `lupa-xml-convertido-072.spec`. Ventas: entrega B |
| CA-16 | Sí | E-18b «CA-16» (R-ISC mueve 187.50 confirmando, nunca 50.00; la compra en soles no se convierte); `xml-en-soles-072.int` (tampoco en lote), `xml-en-soles-guardado-072.spec` |
| Sugerencia guardada antes del cambio | Sí | E-18b «sugerencia guardada…»: 409 con el aviso, «Volver a evaluar», aceptada con 812.50 + 187.50 |
| Guía 09, paso 11 y guía 08 «Volver a evaluar» | Sí | E-18b «guía 09» (0.50 / 0.10 / 0.60 con US$ 0.15 / 0.03 / 0.18; botón sobre la grilla y «Compras evaluadas de nuevo.»). La guía coincide: sin cambios |

Capturas a 1366 y 390 px revisadas. A 390 px la tabla de comparación se desplaza de lado dentro de la lupa; la página no. Las imágenes de `docs/guia/web/img` son de compras en soles y no cambian.

**H-A6-1 (media-alta), corregido en e5563aeb; anterior a la entrega A y agravado por ella:** «Subir XML» en la lupa recarga el detalle pero no la fila de la grilla, de donde sale «Aceptar sugerencias». Con una sugerencia previa, el diálogo pide confirmar el texto viejo («Base gravada 1000.00 con IGV 0: posible ISC») y el servidor aplica la nueva (mueve 187.50). Sin sugerencia previa, el botón no aparece. Al cerrar y reabrir la lupa quedaba bien. Ahora el botón, el menú y el diálogo usan los hallazgos vigentes del detalle y se deshabilitan mientras se relee o si falla: `lupa.hallazgos-vigentes-072.spec.tsx`; CA-16 acepta sin cerrar la lupa. Tras el arreglo: frontend 2892 verdes y E-18b 5 de 5; el resto de la suite E2E no se repitió en local.

Suite E2E: 177 verdes y 2 rojas locales conocidas (`correo.e2e.ts:226`, `cuenta-segura.e2e.ts:138`).

Coberturas del PR, umbrales cumplidos en las seis (sentencias / ramas): dominio 98.9 / 97.4, backend 99.0 / 97.2 (`detalle.ts` 100 / 98.6), worker 99.1 / 97.3, reglas, aprendizaje y gastos sobre 92 %. Backend: 15022 verdes y 1 roja local ajena (`roles-r1b.adv`, BD con datos acumulados); con ella vitest omite el informe, así que se repitió con `--coverage.reportOnFailure=true`. No se añadieron pruebas de cobertura.

## Entrega B · B1: pruebas de dominio (rojo)

Nuevas: `ventas/moneda-montos.spec.ts` y `ventas-usd-072.spec.ts` (ayuda `tests/ayudas/ventas-usd.ts`): 89 pruebas, 66 rojas y 23 verdes (lo que no cambia). Suite de dominio: 5223 verdes, 352 rojas y 3 `todo` (antes 5488 verdes). `tsc` y `eslint` en verde.

- De las 352 rojas, 286 son anteriores. Casi todas porque la ayuda `filaVenta` ya da `moneda` y la lectura estricta aún la rechaza.
- Contraprueba con un B3 desechable fuera del repositorio: 5574 verdes y 1 roja, R2b-1 (B3 añade `monedaDeMontosVenta`, `ventaPorConfirmar` y `ventaEnSoles` a la lista).

| Expectativa vieja cambiada (dominio) | Motivo |
|---|---|
| `corregir` y `venta-060`: la USD ya no da `venta_en_dolares` | R-9: solo se rechaza por confirmar o sin TC |
| `resumen`, `meses`: aviso `usd_sin_comprobar` → `usd_por_confirmar` | plan, «Entrega B · Dominio» |
| `resumen`, `venta-060`, `robustez`, `meses`, `meses-060`, `rango-t20`, `ventas-060`: la USD que se convierte es una agregada sin marca | R-6, R-8 |
| `resumen` (fixture), `ventas-resumen`, `ventas-corregidas`: la del SIRE entra en soles (660.00 + 118.80) | R-6 |
| `oficial-043-r2`: umbral 700.00 sobre el total guardado, sin × TC | R-6 |
| `adaptadores`, `ventas`: montos de la USD del SIRE en `PEN` | R-1 |
| `huella-congelada-060`: la huella se congela sin la venta USD (el SHA-256 del TXT no cambia) | la USD en soles lleva `["USD","PEN"]` |

- P-1: la tabla de `monedaDeMontosVenta` la prueba; también dependen CA-10, CA-13, parte de CA-14, la propiedad y el valor por defecto de `filaVenta`.
- La copia `FIXTURE_VENTAS_202610` (`tests/ayudas/ventas.ts`) no se tocó: actualizarla con el fixture en B6.

## Entrega B · B2: pruebas de BD y contratos `shared` (rojo)

| Suite | Rojas | Verdes | Motivo del rojo |
|---|---|---|---|
| `shared` (unitarias) | 57 | 5570 | esquemas y campos nuevos, aviso renombrado, TC obligatorio en USD |
| `db` (unitarias) | 17 | 2794 | falta la 0117 (diario y esquema Drizzle); la prorrata no da origen ni marca |
| aislamiento | 98 (93 de la 072) | 5631 y 2 `expected fail` | sin columnas, acciones, trigger, `convertirVentaASoles`, `confirmarVentaEnSoles` ni avisos de ventas |

Las otras 5 de aislamiento no tocan estos archivos (`buzon-atencion-tablas`, `compras-indice-058r`, `credencial-r1a`, `planes`, `roles-r1b`); en una base nueva solo falla `credencial-r1a` (`MERGE … RETURNING`, 42601).

Nuevas: `venta-moneda-072{,-repos,-archivos}.spec` (aislamiento; 89 rojas, 6 verdes) y `shared/…/moneda-montos-venta-072.spec` (47 rojas). Contraprueba con un B4 y B5 desechables en una copia y una base temporal (borradas): `shared` 5627 verdes; de `db` y aislamiento solo quedaron rojas ajenas o de la copia.

| Expectativa vieja cambiada | Motivo |
|---|---|
| `agregar.spec`: USD sin TC ya no vale | R-7, CA-11 |
| `correccion.spec`: cinco acciones y `monedaMontos` por versión; `estado-resumen`: `porConfirmar` | plan «BD» y «HTTP» |
| `compras/moneda-montos-072`: `usd_sin_comprobar` → `usd_por_confirmar` | plan, «Entrega B · Dominio» |
| `venta-versiones-repos-059b`: «en dólares no se corrige» → 0.59 se corrige a 0.60 | R-9, CA-14 |
| `venta.spec`, `schema/ventas.spec`, `venta-version-tablas-059b`: columna `moneda_montos` | 0117 |
| `prorrata/ventas.spec`, `venta-exportacion-repos-060`: filas USD con `origen` y `monedaMontos` | la moneda la decide el dominio |
| `moneda-montos-072-archivos`: título (el libro de ventas ya avisa, por sus ventas) | plan, «Datos existentes» |

Sin fijar: si el trigger deja corregir una agregada USD que entró en 0.00 y sin marca (para el dominio no está por confirmar).

## Entrega B · B6: fixtures y pruebas de backend y worker (rojo)

F002-1 del SIRE mock en 660.00 + 118.80 (JSON, TXT y copia del dominio); SOL sigue en dólares. Nuevas: `ventas-usd-072.int` (49; 41 rojas), lupa en `detalle-venta.spec` (8; 7 rojas), worker `moneda-montos-072.int` (+5), `hu40` (2 rutas) y 1 en `sunat`.

| Suite | Rojas | Verdes | Motivo del rojo |
|---|---|---|---|
| backend unitarias | 7 | 1950 | lupa sin `xmlOriginal` ni `comparable` |
| backend integración | 66 | 6294 | 41 nuevas, 9 `hu40`, 14 viejas cambiadas y 2 de rendimiento |
| worker unitarias / integración | 0 / 3 | 1021 / 1120 | el archivo de ventas no queda `montos_en_soles` |
| `sunat` | 15 | 1517 | `pvsire/generar-sintetico.ts` no da `moneda` (producción, B7) |
| `domain`, `sire-archivo` | 0 | 5575 y 547 | — |

Rendimiento: `prorrata.rendimiento` sola pasa; `importacion-060.rendimiento` («volver a importar», 1,3 × la base) falla también sola y ya fallaba antes de B6. No se repitieron aislamiento, `db`, `shared` ni E2E.

| Expectativa vieja cambiada | Motivo |
|---|---|
| `resumen`, `prorrata/{lectura,r2,exportacion-060}`, `excluir-exportar-059.adv`, `ronda2-060.adv`, `corregir-059b.adv`, `exportacion-060.int` | R-6: la USD del SIRE se siembra en soles; sin `usd_sin_comprobar`; `porConfirmar` |
| `corregir.int`: `venta_en_dolares` → se corrige | R-9 |
| `agregar.int`, `cruce-sol` CA-5: se guardan soles | R-7 |
| `exportar.int`, `correccion-efectos`: «Sin comprobar» → «Soles» | plan, «Consumidores» |
| `lupa-lectura`: el XML en USD se compara en soles | R-11 |
| `importacion-sire-044`, `sire-archivo/mapeo-{ventas,oficial}`, `resumen.spec` (dominio) | fixture F002-1 |
| worker: H-072-7, `montos_en_soles` vacío → `true` | corte 2: las ventas ya van en soles |

Pruebas viejas cambiadas por B8: responden a la spec y no relajan nada (10 archivos, 227 verdes).

Supuestos que las pruebas fijan para B7:
- «corregida» es `false` tras convertir o confirmar (como en compras), pero `…/original` debe funcionar en ambas; hoy exige `corregida`.
- `monedaMontos` por versión es `monedaDeMontosVenta`; `estadoMontos` y `porConfirmar` van siempre.
- Excel: «Soles», «Por confirmar» o «Dólares (sin tipo de cambio)». Desbordes: 400 `solicitud_invalida`.

Sin fijar:
- Código al decidir sobre algo que no está por confirmar (se acepta 400 o 409; compras usa `montos_ya_confirmados`, que ventas no traduce).
- **Pantalla:** la grilla ofrece «Volver al original» solo si `corregida`. Tras «Ya están en soles» no lo ofrece (R-8, CA-12) y, con la regla de arriba, tampoco tras «Convertir»; la ficción de `page.montos-usd-072` supone `corregida: true`. Falta otra señal.

Cierre tras B7: los 7 rojos eran de las pruebas (`archivado_en` por `archivado_at`; faltaban `estadoMontos` y `puedeVolverAlOriginal` en las listas de claves, que siguen exactas y ahora afirman su valor). `ventas` y `prorrata` del backend: unitarias 156/156 (sin `*.adv`), integración 1239/1240, typecheck y lint limpios; queda `importacion-060.rendimiento` («volver a importar»), el fallo ya anotado arriba.

## Entrega B · B11: E2E, datos antiguos y criterios (ventas)

E2E nuevos en `tests/e2e/flujos/ventas-usd.e2e.ts` (E-18c, 11 pruebas, backend y worker reales; datos inventados; las ventas antiguas se siembran sin marca con `sembrarVentasAntiguas`, en `soporte/siembra-usd.ts`).

| Criterio | Cumple | Evidencia (E-18c salvo que se diga otra) |
|---|---|---|
| CA-10 | Sí | «CA-10: la venta del SIRE suma en soles» (375.00 / 67.50 / 442.50, 75,00 %, IGV 67.50, impacto −67.50, misma línea); «CA-10: boletas» (442.50 y 699.99 sin cliente, 700.00 con); `ventas-usd-072.spec` |
| CA-11 | Sí | «CA-11» (cruce SOL y a mano: 375.11 / 67.54 / 442.65, 1999.99, −75.00 / −13.50, sin TC 400; resumen y TXT) |
| CA-12 | Sí | «CA-12» (previo bloqueado, convertir, volver, «Ya están en soles», volver, historial de 6 versiones, TXT; la de 0.00 no bloquea; Excel y lupa «por confirmar») |
| CA-13 | Sí | «CA-13 y CA-14» (436.60, `USD`, `3.750`, 1 modificada, impacto −0.90, volver; 409 `montos_sin_confirmar` y `venta_sin_tipo_cambio` sin escribir) |
| CA-14 | Sí | «CA-14: IGV de 67.45 a 67.59» (67.44 y 67.60 con error; 0.59 → 0.60); PEN ±0.01 en `ventas-usd-072.spec` |
| CA-15 (ventas) | Sí | «CA-15» (375.11 y 375.12 no difieren, 375.13 difiere la base; corregidas y releídas sin recargar) |
| CA-16 | Sí (entrega A) | E-18b «CA-16»; no se repite en ventas |
| CA-17 | Sí | `aislamiento/venta-moneda-072.spec` (idénticos al migrar); `ventas-usd-072.int` (mes declarado y 5.000 ventas < 2 s); E-18c «guía 07» (volver a descargar: 0 y 0) |
| CA-18 | **Pendiente** | Depende del usuario (V0) |
| Redondeo USD | Sí | «CA-14»; `corregir-059b.e2e` (0.57 / 0.10 / 0.67 sin reconvertir) |
| Boleta 291 | Sí | `cruce-sol.e2e`, `ventas-excluir.e2e` y `corregir-059b.e2e` («boleta 291») |

Además: prorrata e IGV avisan «por confirmar» y dejan de avisar al confirmar en Ventas sin recargar; F002-1 con 660.00 + 118.80 en resumen, grilla, Excel y archivo; avisos de archivo y envío de ventas; aviso de la importación; solo lectura.

| Expectativa vieja cambiada (E2E) | Motivo |
|---|---|
| `corregir-059b`, paso 25 de la guía: la F002-1 ahora ofrece «Corregir montos» | R-9 |
| `corregir-059b` CA-10: ya no hay `venta_en_dolares`; se corrige en soles y el rechazo es la venta sin TC | R-9, CA-13 |
| `ventas-excluir` CA-4: «Sin comprobar» → «Soles» | R-6 |
| `montos-usd`: el resumen ya no avisa «sin comprobar»; afirma las cifras de la guía 07 | R-6 |
| `prorrata`: solo comentarios | R-6 |

Guías 07, 10 y 15: las cifras y los textos de ventas en dólares coinciden con la app (F002-1; F002-3 → 375.20 / 67.54 / 442.74; paso 14). Sin cambios.

Pantallas revisadas a 1366 y 390 px (ventas, previo, diálogos, lupa, prorrata, IGV, avisos de archivo y envío, importación). A 390 px las tablas se desplazan dentro de su caja; la página no.

Defectos anteriores a la 072, sin corregir:
- **H-B11-1 (media-baja):** la lista de faltantes del cruce con SOL duplica filas. Pasos: cliente `20700000002`, `202610`, «Descargar», «Cruzar con SOL», «Agregar» la F002-3: `B001-00000291` sale dos veces; al «Quitar» la venta, tres; crece en cada ciclo y se arregla al recargar. Causa probable: `key={e.clave}` en `components/ventas/cruce-sol.tsx`, con dos emitidos de la misma clave (con y sin ceros).
- **H-B11-2 (baja, 035):** «Agregar» desde el cruce no rellena el nombre del cliente aunque la lista lo muestra; una factura guardada sin escribirlo bloquea el archivo.

Suite E2E completa (sin `@volumen`, `--trace off`): 188 verdes y 2 rojas locales conocidas (`correo.e2e.ts:226`, `cuenta-segura.e2e.ts:138`). Repetidas en verde: dominio 438, backend de integración 72, worker 9 y aislamiento 126 (las pruebas 072 de ventas y sus vecinas). `rucs:control`, typecheck y lint de E2E en verde.

No verificado: PostgreSQL 17 y Mailpit (CI), `@volumen`, una venta USD real (V0) y el archivo aceptado por SUNAT.

## Entrega B · B13: revisión final

Veredicto: **apta con condiciones** (V0 «en soles» y CI en verde). CA-10 a CA-17 cumplen; la 0117, el despliegue y las desviaciones decididas durante la entrega son correctos (R-8 precisada en la spec).

- P-1 se calcula solo en `monedaDeMontosVenta`, pero otros sitios también dependen de él: `plan-corte2.md`, paso 4 de «Despliegue».
- Consulta de prorrata al límite de CA-11 (150 ms). La variante con dos CTE unidas por `venta_id` se midió y **se descartó**: 167 → 85 ms en el caso de la prueba, pero sin `ANALYZE` 12.000 ventas × 20 versiones pasan de 70 ms a más de 15 s, y con todas corregidas, de 216 a 501 ms. Se conserva la consulta actual (217 ms en su peor caso medido); si CA-11 falla en el CI, hará falta un índice en `venta_version` y medirlo.
- CI de la rama (ejecución manual sobre 46ef66e6, PostgreSQL 17): CA-11 de prorrata, `importacion-060.rendimiento` y `correo-rendimiento` pasan; no se cambia la consulta.
