# Spec 045 · SOL base + SolAuth real

Estado: **aprobada** (2026-12-06; P-1 a P-6 con la recomendación). Plan: `plan.md` · tareas: `tasks.md`. Insumos: `docs/investigacion/spike-sol-resultados.md` (corrida real del 2026-12-06) y `conexiones-sol.md` §3.2.
Nivel de riesgo: **A**. Por 04 §2.1: (2) sí: el worker usa la clave SOL de cada cliente en un navegador, y una fuga en un log, una traza o un error la expone; (3) sí: una pantalla intermedia mal manejada o un clic de más (por ejemplo, enviar el formulario de datos de contacto) no se nota desde la app; (4) sí: login con OAuth, pantallas que cambian, doble factor opcional, sesiones concurrentes y navegadores que mueren.
Cubre: RF-035 · HU-09, HU-10 · RNF-042, RNF-044. Base de 046 (buzón, RF-120 a RF-126).

## Objetivo
Que «Verificar credenciales» compruebe la clave SOL **de verdad**, entrando a SOL con un navegador en el worker, y dejar lista la base que reutilizará el buzón (046): navegador controlado, login, pantallas intermedias, salida segura y errores clasificados. `SOL_PORTAL=mock` sigue siendo el valor por defecto.

## Alcance
- **Paquete `packages/sunat-sol`** (P-4 (a), 2026-12-05): el único que depende de Playwright. Implementa `SolAuth` y la sesión SOL; nadie más lo importa salvo `apps/worker`.
- **Login real** según la corrida del spike: `e-menu` › `api-seguridad` (OAuth) › formulario RUC (`#txtRuc`, `#txtUsuario`, `#txtContrasena`, `#btnAceptar`) › `j_security_check` › `AutenticaMenuInternet` › Menú SOL. Selectores y textos en un solo archivo (`selectores.ts`).
- **Pantallas intermedias conocidas**, cada una con su único botón permitido (P-1):
  - «Método de Autenticación» → «Continuar sin código»;
  - «Valida tus datos de contacto» y su modal «Informativo» → «Finalizar» y «Continuar sin confirmar» (nunca se envía el formulario);
  - «Importante: notificaciones pendientes» → «Ver más tarde».
  Una pantalla desconocida detiene el trabajo (P-2).
- **Guardas del navegador**: solo hosts `*.sunat.gob.pe` permitidos; sin imágenes, fuentes ni medios; siempre bloqueados los pedidos que pueden marcar un mensaje como leído (`obtenerDetalleNotiMen`, `gendoc`, `bajarArchivo`) y el envío del formulario de datos de contacto; sin capturas, trazas ni videos.
- **`PlaywrightSolAuth.verificar`**: login → menú → «Salir». Lo usa el procesador `credencial.verificar_sol` de 007b sin cambios de contrato.
- **Errores** (`errores.ts`): clave rechazada → `ErrorCredencial`; captcha o desafío → `ErrorPortal` `captcha`; doble factor obligatorio → `ErrorPortal` `mfa_obligatorio`; pantalla o selector desconocido → `ErrorPortal` `pantalla_desconocida`; portal caído, timeout o retorno OAuth sin menú → `ErrorTransitorio`.
- **`SOL_PORTAL=playwright`**: `SolAuth` real. `SolPortal` y `SolEmitidos` lanzan `ErrorPortal` `no_disponible` hasta 046 (P-3).
- **Worker por colas** (P-4): variable `WORKER_COLAS` (lista; ausente = todas). El navegador solo se abre si el proceso consume `sol` y `SOL_PORTAL=playwright`.
- **Pool**: un navegador por proceso, un contexto nuevo por trabajo (cerrado siempre), contextos simultáneos ≤ concurrencia de la cola `sol`, reciclado cada N trabajos o si el navegador muere (P-6).
- **Prueba de contrato** manual (`SOL_CONTRATO=1`, fuera de CI), como en 041: login y salida con la clave del usuario; imprime solo formas y tiempos.

## Fuera de alcance
- Buzón real (`listarMensajes`, `obtenerMensaje`), modo híbrido JSON, perfil insuficiente del usuario secundario y la puerta de producción con un no leído real: **046**.
- Declaraciones 621 (026) y emitidos (035) reales: specs aparte.
- Dockerfile e imagen del worker `sol` (no hay Dockerfiles de apps, 019): spec de despliegue. Aquí solo se documenta qué necesita.
- Pantalla o alertas nuevas en el frontend: los errores reutilizan los estados de credencial de 007b y la alerta de RNF-044 existente.

## Criterios de aceptación
- [x] CA-1: `SOL_PORTAL` ausente o `mock` → mocks (las pruebas de 007b, 023, 024 y 035 siguen verdes); `playwright` → `PlaywrightSolAuth`, y `SolPortal`/`SolEmitidos` lanzan `ErrorPortal` `no_disponible`; otro valor → error de arranque que nombra la variable. Con `NODE_ENV=production`, `playwright` no cuenta como mock.
- [x] CA-2: Contra un SOL falso local que replica las formas del spike: login correcto → resuelve y hace «Salir»; clave rechazada → `ErrorCredencial` sin reintento y **un solo** POST de login; el trabajo deja la credencial `invalida` (007b).
- [x] CA-3: Cada pantalla intermedia conocida, sola o encadenada en cualquier orden, se resuelve con su botón permitido y nada más; el formulario de datos de contacto nunca se envía (el servidor falso lo registra).
- [x] CA-4: Pantalla desconocida → `ErrorPortal` `pantalla_desconocida`; captcha (iframe o clase de reCAPTCHA, hCaptcha, Turnstile, «Just a moment») → `captcha`; pantalla de código sin opción «sin código» → `mfa_obligatorio`. Ninguna se reintenta y todas cuentan para la alerta de RNF-044.
- [x] CA-5: Portal que no responde, timeout de un paso, presupuesto total vencido o retorno OAuth que no llega al menú → `ErrorTransitorio` (reintentos de 008).
- [x] CA-6: Guardas: una petición a un host fuera de `*.sunat.gob.pe`, a `obtenerDetalleNotiMen`, `gendoc` o `bajarArchivo`, o el envío del formulario de datos de contacto se aborta y nunca llega al servidor falso; tampoco imágenes ni fuentes.
- [x] CA-7: Secretos: con canarios en RUC, usuario y clave, ninguno aparece en `message`, `stack`, `JSON.stringify` del error, logs del worker, `resultado` del trabajo ni eventos. Con `DEBUG` que active los logs de Playwright, el adaptador se niega a arrancar. No se generan capturas, trazas ni videos.
- [x] CA-8: Recursos: cada trabajo cierra su contexto (también si falla o se cancela); 20 verificaciones seguidas, con fallos intercalados, no dejan contextos ni páginas abiertos; si el navegador muere, el siguiente trabajo abre uno nuevo; nunca hay más contextos que la concurrencia de `sol`.
- [x] CA-9: `WORKER_COLAS=sire,xml` no abre navegador ni consume `sol`; sin `WORKER_COLAS` consume todas; un nombre desconocido falla al arrancar nombrando la variable.
- [x] CA-10: Prueba de contrato: excluida de `test`, `test:int` y CI; corre solo con `SOL_CONTRATO=1`; hace login, cruza las pantallas intermedias y sale; imprime pantallas vistas, tiempos y resultado, nunca valores. **Corrida del usuario con su RUC: favorable** (2026-12-08, con ventana; ver `resultados.md`).
- [x] Casos reales aplicables: ninguno de dinero.

## Dependencias
- Specs: 007b (procesador y estados de credencial), 008 (cola `sol`, reintentos, espera por RUC), 009 (puertos), 023 (contrato de `SolPortal`). Sin migraciones.
- Externas: la clave SOL del usuario para la prueba de contrato, corrida en su máquina.

## Preguntas abiertas (recomendación entre corchetes)

**Decisión del usuario (2026-12-06): se aprueban P-1 a P-6 con la recomendación indicada.**
- **P-1 · Botones de las pantallas intermedias**: ¿el robot pulsa solo «Continuar sin código», «Finalizar», «Continuar sin confirmar» y «Ver más tarde»? [Sí. Son opciones que SUNAT ofrece y no cambian nada; nunca valida datos ni abre el buzón desde el aviso.]
- **P-2 · Pantalla desconocida**: (a) `ErrorPortal` sin reintento y alerta; (b) `ErrorTransitorio` con reintentos. [(a): una pantalla nueva suele ser un cambio de SUNAT, y reintentar no lo arregla.]
- **P-3 · `SolPortal` con `playwright` en 045**: (a) `ErrorPortal` `no_disponible` hasta 046; (b) seguir con el mock. [(a): en producción no debe haber mensajes inventados. Producción no activa `playwright` hasta pasar la puerta de 046.]
- **P-4 · Doble factor obligatorio**: ¿nunca pedir el código al cliente? [Sí: `mfa_obligatorio`, credencial sin cambio de estado y aviso al responsable para que lo revise con el cliente.]
- **P-5 · Navegador en CI**: las pruebas de `sunat-sol` usan Chromium real contra el SOL falso. ¿Se instala Chromium en el job de paquetes? [Sí, con la misma versión y caché que el job E2E.]
- **P-6 · Presupuestos**: 15 s por paso, 60 s por verificación, reciclar el navegador cada 50 trabajos. [Aceptarlos como constantes; se revisan con métricas en 046.]
- **P-7 · Navegador sin ventana** (surgida en T11, 2026-12-08): en la prueba de contrato, SOL real corta la conexión (`net::ERR_CONNECTION_RESET` en el primer `MenuInternet.htm`) cuando el navegador corre en modo headless; con ventana visible el login llega al menú. **Decisión del usuario: el robot corre con ventana** (en el servidor, con pantalla virtual Xvfb, que se documenta para la spec de despliegue). No se altera la identificación del navegador (user agent). Las pruebas contra el SOL falso siguen sin ventana. Riesgo: SUNAT puede endurecer su filtro; la prueba de contrato diaria (046) lo detecta. Pendiente en paralelo: revisar los términos de uso de SOL.

## Revisión T12 (arquitecto, 2026-12-08)

**Veredicto: aprobada con observaciones.** Ninguna observación bloquea el cierre; las de código quedan como deuda para 046.

Evidencia (rama `spec/045-sol-base`, tras T11): `pnpm --filter @contapp/sunat-sol test` 18 archivos **225/225**; `pnpm --filter @contapp/worker test` 78 archivos **812/812**; `typecheck` y `lint` de ambos con salida 0. CA-1 a CA-9 con la evidencia de `verificacion.md` (T10), que sigue vigente; CA-10 favorable (`resultados.md`, corridas 7 y 8).

Lo revisado de T11:
- **Guardas (CA-6) intactas**: `decidirPedido` ahora es `motivoAborto(...) === null` con la misma lógica; los oyentes de diagnóstico se llaman dentro de `try/catch` y no cambian la decisión. Sin cambios en headless de las pruebas, user agent ni lista blanca.
- **H11 intacto**: `botonExacto` exige texto visible exacto, elemento visible y `aria-label` ausente o igual al permitido; el detector (`hayBoton`) aplica la misma regla. La prueba adversarial del botón disfrazado sigue en verde.
- **Diagnóstico e inventario sin fugas**: host solo si es SUNAT o 127.0.0.1; ruta y nombres de parámetros enmascarados (3+ dígitos, más de 16 caracteres u otros signos → `*`), nunca valores ni mensajes; el inventario devuelve índices de `ROTULOS_INVENTARIO` o largos y se revalida en Node con listas cerradas (etiqueta, rol, tipo, iframe); nunca el valor de un campo. El worker no activa `diagnostico`. La prueba de contrato añade una segunda red (rutas con 5+ dígitos y líneas con RUC, usuario o clave se omiten). `.env.contrato` está ignorado por git (`.env.*`) y solo se lee en `--mode contrato`.
- **CLAUDE.md**: `apps/backend` no importa `sunat-sol` (regla de eslint y búsqueda vacía); solo `apps/worker` lo usa; `SOL_PORTAL` sigue en `mock` por omisión; `SOL_NAVEGADOR` inválido falla sin imprimir el valor; ningún `console`/logger en `src/` fuera de pruebas.

### Observaciones
| # | Severidad | Observación | Acción |
|---|---|---|---|
| O-1 | media | **«Salir» puede pasar su tope y matar el navegador compartido.** Desde T11, `salir` espera el pedido (≤ `msPorPaso`), la respuesta (≤ `msPorPaso`) y además sondea el login (≤ `msPorPaso`): hasta 3·`msPorPaso`, pero `cerrarInterno` lo acota a 2·`msPorPaso` + 5 s con `conTopeNavegador`, que al vencer **mata el navegador** (`sesion.ts` `salir` y `cerrarInterno`). Con SOL lento al salir, otro trabajo en vuelo en el mismo navegador (`maxContextos` = 2) falla con `ErrorTransitorioSol` `navegador` (008 lo reintenta). Además, si SOL no vuelve al login, cada verificación retiene su cupo hasta `msPorPaso` más. | Deuda 046: un solo presupuesto para todo `salir` (p. ej. 2·`msPorPaso` desde el clic) o subir el tope de `cerrarInterno` a 3·`msPorPaso` + margen, con prueba contra el SOL falso. |
| O-2 | baja | **Sin pantalla virtual el worker no avisa al arrancar.** Con `con_ventana` (por omisión) y sin `DISPLAY`, Chromium no arranca y cada verificación termina en `ErrorTransitorioSol` `navegador` con reintentos, sin error de arranque. | Deuda 046 / spec de despliegue: comprobar `DISPLAY` al arrancar un worker que consume `sol` con `SOL_PORTAL=playwright` y `con_ventana`. |
| O-3 | baja | **Oyente de diagnóstico ve abortos de otros contextos.** La barrera CDP es del navegador y avisa a todos los oyentes vivos (solo formas enmascaradas). Hoy solo lo usa la prueba de contrato, con un contexto. | Si 046 activa el diagnóstico en el worker: filtrar por contexto y aplicar el filtro por subcadena de credenciales que hoy solo tiene la prueba de contrato (un usuario SOL corto en una ruta o como nombre de parámetro pasaría el enmascarado). |
| O-4 | baja | **Sin prueba de cableado de `conVentana`.** Se prueba `navegadorConVentana`, pero no que el pool lance con `headless: false` ni que `crearPoolSol` le pase la opción. | Deuda 046: prueba con `chromium.launch` espiado. |
| O-5 | baja | **Menú «estable» con intermedia tardía.** Si el iframe de datos de contacto aparece después de la red quieta + `MS_MENU_ESTABLE` (400 ms), la sesión se entrega con el menú y «Salir» tapado da `pantalla_desconocida` (alerta RNF-044 falsa). En SOL real apareció a tiempo (`login > menu > datos_contacto > menu`). | Vigilar en la prueba de contrato diaria de 046; el buzón tendrá que tolerar intermedias tardías. |
| O-6 | baja | `resolverIntermedia` («datos de contacto») produce el error final con `click({ timeout: 1 })` sobre «Continuar sin confirmar»: funciona (botón permitido, falla cerrado como `selector`), pero es indirecto. | Limpieza en 046: lanzar el error del paso sin intentar el clic. |
| O-7 | baja | La cabecera de `src/sol.contrato.spec.ts` dice «nunca de un archivo que esta prueba lea» y no menciona `SOL_CONTRATO_VISIBLE` ni `.env.contrato` (comentario de código, no corregido aquí). | Corregir el comentario en 046 o en el cierre. |
| O-8 | — | Documentación corregida en T12: `docs/03-arquitectura.md` §3 (P-7, `SOL_NAVEGADOR`, Xvfb, `.env.contrato`), README del paquete (`SOL_CONTRATO_VISIBLE=0`, salida de ejemplo, líneas `diag`, sección del worker), `plan.md` (contratos y decisión de botones cambiados en T11), nota de T7 en `tasks.md` y orden de corridas en `resultados.md`. | Hecho. |

### Deuda para 046
- O-1 (tope de «Salir»), O-2 (`DISPLAY` al arrancar), O-3 (diagnóstico en el worker), O-4 (prueba de `conVentana`), O-5 (intermedia tardía), O-6 y O-7.
- Pantallas aún no vistas en SOL real: «Método de Autenticación» y «Ver más tarde» (selectores `[I]` de `FORMAS.md`); confirmarlas con la prueba de contrato diaria.
- Riesgo residual de speculation rules (R2-1, `adversarial.md`): solo capa JS; revisarlo en cada subida de Playwright/Chromium.
- P-7: SUNAT puede endurecer su filtro al navegador; la prueba de contrato diaria lo detecta. Pendiente del usuario: revisar los términos de uso de SOL.
- `maxContextos` del pool fijo en 2 (no sigue ajustes en caliente de la concurrencia de `sol`, nota de T6) y P-6 (presupuestos) a revisar con métricas.
