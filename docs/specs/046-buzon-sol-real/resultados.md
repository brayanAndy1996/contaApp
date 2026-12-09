# 046 · Resultados de la prueba de contrato contra SOL real (T13)

Solo formas (nombres y tipos), conteos y tiempos; ningún RUC, usuario, clave, código de mensaje, asunto, fecha ni URL con valores. Corridas del usuario en Windows con Edge (`SOL_CONTRATO_CANAL=msedge`, con ventana).

| # | Fecha | Modo | Resultado | Qué mostró | Cambio |
|---|---|---|---|---|---|
| 1 | 2026-12-09 | `listar` | `ErrorTransitorioSol` `timeout` | Login, intermedias y opción de cabecera `a#aOpcionBuzon` OK; el visor cargó (`iframe#iframeApplication`). Las guardas abortaron `POST consultarAlertas` y el detalle automático (`obtenerDetalleNotiMen`, motivo lectura): **ninguna lectura llegó a SUNAT**. El JSON real no tenía la forma del SOL falso (abajo) y la respuesta del listado no se asoció a la acción. | T13: parser de la forma real, asociación tolerante de la respuesta, diagnóstico de valores e inventario del visor |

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

## Decisiones de T13 (provisionales hasta la corrida 2)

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
