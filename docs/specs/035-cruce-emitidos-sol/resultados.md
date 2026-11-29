# Resultados 035

- T11: `anulados[]` del GET sale con TODOS los anulados del último cruce (estén o no en la propuesta, como exige T5); `cruzarEmitidos` omite los presentes de ambas listas, así que el servicio lo llama dos veces (vigentes contra las ventas; anulados contra `[]`).

# Resultados 035 · Verificación (T15)

Veredicto: **CA-1 a CA-8 cumplidos y CA-9 cumplido salvo el E2E** (no viable en este entorno: sin Playwright ni navegadores; lo corre el CI del PR). Cada CA se verificó contra `spec.md`. No se tocó producción ni pruebas ajenas. Se agregaron 3 pruebas nuevas de 035 solo para el umbral de cobertura (ver «Cobertura»).

## CA → prueba → resultado

| CA | Prueba que lo cubre | Resultado |
| -- | ------------------- | --------- |
| CA-1 | Backend `cruce-sol.int.spec.ts` «CA-1 · la boleta B001-291»: GET lista B001-291 con B001-290 y B001-292 en la propuesta → `POST …/ventas` con el formulario prellenado → GET ya no la lista y la correlatividad queda «Numeración completa» sin recruzar; duplicado 409; DELETE la devuelve a faltantes. Dominio `cruce-ventas/cruce.spec.ts` «CA-1»; UI `cruce-sol.spec.tsx` «CA-1» (faltante con fecha, receptor, total y «Agregar»; al guardar sale de la lista); mock `sol-emitidos.mock.spec.ts` (B001-291 con 290 y 292 vecinas) | verde |
| CA-2 | Backend «CA-2 · una nota de crédito 07»: faltante con montos en negativo y, agregada, se guarda en negativo; dominio «CA-2»; UI «CA-2» (se prellena en negativo, componentes no dados en `0.00`); mock (07 negativa); BD `venta-cruce-funcion.spec.ts` (montos con signo y escala) | verde |
| CA-3 | Backend «CA-3»: `03\|b001\|00291` = `03\|B001\|291` en ambos sentidos; excluida (012b) y manual cuentan como presentes; anulado en `anulados[]` y no en faltantes (esté o no en la propuesta); orden por tipo, serie y número numérico. Dominio «CA-3» y orden; UI «P-3» (anulados aparte, sin «Agregar»); nuevo `cruce.cobertura.spec.ts` (desempates) | verde |
| CA-4 | Worker `cruzar-emitidos.spec.ts` y `.int.spec.ts` «CA-4»: fila ilegible → `datos_invalidos` sin reintento y nada escrito; 20 001 → `cruce_demasiado_grande` sin escribir (20 000 entra); `ErrorTransitorio` una vez se reintenta y deja un solo encabezado; persistente agota reintentos sin escribir; repetir crea encabezado nuevo con sus filas. BD `venta-cruce-funcion.spec.ts` «todo o nada» (22023 sin encabezado ni filas) y «tope de 20 000»; `packages/db/src/ventas/cruce.spec.ts`. Cola: `catalogo-035.spec.ts` | verde |
| CA-5 | Backend «CA-5 · factura en USD»: tipoCambio `3.752` y montos sin perder decimales, prellenado y guardado igual; descuadrada → 400 `venta_descuadrada` sin guardar. UI «CA-5» (prellena 3.752); dominio «CA-5 y CA-8»; shared `cruce.spec.ts` (tipo de cambio como cadena, number rechazado); BD (`3.752` en `NUMERIC(7,3)`) | verde |
| CA-6 | Backend «POST … permisos y alcance» (cliente ajeno/otro estudio/sin asignar: 404; sin `sire.descargar`: 403 sin trabajo; sin sesión 401), «409 sin encolar» (archivado, credencial ausente, inválida: sin trabajo) y «CA-6 · periodo generado» (POST 202, GET 200, agregar 409 `periodo_generado` sin guardar; agregar sigue pidiendo `sire.clasificar`). UI «permisos (CA-6)» (sin `sire.descargar` no hay «Cruzar con SOL»; sin `sire.clasificar` no hay «Agregar») y «CA-6 … periodo_generado» | verde |
| CA-7 | BD (`tests/aislamiento`, sobre `contapp_035t15`): `venta-cruce-tablas.spec.ts` (RLS `FORCE`, sin `withTenant` 0 filas, `UPDATE`/`DELETE`/`INSERT` directo 42501 con backend y worker, `NUMERIC(14,2)`), `venta-cruce-funcion.spec.ts` (otro cliente/estudio `P0002`, fila inválida/20 001 `22023`, no toca `venta`, dos llamadas dos encabezados), `venta-cruce-auditoria.spec.ts`; `escalada.adv.spec.ts` (función registrada con el rol del worker); catálogo de 002 (`catalogo.spec.ts`) y HU-40 (`hu40-api.int.spec.ts` «toda ruta registrada tiene un caso») en las suites completas | verde |
| CA-8 | Worker `cruzar-emitidos.spec.ts`/`.int.spec.ts` «CA-8» (canarios en usuario, clave, RUC, documento, nombre y montos ausentes de logs, errores, `resultado`, trabajos, Redis, notificaciones y auditoría, también cuando SOL falla con ellos; `resultado` = solo conteos); backend `cruce-sol.int.spec.ts` «CA-8» (logs y auditoría sin montos ni documentos; `<script>` como texto JSON; 404/403/409 sin datos); BD `venta-cruce-*` (auditoría `ventas.cruce_solicitado` solo `{periodo}`, `ventas.cruce_ejecutado` solo conteos); UI «CA-8» (`<script>` como texto, sin nodo `script`). Búsqueda de canarios en los logs de las corridas de esta tarea: 0 hallazgos. Los archivos de producción de 035 no tienen `Logger`, `console` ni `innerHTML` | verde |
| CA-9 | Suites, `test:aislamiento`, typecheck, lint, `db:migrate` ×2 y `drizzle-kit generate` (ver «Comandos»). E2E `tests/e2e/flujos/cruce-sol.e2e.ts` (cruzar → B001-291 → agregar): **no corrido aquí** | verde salvo E2E (lo corre el CI del PR) |
| Casos reales | Boleta 291: CA-1 (backend, dominio, UI, mock). Redondeo USD 3.752: CA-5 (backend, UI, dominio, shared, BD). San Juan, mixta y zapatilla no aplican | verde |

## Comandos y salidas

| Comando | Resultado |
| ------- | --------- |
| `pnpm --filter @contapp/{shared,storage,correo,db,crypto,domain,sunat,queue} build` (dist al día) | 8/8 salida 0 |
| `pnpm --filter @contapp/{shared,domain,sunat,queue,db,backend,worker,frontend} typecheck` | 8/8 salida 0 |
| `pnpm --filter … lint` (`--max-warnings=0`) mismos 8 | 8/8 salida 0 (re-corrido sunat, domain y db con las pruebas nuevas) |
| `vitest run` shared | 79/79 archivos, 4492/4492 pruebas |
| `vitest run` domain (con la prueba nueva) | 178/178 archivos, 4016/4016 (3 `todo`) |
| `pnpm --filter @contapp/domain test:rendimiento` (en serie, aparte) | 1/1 archivo, 2/2 pruebas |
| `vitest run` sunat (con la prueba nueva) | 52/52 archivos, 1341/1341 |
| `vitest run` queue | 33/33 archivos, 850/850 |
| `vitest run` db (BD `contapp_035t15`; con la prueba nueva) | 118/118 archivos, 2579/2579 |
| `vitest run` backend (unitarias) | 130/130 archivos, 1660/1660 |
| `vitest run` worker (unitarias) | 67/67 archivos, 690/690 |
| `vitest run` frontend | 194/194 archivos, 1945/1945 |
| `vitest run --mode int` backend, tramo A (ventas, compras, clientes, archivos, aislamiento/hu40) | 65/65 archivos, 2381/2381 |
| ídem, tramo B (resto de módulos) | 127/127 archivos, 2603 verdes (+1 `expected fail`, 1 omitida declaradas en sus pruebas) |
| `vitest run --mode int` worker | 74/74 archivos, 692/692 |
| `test:aislamiento` (`tests/aislamiento`, PostgreSQL 16) | 152/154 archivos, 4439 verdes, 2 fallos ajenos conocidos (ver «Fallos») |
| `db:migrate` ×2 en `contapp_035t15` | salida 0 las dos; 90/90 migraciones en `drizzle.__drizzle_migrations`; la segunda y una tercera no cambian nada |
| `drizzle-kit generate` | «No schema changes, nothing to migrate»; `git status` sin cambios en `packages/db/migrations` |

## Cobertura (umbral de CI: 90 % por archivo en las cuatro métricas)

CI: `cobertura-backend` (`pnpm cobertura:backend`: `modules/**` por archivo), `cobertura-worker` (`pnpm cobertura:worker`: `apps/worker/src/trabajos/**`, `packages/sunat/src/**`, `packages/queue/src/**` por archivo) y `cobertura-paquetes`. Los jobs completos duran más de 30 min aquí: se corrieron con las mismas configuraciones (`vitest.cobertura.config.mts`, proyectos `backend-int`, `worker-unit`, `worker-int`, `sunat`) acotadas a las suites de 035 y `--coverage.include` a los archivos nuevos; cualquier suite adicional del CI solo suma cobertura.

| Archivo nuevo de 035 | Stmts | Branch | Funcs | Lines | Resultado |
| -------------------- | ----- | ------ | ----- | ----- | --------- |
| `apps/backend/src/modules/ventas/cruce.service.ts` y `cruce.controller.ts` (`cruce-sol.int.spec.ts`) | 100 | 100 | 100 | 100 | cumple |
| `apps/worker/src/trabajos/procesadores/cruzar-emitidos.ts` (`.spec.ts` + `.int.spec.ts`) | 100 | 100 | 100 | 100 | cumple |
| `apps/worker/src/trabajos/iniciar.ts` (modificado; solo `worker-unit`) | 97,76 | 93,24 | 97,43 | 98,31 | cumple |
| `packages/sunat/src/mock/sol-emitidos.mock.ts` | 100 | 97,59 | 100 | 100 | cumple **con** la prueba nueva; antes: branches **89,15 %** (bajo el umbral del worker) |
| `packages/sunat/src/mock/ruta-fixture.ts` (modificado), suite completa de sunat | 100 | 100 | 100 | 100 | cumple |
| `packages/db/src/ventas/cruce.ts` | 100 | 100 | 100 | 100 | cumple **con** la prueba nueva; antes: branches **86,36 %** (líneas 89, 149, 177) |
| `packages/domain/src/cruce-ventas/cruce.ts` e `index.ts` | 100 | 100 | 100 | 100 | cumple **con** la prueba nueva; antes: branches **85,71 %**, líneas 95 % (líneas 52, 58, 63) |
| `packages/shared/src/ventas/cruce.ts` | 100 | 100 | 100 | 100 | cumple |
| `packages/queue/src/catalogo.ts` (modificado) | 100 | 97,05 | 100 | 100 | cumple |

Pruebas nuevas de 035 (no `*.adv.spec.ts`; solo agregan, sin tocar las existentes):
- `packages/sunat/src/mock/sol-emitidos.mock.cobertura.spec.ts` (20 pruebas): filas inyectadas mal formadas (fecha, componente number, no objeto, no lista; error de mensaje fijo sin documento ni nombre), RUC centinela 7/8/9, ventas del SIRE con y sin documento, sin duplicar B001-291, propuesta que no es de ventas.
- `packages/db/src/ventas/cruce.cobertura.spec.ts` (7 pruebas, tx falsa): emitido que no es objeto (22023 sin consultar), función sin id (`desconocido` sin filtrar datos), cruce sin trabajo (`trabajo_id` nulo).
- `packages/domain/src/cruce-ventas/cruce.cobertura.spec.ts` (5 pruebas): orden por longitud, ceros, número no numérico y desempate de claves iguales.

Pendiente para quien mantiene el CI (no es de 035 ni lo toqué): `packages/domain/vitest.cobertura.config.mts` no incluye `src/cruce-ventas/**` y no existe un paso `cobertura:cruce` para `packages/db/src/ventas/cruce.ts` ni `packages/shared/src/ventas/cruce.ts`; hoy el CI no los mide (el worker sí mide `sol-emitidos.mock.ts` y `cruzar-emitidos.ts`, y el backend sus dos archivos). Medidos aquí a mano, los cuatro cumplen.

## Fallos

- Ninguno de 035. En `tests/aislamiento` fallan solo las 2 pruebas ajenas conocidas de PostgreSQL 16 (el CI usa PG17), sin tocarlas: `compras-xml-tablas.spec.ts:906` (`TypeError: Invalid URL`, URL de BD del backfill) y `credencial-r1a.adv.spec.ts:150` (`MERGE … RETURNING` solo existe en PG17: SQLSTATE `42601` en lugar de `42501`).

## E2E y CI

- E2E `tests/e2e/flujos/cruce-sol.e2e.ts`: **no viable aquí** (sin Playwright ni navegadores; no se corre `playwright install`). Lo correrá el CI de GitHub en el PR.
- Corrida de CI de GitHub: pendiente hasta el push del PR.
