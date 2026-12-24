# Tareas 072 · Montos en soles para comprobantes en dólares

Leyenda: la de `docs/specs/_plantilla/tasks.md`. Todas leen además `spec.md` y `plan.md`. «Dueño de» = nadie más toca esas rutas mientras tanto.

| # | Tarea | Rol | Modelo | Depende de | TDD | ADV | Estado |
|---|---|---|---|---|---|---|---|
| T1 | Pruebas del dominio y ajuste de las viejas (rojo) | tester | sonnet | — | ✓ | — | [x] |
| T2 | Dominio | backend | opus | T1 | ✓ | — | [x] |
| T3 | Pruebas de BD y contratos (rojo) ∥ T1 | tester | sonnet | — | ✓ | — | [x] |
| T4 | Migración 0113 y repositorios ∥ T2, T5 | backend | opus | T3 | ✓ | — | [x] |
| T5 | Contratos en `shared` ∥ T2, T4 | backend | sonnet | T3 | ✓ | — | [x] |
| T6 | Fixtures y pruebas de backend, worker y mock (rojo) | tester | sonnet | T2, T4, T5 | ✓ | — | [x] |
| T7 | Mock y worker | backend | sonnet | T6 | ✓ | — | [x] |
| T8 | Compras en el backend ∥ T7 | backend | opus | T6 | ✓ | — | [x] |
| T9 | Avisos en archivos, envíos, ventas y prorrata ∥ T7, T8 | backend | sonnet | T6 | ✓ | — | [x] |
| T10 | Pantalla de compras ∥ T6 a T9 | frontend | sonnet | T5 | — | — | [x] |
| T11 | Alta en dólares y avisos ∥ T10 | frontend | sonnet | T5 | — | — | [x] |
| T12 | Ronda adversarial | adversario | opus | T7, T8, T9 | — | ✓ | [x] |
| T13 | Corregir hallazgos | backend | opus | T12 | — | — | [x] |
| T14 | E2E, datos antiguos y criterios | tester | sonnet | T10, T11, T13 | — | — | [ [x] |
| T15 | Guía y curso ∥ T14 | devops | haiku | T10, T11, T13 | — | — | [x] |
| T16 | Revisión final contra la spec | arquitecto | opus | T14, T15 | — | — | [ ] |
| T17 | Cierre del corte 1 | devops | haiku | T16 | — | — | [ ] |

Escalamientos: —

## T1 · Pruebas del dominio
- **Contexto**: `packages/domain/src/{dinero/tasas-igv,reglas/entrada,reglas/r-gp,compras/edicion,compras/evaluar,compras/fila-reemplazo,prevalidacion/entrada,prevalidacion/aritmetica,archivos/huella,archivos/adaptadores}.ts`; las pruebas de `git grep -lE "USD|aplicarEdicion\(|igvAceptable\(" -- packages/domain`, sin ventas, prorrata, cruce ni ubl
- **Hacer**: `moneda-montos.spec.ts` (tabla de casos), `altaEnSoles`, `toleranciaIgv`, y CA-1 a CA-4, CA-6 y CA-8 en dominio. Adaptar `tests/ayudas/{filas,filas-motor,filas-reemplazo,oficial,comprobante}.ts` y las viejas; F001-4062 pasa a 0.50 / 0.10 / 0.60.
- **Dueño de**: pruebas y ayudas de `packages/domain`.
- **Hecho cuando**: rojo solo por lo nuevo; cada cambio, con su motivo en `resultados.md`.

## T2 · Dominio
- **Contexto**: los de T1, más `packages/domain/src/{reglas/{motor,r-his,tipos},compras/{aceptar,hallazgo-vista,index},prevalidacion/{tipos,estructura,prevalidar,explicaciones,ventas},archivos/{tipos,preparar},formatos/valores,dinero/{index,tolerancia}}.ts` y `ronda2b.adv.spec.ts` (R2b-1)
- **Hacer**: «Contratos · Dominio». `aceptar.ts` y `evaluar.ts` arman los montos con `monedaDeMontos`, nunca con `c.moneda`.
- **Dueño de**: `packages/domain/src`, menos pruebas (salvo la lista de R2b-1).
- **Hecho cuando**: suite, typecheck y lint de `domain` en verde; cobertura ≥ 90 %.

## T3 · Pruebas de BD y contratos
- **Contexto**: `tests/aislamiento/{compras-soporte,compras-versiones.spec,compras-tablas.spec,compras-masivas.spec,compras-lectura.spec,formato-oficial-tablas.spec}.ts`, `packages/db/src/archivos/migraciones.spec.ts`, `packages/shared/src/compras/{historial,respuestas,esquemas,correcciones-t22}.spec.ts`
- **Hacer**: columnas, CHECK, RLS y sin UPDATE; CA-6 (filas y SHA-256 iguales al migrar con datos previos); deshacer y rehacer de «Ya están en soles»; editar una por confirmar conserva la marca; por revisar; avisos de archivo; esquemas nuevos y sus valores por defecto (también los avisos de ventas y prorrata).
- **Hecho cuando**: rojo solo por lo nuevo.

## T4 · Migración y repositorios
- **Contexto**: `packages/db/migrations/{0100_formato_oficial,0101_datos_sunat_completar}.sql`, `packages/db/src/schema/{compras,archivos}.ts`, `packages/db/src/compras/{tipos,repositorio,versiones,operaciones,lectura,filas-reemplazo}.ts`, `packages/db/src/archivos/{versiones,lectura,index}.ts`, `packages/db/src/index.ts`
- **Hacer**: «Contratos · BD». Confirmar que 0113 sigue libre en `origin/main`.
- **Dueño de**: `packages/db`.
- **Hecho cuando**: T3 (BD) en verde; listar y resumir 5.000 compras no tarda más de 1,2 × lo de antes.

## T5 · Contratos en `shared`
- **Contexto**: `packages/shared/src/compras/{esquemas,respuestas,filtros,index}.ts`, `xml/detalle.ts`, `archivos/respuestas.ts`, `envios/vistas.ts`, `ventas/{esquemas,exclusion}.ts`, `prorrata/vistas.ts`
- **Hacer**: «Contratos · HTTP». Todo campo nuevo es opcional o tiene valor por defecto.
- **Dueño de**: `packages/shared`.
- **Hecho cuando**: T3 (`shared`) en verde.

## T6 · Fixtures y pruebas de los llamadores
- **Contexto**: `fixtures/LEEME.md`; `fixtures/sire/` (JSON y `http/` con F001-4062); de `git grep -lE "4062|USD"`: las `*.spec.ts` de `apps/backend/src/modules/{compras,archivos}`, `prorrata/igv-compras.int.spec.ts`, `apps/worker/src/trabajos`, `apps/{backend,worker}/test`, `packages/{sunat,sire-archivo}/src`
- **Hacer**: fixtures en soles. Rojas: CA-1, CA-2, CA-4, CA-5, CA-7 y CA-9; lote de confirmación (permiso, estado, versión obsoleta, ajena); `vista-soles` no escribe; lupa con `comparable: false`; avisos de T9.
- **Hecho cuando**: rojo solo por lo nuevo; motivos en `resultados.md`.

## T7 · Mock y worker
- **Contexto**: `packages/sunat/src/{puertos,mock/ubl-sintetico,mock/sire-api-client.mock,pvsire/generar-sintetico}.ts`, `apps/worker/src/trabajos/persistidores/{compras,compras-historial,compras-evaluar}.ts`, `apps/worker/src/trabajos/procesadores/{obtener-xml,generar-archivo,desborde-resumen}.ts`
- **Hacer**: `montosEn`, filas USD del mock en soles, marca en la descarga y `montos_en_soles = true` al generar.
- **Dueño de**: `packages/sunat` y `apps/worker`, sin pruebas.
- **Hecho cuando**: pruebas de `sunat`, `sire-archivo` y worker en verde.

## T8 · Compras en el backend
- **Contexto**: `apps/backend/src/modules/compras/{transformar,evaluable,acciones.service,masivas.service,compras-acciones.controller,compras.service,desde-xml,desde-xml.service,resumen.service,exportar.service,detalle,detalle.service,vistas}.ts`
- **Hacer**: altas con `altaEnSoles`; las dos rutas nuevas; toda acción conserva la marca; resumen e `igvVigente` con `monedaDeMontos`; lupa `comparable`; Excel «(S/)» en los títulos de monto y «Moneda del comprobante».
- **Dueño de**: `modules/compras`.
- **Hecho cuando**: T6 (compras e IGV) en verde; ningún `MontosComprobante.desde(c.moneda` en `apps/`.

## T9 · Avisos fuera de compras
- **Contexto**: `apps/backend/src/modules/archivos/{archivos.service,previo,desborde}.ts`, `modules/envios/{envios.service,vistas}.ts`, `modules/prorrata/vistas.ts`, `modules/ventas/ventas.service.ts`, `packages/domain/src/ventas/resumen.ts`, `packages/domain/src/prorrata/meses.ts`
- **Hacer**: `avisosMoneda` en versiones y envíos; avisos de ventas USD sin comprobar. Los montos de ventas no cambian.
- **Dueño de**: esas rutas.
- **Hecho cuando**: T6 (avisos) en verde y suites de ventas y prorrata sin otros cambios.

## T10 · Pantalla de compras
- **Contexto**: `apps/frontend/lib/{compras,lupa-compras}.ts`, `apps/frontend/pruebas/compras.ts`, `apps/frontend/components/compras/columnas-compras.ts` y `{grilla-compras,filtros-compras,barra-masiva,informe-masivo,acciones-fila-compras,historial-compra,resumen-compras,lupa-compra,cabecera-lupa,estado-xml}.tsx` de esa carpeta
- **Hacer**: montos «en soles»; marcas y filtro «Por confirmar» y «Por revisar»; las dos acciones por fila y en lote, con confirmación que muestra antes → después (`vista-soles`); aviso en el resumen; lupa «No se compara: XML en dólares, compra en soles».
- **Dueño de**: esas rutas.
- **Hecho cuando**: pruebas de cada estado, a 1366 y 390 px, y permisos de solo lectura.

## T11 · Alta en dólares y avisos
- **Contexto**: `apps/frontend/components/compras/{agregar-compra,agregar-desde-xml}.tsx`, `components/archivos/{versiones-archivo,previo-archivo}.tsx`, `components/envios/{confirmar-envio,estado-envio}.tsx`, `components/ventas/resumen-ventas.tsx`, `components/prorrata/{tabla-meses,igv-estimado}.tsx`, `lib/{archivos,prorrata,ventas}.ts`
- **Hacer**: `lib/alta-soles.ts` con la vista en soles (con espera al escribir; sin ella no se guarda); avisos de archivo, envío, ventas y prorrata; texto de `MONTOS_POR_CONFIRMAR`. No tocar `lib/compras.ts`.
- **Dueño de**: esas rutas.
- **Hecho cuando**: pruebas del alta (dólares → soles, error, cambio de TC) y de cada aviso.

## T12 · Adversarial (1 ronda, ~15 pruebas)
- **Contexto**: `spec.md` y contratos; en caja blanca, lo de T2, T4 y T8
- **Hacer**: doble conversión por cualquier ruta; marca perdida en deshacer, rehacer, lote, re-descarga o completar datos; TC 0.001, 1.000 y 9999.999; NC negativa; medio céntimo; mixta pequeña que la tolerancia esconda; PEN con XML USD sin cambios; compra de otro estudio; lote con PEN y USD.
- **Hecho cuando**: hallazgos registrados.

## T13 · Corregir
- **Contexto**: `*.adv.spec.ts` en rojo y los archivos que nombren
- **Hecho cuando**: en verde sin relajar pruebas.

## T14 · E2E y criterios
- **Contexto**: `tests/e2e/flujos/{grilla-compras,lupa,prorrata}.e2e.ts`, `tests/e2e/soporte/siembra.ts`
- **Hacer**: flujo alta USD → resumen → TXT; agregada antigua → bloqueada → convertir → apta → deshacer. CA-1 a CA-9 con evidencia en `resultados.md`; suite completa una vez.
- **Hecho cuando**: cada criterio del corte 1 tiene su prueba.

## T15 · Guía y curso
- **Contexto**: `docs/guia/{07-ventas,08-compras,09-lupa-y-xml,10-generar-archivo}.md`, `docs/curso/{08-dinero-y-dominio,10-prevalidacion-y-archivo-sire,12-compras,13-lupa-xml}.md` (líneas con USD), `docs/01-definiciones-base.md` §7.10, `docs/curso/web/LEEME.md`
- **Hacer**: compras USD en soles (ejemplo F001-4062), alta, por confirmar, avisos y tolerancia. Ventas: solo el aviso. No tocar specs cerradas.
- **Hecho cuando**: `contenido.js` de guía y curso regenerado.

## T16 · Revisión final
- **Contexto**: `spec.md`, `plan.md`, `resultados.md` y el diff
- **Hecho cuando**: cada criterio verificado o en la lista de faltantes.

## T17 · Cierre del corte 1
- **Hacer**: PR, `ESTADO.md` y nota de despliegue (backend y worker juntos, «Volver a evaluar», sin vuelta atrás). La spec sigue `en curso` por el corte 2.
- **Hecho cuando**: CI en verde.

## Corte 2 · pendiente de P-1 (sin detallar)
- [ ] Ventas en soles: resumen, umbral de 700.00, prorrata, IGV y archivo (CA-10).
- [ ] Alta de ventas en USD, también desde el cruce SOL, y agregadas antiguas.
- [ ] Lupa y reglas con el XML convertido, ±0.01 por componente y con confirmación.
- [ ] Quitar los avisos «sin comprobar»; adversarial, E2E y documentos.
