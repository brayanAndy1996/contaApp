# 046 · Resultados de la prueba de contrato contra SOL real (T13)

Solo formas (nombres y tipos), conteos y tiempos; ningún RUC, usuario, clave, código de mensaje, asunto, fecha ni URL con valores. Corridas del usuario en Windows con Edge (`SOL_CONTRATO_CANAL=msedge`, con ventana).

| # | Fecha | Modo | Resultado | Qué mostró | Cambio |
|---|---|---|---|---|---|
| 1 | 2026-12-09 | `listar` | `ErrorTransitorioSol` `timeout` | Login, intermedias y opción de cabecera `a#aOpcionBuzon` OK; el visor cargó (`iframe#iframeApplication`). Las guardas abortaron `POST consultarAlertas` y el detalle automático (`obtenerDetalleNotiMen`, motivo lectura): **ninguna lectura llegó a SUNAT**. El JSON real no tenía la forma del SOL falso (abajo) y la respuesta del listado no se asoció a la acción. | T13: parser de la forma real, asociación tolerante de la respuesta, diagnóstico de valores e inventario del visor |
| 2 | 2026-12-09 | `listar` (datos del usuario) | — (información para el ajuste) | Al abrir el visor carga sola la bandeja `tipoMsj=2` (`codCarpeta=00`, `page=1`): `total`=3 (páginas), `records`=58 (mensajes), 25 filas por página; `indEstado` 0:1, 1:24 en la página 1 y el visor dice «Buzón Notificaciones (1)» → **`indEstado` 1 = leído**. HTML real de bandejas (`a#aListNoti` `name="Buzón Notificaciones"` → `fListarNotiMen(2,'00',…)`; `a#aListMen` `name="Buzón Mensajes"` → `fListarNotiMen(1,'00',…)`; contador «(n)» en `span.count-noti` / `span.count-mensj`) y de paginación (`span.cant-correo` «1-25 de 58», `button.lastCorreo` / `button.nextCorreo` sin texto). | T13 (ajuste 2): bandejas, paginación y leído confirmados (abajo) |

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
