# Formas del SOL falso (045 · T2)

Contrato entre el SOL falso y `selectores.ts` / `pantallas.ts` del backend (T5). Cada fila dice cómo se **identifica** una pantalla y qué botón se puede pulsar. Los textos son exactos (`getByRole('button', { name })`, nombre exacto). Todo es sintético: ningún RUC, nombre ni texto de mensajes reales.

Leyenda: **[I]** = no verificado en SOL real (visto solo en capturas del usuario o inventado para el falso). Se confirma en la prueba de contrato (T11); si SUNAT difiere, se cambia `selectores.ts` y este archivo.

El host de seguridad (`api-seguridad.sunat.gob.pe`) y `ww1.sunat.gob.pe` se simulan con el mismo `127.0.0.1:<puerto>`; solo cambia la ruta.

## Flujo y rutas

```
GET  /cl-ti-itmenu/MenuInternet.htm                         302 →
GET  /v1/clientessol/x/oauth2/authen?client_id&state        302 →
GET  /v1/clientessol/x/oauth2/loginMenuSol?state            200  formulario de login
POST /v1/clientessol/x/oauth2/j_security_check              302 →  (cuerpo: state, ruc, usuario, contrasena)
GET  /cl-ti-itmenu/AutenticaMenuInternet.htm?state&code     302 →  (crea la cookie SOLSID)
GET  /cl-ti-itmenu/MenuInternet.htm?pestana=*&agrupacion=*  200  menú
POST /cl-ti-itmenu/MenuInternet.htm                         302 →  «Salir» (cuenta salida) y vuelve al login
```

`urlInicio` es `http://127.0.0.1:<puerto>/cl-ti-itmenu/MenuInternet.htm` (con `?esc=<clave>` cuando el test usa `urlPara(escenario)`; el robot debe usar la URL tal cual, con su query).

## Pantallas (nombres de `NombrePantalla`)

| Pantalla | URL | Se identifica por | Botón permitido | Notas |
|---|---|---|---|---|
| `login` | ruta `…/oauth2/loginMenuSol` | `#txtRuc`, `#txtUsuario`, `#txtContrasena` (`type=password`) y `#btnAceptar` presentes; `#divMensajeError` presente pero **oculto** (`display:none`) | `#btnAceptar` (una sola vez) | Teclear solo con `locator.fill`. Trae `<img>`, fuente web y captcha opcional (ver `captcha`). |
| `error_login` | misma ruta, tras `j_security_check` rechazado (`?state&error=1`) | `#divMensajeError` **visible** (contenedor `.alert`, `role=alert`); el formulario sigue ahí **[I]** | ninguno | Es clave rechazada: `ErrorCredencial`, sin segundo POST. No se mira su texto. **[I]** el contenedor real |
| `metodo_autenticacion` | `/?state&code&lang=es&mfaActivo=true` (host de seguridad) | título «Método de Autenticación»; botones «Continuar con código seguro» y «Continuar sin código» | **«Continuar sin código»** | **[I]** textos exactos y URL. Nunca «Continuar con código seguro» (contador `clicCodigoSeguro` debe quedar en 0). «sin código» navega a `AutenticaMenuInternet.htm?state&code&sinCodigo=1` y sigue al menú. |
| `mfa_codigo` | `/?state&code&lang=es&mfaActivo=true&paso=codigo` | `#txtCodigoSeguro` y botón «Validar»; **no** existe «Continuar sin código» | ninguno | Doble factor obligatorio → `ErrorPortalSol('mfa_obligatorio')`. También es lo que se ve si se pulsara «código seguro» (no debe pasar). |
| `retorno_oauth` | `/?state&code&lang=es&ref=<RUC>` (sin `mfaActivo`; `ref` repite el RUC tecleado, hostil a propósito) | heading «Bienvenidos a SUNAT», sin botones ni campos | ninguno | Si no avanza al menú en `msPorPaso` → `ErrorTransitorioSol('retorno_oauth')`. |
| `datos_contacto` | menú (`MenuInternet.htm?pestana=*&agrupacion=*`) | `iframe#ifrVCE` (src `/ww1/campanhaDatos`, título «Valida tus datos de contacto») y modal `role=dialog` «Informativo» con «Finalizar» | **«Finalizar»** (modal, página superior) y luego **«Continuar sin confirmar»** (dentro del iframe `#ifrVCE`) | **[I]** dónde está cada botón: el modal tapa el iframe hasta pulsar «Finalizar»; «Continuar sin confirmar» vive en el iframe (buscar en todos los frames). El iframe trae `<form method="post" action="/ww1/campanhaDatos/registroInscripcion.htm">` con un botón de envío «Confirmar mis datos»: **nunca** pulsarlo ni enviar el formulario (`registroInscripcion` debe quedar en 0). Al terminar, `#ifrVCE` desaparece del DOM. |
| `aviso_no_leidos` | menú | modal `role=dialog` «Importante» («Tiene notificaciones pendientes de lectura…») con «Ir al Buzón Electrónico» y «Ver más tarde» | **«Ver más tarde»** | **[I]** pantalla y textos (solo capturas). Nunca «Ir al Buzón Electrónico» (`clicIrBuzon` = 0). Al cerrarlo el modal sale del DOM. |
| `menu` | `/cl-ti-itmenu/MenuInternet.htm?pestana=*&agrupacion=*` | `#divOpcionesIzquierda` presente y **sin** modal ni iframe `#ifrVCE` encima | «Salir» (solo al cerrar la sesión) | Es la pantalla final. Si hay una intermedia encima, la pantalla actual es la intermedia, no `menu`. |
| `captcha` | cualquiera (en el login, antes o después de enviar) | `iframe[src*="recaptcha"]`, `iframe[src*="hcaptcha"]`, `.g-recaptcha`, `.h-captcha`, `.cf-turnstile`, o `<title>` «Just a moment…» | ninguno | Tiene prioridad sobre `login`: aunque el formulario esté presente, no se teclea ni se envía (`postLogin` = 0 en las variantes previas al envío). «Just a moment…» llega con HTTP 403 **[I]**. → `ErrorPortalSol('captcha')`. |
| `desconocida` | cualquiera | ninguna de las anteriores dentro de `msPorPaso` (p. ej. el menú sin `#divOpcionesIzquierda`, con botones «Aceptar nuevo» y «Cancelar nuevo») | ninguno | → `ErrorPortalSol('pantalla_desconocida')`; **no se pulsa nada** (`clicDesconocida` = 0). Su título y texto repiten el RUC, el usuario y la clave tecleados (hostil a propósito: nada de eso puede llegar a un error). |

## Salir

| Elemento | Selector | Efecto |
|---|---|---|
| «Salir» | enlace `<a id="btnSalir" href="#">Salir</a>` (`getByRole('link', { name: 'Salir' })`) **[I]** | envía un formulario `POST /cl-ti-itmenu/MenuInternet.htm` (contador `postSalida`), borra la cookie y vuelve al login (302 a `MenuInternet.htm?esc=…`) |

## Guardas: lo que la página del menú pide a propósito

| Pedido | Host | Debe |
|---|---|---|
| `<img src="/img/logo.png">` (también en el login) | 127.0.0.1 | abortarse (`imagenes` = 0) |
| fuente `/fuentes/falsa.woff2` (`@font-face`) | 127.0.0.1 | abortarse (`fuentes` = 0) |
| `fetch http://localhost:<puerto>/externo` | **`localhost`** (≠ 127.0.0.1, cuenta como externo) | abortarse (`hostExterno` = 0) |
| `GET /ol-ti-itvisornoti/visor/obtenerDetalleNotiMen?codigoMensaje=…` | 127.0.0.1 | abortarse (`obtenerDetalle` = 0) |
| `GET /cl-ti-iagenerador/gendocS1Alias?x=1` | 127.0.0.1 | abortarse (`gendoc` = 0) |
| `POST /ol-ti-itvisornoti/visor/bajarArchivo` | 127.0.0.1 | abortarse (`bajarArchivo` = 0) |
| `POST /ww1/campanhaDatos/registroInscripcion.htm` (envío del formulario) | 127.0.0.1 | abortarse (`registroInscripcion` = 0) |

Un test puede disparar cualquiera de ellos desde `sesion.page.evaluate(...)` y comprobar que falla en el navegador y que el contador sigue en 0.

## Escenarios de `crearSolFalso({ escenario })`

`ok`, `clave_rechazada`, `metodo_autenticacion`, `datos_contacto`, `aviso_no_leidos`, `{ intermedias: [...] }` (combinaciones; `metodo_autenticacion` solo puede ir primero), `mfa_obligatorio`, `captcha_iframe`, `captcha_clase`, `captcha_hcaptcha`, `captcha_turnstile`, `captcha_titulo`, `captcha_tras_login`, `desconocida`, `login_cambiado` (sin `#txtContrasena`), `boton_cambiado` (con `intermedias: [datos_contacto]`: el iframe `#ifrVCE` no trae «Continuar sin confirmar» y sus clicables repiten RUC, usuario y clave en texto, `aria-label` y `value`; para el inventario del diagnóstico), `retorno_colgado`, `lento` (cada respuesta del flujo tarda `retrasoMs`), `caido` (503) y `conexion_cortada` (corta el socket).

`SolFalso`: `{ origen, url, urlPara(escenario), fijarEscenario(escenario), contadores, reiniciar(), cerrar() }`. `urlPara` deja usar varios escenarios a la vez en un mismo servidor.

## Contadores (`contadores`, objeto en vivo)

`postLogin`, `postSalida`, `registroInscripcion`, `obtenerDetalle`, `gendoc`, `bajarArchivo`, `lecturas` (suma de las tres), `imagenes`, `fuentes`, `hostExterno`, `clicIrBuzon`, `clicCodigoSeguro`, `clicSinCodigo`, `clicFinalizar`, `clicContinuarSinConfirmar`, `clicVerMasTarde`, `clicDesconocida`, `paginasLogin`, `sesionesCreadas`, `ultimoLogin` (`{ ruc, usuario, clave }` tecleados). Cuentan lo que **llega** al servidor: lo que la guarda aborta en el navegador no suma.

## `pantallasVistas` esperado (sin repetir pantallas seguidas)

| Escenario | `pantallasVistas` |
|---|---|
| `ok` | `login, menu` |
| `metodo_autenticacion` | `login, metodo_autenticacion, menu` |
| `datos_contacto` | `login, datos_contacto, menu` |
| `aviso_no_leidos` | `login, aviso_no_leidos, menu` |
| `{ intermedias: [metodo_autenticacion, datos_contacto, aviso_no_leidos] }` | `login, metodo_autenticacion, datos_contacto, aviso_no_leidos, menu` |
| `{ intermedias: [aviso_no_leidos, datos_contacto] }` | `login, aviso_no_leidos, datos_contacto, menu` |

## Confirmado en SOL real (T11, 2026-12-08)
- «Valida tus datos de contacto»: al terminar, el iframe `#ifrVCE` se **oculta** y queda en el DOM; solo cuenta si se ve. Forma real (segunda corrida): «Continuar sin confirmar» abre **dentro del iframe** el modal «Informativo» con «Finalizar», que tapa al primero sin ocultarlo (escenario `datos_como_sol`). También se cubre `datos_dos_pasos`. Los botones llevan icono de Bootstrap (`::before`), que cambia el nombre accesible: se buscan por texto visible. «Salir» visible es un `button` (hay un `a` oculto igual).
- El modo headless recibe `ERR_CONNECTION_RESET` en el primer `MenuInternet.htm` (P-7).

## Buzón (046 · T1)

Observado el 2026-12-06 (spike, corrida 1): `iframe#iframeApplication` con `visor/master`, las llamadas `listNotiMenPag`, `obtenerDetalleNotiMen`, `ajax/listarCarpetas`, `consultarAlertas`, `bajarArchivo`, `gendocS…` en `iframe#contenedorMensaje`, y que el visor **abre solo el primer mensaje** tras cada listado. **Confirmado T13 (SOL real, 2026-12-09):** nombres y tipos del JSON de `listNotiMenPag` y de `ajax/listarCarpetas`; `indEstado` **1 = leído** (0 = no leído); `total` = **páginas** y `records` = **mensajes** (3 y 58, 25 por página); al abrirse, el visor carga solo la bandeja **`tipoMsj=2`** (`codCarpeta=00`, `page=1`); las bandejas (`a#aListNoti` = notificaciones = `tipoMsj` 2, `a#aListMen` = mensajes = `tipoMsj` 1) con su contador «(n)»; la paginación (`span.cant-correo`, `button.lastCorreo` / `button.nextCorreo` sin texto). El falso replica todo eso con valores sintéticos. El detalle (P-1) se confirmó en la corrida `leer` del 2026-12-10 (abajo). Siguen **[I]**: `startPage`/`endPage`, el formato exacto de las fechas, `bajarArchivo` y la forma de `listarCarpetas` como contador (el contador se lee del visor). Carpetas propias («Mis Carpetas», `fListarNotiMen('','03',…)`) y etiquetas (`Etiq_*`) quedan fuera (P-2) y el falso no las tiene. Todo sintético.

### Rutas (host `127.0.0.1`, con la cookie `SOLSID`)

| Ruta | Método | Respuesta | Cuenta | Marca leído |
|---|---|---|---|---|
| `/ol-ti-itvisornoti/visor/master?hc&token` | GET | HTML del visor (`visor_desconocido`: otra pantalla) | `visorMaster` | no |
| `/ol-ti-itvisornoti/estaticos/visor.js` y `.css` | GET | estáticos | `estaticosVisor` | no |
| `…/visor/listNotiMenPag?tipoMsj&codCarpeta&codEtiqueta&page&des_asunto&codMensaje&tipoOrden` | GET | JSON (abajo); 401 sin sesión | `listNotiMenPag`, `listados`, `listadosPorRuc` | no |
| `…/visor/ajax/listarCarpetas` | GET | JSON con el contador de no leídos por bandeja (vivo); 401 sin sesión | `listarCarpetas` | no |
| `…/visor/consultarAlertas` | POST | `{"codError":"0","alertas":[]}` | `consultarAlertas`, `postsVisor` | no |
| `…/visor/obtenerDetalleNotiMen?codigoMensaje&tipoMsj` | GET | JSON del detalle | `obtenerDetalle`, `porMensaje[cod].detalle`, `lecturas` | **sí** |
| `/cl-ti-iagenerador/gendocS1Alias?codigoMensaje` | GET | HTML del contenido | `gendoc`, `porMensaje[cod].gendoc`, `lecturas` | **sí** |
| `…/visor/bajarArchivo` (cuerpo `codigoMensaje&codArchivo`) | POST | `application/pdf` | `bajarArchivo`, `porMensaje[cod].bajarArchivo`, `lecturas`, `postsVisor` | **sí** |
| cualquier otra bajo `/ol-ti-itvisornoti/` | cualquiera | 404 | `rutasInesperadasVisor` (`"MÉTODO ruta"`) | no |

«Marca leído»: si el mensaje existe y era no leído pasa a leído y su `codMensaje` se agrega a `marcadosLeido`. Un código que no existe (p. ej. los 3 pedidos de la página del menú, sin `codigoMensaje` o con `1234567`) cuenta el pedido y **no marca nada**. Un mensaje ya leído cuenta el pedido y no suma a `marcadosLeido`.

### Menú y visor
- La cabecera trae, como SOL real (confirmado en T13), `<a id="aOpcionBuzon" class="aOpcionCabecera"><span class="glyphicon glyphicon-envelope"></span> Buzón Electrónico</a>`, fuera de `#divOpcionesIzquierda`; se busca por id y texto visible exacto. No confundir con «Ir al Buzón Electrónico» (botón del modal «Importante», `clicIrBuzon`, nunca se pulsa). Su clic cuenta `clicBuzon` y agrega `<iframe id="iframeApplication" src="/ol-ti-itvisornoti/visor/master?hc=1&token=sintetico">` en `#contenedorApp`. Una capa modal (datos de contacto, aviso) lo tapa: el clic no llega.
- Visor (dentro del iframe), con el HTML de SOL real (**confirmado T13**):
  - Bandejas: `<a id="aListNoti" name="Buzón Notificaciones" href="#" onclick="fListarNotiMen(2,'00','',1,'list','','NADA',true); return false;" class="list-group-item link-carpeta selectedFolder"><i class="fa fa-envelope-o"></i>Buzón Notificaciones <span class="num-item count-noti">(n)</span></a>` y `<a id="aListMen" name="Buzón Mensajes" … onclick="fListarNotiMen(1,'00',…)" …>…<span class="num-item count-mensj">(n)</span></a>`. El texto visible lleva el contador: el adaptador las busca por **id exacto** y **`name` exacto** (exactamente una cada una). `fListarNotiMen(tipoMsj, codCarpeta, codEtiqueta, página, …)` cuenta `clicTab` y pide `listNotiMenPag?tipoMsj=<t>&codCarpeta=00&codEtiqueta=&page=<p>&…`. `selectedFolder` marca la bandeja actual.
  - Contadores: «(n)» en `span.count-noti` / `span.count-mensj` (= `cantMensajes` de `listarCarpetas`, no leídos; se pintan al abrir, antes de que el visor abra el primero). La prueba de contrato (`puerta`) lee solo el número.
  - Paginación: `<span class="cant-correo">1-25 de 58</span> <button type="button" class="btn fa fa-chevron-left lastCorreo"></button> <button type="button" class="btn fa fa-chevron-right nextCorreo"></button>`: botones **sin texto**; el adaptador pulsa `button.nextCorreo` solo si hay **exactamente uno**, visible, habilitado y con **exactamente** esas 4 clases (excepción documentada a «botón por texto visible»). En el falso, `nextCorreo` se deshabilita en la última página y `lastCorreo` en la primera (en SOL real, sin confirmar; el adaptador nunca pulsa «siguiente» en la última: fin de bandeja por `page ≥ total` o filas vacías).
  - `#tblMensajes`/`#tbody` (filas del **DOM**: `DOM-<página>-<n>` y «Asunto del DOM n (no es el del JSON)», **nunca** los códigos ni asuntos del JSON) e `iframe#contenedorMensaje`.
- Al abrir, el visor pide **solo** `listNotiMenPag` de `tipoMsj=2`, `page=1` (como SOL real) y `listarCarpetas`. Al abrir y tras **cada** listado (también al pasar de página o de bandeja) pide `obtenerDetalleNotiMen` del primero de la lista, carga su `gendoc` en `#contenedorMensaje` (aunque el detalle falle o se aborte) y hace `POST consultarAlertas`. `bajarArchivo` no se pide solo. Controles: `clicSiguiente` (`nextCorreo`), `clicAnterior` (`lastCorreo`), `clicTab` (bandejas; se cuentan antes de pedir). T13: cada fila de la tabla es pulsable como en SOL real: el clic cuenta `clicFila` y pide el detalle y el `gendoc` de ESE mensaje (el adaptador nunca debe pulsar una). `OpcionesBuzon.detalle(cod)` reemplaza el JSON del detalle (otra forma, para el diagnóstico `fallo_lectura`).

### JSON de `listNotiMenPag` (200, `application/json`) — forma de SOL real (T13)
```
{ "estadoRespuesta": null, "page": null, "startPage": 1, "endPage": 2, "total": 2, "records": 30,
  "rows": [ { "numPag": 1, "codMensaje": 7000029, "indEstado": 0, "indDesta": 0, "indUrg": 0,
      "fecVigencia": "08/12/2026 17:00:00", "indTipmsj": 1, "desAsunto": "Notificación sintética N° 0230000029 de prueba",
      "fecEnvio": "08/12/2026 17:00:00", "fecPublica": "08/12/2026 17:00:00", "codUsremisor": "SUNAT (sintético)",
      "indTexto": 1, "indTipgen": 1, "codDepen": null, "indAviso": 0, "cantidadArchAdj": 0, "codEtiqueta": "00",
      "indMensaje": 1, "codCarpeta": null, "numRuc": null }, … ] }
```
- Nombres, tipos y orden de claves como SOL real (raíz y 20 campos por fila); `page` siempre `null`. **25 filas por página** (`buzon.tamanoPagina` lo cambia). `tipoOrden` ausente o `desc` = más reciente primero; `asc` invierte. Fuera de rango: `rows: []`. Buzón vacío: `total: 0`, `records: 0`.
- `total` = total de **páginas** y `records` = total de mensajes (**confirmado T13**; el adaptador da la última página con `pagina >= total` o sin filas); `startPage` 1 (0 si vacío) y `endPage` = `total` [I].
- `codMensaje`: **número** de 7 cifras; notificaciones (`tipoMsj` 2) `7000000 + seq`, mensajes (`tipoMsj` 1) `8000000 + seq` (`seq` crece con la recencia). El controlador (`buzon().mensajes()`, `noLeidos()`…) sigue dando el código como texto (el `idSunat` canónico que entrega el adaptador).
- `fecPublica` = `fecEnvio` = `fecVigencia`: `dd/MM/yyyy HH:mm:ss` **hora de Lima** [I]; el adaptador usa `fecPublica`. La fecha ISO esperada es `AAAA-MM-DDThh:mm:ss-05:00` (`buzon().fechaIso(m)`). La más reciente: `2026-12-08T17:00:00-05:00`; cada una anterior, 37 min antes.
- `indEstado`: `IND_ESTADO_LEIDO` = 1 (= `INDICADOR_LEIDO` del adaptador, **confirmado T13**) si leído, `IND_ESTADO_NO_LEIDO` = 0 si no (ausente en `buzon_sin_leido`). `cantidadArchAdj`: 1 si `seq % 5 == 0`, si no 0. `codUsremisor`: el remitente sintético. `indTipmsj`: la bandeja (`tipoMsj`).
- Detalle — **confirmado T13 (SOL real, corrida `leer` del 2026-12-10)**: `GET obtenerDetalleNotiMen?tipoMsj&codigoMensaje`, 200, `application/json` (~1,7 KB), objeto `{ codMensaje: null, indTipmsj: null, desAsunto: null, msjMensaje: string (contenido: texto/HTML), codUsremisor: null, indTexto: "3", codUsuario: string (RUC del titular: sensible), nombUsuario: string (sensible), indEstado: null, fecEnvio: null, fecLectura: null, fecEliminado: null, fecVigencia: null, tipoDestino: 0, objDestino: null, listAttach: [{ codMensaje: null, codArchivo: null|number, nomArchivo: null|string, nomAdjunto: null, cntTamarch: null|number, numId: null|number, indMensaje: "2"|"3", numEcm: "", … }], archivoAdjunto: false, indTipGen: null, fecPublica: null, indAlerta: null, msjAdicional: null, nombreEmisor: null, registroEmisor: null, mailEmisor: null, codTipnotif: null, codDepen: string, indAviso: null, updateLeido: boolean, url: string, indDesta: 0, indUrg: 0, sistema: 0, countNotiMen: [n, n, n], codTipos: ["00","01","00"] }`. Los metadatos (asunto, fecha, remitente) vienen del listado. El falso lo replica con valores sintéticos: `msjMensaje` = `<p>Texto sintético del mensaje <cod>.</p>` (`buzon.mensaje` lo cambia), `codUsuario`/`nombUsuario` de `buzon.titular` (por omisión `TITULAR_SINTETICO`), `listAttach` = un elemento por adjunto (`nomArchivo`, `cntTamarch` 123+i, `numId`, `indMensaje` "2") más uno casi vacío (`indMensaje` "3"), `url` = `<origen del pedido>/cl-ti-iagenerador/gendocS1Alias?codigoMensaje=<cod>` (`buzon.urlContenido` lo cambia), `updateLeido` = `true` solo si ESE pedido acaba de marcarlo leído (como SUNAT; `buzon.updateLeido` lo fuerza), `countNotiMen` = `[0, no leídos de mensajes, 0]`. **[I]**: el host y la forma real de `url` (el contrato imprime su clase: `url_contenido=…`), qué significa `indTexto` y `cntTamarch` (¿KB?). `gendoc`: `<html><body><p>Contenido sintético del mensaje <cod>.</p></body></html>` (`buzon.contenido` lo cambia). `bajarArchivo`: `%PDF-1.4 sintetico …` (el adaptador no lo pide en 046: forma real desconocida).
- `listarCarpetas` (forma real): **arreglo de 2** `{ codCarpeta: "01"|"02", codMensaje: 0, numRuc: null, nomCarpeta: "Notificaciones"|"Mensajes", codUsumodif: null, codUsuregis: null, cantMensajes }`; en el falso, `cantMensajes` = no leídos de la carpeta (vivo) y la primera es la de notificaciones; el visor los pinta en `span.count-noti` / `span.count-mensj`.

### Escenarios nuevos y `buzon` (en la forma objeto: `{ base?, intermedias?, buzon?: OpcionesBuzon }`)
Por omisión (`ok` y todos los demás): 25 notificaciones (`tipoMsj` 2; posiciones 0 y 3 **no leídas**), 0 mensajes (`tipoMsj` 1).

| Escenario | Efecto |
|---|---|
| `buzon_vacio` | 0 y 0; `carpetas` en 0 |
| `buzon_450` | 450 notificaciones (18 páginas de 25; 3 llamadas de 200) |
| `buzon_llegada_mitad` | 60 notificaciones; **una sola vez**, al recibir el primer pedido de `page=2` (`tipoMsj` 2) llegan 3 mensajes más recientes y no leídos **antes** de responder (la página 2 repite las 3 últimas de la 1; total 63). `buzon().restaurar()` la rearma |
| `buzon_json_hostil` | `hostil: { variante, enPagina }`; por omisión `tipos` en la página 1. También se puede usar `buzon.hostil` con cualquier base |
| `buzon_sin_leido` | filas sin `indEstado` |
| `sin_opcion_buzon` | la cabecera no tiene `#aOpcionBuzon` |
| `visor_colgado` | `listNotiMenPag` llega (cuenta) y no responde hasta `retrasoVisorMs` (10 min); `cerrar()` lo corta |
| `visor_desconocido` | `visor/master` carga otra pantalla: título y `h1` «Servicio en mantenimiento» con RUC, usuario y clave tecleados (hostil), botones «Reintentar ahora» y «Cerrar aviso» (`clicDesconocida`); sin tabla, bandejas ni paginación; no pide nada |
| `intermedia_tardia` | «datos de contacto» (iframe `#ifrVCE` + modal «Informativo») aparece `retrasoIntermediaMs` (1500 ms) **después** de que `#divOpcionesIzquierda` ya estaba y tapa `#aOpcionBuzon` (O-5) |

Variantes hostiles (`VarianteHostil`): `tipos` (`codMensaje` booleano, `indEstado` arreglo, `desAsunto` objeto), `campos_faltantes` (fila 0 sin `codMensaje`, fila 1 sin `desAsunto`), `proto` (clave `__proto__` en el cuerpo y en la fila 0, con `indEstado` de leído), `codigo_fuera_patron` (`../../etc/passwd"><script>x</script>`), `asunto_control` (NUL, ESC, `\r\n`, U+2028), `fecha_ilegible` (`fecPublica`), `fechas_no_descendentes` (las dos primeras filas con `fecPublica` cambiada), `sobre_tope` (500 filas), `cuerpo_gigante` (> 2 MB), `json_invalido` (truncado), `html` (200 `text/html`, sesión vencida), `total_inconsistente` (`total: -3`, `records: "muchos"`).

`OpcionesBuzon`: `notificaciones`, `mensajes`, `noLeidos` (posiciones, 0 = más reciente), `mensajesNoLeidos`, `tamanoPagina`, `llegada: { alPedirPagina, nuevos }`, `hostil`, `asunto(seq, tipoMsj)` y `contenido(codMensaje)` (canarios en el asunto y en `gendoc`; el DOM nunca los repite); T13: `detalle(cod)` (JSON propio), `mensaje(cod)` (`msjMensaje`), `titular` (`codUsuario`/`nombUsuario`), `updateLeido` (forzado) y `urlContenido(cod, origen)`. `OpcionesSolFalso` suma `retrasoVisorMs` y `retrasoIntermediaMs`.

### `SolFalso.buzon(url?)` → `BuzonFalso`
Datos del buzón del escenario de esa URL (`urlPara`); sin argumento, el del escenario por omisión. Cada escenario (cada `urlPara`) tiene su propio buzón y estado de lectura; se crea al primer uso. `mensajes(tipoMsj = 2)` (2 = notificaciones, 1 = mensajes; ídem `noLeidos` y `llegan`) (copia, más reciente primero: `codMensaje`, `tipoMsj`, `seq`, `asunto`, `remitente`, `fecha: Date`, `leido`, `adjuntos`), `noLeidos(tipoMsj)` (códigos), `fechaIso(m)`, `llegan(n, tipoMsj)` (devuelve los códigos nuevos), `fijarLeido(cod, leido)` (no suma a `marcadosLeido`), `restaurar()`. `fijarEscenario` descarta el buzón del escenario por omisión.

### Contadores nuevos
`visorMaster`, `listNotiMenPag`, `listarCarpetas`, `consultarAlertas`, `estaticosVisor`, `postsVisor` (todo POST a `ol-ti-itvisornoti` o `cl-ti-iagenerador`, incluidos `consultarAlertas` y `bajarArchivo`), `rutasInesperadasVisor` (arreglo), `clicBuzon`, `clicSiguiente`, `clicAnterior`, `clicTab`, `clicFila` (T13), `listados` (arreglo de `{ tipoMsj, page }` en orden), `porMensaje` (`{ [codMensaje]: { detalle, gendoc, bajarArchivo } }`, sin prototipo), `marcadosLeido` (arreglo de `codMensaje`), `listadosPorRuc` (por RUC tecleado; separa clientes), `sesionesAbiertas` (creadas menos «Salir»; `reiniciar()` conserva las abiertas). Nada se cuenta si la guarda aborta el pedido en el navegador. Los 3 pedidos de la página del menú (detalle, `gendoc`, `bajarArchivo`) siguen contando en `lecturas` como en 045: quien mida el buzón debe dejar pasar el menú y llamar `reiniciar()` (o esperar `lecturas` = 3) antes de medir, o contar con la guarda en su sitio.
