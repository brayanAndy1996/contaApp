# Spec 046 · Buzón SOL real

Estado: **aprobada** (2026-12-09; P-1 a P-6 con la recomendación y la puerta solo para el buzón). Plan: `plan.md` · tareas: `tasks.md`. Rama `spec/046-buzon-sol-real` desde `spec/045-sol-base` (045 hecha, **aún sin fusionar a `main`**: se fusiona 045 primero y luego se rebasa 046).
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
- [ ] CA-1 (selección): `mock` sigue por omisión (suites de 023, 024 y 045 verdes); `playwright` usa `PlaywrightSolPortal` para el buzón y `no_disponible` para 621 y emitidos. Con `NODE_ENV=production`, `playwright` sin la puerta de P-5 **no bloquea el arranque ni `SolAuth`** (la verificación real de claves de 045 sigue): el buzón queda en `ErrorPortal` `no_disponible` y se registra un aviso que nombra la variable, sin imprimir valores.
- [ ] CA-2 (fuente JSON): la captura devuelve los metadatos del JSON (`codMensaje`, asunto, fecha ISO `-05:00`, leído), del más reciente al más antiguo; los datos distintos que el falso pone en el DOM no aparecen.
- [ ] CA-3 (no marca, RF-126): tras 10 capturas con paginación completa, el falso registra **0** pedidos de detalle, `gendoc`, `bajarArchivo`, `consultarAlertas` u otro POST del visor, aunque el visor los dispare tras cada listado, y sus no leídos (incluido el primero de la lista) siguen no leídos.
- [ ] CA-4 (paginación y tope): ninguna llamada devuelve más de 200; con 450 mensajes, tres capturas los guardan todos sin huecos ni duplicados; si llegan 3 mensajes nuevos entre dos páginas, no hay huecos (solapamiento) ni duplicados; buzón vacío → página vacía y `siguiente = null`; un tope de páginas del portal por llamada corta la lectura.
- [ ] CA-5 (idempotencia): el mismo `codMensaje` repetido en una o varias capturas deja una fila; solo cambian leído en SUNAT y última captura; «Atendido» (024) no cambia.
- [ ] CA-6 (JSON hostil): respuesta sobre el tope, campos faltantes o de otro tipo, `__proto__`, `codMensaje` fuera de patrón o asunto con caracteres de control → `ErrorPortal` `formato` sin reintento (RNF-044) y nada guardado de esa página; fecha ilegible → U-1 de 023.
- [ ] CA-7 (sesión): una captura de 4 páginas hace **un** login y un «Salir»; el contexto se cierra también si falla; dos clientes nunca comparten sesión.
- [ ] CA-8 (`obtenerMensaje`, si P-1 = (b)): solo si el listado de la misma sesión lo da leído; un no leído → `ErrorPortal` `no_leido` sin ningún pedido de detalle; uno leído → texto plano, adjuntos con los topes de 023 y `marcaLeido = false`; el permiso de lectura vale para ese `codMensaje` una vez y el detalle automático de otro sigue bloqueado.
- [ ] CA-9 (errores): menú sin opción de buzón → `perfil_insuficiente` (P-6); visor que no carga o pantalla desconocida dentro del buzón → `pantalla_desconocida`; visor sin respuesta → `ErrorTransitorio`; «datos de contacto» que aparece tras el menú estable (O-5) se resuelve con su botón sin alerta falsa.
- [ ] CA-10 (ventana): con 00:00 y 360 min, la primera franja de 1 000 clientes cae en [00:00, 06:00) de Lima, repartida; cambiar la ventana en BD cambia el resultado sin reiniciar; la BD rechaza valores fuera de rango; CA-1 de 023 adaptado sigue verde.
- [ ] CA-11 (número de documento): una tabla de asuntos (formatos, tildes, ruido, sin número) da número o `null`; la bandeja filtra por él con el alcance de 024.
- [ ] CA-12 (secretos): canarios en RUC, usuario, clave, asunto, `codMensaje` y contenido no aparecen en errores, logs, `resultado` ni eventos; el contrato imprime solo conteos y tiempos.
- [ ] CA-13 (deuda): O-2 (worker `sol` + `playwright` + `con_ventana` sin `DISPLAY` → error de arranque), O-4 (`chromium.launch` espiado recibe `headless: false`), O-5, O-6 y O-7 con su prueba o cambio; O-3, R2-1, `maxContextos` y P-6 de 045 diferidos en «Fuera de alcance».
- [ ] CA-14 (contrato, lo corre el **usuario**): (a) listado con paginación de día y entre 00:00 y 06:00: tiempos y formas; (b) **puerta**: con un no leído real **que sea el más reciente**, autorización escrita del titular, dos capturas completas: mismo conjunto de no leídos (JSON) y mismo contador de carpeta antes y después; luego el usuario confirma en SOL, sin abrirlo, que sigue no leído; (c) si P-1 = (b), `obtenerMensaje` sobre un mensaje ya leído. Se anotan «Método de Autenticación» y «Ver más tarde» si aparecen.
- [ ] CA-15: suites tocadas, typecheck, lint y `db:migrate` ×2 en verde.
- [ ] Casos reales aplicables: ninguno de dinero.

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
- **Adversariales que fijan la descarga**: `buzon-p1-falso.adv` B2, `buzon-p1-r2.adv` R10 y `buzon-p1.adv` A7 (`archivo`) esperan `bajarArchivo` y quedan en rojo con este desvío: el adversario debe adaptarlos (0 descargas) o retirar el caso.
