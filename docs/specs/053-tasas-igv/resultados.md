# Resultados 053 · Tasas de IGV con vigencia

## T1 · Pruebas de la tabla y de la función única (rojo, 2026-12-23)

- Archivo: `packages/domain/src/dinero/tasas-igv.spec.ts`, con el stub `dinero/tasas-igv.ts`.
- `npx vitest run src/dinero/tasas-igv.spec.ts`: 51 pruebas, 51 fallan. `tsc --noEmit` y ESLint de ambos archivos, limpios.
- Motivos: `tasasIgvDe` e `igvCuadraConAlguna` lanzan «sin implementar», la tabla está vacía y el paquete no exporta las funciones ni `TASA_IGV_10_5`/`TASA_IGV_15`.
- El plan no nombra la constante de la tabla: las pruebas fijan `TABLA_TASAS_IGV`. Su `texto` es «18 %», «10 %», «10.5 %», «15 %».
- Las pruebas no exigen orden entre las tasas especiales que devuelve `tasasIgvDe` en notas; solo 18 % primero.

## T3 · Pruebas de las rutas (rojo, 2026-12-23)

- Nuevas: `reglas/tasas-053.spec.ts`, `prevalidacion/tasas-053.spec.ts`, `compras/edicion-053.spec.ts`, `tasas-rutas-053.spec.ts` (CA-9) y `tasas-053.rendimiento.spec.ts` (CA-10), en `packages/domain/src`.
- `vitest run` en domain: 137 fallan y 4667 pasan; además, 1 de rendimiento y 1 en `sunat/fixture-012`. Con un prototipo desechable de T4 (revertido), domain quedaba en verde.
- Stubs en producción (claves y parámetros que se aceptan y no se usan): `FilaEvaluable.fechaEmision` y `fechaModificado` (`reglas/tipos`, `entrada`, `r-his`), `CompraEvaluable.fecha` y `datosOficiales`, tercer parámetro de `aplicarEdicion` y segundo de `detallarHallazgo`. T4 los vuelve obligatorios.
- Fechas añadidas a ayudas y fixtures (plan D-1): 2026-10-05, sin cambiar expectativas.

### Expectativas cambiadas

| Archivo | Cambio | Motivo |
|---|---|---|
| `aritmetica.spec`, `ventas.spec`, `edicion.spec`, `rango.spec` | 10.00 (y sus bordes) pasa a 10.50; oráculos en milésimos | R-1: en 2026 la especial es 10.5 % |
| `r-mix.spec`, `r-red.spec`, `explicaciones-t10.spec`, `preparar.spec`, `casos-reales/{reglas,prevalidacion}`, `sunat/fixture-012`, y las anteriores | texto «18 % ni 10 %» pasa a «18 % ni 10.5 %» | R-6 |
| `r-mix.spec`, `aplicar-validacion.spec`, `reglas/ronda2a.adv` | los casos de XML exacto a 10 % se fechan en 2025 | R-1: el 10 % rigió hasta 2025 |
| `reglas/ronda1a.adv`, `prevalidacion/ronda1a.adv` y `ronda2a.adv` | solo el oráculo (10.5 %); los generadores conservan los casos de 10 % y suman los de 10.5 % | R-1 |
| `prevalidacion/ronda1a.adv` (NC mixta sin documento modificado) | texto «18 % ni 10 % ni 10.5 %» | R-3, P-3 y R-6 |

### Huecos del plan y avisos

- `compras/hallazgo-vista.ts` (`detallarHallazgo`) rehace el texto de R-MIX sin fechas y `aplicarSugerencia` lo compara: sin las fechas, aceptar la sugerencia da `revisar_de_nuevo`. Lo llama `apps/backend/.../compras/vistas.ts` (T5).
- R-HIS recibe `FilaEvaluable`: `apps/worker/.../persistidores/compras-historial.ts` debe pasar la fecha (T5).
- `tasasIgvDe` trata `modificado: ""` como una fecha (queda solo 18 %). La columna NULL llega como «»: T4 debe tratarlo como desconocido.
- Con tres o más tasas las pruebas fijan el separador « ni » («18 % ni 10.5 % ni 15 %»).
- Siguen con el texto viejo y fallarán tras T4 (sin tocar, necesitan BD o navegador): `backend/.../archivos/{generar,previo}.int.spec.ts` y `tests/e2e/flujos/{archivo,grilla-compras}.e2e.ts`.

## T4 · Dominio (verde, 2026-12-23)

- domain: 205 archivos, 4804 pruebas pasan y 3 `todo`; sunat: 1513 pasan. Lint y tipos de domain, limpios.
- **CA-10:** 5.000 compras con reglas en 0.31, 0.34 y 0.31 s (tres corridas de la prueba completa, con la creación de filas); límite 3 s.
- Hasta T5 no compilan `apps/backend` ni `apps/worker` (fechas obligatorias, plan D-1).
- Un R-MIX falso ya guardado se ve como «10.50 no es 18 % ni 10.5 % de 100.00» hasta «Volver a evaluar» (plan D-5): el texto se rehace al leer. Aceptarlo con confirmación da `revisar_de_nuevo`; no cambia montos.

## T5 · Llamadores (verde, 2026-12-23)

- Compilación: `fecha` en `reevaluacion.adv.int.spec` y `fechaEmision` en `test/soporte-compras.ts` (la fecha real de cada compra de prueba).
- Nuevas: `backend/.../compras/tasas-053.int.spec.ts` (CA-1, CA-2, CA-5 y aceptar un R-MIX viejo) y el bloque «053 · CA-8» de `worker/.../reevaluar-periodo.int.spec.ts`.
- CA-8: aceptar la sugerencia vieja (con el gravado estimado y confirmación) da 409 `revisar_de_nuevo`; en bloque, 0 aplicadas; montos y versiones intactos. «Volver a evaluar» quita el R-MIX sin versión nueva. Sin el dato, antes responde `requiere_dato` (tampoco escribe).
- CA-5: sin documento modificado, el IGV cuadra pero el formato oficial sigue pidiendo sus datos (`FALTA_DOC_MODIFICADO`, 043).
- Expectativas cambiadas (R-6, «18 % ni 10 %» pasa a «18 % ni 10.5 %»): `archivos/{generar,previo}.int.spec` y e2e `{archivo,grilla-compras}.e2e`.
- Quedan textos viejos en datos simulados del frontend (`pruebas/{archivos,compras}.ts`, `ui.spec.tsx`) y en un comentario de `generar-archivo.int.spec` del worker: no contradicen ninguna aserción.
- Corridas: typecheck completo limpio; backend `test:int` de compras, ventas y archivos, 1802 pasan; worker (archivos que tratan compras), 623 pasan; aislamiento, 5261 pasan y 1 falla por PostgreSQL 16 (`MERGE … RETURNING`).
- E2E local (correo `consola`, sin `@volumen`): 120 pasan, incluidas las de archivo y grilla; fallan 3 de buzón, correo y cuenta segura, que no tocan compras ni IGV (las confirma el CI).

## T9 · Verificación (2026-12-23)

Rutas de prueba relativas a `packages/domain/src`, salvo que se indique otra.

| Criterio | Estado | Evidencia |
|---|---|---|
| CA-1 compra a 10.5 % | cumple | `reglas/tasas-053.spec` (sin R-MIX), `prevalidacion/tasas-053.spec` (sin errores ni avisos, `apto`), `compras/edicion-053.spec` (celda cuadra); `backend/.../compras/tasas-053.int.spec` |
| CA-2 ventas | cumple | `prevalidacion/tasas-053.spec` «CA-2» y el mismo int del backend (`cuadra` en la lista, `apto`). Ventas no tiene R-MIX |
| CA-3 matriz fecha × tasa | cumple | `dinero/tasas-igv.spec`: 4 tasas × 4 bordes; repetida en reglas, prevalidación y edición |
| CA-4 periodo 202702 | cumple | `prevalidacion/tasas-053.spec` «CA-4», compra y venta del 2026-12-20 |
| CA-5 notas | cumple | `reglas/` y `prevalidacion/tasas-053.spec` (07, 08, 87, 88; con y sin documento), int del backend |
| CA-6 mixta 21.48 / 1.61 | cumple | `reglas/tasas-053.spec` «CA-6»: 8.92–8.97, estimado 8.94, texto de R-6, exacto 8.97 con XML |
| CA-7 XML a 10.5 % | cumple | `reglas/tasas-053.spec` «CA-7»: exacto 100.00, no gravado 20.00, total 130.50 |
| CA-8 «Volver a evaluar» | cumple | `worker/.../reevaluar-periodo.int.spec` «053 · CA-8»: sale el R-MIX de 2026, queda el de 2025, versiones y compras iguales |
| CA-9 cuatro rutas | cumple | `tasas-rutas-053.spec` (400 casos contra oráculo propio) y `tasas-ronda1.adv.spec` |
| CA-10 5.000 en < 3 s | cumple | `tasas-053.rendimiento.spec`: 0.29–0.30 s en tres corridas (`test:rendimiento`) |
| CA-11 documentos | cumple | diff de `docs/01` §7, RF-082, guía y curso; simulador probado en jsdom; `pnpm curso:web` y `guia:web` sin diferencias |
| Casos reales | cumple | mixta (CA-6); USD, San Juan (aviso R-ISC), boleta B001-291 y zapatilla en `prevalidacion/tasas-053.spec` «casos reales» |

**Corridas:** typecheck, lint y build limpios. Frontend 2430; cobertura de domain 4832 (3 `todo`), backend 13984, worker 5357, sin fallos. Cobertura de db: 8000 pasan y 1 falla (`credencial-r1a.adv.spec.ts:150`, PostgreSQL 16, ajeno).

**Cobertura de los archivos de producción de la 053** (mínimo por archivo, cualquier métrica): domain 90.9 % (ramas de `compras/edicion.ts`), backend 96.96 %, worker 96.87 %, `db/xml/reevaluar.ts` 92.06 %, `db/datos-sunat.ts` 100 %. Este último solo se alcanza uniendo las corridas de worker, backend y db con `--coverage.include` (con la config de db sola queda por debajo; CI no le exige umbral por archivo). Tenía 50 % de ramas (3 de 6): se agregó `db/src/datos-sunat.spec.ts`.

**E2E** (correo `consola`, sin `@volumen`): 121 pasan y 2 fallan, `correo.e2e.ts:226` y `cuenta-segura.e2e.ts:138`; los dos fallan igual en `origin/main` (f999293, dos corridas). `bandeja.e2e.ts:300` pasó en la rama y en `main`: es intermitente.

**Pendiente o sin verificar:** H-053-3 (decisión del usuario); CI con PostgreSQL 17 y Mailpit; el inicio del 10 % (P-2, lo confirma el contador). Fuera de CA-11, `docs/curso/08-dinero-y-dominio.md:158` aún muestra un fragmento de `motor.ts` con `TASA_IGV_18` y `TASA_IGV_10`.


## T10 · Revisión final (2026-12-23): aprobada con observaciones

- **Reglas:** R-1 a R-7 y P-1 a P-4 comprobadas en el código. `igvAceptable` (`dinero/tasas-igv.ts`) es la única decisión en R-MIX, prevalidación de compras y de ventas y edición; no queda otra tasa fija en producción, salvo el rango a 18 % (R-5) y los generadores de datos.
- **H-053-2:** corre dentro del `withTenant()` de la carga y con el periodo bloqueado (`generado` se rechaza; `revisado` se acepta, como en 014 y 016). Evalúa la versión vigente, sin versión nueva, en lotes de 200 y solo las notas que ganan esa fecha.
- **Pruebas viejas:** cada expectativa cambiada viene de R-1, R-3 o R-6; ningún `*.adv.spec.ts` se relajó. En `reglas/ronda1a.adv` el generador cambió 10 % por 10.5 % (no lo conserva, como dice T3); el rechazo del 10 % en 2026 lo cubre CA-3.
- **Corridas:** domain 4829 pasan (3 `todo`), tipos y lint limpios; integración de la 053 y de `reevaluar-periodo`: worker 20, backend 9.
- **O-1 (media, al desplegar):** un R-MIX falso de 2026 aceptado antes de la 053 dejó la base partida a 18 %; esos montos cuadran en las cuatro rutas y «Volver a evaluar» no los detecta. Avisar al contador y revisar las compras de 2026 con esa sugerencia aceptada.
- **O-2 (baja, al desplegar):** los R-MIX falsos guardados siguen a la vista, con un texto contradictorio, hasta «Volver a evaluar» cada periodo abierto (D-5). Desplegar backend y worker juntos; un previo abierto puede pedir otra revisión.
- **O-3 (baja):** `calcular` usa el documento modificado guardado, no el que se está editando; al guardar se corrige.
- **O-4 (baja):** fragmentos de código viejos en `docs/curso/08-dinero-y-dominio.md:158` y `docs/curso/12-compras.md:167`.
- **Para T11:** H-053-3 pasa a riesgo aceptado (usuario, 2026-12-23), quitar P-1 a P-4 de pendientes en `ESTADO.md`, marcar los CA y llevar O-1 y O-2 al PR y a `cierre.md`.
