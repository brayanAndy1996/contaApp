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

- **2026-12-06 · Plan tras la corrida 1** (aprobado por el usuario):
  - Se redacta ya la 045 (login, pantallas intermedias, doble factor opcional); no depende de los no leídos.
  - **046 en modo híbrido:** login con navegador y listado por `listNotiMenPag` con esa sesión, sin cargar el visor. El contenido (`obtenerDetalleNotiMen`) solo se pide al pulsar «Abrir» (023 P-1).
  - **ID del mensaje:** el código interno de SUNAT (`codMensaje`/`codigoMensaje`), no el número de resolución. El número de documento se extrae del asunto como campo aparte para buscar y filtrar (046).
  - **Leído:** el estado interno es «Atendido» (024). «Leído en SUNAT» sale del JSON si trae un indicador; si no, queda como desconocido.
  - **Puerta de producción:** `SOL_PORTAL=playwright` no se activa en producción hasta pasar un contrato con un no leído real: listar dos veces sin que baje el contador de la carpeta. Se espera la próxima notificación nueva de un cliente, con autorización escrita del titular.
  - **Los 9 no leídos que desaparecieron:** el usuario no había actualizado a la v2. La v1 solo podía marcar, como mucho, el primer mensaje de cada página vista, así que no explica que 9 pasaran a 0; lo más probable es que alguien los leyó.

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

## Análisis de la corrida 1 (2026-12-06, empresa propia, Edge 158, 3 logins)
- **Sin captcha ni Cloudflare.** Los selectores del login (`#txtRuc`, `#txtUsuario`, `#txtContrasena`, `#btnAceptar`) funcionaron tal cual.
- **Login:** `e-menu` › `api-seguridad …/oauth2/authen` › `loginMenuSol` › POST `j_security_check` › `e-menu …/AutenticaMenuInternet.htm` › menú. Mediana de 5,7 s (3,9 a 6,8 s). El envío hasta el menú tarda unos 0,5 s.
- **Sesión 3:** tras `j_security_check` volvió a `api-seguridad.sunat.gob.pe/?state&code&lang&mfaActivo` y no pasó al menú. El parámetro `mfaActivo` sugiere un flujo de doble factor o un control tras logins seguidos [I]. Riesgo para producción: si SUNAT exige doble factor, el robot no puede entrar. La 045 lo trata como `ErrorPortal` `mfa`, sin reintento inmediato.
- **Pantalla intermedia:** «Valida tus datos de contacto» es un iframe `#ifrVCE` (`ww1 …/campanhaDatos`) con un formulario de registro. El robot no debe enviarlo, solo cerrarlo.
- **El buzón es una aplicación JSON** dentro de `iframe#iframeApplication`: `ww1.sunat.gob.pe/ol-ti-itvisornoti/visor/master?hc&token`. Llamadas:
  - `GET visor/listNotiMenPag?tipoMsj&codCarpeta&codEtiqueta&page&des_asunto&codMensaje&tipoOrden`: el listado paginado (unos 11 KB de JSON por página, de 0,3 a 2,5 s).
  - `GET visor/obtenerDetalleNotiMen?codigoMensaje&tipoMsj`: el detalle (JSON).
  - `GET visor/ajax/listarCarpetas`, `POST visor/consultarAlertas`, `POST visor/bajarArchivo` (adjuntos) y `cl-ti-iagenerador/gendocS…` (contenido HTML en `iframe#contenedorMensaje`).
- **⚠️ Hallazgo crítico: el visor abre solo el primer mensaje.** Después de cada `listNotiMenPag` llama a `obtenerDetalleNotiMen` y carga su contenido sin que nadie haga clic, al abrir el buzón y al pasar de página. Si el mensaje más reciente está sin leer, **abrir el buzón podría marcarlo como leído**. No se pudo comprobar porque había 0 no leídos. La versión 2 del spike bloquea esos pedidos y mide con el JSON.
- **Paginación:** la misma URL y otra llamada a `listNotiMenPag` con `page`. Controles `li.prev`, `li.next` y `#btnsgte`.
- **Tiempos reales:** abrir el buzón desde el menú toma unos **2,8 s** de red (sesión 2). Estimado por cliente: login 5,7 s + buzón 2,8 s ≈ **8,5 s**, por debajo de los 30 s. Los 29 s y 46 s del resumen incluían la navegación manual.
- **Los «REVISAR» de la corrida 1 eran ruido:** el spike comparó el menú de la izquierda (72 opciones, cuyas clases cambian al cargar), no la bandeja. Con 0 no leídos, nada podía marcarse. Corregido en la versión 2, que mira solo el frame del visor.
- **Pantallas nuevas tras el login (observadas por el usuario, 2026-12-06):**
  - **«Método de Autenticación»**: «Continuar con código seguro» o «Continuar sin código» («Acceso directo sin verificación adicional»). Explica el `mfaActivo` de la sesión 3. Hoy el doble factor es opcional; el robot elige «Continuar sin código». Si SUNAT lo vuelve obligatorio, el robot no puede entrar: `ErrorPortal` `mfa_obligatorio`, alerta y sin reintento.
  - **«Importante»**: «Tiene notificaciones pendientes de lectura en su Buzón electrónico» con «Ir al Buzón Electrónico» y «Ver más tarde». El robot elige «Ver más tarde». Además es una **señal de que hay no leídos**, útil para el contrato.
  - El contador de la carpeta («Buzón Notificaciones (N)») indica los no leídos; probablemente viene de `listarCarpetas`.
- **Sin no leídos para probar:** el 2026-12-06 ninguna empresa disponible tenía no leídos. No se pudo medir si listar marca.
- **«Salir»** hace un POST a `MenuInternet.htm` y vuelve al login.

## Qué decide cada resultado
- **Captcha** → se detienen 045 y 046 y se replantea (P-3).
- **Listar marca** → `listarMensajes` no puede usar la bandeja tal cual; 046 replantea la captura y RF-126.
- **Estimado mayor de 30 s** → 046 ajusta la frecuencia del plan o reparte la franja (riesgo aceptado en 023).
- **Capacidad de la ventana** → con los tiempos medidos, la 046 fija cuántos clientes caben por worker `sol` en 00:00–06:00 y cuándo agregar réplicas.
- **SOL no disponible de madrugada** → la 046 replantea la ventana.
- **Formulario y selectores** → `sol/selectores.ts` de la 045.
- **Visor JSON + detalle automático** → la 046 evalúa leer el listado con `listNotiMenPag` usando la sesión del navegador (modo híbrido), sin cargar el visor. Así nunca se dispara el detalle automático, y `obtenerDetalleNotiMen` queda solo para «Abrir» (023 P-1). Si se usa el visor, la regla es bloquear siempre `obtenerDetalleNotiMen`, `gendoc` y `bajarArchivo` al listar.
- **Pantallas intermedias** («Valida tus datos de contacto», retorno OAuth sin menú) → la 045 define una lista de pantallas conocidas que el robot cierra solo con botones que no cambian nada («Finalizar» del modal informativo, «Continuar sin confirmar»). Una pantalla desconocida da `ErrorPortal` `pantalla_desconocida`, sin reintento inmediato.
- **Iframe, JSON y paginación** → diseño de `listarMensajes` y del cursor en la 046.
