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
