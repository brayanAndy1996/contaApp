# Spike SOL · resultados (buzón)

Estado: **pendiente de correr** (script listo en `tools/sol-spike/`, 2026-12-05). Alimenta las specs 045 («SOL base + SolAuth real») y 046 («Buzón SOL real»).
Solo formas y tiempos: **nunca** RUC, nombres, asuntos, fechas de mensajes, montos, HTML real ni capturas.

## Decisiones del usuario (2026-12-05, todas con la recomendación)
- **P-2:** usuario secundario con perfil mínimo por cliente y mandato escrito. El spike usa la empresa propia del usuario (P-10).
- **P-3:** si hay captcha o desafío anti-bot, se detiene y se replantea. No se usan servicios de resolución.
- **Spike:** puede abrir **un** mensaje ya leído. Se commitea en `tools/sol-spike/`, con la salida ignorada por git.
- **P-5:** «Abrir» marca como leído, con auditoría (023 P-1). Sin cambios.
- **045 · `obtenerDeclaraciones621` con `SOL_PORTAL=playwright`:** lanza `ErrorPortal` («no disponible») y la prorrata usa la carga manual de 026.
- **P-4 = (a) (2026-12-05):** el mismo `apps/worker` desplegado dos veces: uno liviano (`WORKER_COLAS=sire,xml,…`) y otro con Chromium (`WORKER_COLAS=sol`). El código de Playwright va en un paquete aparte (p. ej. `packages/sunat-sol`). Sin repositorio separado ni RPA de terceros (Rocketbot fue solo una comparación).
- **Tecnología:** Playwright. Si el spike muestra llamadas JSON internas, la 046 evalúa un modo híbrido (login con navegador y lectura por HTTP con la misma sesión).
- **046 · Programación (2026-12-05):** se reutiliza lo de 023: programador por franja, cola `sol` con topes por estudio y lock por RUC, y «Revisar buzón ahora» con prioridad interactiva. Cambios para la 046:
  - **Ventana de madrugada** de 00:00 a 06:00 de Lima (hoy 02:00–05:00), configurable por el superadmin (inicio y duración). El desfase por cliente se reparte en toda la ventana.
  - **Hora única** para todos los estudios: no se elige por estudio por ahora.
  - **Enfriamiento** de 10 min por cliente para «Revisar ahora», sin cambios (023 D-6).
- **Spike:** correrlo una vez de día y otra entre las 02:00 y las 03:00 de Lima, para medir disponibilidad y tiempos de SOL en la madrugada.
- **P-9:** alguien del estudio pregunta a la mesa de ayuda de SUNAT por una API del buzón. No bloquea.

## Resultados (llenar tras correr `node spike.mjs`)
| Medida | Valor | Fuente en `resumen.json` |
|---|---|---|
| Fecha de la corrida y navegador | | `fecha`, `navegador` |
| Corrida de madrugada (02:00–03:00): ¿SOL disponible?, tiempos | | segundo `resumen.json` |
| ¿Captcha o desafío? | | `sesiones[].login.captcha_*`, `detenido_por` |
| Login automático: ¿reconoció el formulario? | | `sesiones[0].login.modo`, `.selectores` |
| Login: mín / mediana / máx (ms) | | `tiempos.login_ms` |
| Bandeja: red activa (ms) | | `tiempos.bandeja_red_activa_ms` |
| Estimado por cliente vs. 30 000 ms | | `tiempos.estimado_por_cliente_ms` |
| ¿La bandeja está en un iframe? URL (enmascarada) | | `bandeja.lista.frame` |
| Filas por página y grupos por forma | | `bandeja.lista` |
| ¿Hay respuestas JSON internas? | | `bandeja.red.respuestas_json`, `eventos` |
| Paginación: ¿hay?, ¿cambia la URL?, tiempo | | `paginacion` |
| **¿Listar marca como leído?** | | `marca_al_listar.conclusion`, `no_leidos_vistos` |
| Detalle: ¿pestaña nueva?, iframes, adjuntos | | `detalle` |
| Abrir un leído: ¿cambió algo? | | `tras_detalle.conclusion` |
| Observaciones del usuario (sin datos) | Corrida 1 (2026-12-06): tras el login aparece «Valida tus datos de contacto» con un modal «Informativo» («Finalizar») y el botón «Continuar sin confirmar»; hay que cerrarlos a mano antes de llegar al buzón. En la sesión 3 el login se quedó en el retorno OAuth de api-seguridad («Bienvenidos a SUNAT») sin pasar al menú | — |
| Corrida 1 · totales de la terminal | Sin captcha. Login (mediana) 5,7 s. Bandeja 29,3 s, inflada por la navegación manual. 72 filas y paginación. Listar: REVISAR. Tras abrir un leído: REVISAR. Pendiente analizar `resumen.json` | consola |

## Qué decide cada resultado
- **Captcha** → se detienen 045 y 046 y se replantea (P-3).
- **Listar marca** → `listarMensajes` no puede usar la bandeja tal cual; 046 replantea la captura y RF-126.
- **Estimado mayor de 30 s** → 046 ajusta la frecuencia del plan o reparte la franja (riesgo aceptado en 023).
- **Capacidad de la ventana** → con los tiempos medidos, la 046 fija cuántos clientes caben por worker `sol` en 00:00–06:00 y cuándo agregar réplicas.
- **SOL no disponible de madrugada** → la 046 replantea la ventana.
- **Formulario y selectores** → `sol/selectores.ts` de la 045.
- **Pantallas intermedias** («Valida tus datos de contacto», retorno OAuth sin menú) → la 045 define una lista de pantallas conocidas que el robot cierra solo con botones que no cambian nada («Finalizar» del modal informativo, «Continuar sin confirmar»). Una pantalla desconocida da `ErrorPortal` `pantalla_desconocida`, sin reintento inmediato.
- **Iframe, JSON y paginación** → diseño de `listarMensajes` y del cursor en la 046.
