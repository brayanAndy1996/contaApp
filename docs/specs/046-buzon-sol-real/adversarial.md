# 046 · Ronda adversarial (T10)

Rol adversario (opus). Caja negra (spec, plan, SOL falso de T1, SOL hostil de 045) y luego caja blanca (`sol-portal.playwright.ts`, `guardas.ts`, `buzon/{visor,json,cursor}.ts`; lectura de `solicitud.service.ts` del backend y de `numero-documento.ts` / 0102). Objetivo: un mensaje **marcado leído** en SUNAT o un pedido fuera de la lista blanca del visor durante `listarMensajes` u `obtenerMensaje`.

Archivos nuevos (solo pruebas y ayudas):
- `packages/sunat-sol/src/buzon-p1.adv.spec.ts` — visor hostil propio (A1–A7).
- `packages/sunat-sol/src/buzon-p1-falso.adv.spec.ts` — SOL falso de T1 (B1–B4).
- `packages/sunat-sol/test/adv/visor-hostil.ts` — visor hostil sobre el SOL hostil de 045: listado, detalle, `gendoc` y `bajarArchivo` a medida, y registro de cada lectura por `codigoMensaje` (consulta y cuerpo).

Corrida: `pnpm --filter @contapp/sunat-sol exec vitest run src/buzon-p1.adv.spec.ts src/buzon-p1-falso.adv.spec.ts` → **7 fallan, 6 pasan** (estable en 2 corridas). Typecheck y lint del paquete verdes.

## Hallazgos

| ID | Hallazgo | Severidad | CA | Prueba | Estado | Corrección (T11) |
|---|---|---|---|---|---|---|
| H1 | **El permiso de `bajarArchivo` deja pasar cualquier cuerpo, y de cualquier contexto, por la vía que `route` no ve.** La barrera del navegador (CDP) acepta un pedido si coincide con un permiso vivo por URL y método, **sin comparar el cuerpo** y con los permisos de **todos** los contextos del navegador (`barrera.permisos`); la del contexto sí compara el cuerpo, pero `route` no ve los pedidos de un `SharedWorker`. Resultado: mientras se baja un adjunto de X (leído), un `SharedWorker` del visor manda `POST bajarArchivo` con `codigoMensaje=Y` (no leído) y **llega a SUNAT** (~390 pedidos en la prueba). Peor: el `SharedWorker` de **otro cliente** (otro contexto del mismo navegador, otro RUC, misma URL de SUNAT) aprovecha la ventana de A y marca un no leído **de B**. Rompe RF-126 y el aislamiento entre clientes del pool. | **alta** | CA-3, CA-8 | A1, A3 | corregido | `guardas.ts`: el permiso es del **contexto y del frame** que lo pidió (`autorizarLectura` exige `frame`); la barrera del navegador ya no tiene permisos propios. Cadena de dos llaves: `route` del contexto consume el permiso **una vez** (frame, URL, método y cuerpo exactos) y lo deja seguir con un **boleto** aleatorio de un solo uso en `x-contapp-boleto-lectura` (lo pone Node en `route.continue`; ningún script lo ve); la barrera CDP solo deja pasar una lectura con boleto vivo cuyo permiso coincide otra vez en URL, método y **cuerpo** (`request.postData`; cuerpo ilegible = sin permiso), consume el boleto y **quita la cabecera** siempre (nunca sale a SUNAT). Un SharedWorker/ServiceWorker/otro contexto nunca pasa por ese `route` → nunca tiene boleto → ninguna lectura suya sale. Verificado: Chromium pasa los pedidos de página primero por `route` y después por CDP; si cambiara, la lectura propia se aborta (falla cerrado). Los permisos caducan al terminar cada lectura, al terminar `obtenerMensaje` (con o sin error: `revocarLecturas` en `finally`) y al cerrar la sesión/contexto. No se serializan las lecturas por navegador: con el boleto ya no hay permiso compartido entre contextos y serializar solo restaría capacidad al pool. |
| H2 | **Leído en SUNAT por «último visto gana» ante un JSON contradictorio.** `registrar` guarda en `t.vistos` cada fila de cada página sin mirar si el código ya estaba: si el mismo `codMensaje` aparece no leído y luego leído (misma página, otra página o la otra bandeja), la sesión lo cree leído y `obtenerMensaje` pide su detalle y `gendoc` → **marcado**. El listado, en cambio, entrega la primera aparición (no leído): la BD dice «no leído» y el portal lo abre igual. Debe fallar cerrado (contradicción → no leído, o `formato`). Con `tipoMsj` 2 además pide el detalle en la otra bandeja. | **media** | CA-6, CA-8 | A4, A5, A6 | corregido | `sol-portal.playwright.ts` (`registrar`): un código visto en la sesión con leídos distintos (misma página, otra página) o en las dos bandejas queda **no leído y contradictorio** para el resto de la sesión, aparezca como aparezca después. Regla única: el listado entrega el leído de la sesión (lo que va a BD) y `obtenerMensaje` decide con el mismo registro → `no_leido` sin pedir nada. |
| H3 | **`no_leido` decidido con datos viejos de la sesión.** `obtenerMensaje` usa el leído recordado del listado de la sesión (`t.vistos`) sin volver a mirar el JSON vigente antes de abrir el permiso: si en SOL el mensaje figura no leído al abrir (cambio entre listado y apertura), se lee y **se marca**. En SOL real un leído no suele volver a no leído, por eso baja; pero el costo de revalidar (la página ya está en el visor) es mínimo y cierra la carrera. | baja | CA-8 | B1 | corregido | `obtenerMensaje` → `confirmar`: justo antes de abrir, vuelve a pedir la página del mensaje (`Visor.irA(…, fresca)`: desde la pestaña de su bandeja, JSON nuevo) y sigue hacia adelante con el tope de páginas si lo corrieron; lo nuevo pasa por `registrar` (H2), así que leído→no leído es contradicción → `no_leido` sin ninguna lectura. Si ya no aparece → `ErrorDatos`. |
| H4 | **Cursor forjable.** La «suma de comprobación» es `sha256(sal fija pública | cuerpo)`: no autentica. Un cursor fabricado (p. ej. instante de 1990) se acepta como propio; con él la captura termina «completa» (`siguiente = null`) sin entregar ningún mensaje: hueco silencioso. Requiere poder escribir el cursor guardado (BD), por eso baja; contradice «un cursor que el adaptador no emitió se rechaza» (`cursor.ts`). | baja | CA-4 | B4 | corregido | `cursor.ts` (`c2`): **HMAC-SHA256** (128 bits, comparación en tiempo constante) con una clave aleatoria de 256 bits que nace con el proceso y solo vive en su memoria (sin configuración, BD ni logs): imposible fabricar o alterar un cursor; además se exige la forma que emite `codificarCursor` (sin último entregado no hay instante). Elegido por simple y seguro: el worker encadena los cursores dentro del mismo trabajo y en BD solo guarda la marca de relleno (la captura siguiente empieza sin cursor), así que no necesita sobrevivir a un reinicio. Si algún día se reanuda desde un cursor guardado entre procesos, hará falta inyectar la clave como secreto (decisión para T14); hasta entonces, un cursor de otro proceso se rechaza con `ErrorDatos` (no hay hueco silencioso). |

## Lo que resistió (se queda como regresión)

| Prueba | Ataque |
|---|---|
| A2 | El mismo `POST bajarArchivo` de un no leído desde el frame del visor durante la ventana del permiso: `route` compara el cuerpo y lo aborta. |
| A7 ×3 | La lectura autorizada de X (detalle, `gendoc`, `bajarArchivo`) responde 302/307 hacia la lectura del no leído: `fetch` con `redirect: "error"` no la sigue. |
| B2 | Segunda apertura del mismo código en la sesión: `ErrorDatos`, ninguna lectura más. |
| B3 | `cerrarSesion` con otro objeto de iguales valores: no cierra ni lanza; con el original, un «Salir». |

## Revisado sin prueba nueva

- `detalle` con `codMensaje` distinto o `codArchivo` con `&codigoMensaje=…`: `leerDetalle` exige el mismo código y patrón de archivo; el cuerpo va por `URLSearchParams` (sin inyección).
- Backend: el 409 `no_leido` solo actúa con `SOL_PORTAL === "playwright"` exacto en el proceso del backend (decisión de T7). Si backend y worker difieren, la única defensa es la del portal, que H2/H3 muestran evadible. A tener en cuenta en T11/T14 (sin prueba: depende del despliegue).
- `extraerNumeroDocumento` (TS) vs `interno.buzon_numero_documento` (SQL): mismas clases de marcador, espacios y dígitos ASCII; sin diferencias encontradas por lectura. Migración 0102 y RLS de `numero`: **no atacadas con BD** (no se levantó PostgreSQL en esta ronda).

## Resultado de T11

`buzon-p1.adv.spec.ts` y `buzon-p1-falso.adv.spec.ts`: **13/13 verdes** sin tocar las pruebas. `sunat-sol` completo 2 corridas verdes (401), `sunat` verde, build, typecheck y lint verdes; suites de `apps/worker` que usan el portal real (`adaptadores-046*`) verdes. 2.ª ronda (T10) pendiente por H1 (alta) y H2 (media).

## Para T11

H1 (alta) y H2 (media) piden 2.ª ronda tras corregir. Pistas sin código: en la barrera del navegador comparar también el cuerpo (o no permitir POST autorizados por esa vía), atar el permiso al contexto/destino que lo pidió y no a todo el navegador, o bloquear `SharedWorker` en las páginas de SUNAT; en el registro de leídos, una contradicción debe dejar el mensaje como no leído.

## Ronda 2 (tras T11)

Rol adversario (opus), solo hallazgos media/alta. Caja blanca sobre las correcciones de T11 (`guardas.ts`: permiso por contexto y frame + boleto; `sol-portal.playwright.ts`: `registrar`, `confirmar`, `buscar`, `revocarLecturas`; `buzon/visor.ts`; `buzon/cursor.ts` `c2`). Reutiliza `test/adv/visor-hostil.ts`.

Archivos nuevos (solo pruebas):
- `packages/sunat-sol/src/buzon-p1-r2.adv.spec.ts` — R1–R12 (16 casos con los parametrizados).
- `tests/aislamiento/buzon-numero-documento-r2.adv.spec.ts` — N1–N2, paridad TS↔SQL del número de documento contra PostgreSQL 16 local (migrado hasta 0102; apagado al terminar).

Corrida: `buzon-p1-r2.adv.spec.ts` → **4 fallan, 12 pasan** (estable). `sunat-sol` completo, 2 corridas: 413 verdes y solo fallan esos 4 (417). N1–N2 verdes; además, con la misma BD, `tests/aislamiento/buzon-numero-documento.spec.ts` (46) y `packages/db/src/buzon/numero-documento.int.spec.ts` (13) verdes.

| ID | Hallazgo | Severidad | Prueba | Estado | Corrección (T11 r2) |
|---|---|---|---|---|---|
| R2-H1 | **El mismo mensaje con el código escrito de otra forma esquiva H2.** `patronCodigo` (`^[0-9]{1,20}$`) acepta ceros a la izquierda y `registrar`/`vistos`/`abiertos` comparan el código como texto: si el JSON trae `7000099` no leído y `07000099` (o `007000099`) leído, son dos mensajes distintos para el portal, `obtenerMensaje("07000099")` abre y pide detalle y `gendoc` con `codigoMensaje=07000099`. Un servidor Java que lee el parámetro como número (`Long.parseLong`) lo entiende como 7000099 → **no leído marcado**. Misma clase que H2 (JSON contradictorio); depende de cómo SUNAT lea el parámetro [I]. Número, espacios y `+` sí se rechazan (`formato`, R3). | media | R1, R2 | corregido | Forma canónica única (`buzon/json.ts`: `canonizarCodigo`, `esCodigoCanonico`): el listado entrega el `idSunat` sin ceros a la izquierda y `vistos`, `abiertos` y el cursor usan solo esa forma, así `7000099` y `07000099` son el mismo mensaje y la regla de H2 lo deja no leído. Lo que entra desde fuera debe ser ya canónico: `obtenerMensaje("07000099")` y un cursor con `ultimo` no canónico → `ErrorDatos` sin tocar SUNAT. Nota: no se usó `formato` para la fila con ceros porque R1 lista ese JSON y espera que el listado termine. |
| R2-H2 | **H2 no cubre el camino «Abrir» sin listado.** `buscar` se detiene en la primera aparición del código y `confirmar` en la primera de la página fresca: si el código aparece leído en la página 1 y **no leído** en la página 2 (o en la bandeja 2), la contradicción nunca se ve y se abre (detalle y `gendoc` del no leído). La misma contradicción tras un listado sí da `no_leido` (A5, A6). La regla de H2 («contradicción → no leído») queda dependiente de qué páginas se leyeron antes. | media | R4, R5 | corregido | Una sola regla (`buzon/leido.ts`: `decidirLeido`), que `registrar` aplica a cada fila de cada página validada (listado, «Abrir» y confirmación). `obtenerMensaje`, con o sin listado previo, recorre TODAS las páginas de las dos bandejas desde su pestaña (`recorrer`, tope `maxPaginasPortal` por bandeja y `msTotalCaptura`) antes de decidir; si no termina dentro de los topes → `ErrorTransitorioSol("timeout")` sin abrir nada. `confirmar` (H3) decide con todas las apariciones de la página recién pedida (pasan por `registrar`), nunca con la primera. |

Resultado de T11 r2: `buzon-p1-r2.adv.spec.ts` **16/16 verdes** sin tocar las pruebas; `sunat-sol` completo ×2, `sunat` y `apps/worker` verdes; build, typecheck y lint verdes.

### Lo que resistió (queda como regresión)

| Prueba | Ataque |
|---|---|
| R3 ×4 | Código del no leído repetido como número, con espacio inicial/final o con `+`: la página entera da `formato`, ninguna lectura. **Cambiado en T13 (ver nota abajo)** para el caso «número». |
| R6 | Tras el listado, la página fresca ya no trae el código y aparece no leído en la página siguiente: `confirmar` lo sigue, `registrar` lo marca contradictorio → `no_leido`. |
| R7 | La página fresca repite el código leído y luego no leído (orden cambiado): `no_leido`. |
| R8 ×2 | Desde el frame del visor y desde un iframe hijo, `fetch` repetido de la MISMA lectura de X con `redirect: "follow"` en la ventana del permiso, y SUNAT responde 302 al detalle del no leído: el salto no lleva boleto válido (ya consumido) → abortado en CDP. |
| R9 | Igual con `POST bajarArchivo` `keepalive` y 307 hacia el `bajarArchivo` del no leído: no llega. |
| R10 | El boleto no llega a SUNAT en ninguna lectura (detalle, `gendoc`, 3 `bajarArchivo`). |
| R11 | Un script manda la cabecera del boleto (adivinada) con la lectura del no leído: abortada. |
| R12 | Cursor `c2` con firma truncada/alargada, otra versión, relleno base64, espacios, salto de línea o más de 256 caracteres: `ErrorDatos`. |
| N1 | 43 asuntos raros (NBSP, `\v`, `\f`, dígitos de ancho completo y arábigos, `Ú` descompuesta, `Ù`, `İ`, `ẞ`, Kelvin, marcadores solapados o repetidos, guiones, 29–31 caracteres, emojis): TS = SQL. |
| N2 | 20 000 asuntos pseudoaleatorios con piezas de marcador: TS = SQL. |

### Revisado sin prueba nueva (bajo o sin efecto)

- Robo del permiso en la ventana (mismo frame, misma URL/método/cuerpo por `fetch`, navegación, `<form>` o `sendBeacon`): solo puede consumir la lectura de X, ya leído (la lectura propia falla después); el único camino hacia otro código es una redirección, cubierta por R8/R9. `sendBeacon` no se compara por `content-type`, pero el cuerpo debe ser el de X.
- `revocarLecturas` en timeout, navegador muerto, cancelación o error en `confirmar`: está en `finally` de `obtenerMensaje` y de cada `leerAutorizado`, y en el cierre del contexto. Un permiso que sobreviviera solo autoriza otra vez la URL exacta de un leído: sin efecto en RF-126.
- Cursor `c2` de otra credencial del mismo proceso: se acepta (la clave es del proceso, el cursor no lleva el RUC). Solo daría un hueco si el worker mezclara cursores entre trabajos; el atacante no escribe cursores. Baja: a tener en cuenta en T14 si el cursor pasa a guardarse.
- RLS del filtro `numero`: `bandeja.ts` lo pasa como parámetro (`= $n::text`, sin `LIKE`) y las pruebas existentes de aislamiento con 0102 pasan en PostgreSQL 16.

### Nota T13 (forma real del JSON, 2026-12-09)

SOL real manda `codMensaje` como **número** (corrida `listar` del usuario). La variante «número en vez de texto» de **R3** ya no puede exigir `formato`: rechazaría todo el buzón real. Se cambió para exigir la misma regla de H2/R2-H1 con el número: `canonizarCodigo(7000099)` = `"7000099"` (entero positivo seguro; `0`, negativos, decimales y ≥ 2^53 → `formato`), así `7000099` leído junto a `"7000099"` no leído es **el mismo mensaje**, queda no leído en la sesión, `obtenerMensaje` da `no_leido` y **ninguna lectura** llega a SUNAT (`buzon-p1-r2.adv.spec.ts`, R3 «número»). Las otras tres variantes (espacio inicial/final, `+`) siguen dando `formato` sin cambios. El leído pasa a `indEstado` y **falla cerrado**: solo el número exacto `INDICADOR_LEIDO` es leído; cualquier otro valor o tipo es no leído; sin el campo, `formato`. Mientras ese valor no esté confirmado contra SOL real (`INDICADOR_LEIDO_CONFIRMADO=false`), `obtenerMensaje` responde `no_disponible` sin login ni pedidos; las pruebas de P-1 (incluidas las `*.adv.spec.ts` de P-1) lo prueban como quedará confirmado, con `vi.mock` de esa sola bandera. El SOL falso y el visor hostil (`test/adv/visor-hostil.ts`) emiten la forma real; las aserciones de seguridad (lecturas 0, marcados 0, guardas) no cambiaron.


## Ronda T13 · sin descarga de adjuntos (2026-12-10)

Decisión del orquestador (T13, commit `a8621800`): en 046 `bajarArchivo` **no se autoriza nunca**; los adjuntos salen solo como metadatos (`descargable: false`). Las tres pruebas que esperaban descargas se reescribieron con un invariante **más fuerte**: ningún `bajarArchivo` llega a SUNAT (ni del mensaje autorizado ni de otro; por redirección, SharedWorker, otro contexto o script del visor) y `marcadosLeido` sigue vacío. Solo pruebas; sin tocar producción.

| Prueba | Antes | Ahora |
|---|---|---|
| B2 (`buzon-p1-falso.adv.spec.ts`) | `porMensaje` = `{1,1,bajarArchivo:1}` | `{1,1,bajarArchivo:0}`, `contadores.bajarArchivo` = 0 en TODO el SOL falso (incluido el POST propio de su menú), adjuntos `descargable:false` sin `bytes`, 0 marcados |
| R10 (`buzon-p1-r2.adv.spec.ts`) | boleto ausente en detalle, gendoc y 3 `archivo` | boleto ausente en detalle y gendoc; con un script del visor que golpea `bajarArchivo` de X (GET y POST) toda la apertura, `vistas` = solo `detalle`, `gendoc` y 0 pedidos `bajarArchivo` |
| A7 «archivo» (`buzon-p1.adv.spec.ts`) | 307 del `bajarArchivo` autorizado de X → Y | reemplazada: el **detalle** o el **gendoc** autorizado de X redirige (302/307) a `bajarArchivo` de X o de Y; no se sigue, 0 `bajarArchivo` |
| A1–A3 | ventana = `bajarArchivo` lento | ventana = detalle y gendoc de X lentos (~250 ms c/u); golpe de `bajarArchivo` de Y **y de X**; además 0 `bajarArchivo` |
| R9 | Y no llega | además 0 `bajarArchivo` |

Nuevas (`buzon-p1.adv.spec.ts`, describe «T13 · sin descarga de adjuntos»):

| ID | Ataque | Resultado |
|---|---|---|
| D1 | El visor reemplaza `window.fetch`: al pedir detalle/gendoc de X manda `bajarArchivo` de X (GET y POST) y sigue con `redirect:'follow'` la redirección gendoc → `bajarArchivo` | resiste |
| D2 ×10 | `url` del detalle de X hacia `bajarArchivo`: directa, parámetro que lo nombra (plano, `%62`, `%2562`), `;matriz`, `..%2F` codificado, `../` normalizado, relativa, otro host, `javascript:` | resiste (no se pide; contenido de `msjMensaje`) |
| D3 | `gendoc` y `msjMensaje` con meta refresh, img, iframe, script, form y `a[download]` hacia `bajarArchivo` de X e Y | resiste (no se renderiza) |
| D4 | XHR, `sendBeacon`, img, iframe y `window.open` hacia `bajarArchivo` de X e Y durante detalle/gendoc lentos | resiste |
| D5 ×6 | Detalle hostil con `updateLeido: true`, clave repetida (`false` y luego `true`), `"true"`, `1`, `null`, ausente | resiste: `marcado_por_sunat` (las dos primeras) o `formato`; solo el detalle de X llega (ni gendoc ni `bajarArchivo`) y la sesión hace «Salir» sola |
| D6 | El visor reemplaza `window.fetch` y entrega al adaptador `updateLeido:false` cuando SUNAT respondió `true` | fallaba → T13-H1; **resiste** tras la corrección |
| D7 ×3 | El visor pulsa `<a download>` dos veces seguidas hacia `bajarArchivo` o el **detalle** del NO leído (solo listando) o hacia `bajarArchivo` de X al abrir X | fallaba → T13-H2; **resiste** tras la corrección |

| ID | Hallazgo | Severidad | Prueba | Estado |
|---|---|---|---|---|
| T13-H2 | **`<a download>` evade las dos barreras.** Dos `a[download].click()` seguidos desde el frame del visor: el primero sale por el gestor de descargas de Chromium, que no pasa por `route` ni por la barrera CDP (`acceptDownloads:false` solo cancela después de que el pedido salió). Llegan a SUNAT `bajarArchivo` **y `obtenerDetalleNotiMen` del NO leído** solo con `listarMensajes` (sin ventana de permiso): marcaría leído (RF-126, P-1). Determinista (3/3). Reproducción mínima en D7. | alta | D7 ×3 | **corregido** (backend, ver abajo; D7 ×3 en `it.each`) |
| T13-H1 | **Las lecturas autorizadas usan el `fetch` del visor.** `pedirEnFrame` llama al `fetch` global del frame, que un script del visor puede reemplazar: reescribe la respuesta (tapa la ALERTA `updateLeido:true`, falsea el contenido) o cambia `redirect`. No abre lecturas nuevas (permiso y boleto atados a la URL exacta; D1 resiste), pero la única alarma de «la regla de leído falló» queda a merced de la página. | media | D6 | **corregido** (backend, ver abajo; D6 en `it`) |

Las dos pruebas `it.fails` quedan verdes mientras el fallo exista y se ponen rojas cuando se corrija (entonces se pasan a `it`).

Corrida: los tres archivos 50 verdes + 4 «expected fail»; `sunat-sol` completo ×2: 518 verdes + 4 «expected fail» (522), 34 archivos; typecheck y lint de los archivos tocados verdes.

### Corrección T13-H1/H2 (backend, 2026-12-10)

**T13-H2 · descargas bloqueadas antes de pedir nada.** Se evaluó cada candidato con una prueba real (Chromium de Playwright 1.63, servidor propio que cuenta los pedidos, dos `a[download].click()` seguidos cada 50 ms desde un iframe):

| Candidato | Resultado |
|---|---|
| `Browser.setDownloadBehavior({behavior:'deny'})` por contexto | **no sirve**: Playwright ya lo pone con `acceptDownloads:false`; Chromium decide denegar al recibir la respuesta, el pedido ya salió (5/5 llegaron). |
| `Fetch.enable` por destino de página | **no sirve**: es lo que usa `route` de Playwright; el gestor de descargas no pasa por él (ni por el `Fetch` del navegador). |
| `Page.downloadWillBegin` + `Browser.cancelDownload` | **no sirve** (descartado sin prueba propia): llega después del pedido; equivale al `deny` que ya existe. |
| CSP `sandbox` sin `allow-downloads` agregada con `Fetch.continueResponse` | **no sirve**: Chromium la ignora (las cabeceras ya se analizaron en el servicio de red; tampoco cambia el origen con `sandbox allow-scripts`). |
| CSP `sandbox` sin `allow-downloads` entregada con `Fetch.getResponseBody` + `Fetch.fulfillRequest` | **sirve**: 0/5, en el frame, en un `about:blank` hijo, `srcdoc`, `blob:` y ventana `window.open('about:blank')` (heredan el sandbox). |
| Script de arranque que cancela (`preventDefault` en captura de `window`) el `click` de toda ancla `download` del camino | **sirve** como respaldo (D7 3/3 verde solo con él). Quitar el atributo `download` **no sirve**: el ancla pasa a navegar el frame del visor y el listado falla (`selector`). |

Producción (`guardas.ts`, `selectores.ts`): (1) la barrera del navegador entrega todo documento que se renderiza (respuesta de tipo Document que no es una redirección 3xx con `Location`) con `Content-Security-Policy: CSP_SIN_DESCARGAS` (`sandbox` con todos los permisos salvo `allow-downloads` y `allow-popups-to-escape-sandbox`) vía `fulfillRequest`, sin `content-encoding`/`content-length`/`transfer-encoding` (el cuerpo ya viene decodificado); si el cuerpo no se puede leer, el pedido se aborta (falla cerrado; además, todo error de la barrera intenta `Fetch.failRequest`). (2) Script de arranque `neutralizarDescargas` (respaldo, esquivable desde un documento donde no corra). Verificado: D7 ×3 verde con las dos capas, con cada una sola, y rojo sin ninguna. Las navegaciones (`location`, `form.submit`, `window.open`, `<a>` sin `download`) ya pasan por `route` y `Fetch` con `decidirPedido`: no se duplicó la regla en el documento. **[I] para T13 (usuario)**: el sandbox (con `allow-same-origin`, `allow-scripts`, `allow-forms`, `allow-popups`, `allow-modals`, `allow-top-navigation`) no debería afectar a SOL real, pero `document.domain` queda bloqueado en documentos con sandbox; confirmar en la corrida `listar`/`leer` que login, menú y visor funcionan igual.

**T13-H1 · lectura autorizada fuera del alcance de la página.** `pedirEnFrame` corre ahora en un **mundo aislado** del frame del visor (CDP `Page.createIsolatedWorld` + `Runtime.callFunctionOn`, `visor.ts` `pedirAislado`): mismas cookies, origen y frame, pero con su propio `fetch`/`Response`/`TextDecoder`, que la página no ve ni reemplaza. Se prefirió a `context.request` porque este sale desde Node, fuera de las dos barreras (habría que replicar la guarda) y con otra huella de red ante SOL real. La protección no cambia: el pedido sigue pasando por `route` (permiso de una sola vez para la URL, método, cuerpo y **frame** exactos) y por la barrera CDP (boleto), `bajarArchivo` sigue sin autorizarse nunca y `redirect: "error"`. El frame de CDP se elige por URL y nombre y debe ser único (si no, `pantalla_desconocida`); si se eligiera otro, `route` lo aborta por frame distinto (falla cerrado). Nota para el adversario: D1 y D4 se disparaban cuando el adaptador llamaba al `fetch` del frame; ese gancho ya no ve la lectura propia, así que D4 ya no golpea dentro de la ventana (sigue verde, pero sin ataque): conviene re-armarlo con un disparador por tiempo o por la red (la ventana sigue cubierta por A1–A3 y R10).


Corrida de la corrección: `sunat-sol` completo ×2: **522 verdes** (34 archivos, sin `it.fails`); `apps/worker` 873 verdes; build, typecheck y lint de `sunat-sol` verdes.
