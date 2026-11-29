# Resultados 036 · Verificación (T6)

Veredicto: **CA-1 a CA-8 cumplidos.** Cada CA se verificó contra `spec.md` (no contra el código). No se tocó producción ni pruebas ajenas. Se agregaron 3 pruebas nuevas propias de 036 (ver «Pruebas nuevas de T6»). E2E: **no viable aquí** (sin Playwright ni navegadores; no se corre `playwright install`); 036 no agrega flujo E2E (nivel C).

## CA → prueba → resultado

| CA | Prueba que lo cubre | Resultado |
| -- | ------------------- | --------- |
| CA-1 | BD `tests/aislamiento/plataforma-estudios.spec.ts` «CA-1: 3 clientes activos + 1 archivado, 2 miembros activos + 1 desactivado + 1 invitación => 3 y 2; el otro estudio, sus propios conteos» y «los conteos son los de las tablas…». Ruta `estudios-036.int.spec.ts` «CA-1, CA-2, CA-6» (`rucs.usados = 3`, `usuarios.activos = 2` con invitación pendiente y miembro desactivado). Repo `repositorio-estudios.spec.ts` (mapeo) | verde |
| CA-2 | `estudios-036.service.spec.ts` «límite = maxRucs + min(contratados, tope extra)» (plan 10 + extra 2, contratados 5 → `limite 12`, no 15). Ruta `estudios-036.int.spec.ts` «CA-1, CA-2, CA-6» (`limite: 12` con contratados 5 sobre el tope 2) | verde |
| CA-3 | BD «CA-3: un estudio sin suscripción sale con plan, estado, límites y extra contratados nulos y los conteos reales» y «sin plan, sin clientes y sin miembros: conteos 0 y el resto nulo». Servicio «un estudio sin suscripción deja límites y extra en null». Ruta `estudios-036.int.spec.ts` «CA-3». Reforzado en T6: `estudios-036.cierre.int.spec.ts` «restituye registro-t13:218» (`toEqual` completo). UI `page.estudios-036.spec.tsx` («Sin plan», «4 / —», «—», «Nunca», `0` en RUCs adicionales) y `page.spec.tsx` «D14 · un estudio con plan nulo…» | verde |
| CA-4 | BD `ultimo_uso (CA-4, P-1)`: «sin actividad es null», sesión sola, auditoría sola, la más reciente de las dos en ambos sentidos, sesión de otro estudio/sin `tenant_activo`/del super-admin no cuenta, «una fila `plataforma.*` NO mueve el último uso», «un trabajo del sistema (actor `trabajo`, `usuario_id` nulo) NO cuenta; una fila `sistema` tampoco», «un trabajo lanzado por una persona SÍ cuenta». Función de la Decisión T2 `public.estudio_uso_plataforma` (2 columnas, sin mezcla entre estudios). Ruta «CA-4: el último uso ignora las filas de plataforma.* y toma la última actividad». UI «Nunca» (`page.estudios-036.spec.tsx`, `plataforma.estudios-036.spec.ts`) | verde |
| CA-5 | BD `acceso (CA-5, D-3)`: token desconocido, Dueño sin alta en `admin_plataforma`, alta retirada/sesión revocada/inactiva > 2 h, **sesión `pendiente` → 42501**, `sin_factor` y `verificado` sí listan; otros roles 42501; ACL (dueño `contapp_auth`, `SECURITY DEFINER`, `EXECUTE` solo `contapp_backend`). Ruta «CA-5: quien no es admin de plataforma recibe 403 y sin cuerpo de estudios». `sin_factor` → 403 por el guard: `auth/totp.exigencia.int.spec.ts` «CA-4 · plataforma» (incluye `GET /plataforma/estudios`, 30/30) | verde |
| CA-6 | Servicio: claves exactas del DTO. Ruta `estudios-036.int.spec.ts`: claves exactas por elemento y la respuesta no contiene `precio|email|correo|razon|token`. BD: «D-6: cada fila tiene exactamente las 13 claves». **T6 (nueva)** `estudios-036.cierre.int.spec.ts` «CA-6»: rutas de claves anidadas exactas (`plan.codigo`, `plan.nombre`, `rucs.{usados,limite,extraContratados}`, `usuarios.{activos,maximo}`), ninguna clave `precio|correo|email|razon|ruc|documento|usuario`, ningún valor con RUC de 11 dígitos, «Cliente 000», ni el correo del titular, del otro miembro o del super-admin. Revisión (b): el DTO (`EstudioPlataformaDto`, `shared/src/planes/esquemas.ts`) y `listarEstudios` no exponen precios, nombres de usuario, RUC ni razón social; la migración 0094 solo menciona esos términos en comentarios | verde |
| CA-7 | `page.estudios-036.spec.tsx`: columnas «RUCs» (`7 / 12`), «Usuarios» (`3 / 5`, `2 / sin tope`), «Último uso» (`20/11/26, 10:30 a. m.`, «Nunca»), «Vence la prueba» con **`1/10/2026 (vencida)`** (vencimiento pasado) y `15/1/2099` sin marca (futuro), vacío fuera de `prueba`; RUCs adicionales precargado (`2` en Estudio Uno, `0` si es nulo). **T6 (nuevas)** `plataforma.estudios-036.spec.ts`: la marca «vencida» solo si `ahora > pruebaVenceEn` (en el instante exacto no; +1 ms sí); `page.estudios-036.recarga.spec.tsx`: tras `PUT …/suscripcion` recarga (2 GET) y la fila nueva muestra plan, estado `activa`, `4 / 12`, `2 / 5` y RUCs adicionales `8` (precarga de lo vigente). Existente: `page.spec.tsx` «asignar… 200 → guardada y recarga» | verde |
| CA-8 | Función: `plataforma-estudios.spec.ts` (32 pruebas: feliz con dos estudios + 42501). Ruta: `estudios-036.int.spec.ts` (feliz + 403) y `plataforma.int.spec.ts`. Página: `page.estudios-036.spec.tsx` (render + «si falla la carga de estudios muestra un aviso con `role=alert`, sin eco del servidor»). Más repo y servicio unitarios | verde |
| Casos reales | Ninguno aplica (spec) | n/a |

## Revisiones pedidas

- **(a) `registro-t13.int.spec.ts:218` de `toEqual` a `toMatchObject`**: sí debilitaba. El `toEqual` original fijaba la fila completa (`id`, `nombre`, `plan: null`, `estado: null`); el `toMatchObject` conserva `plan`, `estado`, `limite`, `extraContratados`, `maximo`, `pruebaVenceEn` y la lista exacta de claves de primer nivel (`:220`), pero ya no fija `rucs.usados`, `usuarios.activos` ni `ultimoUso`, ni las claves anidadas. Se restituye en un archivo nuevo, sin tocar el ajeno: `apps/backend/src/modules/plataforma/estudios-036.cierre.int.spec.ts` «restituye registro-t13:218» (`toEqual` del estudio sin plan con `rucs: {usados: 0, limite: null, extraContratados: null}`, `usuarios: {activos: 1, maximo: null}`, `pruebaVenceEn: null`, `ultimoUso` = ISO UTC acotado a `[inicio − 60 s, ahora + 5 s]`).
- **(b) CA-6**: el DTO de la ruta no expone precios, nombres de usuario, RUC ni razón social (ver CA-6).
- **(c) DTO frontend y backend coinciden**: ambos usan `EstudioPlataformaDto` de `@contapp/shared` (`lib/plataforma.ts`: `EstudioPlataforma = EstudioPlataformaDto`; servicio y controlador tipados con él; typecheck de los dos paquetes OK). Además `plataforma.estudios-036.spec.ts` «el DTO del frontend coincide…» compara las rutas de claves de cada estudio de prueba con las que la ruta devuelve (mismo conjunto que fija `estudios-036.cierre.int.spec.ts`).

## Comandos y salidas (BD `contapp_036t6`, PostgreSQL 16 local)

| Comando | Resultado |
| ------- | --------- |
| `pnpm --filter @contapp/{shared,storage,correo,db,crypto,domain,sunat,queue} build` (dist al día) | 8/8 salida 0 |
| `pnpm --filter @contapp/{shared,db,backend,frontend} typecheck` | 4/4 salida 0 (re-corrido backend y frontend con las pruebas nuevas) |
| `pnpm --filter @contapp/{shared,db,backend,frontend} lint` (`--max-warnings=0`) | 4/4 salida 0 (ídem) |
| `vitest run` shared | 81/81 archivos, 4643/4643 pruebas |
| `vitest run` db (BD `contapp_036t6`) | 122/122 archivos, 2618/2618 |
| `vitest run` backend (unitarias) | 132/132 archivos, 1679/1679 |
| `vitest run` frontend (con las 2 pruebas nuevas) | 201/202 archivos, 2018/2019: el único rojo es el conocido de 033 (ver «Rojos conocidos») |
| `vitest run --mode int` backend `plataforma` | 5/5 archivos, 136/136 (incluye `estudios-036.int`, `estudios-036.cierre.int`) |
| ídem `registro` | 4/4 archivos, 100/100 |
| ídem `src/aislamiento/hu40-api.int.spec.ts` (sin casos HU-40 nuevos) | 1/1 archivo, 737/737 |
| ídem `auth/totp.exigencia.int.spec.ts` (`sin_factor` → 403) | 1/1, 30/30 |
| `test:aislamiento` (`tests/aislamiento`, PostgreSQL 16) | 160/162 archivos, 4567 verdes + 2 `expected fail`; 2 fallos ajenos conocidos (ver «Rojos conocidos»). Incluye `plataforma-estudios.spec.ts` (32), `escalada.adv.spec.ts` (13), `planes-funciones.spec.ts` (98), `planes-ronda1.spec.ts` (37), `auth.spec.ts` (156), `registro-t12b.adv.int.spec.ts` |
| `db:migrate` ×2 en `contapp_036t6` | salida 0 las dos; la 1.ª aplicó la 0094 (94 → 95 filas en `drizzle.__drizzle_migrations`); la 2.ª no cambió nada (95 → 95) |
| `drizzle-kit generate` | «No schema changes, nothing to migrate»; `git status` sin cambios en `packages/db/migrations` |
| Canarios y secretos en los logs de las corridas (URLs de BD, `TOTP_CLAVE`, `client_secret`, claves SOL, contraseñas) | 0 hallazgos; el código de producción de 036 no agrega `Logger`, `console` ni `innerHTML` |
| E2E | **no corrido** (sin Playwright); 036 no agrega flujo E2E |
| worker, sunat, queue | no se tocaron en 036: sin typecheck/lint/cobertura propios |

## Cobertura (umbral de CI: 90 % por archivo en las cuatro métricas)

CI: `cobertura-backend` (`pnpm cobertura:backend`: `modules/**`, `packages/db/src/auth/**` y otros globs, por archivo), `cobertura-paquetes` (`pnpm cobertura:db`: umbral global 90 % más umbrales por archivo solo en los globs listados; `src/auth/repositorio.ts` no tiene umbral propio) y `cobertura-worker` (no aplica, no se tocó). Frontend no tiene job de cobertura en CI.

| Corrida | Archivo | Stmts | Branch | Funcs | Lines | Resultado |
| ------- | ------- | ----- | ------ | ----- | ----- | --------- |
| `cobertura:db` completo (config del CI, `vitest.cobertura.config.mts`; 285 archivos; 7 min) | total del paquete | 95,15 | 94,46 | 91,60 | 96,55 | cumple (≥ 90) |
| ídem | `packages/db/src/auth/repositorio.ts` (partes nuevas de 036) | 100 | 96,92 | 100 | 100 | cumple; sin tramos nuevos sin cubrir (sin cubrir solo `349-360`, ramas ajenas) |
| `cobertura:backend` con la config del CI acotada a `modules/plataforma`, `modules/registro` y `packages/db/src/auth` (proyectos `backend-unit`, `backend-int`, `db`; 23 archivos, 535 pruebas) | `apps/backend/src/modules/plataforma/plataforma.service.ts` | 100 | 92,30 | 100 | 100 | cumple (rama sin cubrir en `:133`, `?? 0` de `maxRucsExtra`/`contratados` con `maxRucs` no nulo; rama defensiva) |
| ídem | `apps/backend/src/modules/plataforma/plataforma.controller.ts` | 100 | 100 | 100 | 100 | cumple |
| ídem | `packages/db/src/auth/repositorio.ts` (archivo completo, solo con estas suites; el CI suma más) | 95,55 | 90,76 | 97,29 | 96,82 | cumple (`433-434` sin cubrir, ajeno a 036) |
| Frontend (informativo, sin umbral en CI), suites de `/admin` y `lib/plataforma` | `lib/plataforma.ts` y `app/(plataforma)/admin/page.tsx` | 70,49 / 89,83 | 53,33 / 85,41 | 73,68 / 92,85 | 67,92 / 90 | el código nuevo de 036 está cubierto íntegro; las líneas sin cubrir son anteriores a 036 (planes) |

Archivos nuevos de 036 **bajo 90 %**: ninguno. Fuera del `include` de CI: `packages/shared/src/planes/esquemas.ts` (solo tipos, sin runtime), `apps/frontend/lib/plataforma.ts` y `apps/frontend/app/(plataforma)/admin/page.tsx` (el frontend no se mide en CI).

## Pruebas nuevas de T6 (solo de 036, sin tocar existentes)

- `apps/backend/src/modules/plataforma/estudios-036.cierre.int.spec.ts` (2 pruebas): restituye lo esencial de `registro-t13.int.spec.ts:218` y refuerza CA-6 con claves anidadas y valores.
- `apps/frontend/lib/plataforma.estudios-036.spec.ts` (5 pruebas): textos de columnas (RUCs, usuarios, último uso, «vencida» en el borde exacto) y coincidencia de claves con el backend.
- `apps/frontend/app/(plataforma)/admin/page.estudios-036.recarga.spec.tsx` (1 prueba): recarga tras asignar y precarga del vigente.

## Rojos conocidos (ajenos a 036; no se tocaron)

- Frontend, 033: `apps/frontend/components/reglas/reglas-motor.spec.tsx` «feliz: los siete códigos con su descripción y estado…» (`Unable to find role="switch" and name /R-ICB/`); es del conjunto que el usuario aplicará a mano (`reglas-motor*.spec.tsx`, `pruebas/reglas.ts`). En esta corrida las demás de ese conjunto (`reglas-motor-025.spec.tsx` líneas 17 y 52, `reglas-motor.spec.tsx:142`) no fallaron.
- `tests/aislamiento`, solo PostgreSQL 16 local (el CI usa PG17): `compras-xml-tablas.spec.ts:906` (`TypeError: Invalid URL`, URL de BD por socket) y `credencial-r1a.adv.spec.ts:150` (`MERGE … RETURNING` es de PG17: `42601` en lugar de `42501`).
- Solo bajo `cobertura:db` en este entorno: `packages/db/src/cli/cli.int.spec.ts` (2 pruebas, `Invalid URL` por la URL de BD por socket de `MIGRATIONS_DATABASE_URL`, misma causa que `compras-xml-tablas.spec.ts:906`) y, en una de las dos corridas, `compras-existentes-022.spec.ts` CA-7 (tiempo de lectura con 20 000 compras, sensible a la carga y a la instrumentación de cobertura; verde en la corrida normal de `test:aislamiento`).

## Fallos de 036

- Ninguno. CA faltantes: ninguno.
