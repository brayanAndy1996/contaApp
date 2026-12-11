# 045 · Verificación CA-1 a CA-9 (T10)

Rama `spec/045-sol-base`, 2026-12-06. Rol `tester`, modo verificación. No se modificó código de producción ni se añadieron pruebas: la evidencia existente alcanza.

## Comandos corridos

| Comando | Resultado |
|---|---|
| `pnpm --filter @contapp/sunat-sol test` (corrida 1) | 16 archivos, **208/208** (91,8 s) |
| `pnpm --filter @contapp/sunat-sol test` (corrida 2) | 16 archivos, **208/208** (91,1 s); mismo resultado, sin inestabilidad |
| `pnpm --filter @contapp/sunat test` | 45 archivos, **1023/1023** |
| `pnpm --filter @contapp/worker test` | **809/809** |
| `build`, `typecheck`, `lint` de `@contapp/sunat-sol` y `@contapp/worker` | los seis con salida 0 |
| `pnpm lint` (raíz, turbo) | 14/14 tareas OK; incluye la regla de `eslint.config.mjs:728-733` (`apps/backend` no importa `sunat`, `sunat-sol`, worker ni frontend) |

Las pruebas `*.int.spec.ts` (requieren Postgres/Redis) no se corrieron aquí; se citan solo como contexto de 007b.

## Criterios

| CA | Evidencia (archivo:línea) | Estado |
|---|---|---|
| CA-1 | `apps/worker/src/adaptadores/adaptadores-045.spec.ts:76` (ausente o `mock` → mocks), `:89-104` (`playwright` → `PlaywrightSolAuth`, resto en mock), `:113-145` (`solPortal.listarMensajes/obtenerMensaje/obtenerDeclaraciones621` → `ErrorPortal` `no_disponible`, sin credencial en el error ni lanzar Chromium), `:156` (`Playwright`, `chromium`, con espacios → error de arranque), `:175-230` (`NODE_ENV=production`: `playwright` no cuenta como mock; ausente sigue fallando nombrando `SOL_PORTAL`); `apps/worker/src/trabajos/iniciar-045.spec.ts:250-305` (`SolEmitidos` mock/`no_disponible`; otro valor falla nombrando la variable y sin el valor). Las suites de 007b, 023, 024 y 035 siguen verdes (worker 809/809, `sunat` 1023/1023). | Cumplido |
| CA-2 | `packages/sunat-sol/src/sesion.spec.ts:31` (login ok: `[login, menu]`, un POST) y `:46` (un POST de «Salir», contexto cerrado); `:90` (clave rechazada → `ErrorCredencial`, exactamente 1 POST de login, sin «Salir», todo cerrado); `sol-auth.spec.ts:40` y `:55` (mismo comportamiento por el puerto `SolAuth`). Credencial `invalida`: `apps/worker/src/trabajos/procesadores/verificar-credencial.spec.ts:86` (`ErrorCredencial` → `marcarCredencialInvalida`, 007b sin cambios de contrato). | Cumplido |
| CA-3 | `pantallas.spec.ts:51` («Método de Autenticación» → solo «Continuar sin código»), `:59` («datos de contacto» + modal: `clicFinalizar` 1, `clicContinuarSinConfirmar` 1, `registroInscripcion` 0), `:70` («Ver más tarde»; `clicIrBuzon` 0), `:80-104` (cadenas en cualquier orden, `it.each` de `ORDENES`); `sol-auth.spec.ts:47`. Regresión adversarial: `pantallas.adv.spec.ts` (botón disfrazado por `aria-label`, alternancia sin fin con tope de 6, modal tardío). | Cumplido |
| CA-4 | `pantallas.spec.ts:106-146`: `detenida()` exige `ErrorPortalSol` (no `ErrorTransitorio`, no `ErrorCredencial`), `clasificarError` = `{clase:"portal", motivo:"portal_cambio"}` y ningún POST extra tras 300 ms (sin reintento); casos `desconocida`, `login_cambiado`, 5 captchas (iframe, clase, hCaptcha, Turnstile, «Just a moment»), `captcha_tras_login` y `mfa_obligatorio`. Alerta RNF-044: `errores.spec.ts:10` (clase `portal`) + `packages/queue/src/reintentos.ts:35-38` y `reintentos.spec.ts:98` (portal termina siempre con `portal_cambio`). | Cumplido |
| CA-5 | `sesion.spec.ts:105` (paso lento → `timeout`), `:115` (presupuesto total vencido), `:127` (retorno OAuth sin menú → `retorno_oauth`, un solo login), `:135` (503), `:142` (conexión cortada), `:148` (portal apagado); `sol-auth.spec.ts:85`. Adversarial: `pantallas.adv.spec.ts` / `pantallas-r2.adv.spec.ts` (clic lento → `timeout`, H7/R2-5). | Cumplido |
| CA-6 | `guardas.spec.ts:43` (la página pide img, fuente, host externo y las tres lecturas: ninguno llega), `:54`, `:95` (`obtenerDetalleNotiMen`, `gendoc`, `bajarArchivo`, `registroInscripcion`, host ajeno, imágenes, fuentes abortados), `:125` (envío del formulario de contacto y navegación a host externo), `:115` (lo permitido pasa). Adversarial: `guardas.adv.spec.ts:53-310` (redirecciones, `sendBeacon`, `window.open`, WebSocket, service worker, SharedWorker, speculation rules, `%XX`, `;jsessionid`, hosts parecidos) y `guardas-r2.adv.spec.ts` (consulta con `%ZZ`, 4 vías de speculation rules). Riesgo residual de speculation rules documentado en `adversarial.md` (R2-1). | Cumplido |
| CA-7 | `secretos.spec.ts:61-132`: 12 escenarios con canarios en RUC, usuario y clave; ni `message`, `stack`, `JSON.stringify`, `cause` del error ni lo escrito a consola/stdout/stderr los contienen (`:127` sin `cause`); `errores.spec.ts:29,38` (mensaje fijo, solo `detalle` al serializar). `DEBUG`: `secretos.spec.ts:25-58` (`pw:*` y variantes se niegan; `otro:modulo`, `app:*` no), `secretos.adv.spec.ts`, `secretos-r2.adv.spec.ts` y `adaptadores-045.adv.spec.ts:13-36` (comodines `*`, `pw*`; el worker lo traduce a `ConfiguracionAdaptadoresError("SOL_PORTAL")`). Sin capturas/trazas/videos: `secretos.spec.ts:134` y `guardas.spec.ts:147`. Logs/`resultado`/eventos del worker: los errores del adaptador tienen mensaje fijo y sin causa (arriba) y 007b conserva `apps/worker/src/trabajos/secretos.int.spec.ts` (int, no corrida aquí). Búsqueda estática: ningún `console.*` ni logger en `packages/sunat-sol/src` fuera de specs (`grep` vacío); el único `console.info` es `sol.contrato.spec.ts:49` (prueba manual, imprime solo formas y tiempos). | Cumplido |
| CA-8 | `navegador.spec.ts:44` y `:58` (contexto cerrado al terminar y aunque `fn` lance), `:74` (8 trabajos concurrentes, nunca más de `maxContextos`), `:100` (fallo libera cupo), `:113-182` (reciclado y navegador muerto: el siguiente trabajo abre otro, también si muere a mitad), `:209-250` (20 verificaciones seguidas con fallos intercalados: 0 contextos y páginas abiertos; 6 simultáneas con `maxContextos` 2); `sol-auth.spec.ts:95`. «Cancelado»: no hay señal de cancelación en el contrato; se cubre el cierre del pool con trabajo en vuelo (`navegador.adv.spec.ts:135`, `:146`, `:166`). Adversarial: `navegador.adv.spec.ts:37-200` y `navegador-r2.adv.spec.ts` (Chromium que muere o se congela, topes de CDP). | Cumplido |
| CA-9 | `apps/worker/src/trabajos/iniciar-045.spec.ts:161` (ausente → todas las colas con su concurrencia), `:172` (`sire,xml` → no crea el worker de `sol`), `:189` (sin `sol` y `SOL_PORTAL=playwright` → no consume `sol` ni pide navegador), `:199` (estricto), `:210-248` (vacío, en blanco, elemento vacío y nombre desconocido fallan con `ConfiguracionAdaptadoresError` nombrando `WORKER_COLAS`, sin el valor); `adaptadores-045.spec.ts:147` (navegador perezoso). Cierre del pool al apagar: `iniciar-045.spec.ts:307-375`. | Cumplido |
| CA-10 | `sol.contrato.spec.ts` existe y no corre en `test` (16 archivos pasan; `describe.skipIf` sin `SOL_CONTRATO=1` y `vitest.config.mts:9-20` incluye `*.contrato.spec.ts` solo con la variable); CI no llama `test:contrato`. | Pendiente del usuario (T11) |

## Comprobaciones transversales

- **Aislamiento de paquetes**: `grep -rE "sunat-sol|playwright"` en `apps/backend` y `apps/frontend` (ts, tsx, json, mjs; sin `node_modules`, `dist`, `.next`) no devuelve ningún archivo. La regla de eslint lo impide en backend y `pnpm lint` pasa.
- **Diff contra `main`** (no existe rama `main` local; base `origin/main`, `git merge-base` = `fddbc839`): 67 archivos, +8138/−22. No hay imágenes, videos, HAR, trazas, ZIP ni HTML sueltos (`git diff --name-only` filtrado por extensiones y por «trace/captura/screenshot»: vacío).
- **Números de 11 dígitos** añadidos en el diff: solo `20999999991` (SOL falso, `test/ayudas.ts`, `sol-falso.spec.ts`, `tools/sol-spike/prueba-*.mjs`) y `20123456789` (fixtures del worker). Son canarios evidentes; ningún RUC real. Sin números de 12 o más dígitos.
- **Estabilidad**: la inestabilidad de `clicContinuarSinConfirmar` anotada en T5 quedó resuelta por `51881ea4`; dos corridas completas idénticas.

## Resultado

CA-1 a CA-9 cumplidos con evidencia; CA-10 pendiente del usuario (T11). Sin hallazgos nuevos.
