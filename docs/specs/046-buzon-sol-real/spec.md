# Spec 046 · Buzón SOL real

Estado: **aprobada** (2026-12-09; revisión T14 2026-12-10: **aprobada con observaciones**, puerta de producción cerrada; P-1 a P-6 con la recomendación y la puerta solo para el buzón). Plan: `plan.md` · tareas: `tasks.md`. Rama `spec/046-buzon-sol-real` desde `spec/045-sol-base` (045 hecha, **aún sin fusionar a `main`**: se fusiona 045 primero y luego se rebasa 046).
Nivel de riesgo: **A**. Por 04 §2.1: (1) un leído en SUNAT hace correr plazos y una coactiva no capturada no avisa; (2) clave SOL en el navegador y mensajes de muchos estudios; (3) ninguno de los dos se nota sin comparar con SOL; (4) paginación, mensajes que llegan a mitad, ventana y sesiones por RUC.
Cubre: RF-120, RF-122, RF-123, RF-126 · HU-32, HU-33 · RNF-042, RNF-044 · deuda O-2 a O-7 de 045.

## Objetivo
Que `SOL_PORTAL=playwright` lea el buzón SOL real **sin marcar nada como leído en SUNAT**, programado en la ventana 00:00–06:00 de Lima, con una puerta que impide usarlo en producción hasta demostrar con un no leído real que listar no lo marca.

## Alcance
- **`PlaywrightSolPortal.listarMensajes`** en `packages/sunat-sol`, **modo híbrido JSON**: login de 045 › opción del buzón en el menú (nunca «Ir al Buzón Electrónico» del aviso) › visor en `iframe#iframeApplication` › se lee la **respuesta JSON de `listNotiMenPag`** que el visor ya pide; nunca el DOM de la bandeja. Paginación con el control «Siguiente» del visor, leyendo la respuesta de cada página.
- **ID** = `codMensaje` (idempotencia, 023 D-3); hasta 200 por llamada (023 P-5); cursor opaco con solapamiento de una página.
- **Guardas del visor** (lista blanca en `ol-ti-itvisornoti`): solo `visor/master`, `listNotiMenPag`, `ajax/listarCarpetas` y estáticos; todo lo demás (detalle, `gendoc*`, `bajarArchivo`, `consultarAlertas`, cualquier POST) se aborta, también el detalle automático tras cada listado.
- **Sesión por trabajo**: un login y un «Salir» por captura (método opcional `cerrarSesion` en el puerto). **`obtenerMensaje`** según P-1.
- **Número de documento** extraído del asunto (dominio puro), guardado y filtrable en la bandeja (P-4).
- **Ventana 00:00–06:00** configurable (inicio y duración); primera franja y desfase por cliente repartidos en toda la ventana (023 D-5).
- **Puerta de producción** (P-5) y **errores nuevos**: `formato` (JSON desconocido u hostil), `no_leido` (P-1), `perfil_insuficiente` (P-6).
- **Deuda de 045**: O-2, O-4, O-5, O-6 y O-7. **Prueba de contrato** ampliada (`SOL_CONTRATO=1`, fuera de CI).

## Fuera de alcance
- Abrir mensajes **no leídos** en SUNAT (P-1 (c)): solo tras la puerta y con nueva decisión del usuario.
- Escribir en SUNAT (responder, archivar, etiquetar). Carpetas personales y etiquetas (P-2).
- Declaraciones 621 y emitidos reales: siguen `no_disponible`.
- **Deuda diferida**: O-3 (el worker no activa el diagnóstico); R2-1 (se revisa en cada subida de Playwright); `maxContextos` fijo y presupuestos (P-6 de 045), con las métricas del contrato.
- Imagen del worker, Xvfb y canario diario en producción: spec de despliegue. Pantalla del superadmin para la ventana (P-3).
- Estado propio: sin cambios; «Atendido» (024) sigue independiente del leído en SUNAT.

## Criterios de aceptación
Contra un **SOL falso** con menú, visor, JSON y detalle automático, que marca leído un mensaje si recibe su detalle, `gendoc` o `bajarArchivo`:
- [x] CA-1 (selección): `mock` sigue por omisión (suites de 023, 024 y 045 verdes); `playwright` usa `PlaywrightSolPortal` para el buzón y `no_disponible` para 621 y emitidos. Con `NODE_ENV=production`, `playwright` sin la puerta de P-5 **no bloquea el arranque ni `SolAuth`** (la verificación real de claves de 045 sigue): el buzón queda en `ErrorPortal` `no_disponible` y se registra un aviso que nombra la variable, sin imprimir valores.
- [x] CA-2 (fuente JSON): la captura devuelve los metadatos del JSON (`codMensaje`, asunto, fecha ISO `-05:00`, leído), del más reciente al más antiguo; los datos distintos que el falso pone en el DOM no aparecen.
- [x] CA-3 (no marca, RF-126): tras 10 capturas con paginación completa, el falso registra **0** pedidos de detalle, `gendoc`, `bajarArchivo`, `consultarAlertas` u otro POST del visor, aunque el visor los dispare tras cada listado, y sus no leídos (incluido el primero de la lista) siguen no leídos.
- [x] CA-4 (paginación y tope): ninguna llamada devuelve más de 200; con 450 mensajes, tres capturas los guardan todos sin huecos ni duplicados; si llegan 3 mensajes nuevos entre dos páginas, no hay huecos (solapamiento) ni duplicados; buzón vacío → página vacía y `siguiente = null`; un tope de páginas del portal por llamada corta la lectura.
- [x] CA-5 (idempotencia): el mismo `codMensaje` repetido en una o varias capturas deja una fila; solo cambian leído en SUNAT y última captura; «Atendido» (024) no cambia.
- [x] CA-6 (JSON hostil): respuesta sobre el tope, campos faltantes o de otro tipo, `__proto__`, `codMensaje` fuera de patrón o asunto con caracteres de control → `ErrorPortal` `formato` sin reintento (RNF-044) y nada guardado de esa página; fecha ilegible → U-1 de 023.
- [x] CA-7 (sesión): una captura de 4 páginas hace **un** login y un «Salir»; el contexto se cierra también si falla; dos clientes nunca comparten sesión.
- [x] CA-8 (`obtenerMensaje`, si P-1 = (b)): solo si el listado de la misma sesión lo da leído; un no leído → `ErrorPortal` `no_leido` sin ningún pedido de detalle; uno leído → texto plano, adjuntos con los topes de 023 y `marcaLeido = false`; el permiso de lectura vale para ese `codMensaje` una vez y el detalle automático de otro sigue bloqueado. **Desvío aceptado (T13/T14)**: adjuntos solo como metadatos (`descargable: false`), sin `bajarArchivo`.
- [x] CA-9 (errores): menú sin opción de buzón → `perfil_insuficiente` (P-6); visor que no carga o pantalla desconocida dentro del buzón → `pantalla_desconocida`; visor sin respuesta → `ErrorTransitorio`; «datos de contacto» que aparece tras el menú estable (O-5) se resuelve con su botón sin alerta falsa.
- [x] CA-10 (ventana): con 00:00 y 360 min, la primera franja de 1 000 clientes cae en [00:00, 06:00) de Lima, repartida; cambiar la ventana en BD cambia el resultado sin reiniciar; la BD rechaza valores fuera de rango; CA-1 de 023 adaptado sigue verde.
- [x] CA-11 (número de documento): una tabla de asuntos (formatos, tildes, ruido, sin número) da número o `null`; la bandeja filtra por él con el alcance de 024.
- [x] CA-12 (secretos): canarios en RUC, usuario, clave, asunto, `codMensaje` y contenido no aparecen en errores, logs, `resultado` ni eventos; el contrato imprime solo conteos y tiempos.
- [x] CA-13 (deuda): O-2 (worker `sol` + `playwright` + `con_ventana` sin `DISPLAY` → error de arranque), O-4 (`chromium.launch` espiado recibe `headless: false`), O-5, O-6 y O-7 con su prueba o cambio; O-3, R2-1, `maxContextos` y P-6 de 045 diferidos en «Fuera de alcance».
- [ ] CA-14 (contrato, lo corre el **usuario**): (a) listado con paginación de día y entre 00:00 y 06:00: tiempos y formas; (b) **puerta**: con un no leído real **que sea el más reciente**, autorización escrita del titular, dos capturas completas: mismo conjunto de no leídos (JSON) y mismo contador de carpeta antes y después; luego el usuario confirma en SOL, sin abrirlo, que sigue no leído; (c) si P-1 = (b), `obtenerMensaje` sobre un mensaje ya leído. Se anotan «Método de Autenticación» y «Ver más tarde» si aparecen.
- [x] CA-15: suites tocadas, typecheck, lint y `db:migrate` ×2 en verde.
- [x] Casos reales aplicables: ninguno de dinero.

## Dependencias
- Specs: 045 (sesión, guardas, pool, contrato), 023 (contrato `SolPortal`, captura, programador), 024 (bandeja, «Atendido»), 008 (cola `sol`, lock por RUC, reintentos). Migración desde **0100**.
- Externas: clave SOL del usuario; un no leído real de un cliente con autorización escrita (puerta).

## Preguntas abiertas

**Decisión del usuario (2026-12-09): se aprueban P-1 a P-6 con la recomendación; P-5 con el cambio de que la puerta bloquea solo el buzón.** (recomendación entre corchetes)
- **P-1 · Contenido (`obtenerMensaje`)**: (a) fuera de 046, «Abrir» falla con `no_disponible`; (b) solo mensajes que SUNAT ya da por leídos, con permiso de una sola lectura por `codMensaje`; (c) también no leídos bajo acción explícita, con `marcaLeido` honesto (023 P-1). [(b): da el contenido sin riesgo de marcar; (c) solo tras la puerta y con nueva decisión. Si el contrato no permite atar `gendoc`/`bajarArchivo` al mensaje autorizado, se cae a (a).]
- **P-2 · Qué se captura**: [las bandejas de notificaciones y de mensajes (`tipoMsj`) que ofrece el visor; carpetas personales y etiquetas fuera. Se confirma con el contrato.]
- **P-3 · Ventana configurable**: [columnas en `buzon_programacion` que el superadmin cambia por SQL documentado; pantalla aparte.]
- **P-4 · Tipo y número de documento**: [`codigoTipo = null` hasta mapear los códigos reales con el contrato (clasificación por asunto de 023 D-7, la duda es crítica); número de documento en columna nueva, visible y filtrable en la bandeja.]
- **P-5 · Cómo se abre la puerta**: variable `SOL_PUERTA_BUZON` con la fecha del acta en `resultados.md`. **Decisión del usuario (2026-12-09): la puerta bloquea solo el buzón.** Sin ella, en producción con `playwright` el buzón responde `no_disponible` y `SolAuth` real sigue activo.
- **P-6 · Usuario sin opción de buzón**: [`ErrorPortal` `perfil_insuficiente`, sin reintento ni cambio de estado de la credencial, y aviso al responsable (como `mfa_obligatorio`).]

## Pendientes para la revisión (T13 → T14)
- **CA-8, adjuntos (desvío)**: en SOL real (corrida `leer` del 2026-12-10) los adjuntos vienen en `listAttach` del detalle, pero la forma real del pedido de descarga (`bajarArchivo`) no se conoce. En 046 `obtenerMensaje` devuelve los adjuntos **solo como metadatos** (`descargable: false`, nombre, `numId`, tamaño declarado) y **nunca pide `bajarArchivo`** (el permiso de lectura no lo autoriza); el worker no los guarda. Debe resolverse (forma real de la descarga, o motivo de omisión `no_descargable` en BD/`shared`/frontend) antes de abrir la puerta en producción. Detalle en `resultados.md` § «Ajuste tras la corrida 5».
- **Adversariales que fijan la descarga**: ~~`buzon-p1-falso.adv` B2, `buzon-p1-r2.adv` R10 y `buzon-p1.adv` A7 (`archivo`) esperan `bajarArchivo` y quedan en rojo~~. **Resuelto** (ronda T13, `adversarial.md`): reescritos con el invariante «0 `bajarArchivo`» y nuevos D1–D7; T13-H1/H2 corregidos.

## Revisión T14 (arquitecto, 2026-12-10)

**Veredicto: aprobada con observaciones** para fusionar con la puerta cerrada. **No** habilita producción: `SOL_PUERTA_BUZON` sigue sin fijarse.

**Evidencia (HEAD `4645e1f2`)**: `sunat-sol` 522/522 ×2 (34 archivos, sin `it.fails`); `sunat` 1 023; `apps/worker` 873; `apps/backend` unidad 1 741; `domain` 4 170 (+3 todo); `db` 2 703 y `--mode int src/buzon` 253 (PostgreSQL 16 local); `tests/aislamiento` `buzon-*` 276; `shared` 4 716; `frontend` 2 146; build, `pnpm typecheck` (24) y `pnpm lint` (14) verdes; `db:migrate` ×2 sin cambios la segunda vez.

| CA | Estado tras T13 |
|---|---|
| CA-1, CA-4, CA-5, CA-7, CA-9 a CA-13, CA-15 | Cumplidos (`verificacion.md`; suites de arriba). O-6 de CA-13: basta la prueba `boton_cambiado` de 045 (no observable por el puerto). |
| CA-2, CA-3, CA-6 | Cumplidos, ahora con la forma **real** (`rows`, `codMensaje` numérico canónico, `indEstado` 1 = leído confirmado con los contadores del visor, falla cerrado). SOL real: `listar` sin ninguna lectura y contadores del visor iguales. |
| CA-8 | **Cumplido con desvío aceptado**: leído → contenido (`msjMensaje` + gendoc usable), `marcaLeido=false`, permiso de una vez; `updateLeido:true` → `marcado_por_sunat`. Adjuntos **solo metadatos** (`descargable:false`), sin `bajarArchivo` (forma real desconocida). |
| CA-14 | (c) `leer` favorable en SOL real. (a) favorable **de día**; falta la corrida entre 00:00 y 06:00. (b) `puerta` **pendiente** (no leído real + autorización escrita). |

Sin debilitamiento por T13: la lista blanca del visor, la regla de lecturas y la cadena permiso/boleto no cambiaron; `autorizarLectura` rechaza `bajarArchivo` siempre; la CSP `sandbox` sin descargas falla cerrado (documento ilegible = no carga); la lectura propia corre en un mundo aislado y sigue pasando por `route` y CDP con el frame exacto; `serviceWorkers: "block"`. H11 intacto (`botonExacto` para la opción del menú; «siguiente» y bandejas son una excepción acotada: exactamente uno, id/`name` o clases exactas, visible y habilitado, dentro del visor con guardas). `codUsuario`/`nombUsuario` nunca se leen (`leerDetalle`) y el filtro del contrato los trata como credenciales. CLAUDE.md: backend y frontend sin `sunat-sol`; sin `console.*`; `withTenant` y RLS sin cambios; sin dinero.

**Observaciones (defectos de código, no se corrigen aquí)**
- **T14-1 · media**: `obtenerMensaje` recorre todas las páginas de las dos bandejas con tope `maxPaginasPortal` (20 × 25 = 500 por bandeja); si una bandeja tiene más, lanza `ErrorTransitorioSol("timeout")` **determinista**: «Abrir» nunca funciona en esos buzones y cada reintento es un login más en SOL. Debe ser un error sin reintento (o un tope propio del recorrido) antes de producción.
- **T14-2 · media**: en el listado real `adjuntos` sale siempre `[]` aunque `cantidadArchAdj` se lee (el puerto no tiene un conteo sin nombres), así que `adjuntos_declarados` queda en 0; y «Abrir» descarta los adjuntos `descargable:false`. En SOL real el usuario no ve que una notificación trae adjuntos, y un mensaje abierto no se reabre. Va con la decisión de adjuntos.
- **T14-3 · baja**: `marcado_por_sunat` (la única señal en producción de que la regla de leído falló) llega como `portal_cambio` genérico, igual que `perfil_insuficiente` y `mfa_obligatorio`; conviene una alerta propia antes de abrir la puerta.
- **T14-4 · baja**: `RUTAS_VISOR.permitidas` incluye `estaticos/visor.js|css`, rutas del SOL falso; confirmar con las líneas `buzon abortado motivo=visor` de SOL real y dejar solo las reales.
- **T14-5 · baja (pruebas)**: D4 (y la parte de golpe de D1) se disparaban desde el `fetch` del frame, que la lectura propia ya no usa: siguen verdes sin atacar. Re-armar con disparador por tiempo o por la red (la ventana sigue cubierta por A1–A3, R8–R10).

**Estado de las observaciones (2026-12-10, `fix: hallazgos de la revisión T14 (046)`)**

| Hallazgo | Estado | Corrección y evidencia |
|---|---|---|
| T14-1 | Corregido | `recorrer` lanza `ErrorPortalSol("buzon_demasiado_grande")` (clase `portal`: 008 no reintenta, ningún login más) si una bandeja pasa de `maxPaginasPortal`; R2-H2 intacta (nunca se abre sin recorrer todo). `buzon-tope-paginas.spec.ts`: SOL falso con 510 notificaciones y el tope por omisión (se pide hasta la página 20 y nada más, ninguna lectura, un login y «Salir») y el borde (30 con 3 × 10 abre; 31 no). En el panel sale como `portal_cambio` (sin motivo propio). |
| T14-2 | Abierto | Espera la decisión de adjuntos del usuario. |
| T14-3 | Corregido | `ErrorMarcadoSol` (ya no es un `ErrorPortal`): clase `marcado`, motivo propio `marcado_por_sunat`, `detalle` literal igual. Cadena: `ClaseError`/`MotivoSunat` (`sire-archivo`), `SIN_REINTENTO` (`queue`: termina sin reintento), `MOTIVOS_TRABAJO` (`shared`, prueba de la lista exacta actualizada), `job_registro_motivo_valido` (migración `0101_buzon_sol_motivo_marcado`; `regla_importacion` no cambia: nunca termina así) y textos del panel de trabajos, notificaciones, auditoría, compras y ventas («SUNAT marcó el mensaje como leído al abrirlo…»). |
| T14-4 | Corregido | `RUTAS_VISOR.permitidas` queda solo con `visor/master`, `visor/listNotiMenPag` y `visor/ajax/listarCarpetas` (las de SOL real). Los estáticos del SOL falso y del visor hostil pasan a `/sintetico/estaticos/visor.js|css`, fuera del ámbito; `buzon-guardas.spec.ts` comprueba que los de dentro del ámbito ahora se abortan. |
| T14-5 | Corregido | D1 y D4 (`buzon-p1.adv.spec.ts`) se disparan por la red: el servidor abre la ventana al recibir el detalle de X (lento) y la cierra al responder su `gendoc` (lento); el frame sondea `/adv/senal` y golpea 1,5 s. Cada vuelta avisa en `/adv/golpe` y la prueba exige avisos con la ventana abierta (`enVentana > 0`). D1 suma un `gendoc` de X desde el frame. Verdes con el código actual. D5/D6 esperan `ErrorMarcadoSol` (T14-3). `window.open` sale de D4 a D4b (`skip`, ver T14-6). |
| T14-6 (nuevo, robustez) | Corregido | Defensa en dos capas (decisión del orquestador). **`sunat-sol`**: el pool vigila `crash` de cada página del contexto, la marca caída y retira el navegador (se cierra al quedar sin trabajos; el siguiente trabajo lanza otro); la sesión del portal vigila caída, cierre de página/contexto y desconexión (`vigilarMuerte`) y la llamada en curso se rechaza en ese momento con `ErrorTransitorioSol("navegador")` (un `selector`/`pantalla_desconocida`/transitorio con la sesión muerta pasa a `navegador`; marcado, no leído y datos se conservan), sin «Salir» ni inventario sobre una página muerta; `paginaMuerta` (cerrada, caída o navegador desconectado) reemplaza a `isClosed()` en sesión y visor, y «Target crashed» se traduce a `navegador`. Popups: el script de arranque anula `window.open` (devuelve `null`) y toda página nueva del contexto que no sea la de la sesión se cierra al nacer (sus pedidos siguen por las guardas). `buzon-renderer-caido.spec.ts`: `Page.crash` (CDP) al llegar el detalle de X → `navegador` sin esperar el presupuesto, nada de Y, otro navegador para el trabajo siguiente y ningún rechazo sin manejar; `window.open` devuelve `null` y no queda otra página. **`apps/worker`**: `instalarManejadorRechazos` (en `main.ts`, antes de Nest) registra `rechazo_sin_manejar` con la clase del error y el total (nunca `message`/`stack`) y el proceso sigue; `uncaughtException` sin cambios (política de Node: registra y sale; el repo no tiene otra). `rechazos.spec.ts` (proceso real sin los oyentes de vitest, sin fuga del texto). D4b activa: `buzon-p1.adv.spec.ts` ×5 verde (35/35). |

**Deuda conocida (evaluada)**: cursor HMAC con clave en memoria del proceso: correcto mientras el worker encadene cursores dentro de un trabajo (en BD solo la marca de relleno); si se reanuda entre procesos, clave como secreto. `maxContextos` fijo, O-3 y R2-1: diferidos (fuera de alcance), sin riesgo nuevo por 046. Backend 409 `no_leido` depende de `SOL_PORTAL` igual en backend y worker (documentado; la defensa final es el portal).

**Para abrir la puerta de producción** (todo antes de fijar `SOL_PUERTA_BUZON`): (1) CA-14 (b) `puerta` favorable con autorización escrita y confirmación en SOL, con acta en `resultados.md`; (2) CA-14 (a) `listar` entre 00:00 y 06:00 (si falla, mover la ventana por SQL, P-3); (3) decisión de adjuntos (forma real de `bajarArchivo` o `no_descargable` visible en BD/`shared`/frontend) y T14-2; (4) T14-1 y T14-3 (corregidos); (5) T14-4 y T14-5 (corregidos); (6) spec de despliegue (Xvfb, imagen, canario).
