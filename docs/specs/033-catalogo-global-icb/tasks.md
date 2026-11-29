# Tareas 033 · Catálogo global de proveedores y R-ICB

Leyenda: rol `arquitecto` · `backend` · `frontend` · `tester` · `adversario` · `devops` | modelo `opus` · `sonnet` · `haiku` | `TDD` pruebas primero | `ADV` ronda adversarial | `∥` puede ir en paralelo con las indicadas (no comparten archivos) | estado `[ ]` pendiente · `[~]` en curso · `[x]` hecha

Nivel A (spec aprobada el 2026-11-29; P-1..P-5 = (a)). Flujo 04 §1.3 para A: pruebas primero (rojo) → implementar (verde) → atacar (ADV) → corregir → verificar → revisión final → cerrar. CA, D y P = `spec.md`; contratos = `plan.md#contratos`. Migraciones **0090–0093**; siguiente libre **0094**.

| #   | Tarea | Rol | Modelo | Depende de | TDD | ADV | Estado |
| --- | ----- | --- | ------ | ---------- | --- | --- | ------ |
| T1  | Pruebas de contratos `shared` (códigos, DTOs del catálogo) (rojo) | tester | sonnet | — ∥ T2, T3 | ✓ | — | [x] |
| T2  | Pruebas de dominio: R-ICB y marcas en el contexto (rojo) | tester | sonnet | — ∥ T1, T3 | ✓ | — | [x] |
| T3  | Pruebas de BD: tablas, RLS, funciones, k-anonimidad (rojo) | tester | opus | — ∥ T1, T2 | ✓ | — | [x] |
| T4  | Pruebas del worker: marcas en cada evaluación, logs, rendimiento (rojo) | tester | sonnet | T1 ∥ T5, T6 | ✓ | — | [x] |
| T5  | Pruebas HTTP: `/plataforma/catalogo*`, aceptar → confirmación (rojo) | tester | sonnet | T1 ∥ T4, T6 | ✓ | — | [x] |
| T6  | Pruebas de componentes: catálogo, señales, chip R-ICB (rojo) | tester | sonnet | T1 ∥ T4, T5 | ✓ | — | [x] |
| T7  | Contratos `shared` | backend | sonnet | T1 ∥ T8, T9 | ✓ | — | [x] |
| T8  | Dominio: R-ICB, `ORDEN_REGLAS`, marcas en evaluar/aceptar | backend | sonnet | T2 ∥ T7, T9 | ✓ | — | [x] |
| T9  | Migración 0090 (tablas, CHECK, `correccion_confirmar`) y drizzle | backend | opus | T3 ∥ T7, T8 | ✓ | — | [x] |
| T10 | Migración 0091 (funciones de plataforma y `catalogo_senales`) y repositorios | backend | opus | T9 | ✓ | — | [x] |
| T11 | Worker: marcas en descarga, reevaluar, XML y archivo | backend | sonnet | T4, T8, T10 ∥ T12, T13 | ✓ | — | [x] |
| T12 | Backend: rutas del catálogo, marcas y confirmación al aceptar | backend | sonnet | T5, T7, T8, T10 ∥ T11, T13 | ✓ | — | [x] |
| T13 | Frontend: catálogo, historial, señales, chip R-ICB | frontend | sonnet | T6, T7 ∥ T11, T12 | ✓ | — | [x] |
| T14 | Casos HU-40 de `/plataforma/catalogo*` (**requiere aprobación del usuario**) | tester | sonnet | T12 ∥ T13, T15 | — | — | [x] |
| T15 | E2E: marcar RUC → hallazgo en la descarga siguiente | tester | sonnet | T11, T12, T13 | — | — | [x] |
| T16 | Ronda adversarial 1 (~15 pruebas) | adversario | opus | T11, T12, T13 ∥ T14, T15 | — | ✓ | [x] |
| T17 | Corregir ronda 1 | backend / frontend | según archivo | T16 | — | ✓ | [x] |
| T18 | Ronda adversarial 2 (solo si T16 dejó hallazgos media/alta) | adversario | opus | T17 | — | ✓ | [x] |
| T19 | Corregir ronda 2 (si hubo T18) | backend / frontend | según archivo | T18 | — | ✓ | [x] |
| T20 | Verificar CA-1..CA-10 con evidencia; coberturas de CI; `db:migrate` ×2 | tester | sonnet | T14, T15, T17 (T19) | — | — | [x] |
| T21 | Revisión final contra la spec | arquitecto | opus | T20 | — | — | [x] |
| T22 | Cierre: coberturas, `cierre.md`, `ESTADO.md`, commit y push | devops | haiku | T21 | — | — | [x] |

Paralelismo (dentro de una oleada no se comparten archivos):
- **Oleada 1**: T1 (`packages/shared`) ∥ T2 (`packages/domain`) ∥ T3 (`tests/aislamiento/`, `packages/db/src/catalogo/*.spec.ts`).
- **Oleada 2**: T4 (`apps/worker`) ∥ T5 (`apps/backend`) ∥ T6 (`apps/frontend`); a la vez T7 tras T1 ∥ T8 tras T2 ∥ T9 tras T3; T10 tras T9 (comparten diario y esquema).
- **Oleada 3**: T11 (`apps/worker`) ∥ T12 (`apps/backend`) ∥ T13 (`apps/frontend`, contra el contrato con la API simulada).
- **Oleada 4**: T14 (solo `hu40-api.int.spec.ts`) ∥ T15 (`tests/e2e/`) ∥ T16 (`*.adv.spec.ts` nuevos).
- **Final** en serie: T17 → (T18 → T19) → T20 → T21 → T22.

Escalamientos: T3, T9, T10 y las correcciones de 0092+ nacen en `opus` (RLS, `SECURITY DEFINER`, k-anonimidad; 04 §3.2). T7, T8, T11–T13 pasan a `opus` si fallan 2 veces. T22 pasa a `sonnet` si `haiku` falla una vez. Si T20 encuentra defectos: T20a (pruebas en rojo, tester · sonnet) y T20b (corrección, rol y modelo del archivo).

Reglas comunes:
- Un commit por tarea (`test(033): …`, `feat(033): …`, `chore(033): …`) con el trailer `Co-Authored-By` del modelo que la ejecutó y **push a `claude/keen-hawking-90vup4`** (nunca a `spec/*`). `git add <rutas>` explícitas, nunca `-A` ni `.`. Sin `reset`, `stash` ni `clean`; nunca leer ni imprimir `.env`.
- BD propia por tarea: `contapp_033tN` (la crea devops con `/tmp/claude-0/env033.sh`). Migrar con `migrar.sh <tag>` (**superusuario**, 0059 lo exige); integración con `correr-int.sh <tag> <paquete> <args>` (`runuser -u postgres`).
- **Pruebas ajenas** (de otras specs): no se editan sin aprobación del usuario. Las previstas están marcadas «requiere aprobación del usuario» con `archivo:línea`; solo se cambia el literal o el conteo indicado, sin quitar aserciones. Las que fijan `proveedoresIsc: []` (011/021/012) **no** cambian: `proveedoresIcbper` es opcional. Cualquier otra que falle por 033: parar e informar `requiere usuario` con `archivo:línea`.
- **Si a un rol del backend o del worker le falta una función o un grant** (como bloqueó 035): parar, reabrir T10 (o T9) en `opus` con la prueba en rojo; nunca dar `INSERT`/`SELECT` directo ni rodearlo desde la app.
- El tester no toca producción; backend y frontend no editan `*.spec.ts` ajenos; el adversario solo escribe `*.adv.spec.ts`. Una tarea de `apps/frontend` no toca backend ni `packages/*`.
- Montos con `Money`/`NUMERIC(14,2)`, nunca `number`. Toda consulta de negocio en `withTenant()`. Ningún log, error, `resultado` ni respuesta de estudio con RUC del catálogo, razón social, montos ni conteos (D-8): las pruebas usan canarios.
- Checks: responder solo fallos (`archivo:línea · mensaje`) o «OK» + conteo; suites completas solo en T20.

Puntos críticos para el adversario (spec): k-anonimidad (umbral 3, celdas pequeñas por destino, encender/apagar el aporte, eliminar reglas, estudios Sybil, en prueba o vencidos); fuga por la función (`app.tenant_id` residual tras éxito o error, mensajes de error u orden como oráculo); deducir conteos por las marcas que ve el estudio; RLS forzada en tablas nuevas y de 021; escalada del super-admin (sesión `pendiente`, rol de estudio, `SET ROLE`, alterar N); inyección en razón social y nota; R-ICB contra R-ISC y R-RED (doble movimiento de la misma BI, NC negativa, USD).

## T1 · [x] Pruebas de contratos (tester · sonnet · TDD · ∥ T2, T3 · dep —)
- **Contexto**: `spec.md` (D-3, D-8), `plan.md#contratos` (Shared), `packages/shared/src/reglas/esquemas.ts`, `packages/shared/src/reglas/esquemas.spec.ts` (~130–150), `packages/shared/src/index.ts`.
- **Hacer**: nuevos `packages/shared/src/plataforma/catalogo.spec.ts` (DTOs estrictos; RUC 20; razón ≤ 200 y sin control; nota ≤ 500; señal en la lista; `n` entero ≥ 3) y `packages/shared/src/reglas/codigos-033.spec.ts` (`R-ICB` en ambas listas, tras `R-ISC`). **Requiere aprobación del usuario**: `esquemas.spec.ts:141` y `:143` y `candidatas-025.spec.ts:381-382` (sumar `"R-ICB"` tras `"R-ISC"`).
- **Hecho cuando**: nuevas en rojo por ausencia; resto de `shared` verde (CA-4, CA-8 base).

## T2 · [x] Pruebas de dominio (tester · sonnet · TDD · ∥ T1, T3 · dep —)
- **Contexto**: `spec.md` (D-2, D-6, CA-1..CA-3), `plan.md#contratos` (Dominio), `packages/domain/src/reglas/{r-isc,tipos,entrada}.ts`, `r-isc.spec.ts` (modelo), `packages/domain/tests/casos-reales/reglas.spec.ts` (San Juan), `packages/domain/src/compras/{evaluar,aceptar}.ts` (firmas).
- **Hacer**: nuevos `reglas/r-icb.spec.ts` (variantes F001-3064 con 1.50 en otros, no gravado y BI DG 101.50; NC negativa; no cabe; original/simulado/moneda mezclada; marca sin XML → aviso; apagada; R-ISC + R-ICB sin doble BI; R-RED), `tests/casos-reales/icbper.spec.ts`, `compras/evaluar-marcas-033.spec.ts` (San Juan con y sin marca; aceptar sin marca → `revisar_de_nuevo`). **Requiere aprobación del usuario**: `reglas/motor.spec.ts:42-43` y `reglas/catalogo.spec.ts:8-9` (`"R-ICB"` tras `"R-ISC"`); `ronda2b.adv.spec.ts:71-127` solo si T8 exporta un valor nuevo (plan: ninguno).
- **Hecho cuando**: rojo por ausencia de R-ICB; resto de `domain` verde (CA-1, CA-2, CA-3).

## T3 · [x] Pruebas de BD y k-anonimidad (tester · opus · TDD · ∥ T1, T2 · dep —)
- **Contexto**: `spec.md` (D-1, D-3, D-4, D-7, CA-4..CA-7, CA-10), `plan.md#contratos` (BD), `packages/db/migrations/{0049_regla_confirmacion,0070_gnd_funciones,0080_cuenta_segura_r1}.sql` (patrones), `tests/aislamiento/{reglas-soporte,reglas-tablas.spec,venta-cruce-funcion.spec}.ts` (modelo), `tests/aislamiento/escalada.adv.spec.ts` (~60–100, FUNCIONES_AUTH), `tests/aislamiento/catalogo.spec.ts` (~300–325).
- **Hacer**: nuevos `tests/aislamiento/catalogo-global-{soporte.ts,tablas.spec.ts,plataforma.spec.ts,senales.spec.ts,confirmar.spec.ts}` y `senales.rendimiento.spec.ts` (200 estudios < 2 s): CRUD con 409 por versión e historial; RUC ≠ 20, razón/nota inválidas → 22023; estudio, roles de app y sesión `pendiente` → 42501; CA-5 completo; CA-6 (42501 al leer ambas tablas, `app.tenant_id` igual antes y después, también tras error; `pg_policies` sin políticas entre estudios); CA-7; `packages/db/src/catalogo/*.spec.ts`. **Requiere aprobación del usuario**: `escalada.adv.spec.ts` (FUNCIONES_033: `correccion_confirmar(uuid,text)` y `catalogo_senales(bytea)` → `contapp_backend`; 4 `auth.catalogo_*` en FUNCIONES_AUTH y su conteo) y `catalogo.spec.ts` (proveedor_global e historial como de plataforma; `correccion_confirmacion` con tenant).
- **Hecho cuando**: en rojo contra `contapp_033t3`; `catalogo.spec.ts` y `escalada` solo fallan por lo nuevo (CA-4..CA-7, CA-10).

## T4 · [x] Pruebas del worker (tester · sonnet · TDD · ∥ T5, T6 · dep T1)
- **Contexto**: `spec.md` (D-1, D-6, D-8, CA-3, CA-8, CA-10), `apps/worker/src/trabajos/persistidores/{compras,compras-evaluar}.ts`, `procesadores/{reevaluar-periodo,obtener-xml,generar-archivo}.ts`, `apps/worker/src/trabajos/procesadores/reevaluar-periodo.int.spec.ts` (modelo).
- **Hacer**: nuevos `persistidores/compras-catalogo-033.int.spec.ts` (marca ISC/ICBPER → hallazgo en descarga, reevaluar, XML y archivo; inactiva o RUC ajeno → nada; `proveedor_global` sin tenant leído en `withTenant`), `compras-catalogo.rendimiento.int.spec.ts` (5 000 compras, 10 000 entradas ≤ 1,2×) y canarios de RUC, razón social y montos en logs y `resultado`.
- **Hecho cuando**: en rojo por ausencia; suite del worker verde salvo lo nuevo (CA-3, CA-8, CA-10).

## T5 · [x] Pruebas HTTP (tester · sonnet · TDD · ∥ T4, T6 · dep T1)
- **Contexto**: `spec.md` (D-3, D-6..D-8, CA-3, CA-4, CA-6..CA-8), `apps/backend/src/modules/gastos/plataforma.int.spec.ts` (modelo), `apps/backend/src/modules/plataforma/plataforma.int.spec.ts`, `apps/backend/src/modules/compras/{acciones,masivas}.service.ts` (rutas), `apps/backend/test/soporte-compras.ts`.
- **Hacer**: nuevos `modules/plataforma/catalogo.int.spec.ts` (CRUD, 409, historial, señales; sesión de estudio o Dueño → 403) y `modules/compras/catalogo-033.int.spec.ts` (CA-3 San Juan en aceptar y previo; CA-7 individual, deshacer/re-aceptar, RUC 10, aporte apagado, masiva; logs limpios). **Requiere aprobación del usuario**: `modules/reglas/reglas-motor.int.spec.ts:78` (`7` → `8`).
- **Hecho cuando**: en rojo por ausencia de rutas; suites de `compras`, `plataforma` y `reglas` verdes salvo lo nuevo.

## T6 · [x] Pruebas de componentes (tester · sonnet · TDD · ∥ T4, T5 · dep T1)
- **Contexto**: `spec.md` (Alcance: pantallas; CA-9), `plan.md#contratos` (API, Shared), `apps/frontend/app/(plataforma)/admin/diccionario/page.{tsx,spec.tsx}` (modelo), `apps/frontend/components/reglas/reglas-motor.tsx`, `apps/frontend/pruebas/reglas.ts`.
- **Hacer**: nuevos `app/(plataforma)/admin/catalogo/page.spec.tsx` (buscar, crear, editar con 409, desactivar, historial, «Señales» con «Marcar» que prellena; `<script>` como texto; 403 sin acciones) y `components/reglas/reglas-motor-033.spec.tsx` (chip R-ICB, «Marcas del catálogo de ContApp», texto del aporte). **Requiere aprobación del usuario**: `components/reglas/reglas-motor-025.spec.tsx:17` (sumar `"R-ICB"`) y `components/reglas/reglas-motor.spec.tsx:69` (`8` → `9`).
- **Hecho cuando**: en rojo por ausencia; pruebas de `reglas/` y `(plataforma)` existentes verdes salvo las aprobadas.

## T7 · [x] Contratos (backend · sonnet · TDD · ∥ T8, T9 · dep T1)
- **Contexto**: pruebas de T1, `plan.md#contratos` (Shared), `packages/shared/src/reglas/esquemas.ts`, `packages/shared/src/index.ts`.
- **Hacer**: `R-ICB` en las listas; `packages/shared/src/plataforma/catalogo.ts` y export; sin acciones de auditoría nuevas.
- **Hecho cuando**: T1 verde; suite de `shared`, typecheck y lint OK (CA-4).

## T8 · [x] Dominio (backend · sonnet · TDD · ∥ T7, T9 · dep T2)
- **Contexto**: pruebas de T2, `plan.md#contratos` (Dominio), `packages/domain/src/reglas/{r-isc,tipos,entrada,motor,catalogo,explicaciones}.ts`, `packages/domain/src/compras/{evaluar,aceptar}.ts`.
- **Hacer**: `reglas/r-icb.ts` puro; `ORDEN_REGLAS` y catálogo con R-ICB; `proveedoresIcbper` opcional validado en `entrada.ts`; opciones de marcas en `crearEvaluarCompras` y `aceptar` (sin marca = `[]`). Nada exportado sin anotarlo.
- **Hecho cuando**: T2 verde; suite de `domain` (incluidas `*.adv.spec.ts` de 011/021) y lint sin `number` OK (CA-1..CA-3).

## T9 · [x] Migración 0090 (backend · opus · TDD · ∥ T7, T8 · dep T3)
- **Contexto**: `plan.md#contratos` (BD 0090), pruebas de T3, `packages/db/migrations/{0047_regla_aprendida,0049_regla_confirmacion,0069_gnd_tablas,0089_venta_cruce}.sql`, `meta/_journal.json`, `packages/db/src/schema/{reglas,index}.ts`.
- **Hacer**: confirmar 0090 libre; `0090_catalogo_global.sql` repetible (tablas, RLS, grants por columna, CHECK de R-ICB, `correccion_confirmar`), diario y snapshot; `schema/catalogo.ts`; `CODIGOS_REGLA_MOTOR_BD`.
- **Hecho cuando**: pruebas de tablas y confirmación de T3 verdes en `contapp_033t9`; `db:migrate` ×2 sin cambios (CA-6, CA-7).

## T10 · [x] Migración 0091 y repositorios (backend · opus · TDD · dep T9)
- **Contexto**: `plan.md#contratos` (BD 0091), pruebas de T3, `packages/db/migrations/{0049_regla_confirmacion,0070_gnd_funciones,0080_cuenta_segura_r1}.sql`, `packages/db/src/auth/repositorio.ts` (llamadas `gnd_global_*`), `packages/db/src/reglas/motor.ts`, `packages/db/src/index.ts`.
- **Hacer**: `0091_catalogo_funciones.sql` (4 `auth.catalogo_*`, `catalogo_senales` con N = 3 y restauración de `app.tenant_id`); `packages/db/src/catalogo/{marcas,plataforma,confirmar}.ts` y export. Medir señales con 200 estudios.
- **Hecho cuando**: todas las de T3 verdes en `contapp_033t10` (incluido rendimiento < 2 s); suites de `db` y aislamiento verdes salvo ajenas aprobadas (CA-4..CA-6, CA-10).

## T11 · [x] Worker (backend · sonnet · TDD · ∥ T12, T13 · dep T4, T8, T10)
- **Contexto**: pruebas de T4, archivos del Contexto de T4, `packages/db/src/catalogo/marcas.ts`.
- **Hacer**: `leerMarcasProveedores` en la misma tx que `leerReglasMotor` y pasar las marcas a `crearEvaluarCompras`/prevalidación en los 5 archivos; si falta un grant al worker → reabrir T10.
- **Hecho cuando**: T4 verde en `contapp_033t11`; suite del worker, typecheck y lint OK (CA-3, CA-8, CA-10).
- **Nota**: 027 `obtener-xml-ramas.spec.ts` (8 tests) queda en rojo a la espera de aprobación del usuario: su mock de `@contapp/db` necesita `leerMarcasProveedores: vi.fn(async () => ({ proveedoresIsc: [], proveedoresIcbper: [] }))`.

## T12 · [x] Backend (backend · sonnet · TDD · ∥ T11, T13 · dep T5, T7, T8, T10)
- **Contexto**: pruebas de T5, `apps/backend/src/modules/gastos/{plataforma.controller,plataforma.service}.ts` (modelo), `modules/plataforma/{plataforma.controller,plataforma.module}.ts`, `modules/compras/{escritura,acciones.service,masivas.service,transformar}.ts`, `modules/archivos/previo.ts`, `packages/db/src/catalogo/*.ts`.
- **Hacer**: `catalogo.controller.ts`/`catalogo.service.ts` (5 rutas, errores del plan); marcas en el entorno de aceptar y en el previo; `confirmarCorreccion` al aceptar un `mover` de R-ISC/R-ICB (individual y masiva) en la misma tx. Si falta una función o grant al backend → reabrir T10.
- **Hecho cuando**: T5 verde en `contapp_033t12`; suites tocadas verdes salvo «toda ruta tiene caso» (T14); typecheck y lint OK (CA-3, CA-4, CA-6..CA-8).
- **Nota**: queda a la espera de la aprobación del usuario el cambio `reglas-motor.int.spec.ts:120` (`toHaveLength(6)` → 7 con R-ICB; 8 pruebas).

## T13 · [x] Frontend (frontend · sonnet · TDD · ∥ T11, T12 · dep T6, T7)
- **Contexto**: pruebas de T6, `apps/frontend/app/(plataforma)/admin/{page,diccionario/page}.tsx`, `apps/frontend/lib/plataforma.ts`, `apps/frontend/components/reglas/reglas-motor.tsx`, `packages/shared/src/plataforma/catalogo.ts`.
- **Hacer**: `admin/catalogo/page.tsx`, `components/plataforma/catalogo-*.tsx`, `lib/catalogo.ts`, enlace en `admin/page.tsx`; chip R-ICB y textos en `reglas-motor.tsx`.
- **Hecho cuando**: T6 verde; `diseno.estatico` y pruebas existentes verdes salvo las aprobadas; typecheck y lint OK (CA-9).

## T14 · [x] Casos HU-40 (tester · sonnet · ∥ T13, T15 · dep T12) — requiere aprobación del usuario
- **Contexto**: `apps/backend/src/aislamiento/hu40-api.int.spec.ts` (casos `/plataforma/diccionario*` ~1941 y «toda ruta tiene caso»), `modules/plataforma/catalogo.controller.ts`.
- **Hacer**: con la aprobación registrada, 5 casos (`GET`, `POST`, `PUT :ruc`, `GET :ruc/historial`, `GET senales`): 403 a usuarios de estudio; tablas intactas.
- **Hecho cuando**: `hu40-api.int.spec.ts` verde en `contapp_033t14`; commit `test(033): … (aprobado por el usuario)` (CA-6).

## T15 · [x] E2E (tester · sonnet · dep T11, T12, T13)
- **Contexto**: `spec.md` (CA-9), `tests/e2e/flujos/{soporte,cruce-sol}.e2e.ts` (modelo), página de T13.
- **Hacer**: nuevo `tests/e2e/flujos/catalogo.e2e.ts`: super-admin marca un RUC 20 como emisor de ISC → el estudio descarga → hallazgo R-ISC visible.
- **Hecho cuando**: verde local o, sin navegadores, typecheck y lint OK y lo corre el CI del PR (CA-9).

## T16 · [x] Ronda adversarial 1 (adversario · opus · ADV · ∥ T14, T15 · dep T11, T12, T13)
- **Contexto**: `spec.md` (Puntos para el adversario), `plan.md#contratos`; caja blanca después: `0090`, `0091`, `packages/domain/src/reglas/r-icb.ts`, `modules/plataforma/catalogo.service.ts`.
- **Hacer**: ~15 pruebas en `tests/aislamiento/catalogo-r1.adv.spec.ts`, `packages/domain/src/reglas/r-icb-r1.adv.spec.ts` y `modules/plataforma/catalogo-r1.adv.int.spec.ts` sobre los puntos críticos de arriba; severidad por hallazgo.
- **Hecho cuando**: pruebas comprometidas; lista de hallazgos (id, severidad, `archivo:línea`) al orquestador.

## T17 · [x] Corregir ronda 1 (backend/frontend · opus en SQL 0092+ y k-anonimidad, sonnet el resto · dep T16)
- **Contexto**: hallazgos de T16, sus `*.adv.spec.ts`, solo los archivos señalados.
- **Hacer**: corregir sin tocar las `*.adv.spec.ts`; SQL en `0092_catalogo_r1.sql` (repetible); si un hallazgo exige cambiar la spec, parar y pedir al usuario.
- **Hecho cuando**: `*.adv.spec.ts` de T16 verdes; suites tocadas verdes.

## T18 · [x] Ronda adversarial 2 (adversario · opus · ADV · dep T17) — solo si T16 dejó hallazgos media/alta
- **Contexto**: hallazgos y correcciones de T16–T17, mismos archivos de T16.
- **Hacer**: ≤ 10 pruebas en `*-r2.adv.spec.ts` sobre lo corregido y vecindad.
- **Hecho cuando**: hallazgos listados; si no hay media/alta, no hay T19.

## T19 · [x] Corregir ronda 2 (como T17 · dep T18)
- **Contexto**: hallazgos de T18 y sus pruebas.
- **Hacer**: corregir; SQL en `0093_catalogo_r2.sql`.
- **Hecho cuando**: pruebas de T18 verdes; suites tocadas verdes.
- **Nota**: T19 (0093: auditoría de plan/suscripción, solo inserción de confirmaciones, razón social visible; commits 2d4fe0f, 1ac0a5f, 17baa32, e3eddc8, 00349c8, 3840870).

## T20 · [x] Verificar (tester · sonnet · dep T14, T15, T17, T19 si hubo)
- **Contexto**: `spec.md` (criterios y casos reales), `tasks.md`, pruebas nuevas de T1–T19, `.github/workflows/ci.yml` (pasos `cobertura-*`), `docs/specs/035-cruce-emitidos-sol/resultados.md` (forma).
- **Hacer**: `resultados.md` CA-1..CA-10 → prueba → resultado y casos reales; `pnpm typecheck`, `pnpm lint`, suites tocadas, `test:aislamiento`, `db:migrate` ×2 en `contapp_033t20`; **coberturas de CI** `pnpm cobertura:{dominio,reglas,db,backend,worker}` (90 % por archivo) listando todo archivo nuevo < 90 % o fuera del `include` (agregarlo a su config y anotarlo); canarios en logs (CA-8). Función o grant faltante para un rol → reabrir T10.
- **Hecho cuando**: todo verde y tabla al orquestador; CA y archivos < 90 % listados.
- **Nota**: CA-1..CA-11 cumplidos (`resultados.md`, sección T20); `errores-catalogo.ts` rompía `cobertura:backend` y se cubrió con pruebas nuevas; queda pendiente del usuario `apps/backend/src/modules/archivos/previo-gastos.spec.ts` (027; mock de `leerMarcasProveedores`) además de las rojas de frontend ya conocidas; E2E lo corre el CI del PR.

## T21 · [x] Revisión final (arquitecto · opus · dep T20)
- **Contexto**: `spec.md`, `plan.md`, `resultados.md`, diff de 033 (`git diff main...HEAD -- <rutas de 033>`).
- **Hacer**: cada D y CA contra evidencia; desvíos del plan; pruebas ajenas cambiadas = solo las aprobadas.
- **Hecho cuando**: veredicto y faltantes al orquestador (≤ 10 líneas).

## T22 · [x] Cierre (devops · haiku · dep T21)
- **Contexto**: `docs/specs/_plantilla/cierre.md`, `docs/specs/ESTADO.md` (fila 033, notas [033], [R2] y [siguientes]), `tasks.md`, `resultados.md`.
- **Hacer**: correr de nuevo `pnpm cobertura:{dominio,reglas,db,backend,worker}` y listar archivos < 90 %; `cierre.md` (P-1..P-5, CA, rondas ADV, aprobaciones de ajenas); ESTADO: 033 «verificada», siguiente migración libre; tareas `[x]`.
- **Hecho cuando**: coberturas ≥ 90 % por archivo; commit `chore(033): cierre` y push a `claude/keen-hawking-90vup4`; `git status` limpio en rutas de 033.
