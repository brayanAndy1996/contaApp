# 046 · Resultados de la prueba de contrato contra SOL real (T13)

Solo formas (nombres y tipos), conteos y tiempos; ningún RUC, usuario, clave, código de mensaje, asunto, fecha ni URL con valores. Corridas del usuario en Windows con Edge (`SOL_CONTRATO_CANAL=msedge`, con ventana).

| # | Fecha | Modo | Resultado | Qué mostró | Cambio |
|---|---|---|---|---|---|
| 1 | 2026-12-09 | `listar` | `ErrorTransitorioSol` `timeout` | Login, intermedias y opción de cabecera `a#aOpcionBuzon` OK; el visor cargó (`iframe#iframeApplication`). Las guardas abortaron `POST consultarAlertas` y el detalle automático (`obtenerDetalleNotiMen`, motivo lectura): **ninguna lectura llegó a SUNAT**. El JSON real no tenía la forma del SOL falso (abajo) y la respuesta del listado no se asoció a la acción. | T13: parser de la forma real, asociación tolerante de la respuesta, diagnóstico de valores e inventario del visor |
| 2 | 2026-12-09 | `listar` (datos del usuario) | — (información para el ajuste) | Al abrir el visor carga sola la bandeja `tipoMsj=2` (`codCarpeta=00`, `page=1`): `total`=3 (páginas), `records`=58 (mensajes), 25 filas por página; `indEstado` 0:1, 1:24 en la página 1 y el visor dice «Buzón Notificaciones (1)» → **`indEstado` 1 = leído**. HTML real de bandejas (`a#aListNoti` `name="Buzón Notificaciones"` → `fListarNotiMen(2,'00',…)`; `a#aListMen` `name="Buzón Mensajes"` → `fListarNotiMen(1,'00',…)`; contador «(n)» en `span.count-noti` / `span.count-mensj`) y de paginación (`span.cant-correo` «1-25 de 58», `button.lastCorreo` / `button.nextCorreo` sin texto). | T13 (ajuste 2): bandejas, paginación y leído confirmados (abajo) |
| 3 | 2026-12-09 | `listar` | OK | 77 mensajes (bandeja 2: 58 en 3 páginas; bandeja 1: 19), 10 no leídos (= contadores «(1)» y «(9)» del visor), `lecturas_del_visor` 0. Pero casi todas las líneas `diag`/`buzon abortado` salieron «omitidas» (filtro sobrecoincidente) y `contador_visor notificaciones=no_visto mensajes=9` (leído al final, tras cambiar a la bandeja 1). | T13 (ajuste 3): filtro de salida y contadores al entrar |
| 4 | 2026-12-09 | `leer` | `ErrorPortalSol` `formato` tras 11,7 s | 9 listados (4 de la captura, 4 del recorrido R2-H2, 1 de la confirmación H3); conteos de `indEstado` sin cambios (0 sigue en 10): **nada se marcó leído**. No se supo el paso ni la forma del detalle (sin líneas de lectura; `diag` omitidas). En la ventana: «abriendo mensaje por mensaje y después se cerró» (explicación abajo). | T13 (ajuste 3): diagnóstico de `leer` |
| 5 | 2026-12-10 | `leer` | `ErrorPortalSol` `formato`, `paso_del_fallo=parseo_detalle` | Se pidió **un** detalle (el del mensaje autorizado, ya leído): `GET obtenerDetalleNotiMen` (`tipoMsj`, `codigoMensaje`), 200, `application/json`, ~1,7 KB; 0 contenido, 0 archivo. Los 9 detalles automáticos del visor y 19 `consultarAlertas` se abortaron; contadores del visor (1) y (9) iguales después: **nada se marcó leído**. Forma real del detalle (abajo): no trae `codError` ni `adjuntos`; el contenido viene en `msjMensaje`, los adjuntos en `listAttach`, `updateLeido: false`, y trae RUC y nombre del titular (`codUsuario`, `nombUsuario`). | T13 (ajuste 4): parser de la forma real; sin descarga de adjuntos en 046 |
| 6 | 2026-12-19 | `puerta` | No concluyente (sin lecturas) | 74 mensajes (bandeja 2: 58; bandeja 1: 16 de 19 declarados), 6 no leídos, el más reciente leído → paró antes de la 2.ª captura. 4 lecturas del visor abortadas (una por listado), `lecturas_del_visor` 0, contador Mensajes 5 = 5. `contador_visor notificaciones=no_visto`. | Spec 048: objetivo = lo que el visor intenta abrir; diagnóstico de contador y de filas faltantes |
| 7 | 2026-12-21 | `puerta` (048) | No concluyente (sin lecturas) | 74 mensajes, 6 no leídos; el visor intentó abrir 4 (el primero de cada listado) y los 4 ya estaban leídos → paró antes de la 2.ª captura. `lecturas_del_visor` 0. Contador Notificaciones: el span existe pero está vacío y oculto (`visible=no texto_forma=vacio`). Mensajes: `faltan=3`, `vigencia_dias_min=10` (Notificaciones ~35 000 días). | Esperar un no leído que sea el primero de un listado (llega un mensaje nuevo); CA-7 de 048 resuelto |

Tiempos de la corrida 1: no reportados en detalle (se anotarán con la corrida 2).

## Forma real (corrida 1)

`GET …/visor/listNotiMenPag` → objeto:

| Campo | Tipo |
|---|---|
| `estadoRespuesta` | null |
| `page` | null |
| `startPage`, `endPage`, `total`, `records` | number |
| `rows` | array (25 por página) |

Cada fila de `rows`: `numPag` number · `codMensaje` number (distinto por fila) · `indEstado` number (2 valores distintos en la página) · `indDesta` number · `indUrg` number · `fecVigencia` string · `indTipmsj` number · `desAsunto` string · `fecEnvio` string · `fecPublica` string · `codUsremisor` string · `indTexto` number · `indTipgen` number · `codDepen` null|string · `indAviso` number · `cantidadArchAdj` number · `codEtiqueta` string · `indMensaje` number · `codCarpeta` null · `numRuc` null.

`GET …/visor/ajax/listarCarpetas` → arreglo de 2 `{ codCarpeta: string, codMensaje: number, numRuc: null, nomCarpeta: string, codUsumodif: null, codUsuregis: null, cantMensajes: number }`.

## Decisiones de T13 (corrida 1; las marcadas se confirmaron con la corrida 2)

- **Leído**: `indEstado === INDICADOR_LEIDO` (provisional `1`, **[sin confirmar]**), falla cerrado (cualquier otro valor o tipo = no leído; sin el campo = `formato`). Con `INDICADOR_LEIDO_CONFIRMADO=false`, `obtenerMensaje` responde `no_disponible` sin login; el listado funciona.
- **Código**: `codMensaje` numérico entero positivo → texto canónico (misma regla H2 que el texto).
- **Fecha**: `fecPublica` (publicación/depósito en el buzón, la que cuenta para la notificación); `fecEnvio` no se usa. Formato esperado `dd/MM/yyyy HH:mm:ss` [I]; si es otro, la fecha sale tal como vino.
- **Remitente**: `codUsremisor` [I]. **Adjuntos**: `cantidadArchAdj` (conteo; nombres solo con el detalle, P-1).
- **Paginación**: última página si no hay filas o `página ≥ total` (convención jqGrid: `total` = páginas, `records` = registros) [I]. «Siguiente» y las pestañas «Notificaciones»/«Mensajes» siguen [I].
- **Respuesta ↔ acción**: la primera respuesta del listado tras la acción, salvo que su URL la contradiga (`tipoMsj` 1/2 u otro `page` entero positivo).

## Qué confirmar en la corrida 2 (`listar`)

Líneas nuevas del contrato: `captura N listado n=…` (parámetros cortos de la URL, `total`/`records`/`startPage`/`endPage`, filas, leídos con el valor provisional, orden de `fecPublica` y `fecEnvio`), `valores listNotiMenPag campo=… valores=…` (conteo por valor de los campos cortos, p. ej. `indEstado`), `patrones_fecha=…` (dígitos → 9), `valores listarCarpetas … rotulos=…` (`nomCarpeta`) y, si el visor falla, `diag … tipo=inventario causa=visor iframe=iframeApplication` con sus clicables (rótulos de paginación y números de página cortos).

## Verificación local tras T13 (SOL falso con la forma real)

`sunat-sol` 435/435 ×2 (incluidas todas las `*.adv.spec.ts`), `apps/worker` 871/871; build, typecheck y lint de ambos. El contrato (`listar` y `leer`) corrido contra el SOL falso con canarios en RUC, usuario, clave y asunto: 0 apariciones; `listar` completa (33 mensajes, 2 bandejas, `lecturas_del_visor` 0); `leer` termina en `no_disponible` sin abrir nada; con el visor colgado, `timeout` e inventario `causa=visor` del frame `iframeApplication`.

## Ajuste tras la corrida 2 (T13, confirmado en SOL real)

- **Leído confirmado**: `INDICADOR_LEIDO = 1`, `INDICADOR_LEIDO_CONFIRMADO = true` (P-1 abierto). Sigue fallando cerrado: cualquier otro valor o tipo = no leído; sin el campo = `formato`. El cerrojo `no_disponible` queda en el código y se prueba forzando `false` (`buzon-leido-sin-confirmar.spec.ts`); las 4 pruebas que lo forzaban a `true` ya no usan `vi.mock`.
- **Bandejas**: notificaciones = `tipoMsj` **2** (`a#aListNoti`), mensajes = `tipoMsj` **1** (`a#aListMen`); por id exacto y atributo `name` exacto (el texto trae el contador), exactamente uno cada uno. Orden de lectura: primero la 2 (la que el visor ya cargó al abrir), luego la 1, mezclando por fecha.
- **Siguiente página**: `button.nextCorreo` en el frame del visor, exactamente uno, visible, habilitado y con las clases exactas `btn fa fa-chevron-right nextCorreo` (excepción documentada a «botón por texto visible»: no tiene texto). Fin de bandeja: `page ≥ total` o página sin filas (`cant-correo` no se usa).
- **Contador para `puerta`**: el número de `span.count-noti` / `span.count-mensj` del visor, leído antes del «Salir» (línea `contador_visor notificaciones=N mensajes=M`); ya no se busca «no leído» en `listarCarpetas` (solo se imprime su forma).
- **SOL falso**: replica ids, `name`, icono, contador «(n)», `fListarNotiMen(2|1,'00',…)`, `cant-correo`, botones sin texto y la carga inicial de la bandeja 2 (`FORMAS.md`, marcado confirmado). Prueba nueva `buzon-controles.spec.ts`: orden 2→1 con paso de página por `nextCorreo`; dos `nextCorreo`, una clase de más, otro `name` o id repetido → `pantalla_desconocida` sin pulsar nada.

### Verificación local (ajuste 2)

`sunat-sol` 441/441 ×2 (incluidas todas las `*.adv.spec.ts` de 045 y 046), `apps/worker` 871/871; build, typecheck y lint de ambos. Contrato contra el SOL falso (30 notificaciones, 4 mensajes, 3 no leídos; canarios en RUC, usuario, clave, asuntos y códigos de mensaje), con `SOL_CONTRATO_AUTORIZACION` en `puerta`: `listar` OK (34 mensajes, bandejas 2 y 1, `contador_visor notificaciones=2 mensajes=1`, `lecturas_del_visor` 0); `leer` OK (un leído, `detalle=1 contenido=1`, `marcaLeido=false`); `puerta` **FAVORABLE** (conjunto y contadores del visor iguales). **0 canarios** en la salida y **0 mensajes marcados** leídos en el falso.

Pendiente del usuario: `listar` de madrugada (CA-14 a), `leer` (c) y `puerta` (b) contra SOL real.

## Ajuste tras las corridas 3 y 4 (T13)

**Qué era «abriendo mensaje por mensaje» (corrida 4).** El portal NO pulsa filas: en el visor solo pulsa la opción del menú
(`a#aOpcionBuzon`), las pestañas de bandeja (`a#aListNoti` / `a#aListMen`) y la flecha `button.nextCorreo`
(`Visor.accion` es el único `click`; `obtenerMensaje` → `recorrer` → `confirmar` usan solo `Visor.irA`, que navega con
pestañas y flechas). Lo que se ve es el **propio visor de SOL**: tras CADA listado selecciona el primer mensaje de la página
e intenta abrirlo (pide `obtenerDetalleNotiMen` y carga `gendoc` en el panel de lectura). En `leer` hubo 9 listados
(captura, recorrido de las dos bandejas y página fresca de la confirmación), así que el visor «abrió» 9 veces el primero
de distintas páginas; las guardas abortaron esos detalles y contenidos (motivo `lectura`), por eso nada cambió en
`indEstado`. La lectura autorizada del mensaje objetivo es un `fetch` en segundo plano dentro del frame (no se ve en la
ventana). Al fallar (`formato`), el portal hizo «Salir» y cerró el contexto: «después se cerró». Prueba nueva contra el SOL
falso (`buzon-leer-t13.spec.ts`), con filas pulsables como en SOL real (`clicFila`): en `leer` 0 clics en filas y la
única lectura que llega es la del mensaje autorizado (detalle + contenido [+ archivos]); los detalles automáticos del visor
se abortan.

**Cambios.**
- **Filtro de salida** (`test/contrato-salida.ts`, probado con canarios en `contrato-salida.spec.ts`): credenciales
  siempre; del buzón solo códigos de 5+ dígitos y asuntos/nombres de adjunto de 8+ caracteres; nunca remitentes
  (`codUsremisor`) ni valores que sean parte de hosts, rutas o nombres de campo de SUNAT (fijos o vistos en el
  diagnóstico). Antes, un remitente como «SUNAT» omitía toda línea con `…sunat.gob.pe`.
- **`leer` imprime siempre** (también si falla): `leer lecturas_del_visor detalle=… contenido=… archivo=…`,
  `leer paso_del_fallo=…` (nuevo evento de diagnóstico `fallo_lectura` con `paso`: `sesion`, `validar`, `buscar`,
  `confirmar`, `autorizar`, `detalle`, `parseo_detalle`, `contenido`, `archivo`), `leer respuesta_lectura recurso=…
  metodo=… params=<nombres> estado=… content_type=… bytes=… cuerpo=json|html|texto|binario|vacio` y la forma del JSON de
  `obtenerDetalleNotiMen` (líneas `forma`/`valores obtenerDetalleNotiMen`, mismos criterios que `listNotiMenPag`).
- **Contadores del visor**: `span.count-noti` / `span.count-mensj` se vigilan desde la primera respuesta del visor (antes de
  cambiar de bandeja); `contador_visor` usa el de la entrada y muestra `al_entrar` y `al_final`. `puerta` compara los de
  la entrada.

**Qué mirar en la corrida 5 (`leer`).** `leer paso_del_fallo`; si es `parseo_detalle`, las líneas `forma
obtenerDetalleNotiMen` dan la forma real (el parser actual espera `codError` 0, `codMensaje` y `adjuntos[{codArchivo,
nomArchivo}]`, que es la forma del SOL falso [I]); si es `detalle`, el `estado`/`content_type` de `respuesta_lectura`.
Comparar además `buzon abortado … motivo=lectura … ruta=/*/visor/* params=… metodo=…` (cómo pide el propio visor su
detalle) con el `metodo`/`params` de nuestra lectura.

### Verificación local (ajuste 3)

`sunat-sol` verde ×2 (incluidas todas las `*.adv.spec.ts`), `apps/worker` verde; build, typecheck y lint. Contrato contra
el SOL falso (canarios en RUC, usuario, clave, asuntos y contenido): `listar` OK con `contador_visor … al_entrar …` y las
líneas `buzon abortado` visibles; `leer` OK; `leer` con un detalle de otra forma: `FALLO … formato`, `paso_del_fallo=
parseo_detalle`, `respuesta_lectura recurso=detalle … estado=200 content_type=application/json … cuerpo=json` y la forma
del detalle; 0 canarios en la salida, 0 marcados y 0 clics en filas en el falso.

## Forma real del detalle (corrida 5, 2026-12-10)

`GET …/visor/obtenerDetalleNotiMen?tipoMsj&codigoMensaje` → objeto (solo nombres y tipos): `codMensaje` null · `indTipmsj` null · `desAsunto` null · **`msjMensaje` string** · `codUsremisor` null · `indTexto` string ("3") · **`codUsuario` string (11 dígitos: el RUC, sensible)** · **`nombUsuario` string (sensible)** · `indEstado`, `fecEnvio`, `fecLectura`, `fecEliminado`, `fecVigencia` null · `tipoDestino` 0 · `objDestino` null · **`listAttach`** array de 2 (`codMensaje` null, `codArchivo` null|number, `nomArchivo` null|string, `nomAdjunto` null, `cntTamarch` null|number, `numId` null|number, `indMensaje` "2"|"3", `numEcm` "", …): uno con nombre/tamaño/`numId` y otro casi vacío · `archivoAdjunto` false · `indTipGen`, `fecPublica`, `indAlerta`, `msjAdicional`, `nombreEmisor`, `registroEmisor`, `mailEmisor`, `codTipnotif` null · `codDepen` string · `indAviso` null · **`updateLeido` boolean (false)** · **`url` string** · `indDesta`, `indUrg`, `sistema` 0 · `countNotiMen` [0, 9, 0] · `codTipos` ["00","01","00"].

## Ajuste tras la corrida 5 (T13)

- **Parser del detalle** (`leerDetalle`): contenido = `msjMensaje` (texto/HTML no confiable: el worker lo pasa a texto plano; nunca se ejecuta) y, si la `url` es **usable**, el documento de esa URL (gendoc) con el permiso de una sola vez. Usable (`clasificarUrlContenido`) = mismo origen que el visor (sus cookies), host `*.sunat.gob.pe` por HTTPS (127.0.0.1 solo con el visor de pruebas), ruta exacta `/cl-ti-iagenerador/gendocS1Alias` y un solo `codigoMensaje` igual al pedido, sin parámetros que nombren otra lectura. Cualquier otra `url` no se pide (queda `msjMensaje`). Sin `msjMensaje` y sin `url` usable → `formato`. Metadatos (asunto, fecha, remitente) siguen viniendo del listado. Falla cerrado (`formato`) si falta `updateLeido` o no es booleano, o si `msjMensaje`/`url`/`listAttach` no tienen forma.
- **Titular**: `codUsuario`/`nombUsuario` nunca se leen, guardan, devuelven ni imprimen (prueba con canarios en el falso: resultado, errores, consola y eventos).
- **ALERTA `updateLeido: true`**: `ErrorPortalSol("marcado_por_sunat")` (clase `portal`, sin reintento), sin pedir el contenido, `fallo_lectura` en `parseo_detalle`, sesión cerrada. Con un leído viene `false` (como en la corrida 5).
- **Adjuntos sin descarga (pendiente)**: de `listAttach`, solo los elementos con `nomArchivo` no vacío → `{ idSunat: numId (vacío si falta), nombre, descargable: false, tamanoKb: cntTamarch }` (variante nueva de `AdjuntoSol` en el puerto). **`bajarArchivo` no se pide en 046**: no conocemos la forma real de ese pedido. El permiso de lectura nunca lo autoriza (visor y `autorizarLectura`). El worker no guarda ni cuenta esos adjuntos (023 no tiene un motivo de omisión para «no descargable»). **Pendiente (antes de abrir la puerta en producción)**: conocer la forma real de `bajarArchivo` (o decidir guardar los metadatos con un motivo `no_descargable`: migración, `shared` y frontend), porque un mensaje abierto ya no se vuelve a abrir y sus adjuntos quedarían sin registrar.
- **Contrato `leer`**: imprime `leer detalle updateLeido=… adjuntos_con_nombre=… msjMensaje_bytes=… countNotiMen=[…] url_contenido=<clase>` y `leer mensaje … contenido_bytes=… no_descargables=…`; `archivo` debe ser 0; `ALERTA` con `updateLeido=true` o `marcado_por_sunat`. El filtro trata `codUsuario`/`nombUsuario` como credenciales en cuanto los ve (3+ caracteres) y la forma del detalle no imprime sus valores.
- **SOL falso** (`FORMAS.md`, confirmado T13): detalle con la forma exacta (titular configurable, `listAttach` con un elemento casi vacío, `updateLeido` `true` solo si ESE pedido lo marcó, `url` al gendoc del origen del pedido). El visor hostil de T10 traduce la forma abstracta de sus pruebas a la real.

**Qué mirar en la corrida 6 (`leer`)**: `url_contenido` (si no es `usable`, la clase dice por qué: p. ej. `otro_origen_sunat` u `otra_ruta`, y el contenido queda solo con `msjMensaje`), `updateLeido=false`, `adjuntos_con_nombre`, `contenido=0|1`, `archivo=0`.


### Verificación local (ajuste 4)

`sunat-sol` ×2: 494/497 — en rojo **solo** 3 adversariales que fijan la descarga de adjuntos que 046 ya no hace (`buzon-p1-falso.adv` B2 espera `bajarArchivo: 1`; `buzon-p1-r2.adv` R10 espera tres `archivo:`; `buzon-p1.adv` A7 `archivo` espera un error por la redirección de `bajarArchivo`): no se editan desde backend; el adversario debe adaptarlos. `apps/worker` 873/873 (023/024 sin cambios; prueba nueva de adjuntos `descargable: false` y de `marcado_por_sunat`); build, typecheck y lint de `sunat`, `sunat-sol` y `worker`. Contrato `leer` contra el SOL falso (canarios en RUC, usuario, clave, asuntos, `msjMensaje`, gendoc, `codUsuario` y `nombUsuario`): normal → OK, `detalle=1 contenido=1 archivo=0`, `url_contenido=usable`, `updateLeido=false`; `updateLeido` forzado → `FALLO … marcado_por_sunat` + `ALERTA`, `contenido=0`; `url` de otro origen SUNAT → OK con `contenido=0` y `url_contenido=otro_origen_sunat`. 0 canarios en la salida, 0 marcados, 0 `bajarArchivo`, 0 clics en filas.

## Corridas tras T13-H1/H2 (2026-12-10, con ventana, Edge)
- `listar`: **OK** (Tests 1 passed). Login, menú y visor funcionan con la CSP `sandbox` sin descargas.
- `leer`: **OK** (Tests 1 passed). Abortados por la guarda: 9 detalles automáticos del visor (`motivo=lectura`) y 19 `consultarAlertas`. CA-14 (c) favorable.
- Después de ambas corridas, el usuario confirmó en SOL (sin abrir mensajes) que los contadores siguen en «Buzón Notificaciones (1)» y «Buzón Mensajes (9)».
- Pendiente: `listar` entre 00:00 y 06:00 y `puerta` (CA-14 b) con autorización escrita del titular.
