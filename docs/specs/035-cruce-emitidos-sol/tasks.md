# Tareas 035 · Cruce de ventas con los emitidos en SOL

Leyenda: rol `arquitecto` · `backend` · `frontend` · `tester` · `adversario` · `devops` | modelo `opus` · `sonnet` · `haiku` | `TDD` pruebas primero | `ADV` ronda adversarial | `∥` puede ir en paralelo con las indicadas (no comparten archivos) | estado `[ ]` pendiente · `[~]` en curso · `[x]` hecha

Nivel B (spec aprobada el 2026-11-29; P-1..P-5 = (a)). Flujo 04 §1.3 para B: pruebas primero (rojo) → implementar (verde) → verificar → cerrar. **Sin ronda adversarial** (la spec no la pide). CA, D y P = `spec.md`; contratos = `plan.md#contratos`. Migración **0089**.

| #   | Tarea | Rol | Modelo | Depende de | TDD | ADV | Estado |
| --- | ----- | --- | ------ | ---------- | --- | --- | ------ |
| T1  | Pruebas de contratos: puerto y mock `SolEmitidos`, cola, `shared`, acciones (rojo) | tester | sonnet | — ∥ T2, T3 | ✓ | — | [x] |
| T2  | Pruebas de dominio `cruzarEmitidos` (rojo) | tester | sonnet | — ∥ T1, T3 | ✓ | — | [x] |
| T3  | Pruebas de BD: 0089, función, RLS, repositorio (rojo) | tester | sonnet | — ∥ T1, T2 | ✓ | — | [x] |
| T4  | Pruebas del worker `sol.ventas.cruzar` (rojo) | tester | sonnet | T1 ∥ T5, T6, T7–T9 | ✓ | — | [x] |
| T5  | Pruebas HTTP de `cruce-sol` (rojo) | tester | sonnet | T1 ∥ T4, T6, T7–T9 | ✓ | — | [x] |
| T6  | Pruebas de componentes: tarjeta y prellenado (rojo) | tester | sonnet | T1 ∥ T4, T5, T7–T9 | ✓ | — | [x] |
| T7  | Puerto, mock y fixture; cola; `shared`; acciones | backend | sonnet | T1 ∥ T8, T9 | ✓ | — | [x] |
| T8  | Dominio `packages/domain/src/cruce-ventas/` | backend | sonnet | T2 ∥ T7, T9 | ✓ | — | [x] |
| T9  | Migración 0089, esquema drizzle y `packages/db/src/ventas/cruce.ts` | backend | opus | T3 ∥ T7, T8 | ✓ | — | [[x] |
| T10 | Worker: procesador `sol.ventas.cruzar` | backend | sonnet | T4, T7, T9 ∥ T11, T12 | ✓ | — | [x] |
| T11 | Backend: rutas `cruce-sol` | backend | sonnet | T5, T7, T8, T9 ∥ T10, T12 | ✓ | — | [ ] |
| T12 | Frontend: tarjeta «Cruce con SOL», «Agregar» prellenado, anulados | frontend | sonnet | T6, T7 ∥ T10, T11 | ✓ | — | [x] |
| T13 | Casos HU-40 de las 2 rutas nuevas (**requiere aprobación del usuario**) | tester | sonnet | T11 ∥ T12 | — | — | [ ] |
| T14 | E2E: cruzar → B001-291 → agregar | tester | sonnet | T10, T11, T12 | — | — | [ ] |
| T15 | Verificar CA-1..CA-9 con evidencia; suites, cobertura, `db:migrate` ×2 | tester | sonnet | T13, T14 | — | — | [ ] |
| T16 | Cierre: `cierre.md`, `tasks.md`, `ESTADO.md`, commit y push | devops | haiku | T15 | — | — | [ ] |

Paralelismo (dentro de una oleada no se comparten archivos):
- **Oleada 1**: T1 (pruebas de `packages/{sunat,queue,shared}`) ∥ T2 (`packages/domain`) ∥ T3 (`tests/aislamiento/`, `packages/db/src/ventas/cruce.spec.ts`).
- **Oleada 2**: T4 (`apps/worker`) ∥ T5 (`apps/backend`) ∥ T6 (`apps/frontend`), con los nombres de T1; a la vez T7 tras T1 ∥ T8 tras T2 ∥ T9 tras T3. Si el orquestador prefiere menos, primero T7–T9.
- **Oleada 3**: T10 (`apps/worker`) ∥ T11 (`apps/backend`) ∥ T12 (`apps/frontend`; prueba contra el contrato simulando la API). T13 ∥ T12 (solo `hu40-api.int.spec.ts`).
- **Final** en serie: T14 → T15 → T16.

Escalamientos: T9 nace en `opus` (RLS, `SECURITY DEFINER`, 04 §3.2). T7, T10, T11 o T12 pasan a `opus` si fallan 2 veces. T16 pasa a `sonnet` si `haiku` falla una vez. Si T15 encuentra defectos: T15a (pruebas en rojo, tester · sonnet) y T15b (corrección, rol del archivo · sonnet).

Reglas comunes:
- Un commit por tarea (`test(035): …`, `feat(035): …`, `chore(035): …`) con el trailer `Co-Authored-By` del modelo que la ejecutó y **push a `claude/keen-hawking-90vup4`** (nunca a `spec/*`). `git add <rutas>` explícitas, nunca `-A` ni `.`. Sin `reset`, `stash` ni `clean`; nunca leer ni imprimir `.env`.
- BD propia por tarea: `contapp_035tN` (N = número de la tarea). La migración se corre **como superusuario** (0059 lo exige). Las pruebas de integración corren con `runuser -u postgres` como en 034.
- **Pruebas ajenas** (de otras specs): no se editan sin aprobación del usuario. Las previstas están marcadas «requiere aprobación del usuario» con su archivo; solo se cambia el literal o el conteo indicado, sin quitar aserciones. Cualquier otra que falle por 035: parar e informar `requiere usuario` con `archivo:línea`.
- El tester no toca producción; backend y frontend no editan `*.spec.ts` ajenos. Una tarea de `apps/frontend` no toca backend ni `packages/*`, y viceversa (salvo T7, dueña de `packages/{sunat,queue,shared}`).
- Montos como cadenas / `Money` / `NUMERIC(14,2)`; nunca `number`. Toda consulta de negocio en `withTenant()`. `apps/backend` no importa `@contapp/sunat` ni descifra. `SOL_PORTAL=mock`. Ningún log, error, `resultado` ni `datos` de auditoría con clave SOL, montos, documentos ni nombres (D-9): las pruebas usan canarios en clave, RUC del receptor, nombre y montos.
- Checks: responder solo fallos (`archivo:línea · mensaje`) o «OK» + conteo; suites completas solo en T15.

## T1 · [x] Pruebas de contratos (tester · sonnet · TDD · ∥ T2, T3 · dep —)
- **Contexto**: `spec.md` (D-1, D-2, D-3, D-9), `plan.md#contratos`, `packages/sunat/src/puertos.ts` (`CredencialSol`, `SolPortal`), `packages/sunat/src/mock/sol-portal.mock.ts` (solo `obtenerDeclaraciones621` y su origen de datos), `packages/sunat/src/mock/sire-api-client.mock.ts` (solo ventas), `packages/queue/src/catalogo-026.spec.ts`, `packages/shared/src/auditoria/acciones-026.spec.ts`, `packages/shared/src/ventas/esquemas.ts`.
- **Hacer**: nuevos `packages/sunat/src/mock/sol-emitidos.mock.spec.ts` (inyectar → fixture → generado; ventas del SIRE mock + B001-291, 07 negativa, USD con tc `3.752`, anulado, `00291`, ambas `fuente`; determinista; errores 023 D-1; `<script>` en nombre llega tal cual), `packages/queue/src/catalogo-035.spec.ts` (cola/canal/credencial `sol`, `sire.descargar`, `{periodo}` estricto, dedupe por cliente y periodo), `packages/shared/src/ventas/cruce.spec.ts` (`CruceVentasDto` acepta `sin_cruce`/`listo`, rechaza montos `number`) y `acciones-035.spec.ts`. **Requiere aprobación del usuario**: en `packages/shared/src/auditoria/acciones{,-026,-027,-028,-reglas}.spec.ts` solo `toHaveLength(64)` → `66` y, en `acciones.spec.ts`, la lista `VENTAS_035`.
- **Hecho cuando**: las nuevas en rojo por ausencia (no por error de sintaxis); typecheck de las pruebas solo falla por los nombres nuevos (CA-4, CA-8 base).

## T2 · [x] Pruebas de dominio (tester · sonnet · TDD · ∥ T1, T3 · dep —)
- **Contexto**: `spec.md` (D-5, CA-1..CA-3), `plan.md#contratos` (Dominio), `packages/domain/src/clave-comprobante/index.ts`, `packages/domain/src/correlatividad/boleta-291.spec.ts` (modelo), `packages/domain/src/ronda2b.adv.spec.ts` (~líneas 71–125).
- **Hacer**: nuevo `packages/domain/src/cruce-ventas/cruce.spec.ts`: B001-291 faltante con 290 y 292 presentes; 07 faltante; `03|b001|00291` = `03|B001|291`; excluida y manual presentes; anulado solo en `anulados`; orden por tipo, serie y número numérico; vacíos; entrada no mutada. **Requiere aprobación del usuario**: agregar el literal `"cruzarEmitidos"` (y sus tipos si se exportan como valor) a `esperados` de `ronda2b.adv.spec.ts`.
- **Hecho cuando**: rojo por ausencia de `cruce-ventas`; resto de `domain` verde (CA-1, CA-2, CA-3).

## T3 · [x] Pruebas de BD (tester · sonnet · TDD · ∥ T1, T2 · dep —)
- **Contexto**: `spec.md` (D-3, D-4, CA-4, CA-7), `plan.md#contratos` (BD), `tests/aislamiento/prorrata-funciones.spec.ts` y `prorrata-tablas.spec.ts` (modelo), `tests/aislamiento/prorrata-soporte.ts`, `tests/aislamiento/escalada.adv.spec.ts` (~líneas 60–100), `packages/db/src/prorrata/declaraciones.spec.ts` (modelo de repositorio).
- **Hacer**: nuevos `tests/aislamiento/venta-cruce-{tablas,funcion}.spec.ts` y `venta-cruce-soporte.ts`: RLS `FORCE`, sin `withTenant` 0 filas; `UPDATE`/`DELETE`/`INSERT` directo → 42501 con backend y worker; función: otro cliente/otro estudio → `P0002` sin filas; fila inválida o 20 001 → `22023` y nada escrito; no toca `venta`; dos llamadas → dos encabezados; auditoría `ventas.cruce_ejecutado` solo con conteos; montos `NUMERIC(14,2)` y nulos. Nuevo `packages/db/src/ventas/cruce.spec.ts` (repositorio con tx falsa). **Requiere aprobación del usuario**: registrar `venta_cruce_registrar(uuid,character,uuid,jsonb)` con `ejecuta: "contapp_worker"` en `escalada.adv.spec.ts`.
- **Hecho cuando**: en rojo contra `contapp_035t3` migrada como superusuario; `catalogo.spec.ts` de 002 sigue verde (CA-4, CA-7).

## T4 · [x] Pruebas del worker (tester · sonnet · TDD · ∥ T5, T6 · dep T1)
- **Contexto**: `spec.md` (D-3, D-9, CA-4, CA-8), `apps/worker/src/trabajos/procesadores/obtener-declaraciones.ts` (modelo), `obtener-declaraciones.int.spec.ts` (modelo), `credencial-sol.ts`, `apps/worker/test/prorrata.ts` (modelo de doble), `apps/worker/src/trabajos/iniciar.ts` (`DepsTrabajos`).
- **Hacer**: nuevos `apps/worker/test/cruce-ventas.ts` (doble `EmitidosControlado implements SolEmitidos`), `cruzar-emitidos.spec.ts` y `cruzar-emitidos.int.spec.ts`: feliz (encabezado + filas, `resultado` con conteos); fila ilegible → `ErrorDatos`, nada escrito; 20 001 → `cruce_demasiado_grande`; `ErrorTransitorio` se reintenta; `ErrorCredencial` → 023 D-9; lee SOL fuera de transacción; canarios ausentes de logs, errores y `resultado`.
- **Hecho cuando**: en rojo por ausencia del procesador (CA-4, CA-8).

## T5 · [x] Pruebas HTTP (tester · sonnet · TDD · ∥ T4, T6 · dep T1)
- **Contexto**: `spec.md` (D-6, D-7, CA-1..CA-3, CA-5..CA-8), `plan.md#contratos` (API), `apps/backend/src/modules/prorrata/obtener.int.spec.ts` (modelo de POST con 409), `apps/backend/src/modules/ventas/agregar.int.spec.ts`, `correlatividad.int.spec.ts`, `apps/backend/test/soporte-ventas.ts`, `apps/backend/test/soporte-prorrata.ts`.
- **Hacer**: nuevos `apps/backend/test/soporte-cruce.ts` (siembra un cruce con `venta_cruce_registrar` y la conexión del worker) y `apps/backend/src/modules/ventas/cruce-sol.int.spec.ts`: CA-1 completo (GET lista B001-291 → `POST …/ventas` → GET ya no la lista y correlatividad «Numeración completa»); CA-2 (07 negativa guardada); CA-3 (excluida/manual presentes, anulado aparte); CA-5 (USD 3.752 sin pérdida; descuadrada 400); CA-6 (404 ajeno, 403 sin `sire.descargar`, 409 sin encolar, periodo `generado`: POST 202 y agregar 409 `periodo_generado`); `sin_cruce`; auditoría `ventas.cruce_solicitado`; canarios (CA-8).
- **Hecho cuando**: en rojo por ausencia de rutas; suite de `ventas` existente verde.

## T6 · [x] Pruebas de componentes (tester · sonnet · TDD · ∥ T4, T5 · dep T1)
- **Contexto**: `spec.md` (D-7, D-8), `plan.md#contratos` (API, Frontend), `apps/frontend/components/ventas/agregar-venta.tsx`, `descarga-ventas.tsx` (uso de `seguirTrabajos`), `apps/frontend/pruebas/ventas.ts`, `apps/frontend/pruebas/prorrata.ts` (modelo de trabajo simulado), `apps/frontend/ventas.estatico.spec.ts` (solo reglas).
- **Hacer**: nuevos `apps/frontend/pruebas/cruce-ventas.ts`, `components/ventas/cruce-sol.spec.tsx` (sigue el trabajo; faltantes con «Agregar»; vacío «Todo lo emitido en SOL está en la propuesta»; anulados sin «Agregar»; sin `sire.descargar` sin botón; `<script>` como texto; tras agregar recarga y sale de la lista) y `agregar-venta.prellenado.spec.tsx` (USD 3.752 y 07 negativa prellenadas; 409 y 400 de 013 mostrados).
- **Hecho cuando**: en rojo por ausencia; pruebas de `ventas/` y `page.*.spec.tsx` existentes verdes (CA-1, CA-2, CA-5, CA-6, CA-8 UI).

## T7 · [x] Contratos (backend · sonnet · TDD · ∥ T8, T9 · dep T1)
- **Contexto**: `plan.md` (Archivos, Contratos), pruebas de T1, `packages/sunat/src/{puertos,index}.ts`, `packages/sunat/src/mock/{sol-portal.mock,sire-api-client.mock,ruta-fixture}.ts`, `packages/queue/src/catalogo.ts` (~líneas 290–310), `packages/shared/src/ventas/{esquemas,index}.ts`, `packages/shared/src/auditoria/acciones.ts`, `fixtures/LEEME.md`.
- **Hacer**: `SolEmitidos` y `ComprobanteEmitidoSol`; `MockSolEmitidos` + `fixtures/sol/emitidos/20700000002/202610.json` + fila en `LEEME.md`; `SOL_VENTAS_CRUZAR`; `packages/shared/src/ventas/cruce.ts`; las 2 acciones (y etiquetas en `apps/frontend/lib/auditoria.ts` solo si el tipo lo exige: anotarlo).
- **Hecho cuando**: pruebas de T1 verdes; suites de `sunat`, `queue`, `shared` verdes; typecheck y lint OK.

## T8 · [x] Dominio (backend · sonnet · TDD · ∥ T7, T9 · dep T2)
- **Contexto**: `plan.md#contratos` (Dominio), pruebas de T2, `packages/domain/src/clave-comprobante/index.ts`, `packages/domain/src/index.ts`.
- **Hacer**: `packages/domain/src/cruce-ventas/{cruce,index}.ts` puro (sin IO) y export; nada más exportado sin anotarlo.
- **Hecho cuando**: `cruce.spec.ts` y `ronda2b.adv.spec.ts` verdes; suite de `domain`, typecheck y lint OK (CA-3).

## T9 · [x] Migración y repositorio (backend · opus · TDD · ∥ T7, T8 · dep T3)
- **Contexto**: `plan.md#contratos` (BD), pruebas de T3, `packages/db/migrations/{0065_prorrata_tablas,0066_prorrata_funciones,0082_roles_propios}.sql`, `packages/db/migrations/meta/_journal.json`, `packages/db/src/schema/{ventas,auditoria}.ts`, `packages/db/src/prorrata/declaraciones.ts`, `packages/db/src/index.ts`.
- **Hacer**: confirmar que 0089 está libre (`ls` + diario); `0089_venta_cruce.sql` repetible (tablas, RLS, grants, función, CHECK de auditoría), diario y snapshot; drizzle; `packages/db/src/ventas/cruce.ts` (`registrarCruce`, `leerUltimoCruce`) y export. Medir 20 000 filas y anotar el tiempo.
- **Hecho cuando**: pruebas de T3 verdes en `contapp_035t9`; `db:migrate` ×2 sin cambios; suites de `db` y aislamiento verdes salvo ajenas ya aprobadas (CA-4, CA-7).
- **Nota (T9)**: 20 000 emitidos en ~0,8 s (20 001 rechazados en ~0,25 s) en `contapp_035t9`. Exportados `ventaCruce`, `ventaCruceEmitido`, `registrarCruce`, `leerUltimoCruce`, `TOPE_EMITIDOS_CRUCE` y los tipos `EmitidoNuevo`, `CruceLeido`, `RegistrarCruceEntrada`.

## T10 · [x] Worker (backend · sonnet · TDD · ∥ T11, T12 · dep T4, T7, T9)
- **Contexto**: pruebas de T4, `apps/worker/src/trabajos/procesadores/{obtener-declaraciones,credencial-sol}.ts`, `apps/worker/src/trabajos/iniciar.ts`, `packages/db/src/ventas/cruce.ts`.
- **Hacer**: `cruzar-emitidos.ts` (lee SOL fuera de tx, valida con zod + `Money`, una llamada a `registrarCruce`); registrar en `iniciar.ts` con `deps.solEmitidos ?? new MockSolEmitidos()`.
- **Hecho cuando**: pruebas de T4 verdes en `contapp_035t10`; suite del worker verde; typecheck y lint OK (CA-4, CA-8).

## T11 · [ ] Backend (backend · sonnet · TDD · ∥ T10, T12 · dep T5, T7, T8, T9)
- **Contexto**: pruebas de T5, `apps/backend/src/modules/prorrata/{obtencion.service,prorrata.controller}.ts`, `apps/backend/src/modules/buzon/apoyo.ts` (`exigirCredencialSol`), `apps/backend/src/modules/ventas/{ventas.controller,ventas.module,errores}.ts`, `packages/db/src/ventas/{cruce,lectura}.ts`.
- **Hacer**: `cruce.controller.ts` y `cruce.service.ts` (POST encola en una tx con las comprobaciones de 026 D-5 y audita; GET lee el último cruce y las ventas del periodo y aplica `cruzarEmitidos`); registrar en `ventas.module.ts`.
- **Hecho cuando**: `cruce-sol.int.spec.ts` verde en `contapp_035t11`; suite de `ventas` verde salvo «toda ruta tiene caso» (T13); typecheck y lint OK (CA-1..CA-3, CA-5..CA-8).

## T12 · [x] Frontend (frontend · sonnet · TDD · ∥ T10, T11 · dep T6, T7)
- **Contexto**: pruebas de T6, `apps/frontend/components/ventas/{agregar-venta,descarga-ventas,correlatividad-ventas}.tsx`, `app/(app)/clientes/[clienteId]/ventas/page.tsx`, `apps/frontend/lib/{ventas,trabajos,acceso}.ts`, `packages/shared/src/ventas/cruce.ts`.
- **Hacer**: `components/ventas/cruce-sol.tsx` y `lib/cruce-ventas.ts`; prop `prellenado` en `AgregarVenta` sin cambiar su comportamiento sin ella; tarjeta en la página; tras agregar recarga cruce, grilla y correlatividad.
- **Hecho cuando**: pruebas de T6 verdes; `ventas.estatico`, `diseno.estatico` y pruebas de ventas existentes verdes sin modificarlas; typecheck y lint OK.

## T13 · [ ] Casos HU-40 (tester · sonnet · ∥ T12 · dep T11) — requiere aprobación del usuario
- **Contexto**: `apps/backend/src/aislamiento/hu40-api.int.spec.ts` (casos de ventas ~770–880 y «toda ruta registrada tiene un caso», ~3626), `apps/backend/src/modules/ventas/cruce.controller.ts`.
- **Hacer**: con la aprobación registrada, agregar 2 casos (`POST` y `GET …/ventas/cruce-sol`) con ids de B desde A, como los de 034; sin tocar otros.
- **Hecho cuando**: `hu40-api.int.spec.ts` verde en `contapp_035t13`, incluida «toda ruta tiene caso»; commit `test(035): … (aprobado por el usuario)` (CA-6, CA-7).

## T14 · [ ] E2E (tester · sonnet · dep T10, T11, T12)
- **Contexto**: `spec.md` (CA-1, CA-9), `tests/e2e/flujos/{prorrata,ventas}.e2e.ts` (modelo), `tests/e2e/flujos/soporte.e2e.ts`.
- **Hacer**: nuevo `tests/e2e/flujos/cruce-sol.e2e.ts`: descargar propuesta → «Cruzar con SOL» → B001-291 faltante → «Agregar» prellenado → guardar → sale de la lista y «Numeración completa».
- **Hecho cuando**: verde local o, si no es viable (034: sin navegadores), typecheck y lint OK y lo corre el CI del PR (CA-1, CA-9).

## T15 · [ ] Verificar (tester · sonnet · dep T13, T14)
- **Contexto**: `spec.md` (criterios y casos reales), `tasks.md`, pruebas nuevas de T1–T14, `docs/specs/034-lupa-ventas/resultados.md` (forma).
- **Hacer**: `resultados.md` con CA-1..CA-9 → prueba → resultado y casos reales (boleta 291, redondeo USD); `pnpm typecheck`, `pnpm lint`, suites tocadas, `test:aislamiento`, `db:migrate` ×2 en `contapp_035t15`, cobertura del backend ≥ 90 % por archivo; buscar canarios en logs (CA-8).
- **Hecho cuando**: todo verde y tabla entregada al orquestador; CA faltantes listados (CA-1..CA-9).

## T16 · [ ] Cierre (devops · haiku · dep T15)
- **Contexto**: `docs/specs/_plantilla/cierre.md`, `docs/specs/ESTADO.md` (fila 035 y nota [siguientes]), `tasks.md`, `resultados.md`.
- **Hacer**: `cierre.md` (P-1..P-5, CA con evidencia, aprobaciones de pruebas ajenas); ESTADO: 035 «verificada», siguiente migración libre 0090; tareas `[x]`.
- **Hecho cuando**: commit `chore(035): cierre` y push a `claude/keen-hawking-90vup4`; `git status` limpio en rutas de 035.
