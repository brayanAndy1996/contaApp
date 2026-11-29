# 033 · Resultados de verificación

## T17 · Verificación de la corrección de la ronda adversarial 1 (2026-11-29)

BD `contapp_033t19`, migraciones 0090–0092 aplicadas (93 registradas; `db:migrate` ×2 sin cambios; `drizzle-kit generate` sin cambios). Correcciones: H-2 `b56dc42`, H-3/H-4/H-5 `e55a794`; H-1 aceptado sin código (spec.md, "Límites aceptados").

| Hallazgo | Prueba | Resultado |
|---|---|---|
| H-1 diferenciación por `auth.suscripcion_asignar` | `tests/aislamiento/catalogo-033-r1.adv.spec.ts:40` | ROJO CONOCIDO: exigiría cambiar la spec (límite aceptado); no se edita |
| H-1 Sybil sin pago (2 estudios con plan con precio) | `tests/aislamiento/catalogo-033-r1.adv.spec.ts:63` | ROJO CONOCIDO: mismo límite aceptado |
| H-2 R-ICB y ISC sobre la misma BI (IGV 0 y 18 %), NC, USD, borde NUMERIC | `packages/domain/src/reglas/catalogo-033-r1.adv.spec.ts` | 5/5 verdes |
| H-3 separadores/bidi en razón social y nota (BD) | `tests/aislamiento/catalogo-033-r1.adv.spec.ts:181` | verde |
| H-3 idem por HTTP (400) | `apps/backend/src/modules/plataforma/catalogo-033-r1.adv.int.spec.ts:61` | verde |
| H-4/H-5 TRUNCATE del historial rechazado (42501) | `tests/aislamiento/catalogo-033-r1.adv.spec.ts:199` | verde |
| Sin hallazgo: escalada de roles, `catalogo_senales`, `plataforma_vigente`, RLS forzada, sesión `pendiente` | resto de las 3 `*-033-r1.adv.spec.ts` | verdes (6/8 en BD, 2/2 backend) |

Suites (sin contar las pruebas ajenas en rojo conocido):

| Suite | Resultado |
|---|---|
| `tests/aislamiento` `catalogo-global-*` | 5 archivos, 77/77 |
| `tests/aislamiento` `catalogo.spec.ts` | 40/40 |
| `packages/db` | 2587/2587 |
| `packages/shared` | 4643/4643 |
| `packages/domain` | 4083 verdes; 1 rojo ajeno (`reglas/catalogo.spec.ts:25`) |
| `packages/domain` `test:rendimiento` | 2/2 |
| `apps/backend` `modules/plataforma` | 130/130 |
| typecheck `shared`, `domain`, `db`, `backend` | sin errores |
| eslint `shared/src/plataforma/catalogo.ts`, `domain/src/reglas/r-icb.ts` | sin avisos |

Siguiente migración libre: 0093.

## T20 · Verificación de CA-1..CA-11 y coberturas de CI (2026-11-29)

Entorno: BD `contapp_033t20` con 94 migraciones (0001–0093), PostgreSQL 16 local (el CI usa 17), Node 24, sin Playwright. Pruebas nuevas propias de T20 (no `*.adv.spec.ts`): ver «Pruebas nuevas». Los `dist` de shared, db, storage, correo, crypto, domain, sunat y queue se recompilaron antes de correr.

### Criterios de aceptación contra la spec

| CA | Prueba (archivo:línea) | Resultado |
|---|---|---|
| CA-1 (D-2, F001-3064) | `packages/domain/src/reglas/r-icb.spec.ts:34-165` (1.50 en otros, no gravado y BI DG 101.50; origen = la primera que cabe; `dif` exacto; NC negativa; `dif` que no cabe → sin sugerencia; original, XML simulado y moneda mezclada → nada); `packages/domain/tests/casos-reales/icbper.spec.ts:42` (`it.each` de variantes; descarga → aceptar individual y masiva); `catalogo-033-r1.adv.spec.ts` (domain, R-ICB y R-ISC sobre la misma BI, NC, USD, borde NUMERIC). Sin `number`: `pnpm lint` (domain) sin avisos | CUMPLIDO · domain 183/183 archivos, 4087 pruebas verdes |
| CA-2 | `r-icb.spec.ts:166-340` (marca ICBPER sin XML → aviso; apagada no evalúa y no apaga R-ISC; aceptada no reaparece; R-ISC y R-ICB nunca mueven dos veces la misma BI; R-RED); `compras/evaluar-marcas-033.spec.ts:126-160`; HTTP `apps/backend/src/modules/compras/catalogo-033.int.spec.ts:223-267` | CUMPLIDO |
| CA-3 (D-6, San Juan ISC) | `compras/evaluar-marcas-033.spec.ts:47-125` (con marca: mismo hallazgo en descarga, aceptar individual/masivo y previo; sin marca no lo da y lo guardado es «revisar de nuevo»); HTTP `catalogo-033.int.spec.ts:150-221` (aceptar y previo); worker `compras-catalogo-033.int.spec.ts:201-398` (descarga, `compras.reevaluar`, `xml.obtener` y `archivo.generar`) | CUMPLIDO |
| CA-4 (D-3) | BD `tests/aislamiento/catalogo-global-plataforma.spec.ts:83-380` (crear, editar, desactivar, 409 `CA409` por versión, historial, RUC ≠ 20 y razón social inválida → 22023, estudio y Dueño → 42501, sesión `pendiente` → 42501, roles de app → 42501); HTTP `modules/plataforma/catalogo.int.spec.ts:81-397`; `packages/shared/src/plataforma/catalogo.spec.ts` | CUMPLIDO |
| CA-5 (D-4) | `tests/aislamiento/catalogo-global-senales.spec.ts:129-262` (2 → oculta; 3 → n = 3; 10 clientes cuentan 1; celdas por destino suprimidas aparte; reglas eliminadas, aporte apagado incluido lo previo y sin plan pagado vigente no cuentan; solo `ruc`, `senal`, `n`); HTTP de punta a punta `catalogo-033.int.spec.ts:354-386` | CUMPLIDO |
| CA-6 | tablas: `catalogo-global-tablas.spec.ts:171-211` (RLS FORCE, `pg_policies` sin políticas entre estudios) y `:263-318` (backend y worker → 42501 al leer `regla_confirmacion` y `correccion_confirmacion`; solo columnas con grant del catálogo); `app.tenant_id` igual antes y después, también tras error: `catalogo-global-senales.spec.ts:264-370`, `catalogo-global-confirmar.spec.ts:170`, `catalogo-033-r2.adv.spec.ts:209`; funciones en `escalada.adv.spec.ts:675-720`; tablas en `tests/aislamiento/catalogo.spec.ts`; `/plataforma/catalogo*` con sesión de estudio → 403: `catalogo.int.spec.ts:81-111`, `hu40-api.int.spec.ts` (5 casos); **nueva** `modules/compras/catalogo-033-ca6.int.spec.ts:1` (con una celda n = 3 vigente, ninguna respuesta de estudio —listado, resumen, compra, detalle, previo, reglas del motor, aporte, reglas del cliente— trae razón social, nota, marcas, `senal` ni conteo; las 5 rutas del catálogo dan 403 sin RUC, canarios ni `"n":3`) | CUMPLIDO |
| CA-7 (D-7) | `catalogo-global-confirmar.spec.ts:108-180` (1 fila; deshacer y re-aceptar: 1; RUC 10 y aporte apagado: 0; masiva: 1 por compra); HTTP `catalogo-033.int.spec.ts:269-352`; solo inserción: `catalogo-033-r2.adv.spec.ts:144` | CUMPLIDO |
| CA-8 (D-8) | HTTP `catalogo-033.int.spec.ts:389` (logs de crear marca, descargar XML, aceptar, previo, señales, historial y editar sin RUC, razón social, nota ni montos; respuestas de estudio sin razón social ni nota); worker `compras-catalogo-033.int.spec.ts:452` (logs, `jobs` y `resultado` de descarga, reevaluar y archivo); BD `catalogo-global-plataforma.spec.ts:368` (los rechazos no delatan datos). Búsqueda adicional: ninguno de los logs de esta verificación (backend, worker, aislamiento, cobertura) contiene los canarios `CANARIO-RAZON-033` ni `CANARIO-NOTA-033`; el único `client_secret` visible es un nombre de prueba de 027 | CUMPLIDO |
| CA-9 | frontend `app/(plataforma)/admin/catalogo/page.spec.tsx` (buscar, crear, editar con 409, desactivar, historial, «Señales» con «Marcar», `<script>` como texto, 403 sin acciones, 390 px) y `components/reglas/reglas-motor-033.spec.tsx` (chip R-ICB, «Marcas del catálogo de ContApp», aporte); E2E `tests/e2e/flujos/catalogo-icb.e2e.ts:101` | CUMPLIDO en pantallas · E2E NO CORRIDO (sin Playwright; lo corre el CI del PR; lint de `tests/e2e` sin avisos, su typecheck no corre aquí por falta de `node_modules`) |
| CA-10 | worker `compras-catalogo.rendimiento.int.spec.ts:75` (5.000 compras, 10.000 entradas ≤ 1,2×): verde 3/3 corriendo solo; una vez dentro de la suite completa del worker dio 1,22 (760 ms contra 624 ms) por carga: **frágil bajo carga**, en CI queda fuera de la medición (`CONTAPP_COBERTURA`) pero corre en `test:int`; señales con 200 estudios `catalogo-global-senales.rendimiento.spec.ts:128`: t(50) = 5,41 ms, t(200) = 21,42 ms (≪ 2 s), razón 3,96 ≤ 5,5 | CUMPLIDO (con la salvedad del 1,2×) |
| CA-11 (H-6) | `tests/aislamiento/catalogo-033-r2.adv.spec.ts:312` (`suscripcion_asignar` y `plan_editar` dejan fila con actor de la sesión, estudio y plan, sin secretos; sesión inválida o de estudio no audita) y `:71` | CUMPLIDO |
| Casos reales | San Juan ISC (CA-3: `evaluar-marcas-033.spec.ts`, `catalogo-033.int.spec.ts:150`, worker); F001-3064 ICBPER sintético (CA-1: `r-icb.spec.ts`, `icbper.spec.ts`) | CUMPLIDO |

Los dos límites aceptados de H-1 (`catalogo-033-r1.adv.spec.ts:72` y `:100`) ya no son rojos: T19 los fijó como caracterización del límite y corren verdes.

### Comandos y resultados

| Comando | Resultado |
|---|---|
| `db:migrate` ×2 en `contapp_033t20` | 94 migraciones; la 2.ª y la 3.ª no aplican nada («sin cambios») |
| `drizzle-kit generate` | «No schema changes, nothing to migrate»; `git status` limpio |
| `turbo run typecheck` | 19/19 (shared, domain, db, backend, worker, frontend, queue, sunat, storage, correo, crypto, tests-aislamiento, tests-limites); `tests/e2e` no corre aquí: falta `node_modules` (`TS2688` de `node`), lo cubre el CI |
| `pnpm lint` (turbo, 14 paquetes) | 0 avisos |
| unitarias: shared / domain / sunat / queue / worker / backend / frontend | 81 archivos 4643 · 183 archivos 4087 (+3 todo) · 52 archivos 1341 · 33 archivos 850 · 67 archivos 690 · backend 130 de 131 archivos, 1671 de 1677 (6 rojas ajenas, abajo) · frontend 198 de 199 archivos, 2010 de 2011 (1 roja ajena, abajo) |
| `pnpm --filter @contapp/domain test:rendimiento` | 2/2 |
| integración `packages/db` | 119 archivos, 2587/2587 |
| integración backend en 3 tramos | 47 archivos 2006/2006 · 90 archivos 1935 + 1 roja intermitente (`totp-r1a.adv.int.spec.ts:303`, 029, carrera; verde 3/3 aislada) · 58 archivos 1147/1147; la nueva `catalogo-033-ca6.int.spec.ts` 1/1 |
| integración worker | 76 archivos, 706/707 (la roja es `compras-catalogo.rendimiento`, 1,22 bajo carga; verde 3/3 aislada) |
| `test:aislamiento` | 161 archivos, 4535 verdes, 2 expected fail, 2 rojas locales de PostgreSQL 16 (`compras-xml-tablas.spec.ts:906` y `credencial-r1a.adv.spec.ts:150`: `MERGE … RETURNING` es de PG17) |

### Coberturas de CI (umbral de 90 % por archivo; configuración y umbrales intactos)

Corridas completas de cada job con la configuración de CI (`.github/workflows/ci.yml`), con `--coverage.reportOnFailure` y el informe fuera del repo:

| Job | Resultado |
|---|---|
| `cobertura:dominio` y `cobertura:reglas` (domain) | verdes (exit 0): `reglas/r-icb.ts` 96,61 % sentencias · 95,91 % ramas · 100 % funciones · 95,55 % líneas; `compras/{evaluar,aceptar}.ts`, `reglas/{motor,entrada}.ts` ≥ 94 % |
| `cobertura:reglas` (db) | verde: 24 archivos 536/536, 99,09 % |
| `cobertura:db` | 281 archivos; umbral global 90 % cumplido (94,96 / 94,09 / 91 / 96,42); salen rojas solo 2 de PG16 y `cli.int.spec.ts` (2; su URL de migraciones es por socket y `new URL` no la acepta aquí: del entorno, no de 033) |
| `cobertura:backend` | 451 archivos, 12 582 verdes; fallan las 6 de `previo-gastos.spec.ts` (ajena, abajo) y **un solo archivo bajo umbral: `modules/plataforma/errores-catalogo.ts` (75 % líneas, 76,92 % sentencias, 62,5 % ramas)** |
| `cobertura:worker` | 267 archivos, 4269 verdes y 1 roja intermitente (`programar-correo.int.spec.ts:340`, 028, tres instancias concurrentes; pasa en `test:int`); sin ningún archivo bajo umbral |

Archivos NUEVOS de 033, por archivo (sentencias · ramas · funciones · líneas):

| Archivo | Antes de T20 | Después de T20 |
|---|---|---|
| `apps/backend/.../plataforma/errores-catalogo.ts` | 76,92 · 62,5 · 100 · 75 (**rompía `cobertura:backend`**) | 100 · 100 · 100 · 100 |
| `apps/backend/.../plataforma/catalogo.controller.ts` / `catalogo.service.ts` | 100 · 100 · 100 · 100 / 98,5 · 92,68 · 100 · 100 | sin cambio |
| `apps/worker/src/trabajos/persistidores/marcas-catalogo.ts` | 100 en todo | sin cambio |
| `packages/db/src/catalogo/confirmar.ts` | 100 en todo | sin cambio |
| `packages/db/src/catalogo/errores.ts` y `marcas.ts` | 100 · 87,5 · 100 · 100 | 100 en todo |
| `packages/db/src/catalogo/plataforma.ts` | 93,75 · 57,14 · 100 · 100 | 100 en todo |
| `packages/db/src/schema/catalogo.ts` | 56,25 · 100 · 0 · 64,28 | 100 en todo |
| `packages/domain/src/reglas/r-icb.ts` | 96,61 · 95,91 · 100 · 95,55 | sin cambio |
| `packages/shared/src/plataforma/catalogo.ts` | fuera del `include` de CI (shared solo se mide en `cobertura:correo`): 100 en todo | sin cambio |
| `apps/frontend/lib/catalogo.ts` | fuera de CI (el frontend no tiene job de cobertura): 86,36 · 71,01 · 100 · 92,53 | 97,72 · 94,2 · 100 · 100 |
| `apps/frontend/components/plataforma/catalogo-pantalla.tsx` | 84,46 · 63,63 · 95,45 · 88,63 | 96,11 · 93,18 · 100 · 96,59 |
| `catalogo-tabla.tsx` · `catalogo-formulario.tsx` · `catalogo-historial.tsx` · `catalogo-senales.tsx` · `admin/catalogo/page.tsx` | tabla 90,47 de ramas; page 83,33 de ramas | todos ≥ 90 (page y 3 componentes en 100) |

Observaciones de configuración (no se editaron: solo se anotan):
- `packages/db/vitest.cobertura.config.mts` solo exige 90 % **por archivo** en sus globs listados; `src/catalogo/**` y `src/schema/catalogo.ts` no están en ellos (solo cuenta el umbral global). Sugerencia para T22: agregar `"src/catalogo/**/*.ts": porArchivo` y `"src/schema/catalogo.ts": porArchivo`; hoy cumplen (100 %).
- `packages/shared/src/plataforma/*` y el frontend no pertenecen a ningún `include` de cobertura de CI.
- `apps/frontend/components/reglas/reglas-motor.tsx` (existente, modificado por 033) mide 84,21 % de sentencias con las suites de `reglas/` mientras las pruebas rojas del usuario no estén aplicadas; no es archivo nuevo.

### Pruebas nuevas de T20 (propias de 033, no `*.adv.spec.ts`)

- `apps/backend/src/modules/plataforma/errores-catalogo-033.spec.ts` (17): SQLSTATE → HTTP de `aErrorCatalogo` y cuerpo `{ codigo }`.
- `apps/backend/src/modules/compras/catalogo-033-ca6.int.spec.ts` (1): CA-6, el estudio no ve catálogo ni conteos.
- `packages/db/src/catalogo/catalogo-ramas-033.spec.ts` (22) y `packages/db/src/schema/catalogo.spec.ts` (7): ramas de los repositorios y declaración Drizzle del catálogo.
- `apps/frontend/lib/catalogo-ramas-033.spec.ts`, `components/plataforma/catalogo-pantalla.ramas-033.spec.tsx` y `app/(plataforma)/admin/catalogo/page.ramas-033.spec.tsx`: ramas de lib y pantalla (errores 400/401/500, red caída, conflicto de versión, estados de acceso).

### Fallos (ninguno es defecto de los CA)

Rojo conocido pendiente del usuario (no tocado): `apps/frontend/components/reglas/reglas-motor.spec.tsx` (la prueba «feliz: los siete códigos…», falla en el interruptor R-ICB; en esta corrida solo cae esa prueba) y, por el mismo motivo, el soporte `apps/frontend/pruebas/reglas.ts`; `reglas-motor-025.spec.tsx` pasa hoy sin cambios.

**Rojo ajeno NUEVO que requiere aprobación del usuario** (causado por 033, no estaba en la lista):
- `apps/backend/src/modules/archivos/previo-gastos.spec.ts` (027), 6 pruebas rojas (`:148` «query toHaveBeenCalledTimes(1) pero 2», `:167` y las demás del `describe` de R-GP encendida/apagada). Causa: `previo.ts:210` llama ahora a `leerMarcasProveedores(tx, …)` con la `tx` falsa de la prueba, que cuenta una consulta más. Arreglo mínimo: sumar `leerMarcasProveedores: vi.fn(async () => ({ proveedoresIsc: [], proveedoresIcbper: [] }))` al `vi.mock("@contapp/db", …)` de las líneas 8-16 (nada más). Rompe `pnpm test` del job `ci` y `cobertura:backend` mientras no se aplique. **Aplicado con aprobación del usuario en `50adc17`** (T21).

Intermitentes ajenas (pasan aisladas; no son de 033): `auth/totp-r1a.adv.int.spec.ts:303` (029), `programar-correo.int.spec.ts:340` (028) y la razón 1,22 de `compras-catalogo.rendimiento.int.spec.ts:111` (033, CA-10) bajo carga de suite completa.

PostgreSQL 16 local (conocidas): `tests/aislamiento/compras-xml-tablas.spec.ts:906` y `credencial-r1a.adv.spec.ts:150`.

E2E: no viable aquí (sin Playwright; no se instaló). `tests/e2e/flujos/catalogo-icb.e2e.ts` queda para el CI del PR.

Siguiente migración libre: 0094.
