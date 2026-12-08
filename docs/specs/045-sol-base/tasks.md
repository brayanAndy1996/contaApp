# Tareas 045 · SOL base + SolAuth real

Leyenda: rol `arquitecto` · `backend` · `frontend` · `tester` · `adversario` · `devops` | modelo `opus` · `sonnet` · `haiku` | `TDD` pruebas primero | `ADV` ronda adversarial | `∥` puede ir en paralelo | estado `[ ]` pendiente · `[~]` en curso · `[x]` hecha

Nivel A. Flujo 04 §1.3. Rama `spec/045-sol-base` desde `main`. Requiere P-1 a P-6 resueltas.

| # | Tarea | Rol | Modelo | Depende de | TDD | ADV | Estado |
|---|---|---|---|---|---|---|---|
| T1 | Andamio de `packages/sunat-sol` (package.json, tsconfig, vitest, Playwright exacto) + Chromium en CI | devops | haiku | — | — | — | [x] |
| T2 | SOL falso en `test/sol-falso/` con las formas del spike y contadores | tester | sonnet | T1 | ✓ | — | [x] |
| T3 | Pruebas de sesión, pantallas, guardas, errores, secretos y pool (rojo) | tester | sonnet | T2 | ✓ | — | [x] |
| T4 | Pruebas del worker: `SOL_PORTAL=playwright`, `no_disponible`, `WORKER_COLAS` (rojo) | tester | sonnet | T1 ∥ T3 | ✓ | — | [x] |
| T5 | `selectores`, `guardas`, `pantallas`, `sesion`, `errores`, `navegador`, `PlaywrightSolAuth`, `no-disponible` | backend | opus | T3 | ✓ | — | [x] |
| T6 | Worker: adaptadores, `WORKER_COLAS`, cierre del pool | backend | sonnet | T4, T5 | ✓ | — | [x] |
| T7 | `sol.contrato.spec.ts` + modo `contrato` + `.env.example` + 03-arquitectura | tester | sonnet | T5 ∥ T6 | — | — | [x] |
| T8 | Ronda adversarial (caja negra → blanca): secretos, guardas, pantallas hostiles, recursos | adversario | opus | T6 | — | ✓ | [x] |
| T9 | Corregir hallazgos (2.ª ronda solo con media/alta) | backend | opus | T8 | — | — | [x] |
| T10 | Verificar CA-1 a CA-9 con evidencia (`sunat-sol`, `sunat`, `worker`) | tester | sonnet | T9 | — | — | [x] |
| T11 | Prueba de contrato contra SOL (la corre el **usuario**) y ajuste de selectores | tester | sonnet | T7, T9 | — | — | [x] |
| T12 | Revisión final contra la spec | arquitecto | opus | T10, T11 | — | — | [x] |
| T13 | Cierre: `cierre.md`, `ESTADO.md`, commit | devops | haiku | T12 | — | — | [x] |

Paralelismo: T3 ∥ T4; T7 ∥ T6. Escalamientos: T6 a `opus` si falla 2 veces; T1 y T13 a `sonnet` si `haiku` falla una vez.

## T2 · SOL falso
- **Contexto**: `tools/sol-spike/prueba-flujo.mjs` (servidor de ejemplo), `docs/investigacion/spike-sol-resultados.md` (análisis de la corrida 1), `plan.md#contratos`.
- **Hacer**: servidor `http` en `127.0.0.1` con rutas equivalentes (`/cl-ti-itmenu/MenuInternet.htm`, `/v1/clientessol/x/oauth2/{authen,loginMenuSol,j_security_check}`, `AutenticaMenuInternet.htm`), escenarios por parámetro (ok, clave mala, cada intermedia y combinaciones, captcha, MFA obligatorio, desconocida, retorno OAuth colgado, lento) y contadores por ruta (POST de login, envío de `registroInscripcion`, `obtenerDetalleNotiMen`, hosts externos). Sin datos reales.
- **Hecho cuando**: lo usan T3 y T4; arranca y para en < 1 s.
- **Nota (hecha)**: `crearSolFalso({ escenario, retrasoMs })` → `{ origen, url, urlPara, fijarEscenario, contadores, reiniciar, cerrar }`; 15 escenarios + combinaciones de intermedias; contrato de formas en `test/sol-falso/FORMAS.md` ([I] = sin verificar en SOL real). Autoprueba verde: `src/sol-falso.spec.ts` (24 pruebas, ~7 s). `tsconfig.json` ahora incluye `test/` (el build sigue solo con `src/`).

## T3 · Pruebas del paquete (rojo)
- **Contexto**: `spec.md` CA-2 a CA-8, `plan.md`, T2.
- **Hacer**: un archivo por área (`sesion`, `pantallas`, `guardas`, `errores`, `secretos`, `navegador`); canarios de secretos como en 041 CA-12.
- **Hecho cuando**: todas fallan por falta de implementación, no por error de la prueba.
- **Nota (hecha)**: 101 pruebas en 7 archivos (`errores` 13, `navegador` 14, `sesion` 18, `pantallas` 18, `guardas` 6, `secretos` 23, `sol-auth` 9; el área de `sol-auth` cubre `PlaywrightSolAuth`). Rojo: los 7 archivos fallan con «Cannot find module» (`./errores.js`, `./sesion.js`, `./navegador.js`, `./sol-auth.playwright.js`); no se creó ninguna implementación. Ayudas en `test/ayudas.ts`.

## T4 · Pruebas del worker (rojo) — hecha
- **Archivos** (45 pruebas, 29 en rojo por falta de implementación y 16 verdes que fijan el comportamiento actual): `apps/worker/src/adaptadores/adaptadores-045.spec.ts` (18), `apps/worker/src/trabajos/iniciar-045.spec.ts` (25), `apps/worker/src/trabajos/trabajos.module-045.spec.ts` (2).
- **Contratos que fijan para T6**: `Adaptadores.pool?` (el `PoolNavegador`, solo con `playwright`) → `TrabajosService` lo pasa como `DepsTrabajos.pool?: { cerrar() }` → `iniciarTrabajos.detener` lo cierra tras los trabajos en curso y con tope; `SolEmitidos` se elige en `iniciar.ts` (`deps.solEmitidos ?? según SOL_PORTAL`). `WORKER_COLAS` se lee de `process.env` en `iniciar.ts`: estricto (recorta espacios, minúsculas exactas, duplicados colapsados; vacío, en blanco o elemento vacío = error; nombre fuera de `config_sistema` = error) con `ConfiguracionAdaptadoresError` (`variable: "WORKER_COLAS"`, sin imprimir el valor) antes de crear workers.

## T5 · Implementación
- **Contexto**: `plan.md` completo, `packages/sunat/src/{puertos,errores}.ts`, `tools/sol-spike/{config,lib}.mjs` (referencia, no se copia).
- **Hacer**: lo del plan; sin reintentos internos; selectores y textos solo en `selectores.ts`.
- **Hecho cuando**: T3 en verde; typecheck y lint del paquete OK.
- **Nota (hecha)**: 125/125 en verde (101 de T3 + 24 del SOL falso), build, typecheck y lint OK; `sunat` sigue verde. Inestable a veces bajo carga (≈1 de cada 3 corridas completas): `clicContinuarSinConfirmar` del SOL falso llega en 0 porque el `fetch` `keepalive` sale de un iframe que la página quita en el mismo instante y, con `context.route` activo, Chromium/Playwright lo pierde (sin la guarda no pasa). Pendiente del tester: contar ese clic sin depender del iframe ya quitado. Exportes extra: `ErrorConfiguracionSol`, `SolPortalNoDisponible`, `SolEmitidosNoDisponible`, `MS_POR_PASO_SOL`, `MS_TOTAL_SOL`.

## T6 · Worker
- **Contexto**: `apps/worker/src/adaptadores/adaptadores.module.ts`, `apps/worker/src/trabajos/iniciar.ts`, T4.
- **Hecho cuando**: T4 en verde; las suites de 007b, 023, 024 y 035 siguen verdes.
- **Nota (hecha)**: T4 45/45 en verde; worker 804/805, typecheck y lint OK. Pendiente del tester: `adaptadores-023.spec.ts` («SOL_PORTAL=playwright falla al arrancar») quedó obsoleta por 045 (ahora `playwright` es válido); usar otro valor, p. ej. `chromium`. Pool: `maxContextos` = 2 (seed de `sol`; se crea antes de leer `config_sistema`, no sigue ajustes en caliente), `reciclarCada` = 50.

## T7 · Prueba de contrato y documentación — hecha
- **Nota (hecha)**: `src/sol.contrato.spec.ts` (un `it`, un solo login con `abrirSesionSol`; `describe.skipIf` sin `SOL_CONTRATO=1`; RUC, usuario y clave solo de `SOL_CONTRATO_{RUC,USUARIO,CLAVE}`; canal opcional `SOL_CONTRATO_CANAL=msedge|chrome|chromium` vía `lanzar` del pool; imprime solo líneas `[contrato-sol]`: pantallas, tiempos, clase y `detalle`; nunca abre el buzón). `vitest.config.mts` ya no carga `.env` en modo `contrato` (la clave solo va en variables de la sesión). **Actualizado en T11**: en modo `contrato` lee además `packages/sunat-sol/.env.contrato` (local, ignorado por git por `.env.*`; las variables de la sesión tienen prioridad), nunca el `.env` general; y el navegador abre con ventana por omisión (`SOL_CONTRATO_VISIBLE=0` = headless). `test:contrato` ya existía; `test`, `test:int` y CI no la incluyen (CI no llama `test:contrato`). README del paquete, `.env.example` y `docs/03-arquitectura.md` (§2 mapa, §3, §6.1) actualizados. Comprobado contra el SOL falso con `SOL_CONTRATO_URL_INICIO` (solo 127.0.0.1; ok, clave rechazada y captcha, sin canarios en la salida); contra SOL real queda para T11.

## T9 · Corrección de hallazgos — hecha
- **Nota (hecha)**: H1–H12 corregidos (detalle en `adversarial.md`, columna «Corrección»). Segunda barrera: `Fetch` de CDP en la sesión del navegador (redirecciones, SharedWorker, hosts) + script de arranque contra speculation rules; rutas decodificadas; `DEBUG` por comodín; clic lento → `timeout`; login → login → `pantalla_desconocida`; menú estable y «Salir» tapado; topes de relanzamientos (2) e intermedias (6); botón por texto visible exacto. Sin tocar pruebas. `sunat-sol` 185/185 (2 corridas), `sunat` 1023/1023, `worker` 809/809; build, typecheck y lint OK. Para la 2.ª ronda (media/alta): H1–H10.
- **Nota ronda 2 (hecha)**: R2-1 a R2-6 y las 2 bajas corregidas sin tocar pruebas (detalle en `adversarial.md`). Speculation rules: ningún interruptor del navegador funciona en Chromium 1243 (flags, `PreloadingConfig`, CDP, CSP probados); el script de arranque ahora saca del documento todo script de especulación (observador antes de la microtarea de candidatos), envuelve `setAttributeNode*`, no usa `instanceof` y acumula `document.write`; riesgo residual documentado. Topes en todo paso de CDP (5 s; lanzar 30 s) con `SIGKILL` por PID (`SystemInfo.getProcessInfo`), vigía de `entrar`, tope de `verificar`; error de login tardío → `ErrorCredencial`; clics: solo navegaciones del frame principal/del botón; consulta mal codificada → abortar y parámetro por parámetro; red quieta hasta `msPorPaso`; `npm_*_pwdebug`. `sunat-sol` 208/208 (2 corridas), `sunat` 1023/1023, `worker` 809/809; build, typecheck y lint OK.

## T11 · Contrato (usuario)
- **Contexto**: `src/sol.contrato.spec.ts`, README de T7.
- **Hacer**: el usuario lo corre en su máquina con su RUC; pega la salida (solo formas) en `resultados.md`; se ajustan los selectores de las pantallas vistas solo en capturas.
- **Hecho cuando**: CA-10 favorable.
- **Nota (hecha, 2026-12-08)**: 8 corridas (`resultados.md`). Hallazgos y cambios: SOL corta el modo headless → P-7 (con ventana, `SOL_NAVEGADOR`); el iframe de datos de contacto se oculta sin salir del DOM; «Continuar sin confirmar» abre dentro del iframe el modal «Informativo» con «Finalizar»; los botones llevan icono de Bootstrap que cambia el nombre accesible → se buscan por texto visible; «Salir» es un `button` y se confirma la vuelta al login (`SesionSol.salida`). Diagnóstico seguro (`diag`, inventario de botones) y `.env.contrato` local para la prueba.
- **Nota (ajuste diagnóstico, hecho)**: 1.ª corrida del usuario (Edge): `ErrorTransitorioSol detalle=red` a los 3966 ms, sin saber el paso. Nuevo `OpcionesSol.diagnostico` (`src/diagnostico.ts`, tipo `EventoDiagnosticoSol` exportado): navegaciones/respuestas del frame principal, fallos de pedidos de cualquier frame (token `net::ERR_*`), abortos de las guardas (motivo y barrera, vía `motivoAborto`), fallos de la barrera CDP y la rama de `traducir` (clase del error original y pista fija). Host solo de SUNAT/127.0.0.1 (si no, «externo»), ruta enmascarada, nombres de parámetros sin valores. La prueba de contrato imprime `[contrato-sol] diag …`. Falta: que el usuario vuelva a correrla y pegue las líneas `diag`.
- **Nota (inventario, hecho)**: corrida con ventana (Edge): login OK, `datos_contacto` a ~5,6 s y `TimeoutError` a 20,1 s en «Continuar sin confirmar». Nuevo evento `inventario` (`src/inventario.ts`): al fallar una intermedia o no reconocer la pantalla (o no avanzar), uno por frame (principal / iframe por id conocido —`ifrVCE`— u «otro»; host enmascarado; ¿modal visible?; ¿iframe tapado en el padre?; nº de clicables) con hasta 40 clicables (visibles primero): etiqueta, rol, tipo de input, visible, habilitado, cubierto (`elementFromPoint`) y texto/`aria-label`/`value` solo si son un rótulo de `ROTULOS_INVENTARIO` (si no, largo); nunca el valor de un campo. Lo que devuelve la página se revalida en Node. Tope 2 s; solo con `diagnostico`. La prueba de contrato imprime `diag … tipo=inventario` y una línea por clicable. SOL falso: escenario `boton_cambiado`. `sunat-sol` 222/222; build, typecheck y lint OK. Sin cambios en login, guardas, user agent ni headless. Falta: nueva corrida del usuario.

## T12 · Revisión final — hecha
- **Nota (hecha, 2026-12-08)**: veredicto **aprobada con observaciones** (detalle en `spec.md` § «Revisión T12»). `sunat-sol` 225/225, `worker` 812/812; typecheck y lint de ambos OK. Documentación corregida: `docs/03-arquitectura.md` (P-7, `SOL_NAVEGADOR`, Xvfb, `.env.contrato`), README del paquete (`SOL_CONTRATO_VISIBLE`, salida de ejemplo, líneas `diag`, sección del worker), `plan.md` (cambios de contrato de T11), nota de T7 y orden de `resultados.md`.
