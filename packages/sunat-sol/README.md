# @contapp/sunat-sol

Navegador controlado (Playwright) para entrar a SOL: login, pantallas intermedias y salida segura (spec 045) y lectura del buzón electrónico (`PlaywrightSolPortal`, spec 046). Es el único paquete que depende de Playwright y solo lo importa `apps/worker`.

## Pruebas

| Comando | Qué corre | ¿Toca SOL real? |
|---|---|---|
| `pnpm --filter @contapp/sunat-sol test` | `*.spec.ts` (unitarias y contra el SOL falso local, con Chromium real) | No |
| `pnpm --filter @contapp/sunat-sol test:int` | `*.int.spec.ts` | No |
| `pnpm --filter @contapp/sunat-sol test:contrato` | `src/sol.contrato.spec.ts`, solo con `SOL_CONTRATO=1` (login; con `SOL_CONTRATO_BUZON`, el buzón) | **Sí** |

La prueba de contrato nunca corre en `test`, `test:int` ni en CI. Sin `SOL_CONTRATO=1` se omite y termina en verde sin hacer nada.

## Prueba de contrato contra SOL real (la corre el usuario)

Tiene dos formas, según `SOL_CONTRATO_BUZON`:

- **Sin esa variable (045)**: **un solo** login con tu RUC, usuario y clave SOL, cruza las pantallas intermedias que aparezcan (método de autenticación, datos de contacto, avisos), llega al menú y hace «Salir». No abre el buzón.
- **Con `SOL_CONTRATO_BUZON=listar|puerta|leer` (046)**: usa `PlaywrightSolPortal` por su puerto público (cada captura es un login y un «Salir»). Ver «Buzón» más abajo.

En ambos casos imprime solo líneas `[contrato-sol]`: nombres de pantallas, conteos, formas, tiempos y, si falla, la clase del error y su `detalle`; nunca valores (RUC, usuario, clave), URLs, textos de página, asuntos, códigos de mensaje, remitentes, fechas ni contenido.

### En Windows (PowerShell), desde la raíz del repo

```powershell
# 1. Dependencias y build de los paquetes de los que depende (una vez, o tras actualizar el repo)
pnpm install
pnpm --filter "@contapp/sunat-sol..." build

# 2. Navegador: o el Chromium de Playwright...
pnpm --filter @contapp/sunat-sol exec playwright install chromium
#    ...o el Edge que ya trae Windows (no descarga nada): usa SOL_CONTRATO_CANAL=msedge en el paso 3.

# 3. Datos de acceso: crea a mano packages\sunat-sol\.env.contrato (git lo ignora; no lo compartas).
#    Una variable por línea, sin comillas ni espacios alrededor del «=»:
#    SOL_CONTRATO=1
#    SOL_CONTRATO_RUC=<RUC>
#    SOL_CONTRATO_USUARIO=<usuario SOL>
#    SOL_CONTRATO_CLAVE=<clave SOL>
#    SOL_CONTRATO_CANAL=msedge        # opcional: msedge | chrome | chromium
#    SOL_CONTRATO_BUZON=listar        # opcional (046): listar | puerta | leer. Sin ella, solo login y salida.
#    SOL_CONTRATO_AUTORIZACION=AAAA-MM-DD  # obligatoria para puerta: fecha de la autorización escrita del titular
#    SOL_CONTRATO_VISIBLE=0           # opcional: sin ventana (headless), solo para comparar; SOL real lo corta (P-7).
#                                     # Por omisión abre el navegador CON ventana, como el worker (SOL_NAVEGADOR).
#    (Alternativa: las mismas variables con $env: en la sesión; tienen prioridad sobre el archivo.)

# 4. Correr (una sola vez; para otro modo, cambia SOL_CONTRATO_BUZON en el archivo y vuelve a correr)
pnpm --filter @contapp/sunat-sol test:contrato

# 5. Al terminar, borra el archivo con la clave
Remove-Item packages\sunat-sol\.env.contrato
```

En macOS/Linux es lo mismo con `export` en lugar de `$env:`. El canal (`SOL_CONTRATO_CANAL`) se pasa por variable de entorno, no como argumento de la línea de comandos. Esta prueba solo lee `packages/sunat-sol/.env.contrato` (ignorado por git; el config de vitest lo carga únicamente en `--mode contrato`), nunca el `.env` general. `SOL_CONTRATO_URL_INICIO` (una URL de `127.0.0.1`) existe solo para probar esta misma prueba contra el SOL falso; no la pongas contra SOL real.

### Buzón: `SOL_CONTRATO_BUZON` (046, CA-14)

> **Advertencias.**
> - **Nunca se abre un mensaje no leído.** Abrirlo lo marca como leído en SOL (RF-126) y no se puede deshacer. `listar` y `puerta` no abren ninguno; `leer` solo abre uno que SOL ya da por leído y, si no hay ninguno, falla sin abrir otro.
> - **`puerta` solo con autorización escrita del titular** (y con un no leído real que pueda arriesgarse). Es la prueba de que listar no marca como leído: si la guarda fallara, podría marcar el mensaje más reciente. Guarda la autorización y no la corras sin ella: `puerta` exige `SOL_CONTRATO_AUTORIZACION=AAAA-MM-DD` (fecha de la autorización, no futura) y, sin ella, falla antes de cualquier login.
> - Las tres prueban SOL real: corre cada una **una vez**, sin repetir en seguida. Si SOL pide captcha o la clave falla, no reintentes (ver abajo).

| Modo | Qué hace | Requisito |
|---|---|---|
| `listar` | Una captura completa (sigue los cursores hasta el final): imprime filas, páginas, leídos y no leídos, coherencia con el total que declara SOL, tiempos por llamada, los contadores de no leídos del visor (`contador_visor notificaciones=N mensajes=M`) y si el visor llegó a leer algo (debe ser 0). | Ninguno. Corre una vez **de día** y otra **entre 00:00 y 06:00** (la línea inicial trae `hora_lima` y `franja`). |
| `puerta` | (048) Dos capturas completas (dos sesiones). Anota, solo en memoria, los mensajes que el **visor intentó abrir** (el primero de cada listado: la guarda lo aborta) y exige que al menos uno esté no leído; luego comprueba que **todos** esos siguen no leídos, que no se perdió ningún no leído y que los contadores del visor que se vean en ambas capturas son coherentes. Imprime solo conteos: `intentados`, `intentados_no_leidos`, `siguen_no_leidos`, `perdidos`, `nuevos`, `intentados_fuera_del_listado`, `indicador_raro`, `otros_pedidos_de_lectura`. Termina con `PUERTA FAVORABLE`, `NO FAVORABLE` o `INCONCLUSA` (repetir). | Al menos un no leído que el visor intente abrir (el primero de alguna página de alguna bandeja); si no hay, falla antes de la segunda captura. Autorización escrita del titular. |
| `leer` | Lista hasta encontrar un mensaje que SOL ya da por leído (el más reciente de ellos) y abre **solo ese** con `obtenerMensaje` (P-1 b): imprime formato, largo del cuerpo, adjuntos con nombre (solo metadatos: 046 no descarga adjuntos), `updateLeido`, la clase de la `url` del contenido, tiempos y las lecturas del visor (esperado: 1 detalle, 0 o 1 contenido, **0 archivo**, `updateLeido=false`, `marcaLeido=false`; con `updateLeido=true` o `marcado_por_sunat`, `ALERTA`). | Al menos un mensaje leído. Si no hay ninguno, falla sin abrir otro. |

Tras una `puerta` favorable, anótala en `docs/specs/046-buzon-sol-real/resultados.md`. (048: no entres al buzón de SOL para confirmarlo: al abrirlo, SOL abre solo el primer mensaje de la bandeja y lo marcaría leído; la prueba ya compara el estado que devuelve SUNAT.) Solo entonces se fija `SOL_PUERTA_BUZON` (ver abajo). Con `NO FAVORABLE`, `INCONCLUSA` o una línea `ALERTA`, no abras producción y avisa.

Qué imprime además (siempre, también si falla), para confirmar en SOL real lo que el SOL falso solo supone:

- `forma listNotiMenPag campo=… tipo=… presente=… distintos=…` y lo mismo para `forma listarCarpetas`: nombre de cada campo del JSON, su tipo, en cuántas respuestas o filas aparece y cuántos valores distintos tiene; **nunca el valor**. Sirve para ajustar `src/buzon/json.ts` y los campos de `selectores.ts` (`JSON_VISOR`) si SUNAT difiere del falso.
- `buzon abortado n=… tipo=abortado_guarda motivo=visor host=… ruta=… metodo=… recurso=…`: los pedidos que las guardas abortaron, agrupados. Con `motivo=visor` están los que la **lista blanca del visor** frenó (estáticos u otras rutas que el visor real pide y el falso no): confirma que ninguno es imprescindible para que el visor liste. La ruta sale enmascarada (`*` en segmentos largos o con dígitos); `host=externo` es cualquier dominio que no es de SUNAT.
- `captura N lecturas_del_visor …`: respuestas de detalle, contenido o archivo que llegaron a la red. En `listar` y `puerta` deben ser 0; si no, la prueba falla con `ALERTA`.
- (T13) `captura N listado n=… params=… page=… total=… records=… startPage=… endPage=… filas=… leidos_si_indEstado_es_1=… orden_fecPublica=… orden_fecEnvio=…`: una línea por respuesta del listado, en orden. Los parámetros de la URL salen con su valor solo si es corto (≤ 3 letras o dígitos); si no, `otro(len=N)`.
- (T13) `valores listNotiMenPag campo=… valores=0:18,1:7`: conteo por valor de los campos cuyos valores son todos cortos (≤ 3 caracteres, ≤ 6 distintos; un código de mensaje nunca sale); `patrones_fecha=99/99/9999 99:99:99:25` (dígitos → 9); en `listarCarpetas`, `rotulos=` de `nomCarpeta` (rótulos cortos sin dígitos; si no, `otro(len=N)`). Con esto se confirma qué valor de `indEstado` es «leído» (compáralo con lo que SOL muestra, sin abrir nada) y qué son `total`/`records`.
- `diag …` solo para errores traducidos, fallas de la barrera e inventarios de botones (como en el login). (T13) Si falla la navegación del visor, `diag … tipo=inventario causa=visor iframe=iframeApplication` y una línea por clicable del visor: así se ven sus controles (bandejas y botones de paginación; en SOL real los de paginación no tienen texto: `otro(len=0)`).
- (048) `captura N bandeja=B faltan=… vigencia_dias_min=… vigencia_vencidas=…`: si SOL entrega menos filas que las que declara, cuántas faltan y cuán cerca están de vencer las que sí llegan (hipótesis: SOL oculta las de vigencia vencida).
- (048) `captura N diag contador bandeja=B control=… en_control=… en_marco=… visible=… texto_forma=…`: por qué no se lee un contador (cuántos hay dentro de la bandeja y en el visor, y la forma del texto con dígitos → 9 y letras → a).
- (T13) `captura N contador_visor notificaciones=N mensajes=M`: el número de `span.count-noti` / `span.count-mensj` del visor al terminar la captura (`no_visto` si no tenía la forma «(n)»).
- (T13) `indEstado` 1 = leído está confirmado (`INDICADOR_LEIDO_CONFIRMADO=true`): `leer` abre un mensaje ya leído. Si se volviera a `false`, `leer` termina en `no_disponible` sin abrir nada.

Ejemplo de la forma (datos del SOL falso):

```
[contrato-sol] canal=msedge visible=true modo=puerta hora_lima=02 franja=madrugada_00-06 msPorPaso=15000 msTotal=60000 msTotalCaptura=180000 maxPaginasPortal=20
[contrato-sol] captura 1 llamadas=1 mensajes=25 leidos=23 no_leidos=2 sin_duplicados=si fechas_iso=25/25 orden_descendente=si completa=si
[contrato-sol] captura 1 tiempos_ms llamadas=[1619] total=1619 salir=213
[contrato-sol] puerta primero_es_no_leido=si mensajes=25
[contrato-sol] puerta conjunto_no_leidos=iguales captura1=2 captura2=2 perdidos=0 nuevos=0 primero_sigue_no_leido=si
[contrato-sol] puerta contador_visor=iguales captura1 notificaciones=2 mensajes=0 captura2 notificaciones=2 mensajes=0
[contrato-sol] PUERTA FAVORABLE
```

### Qué hacer con el resultado

Copia a `docs/specs/045-sol-base/resultados.md` (login) o a `docs/specs/046-buzon-sol-real/resultados.md` (buzón) **solo** las líneas que empiezan con `[contrato-sol]` y la última línea del resumen de vitest (`Tests 1 passed` o `1 failed`). Ejemplo de la forma esperada del login:

```
[contrato-sol] canal=msedge visible=true msPorPaso=15000 msTotal=60000
[contrato-sol] pantallas vistas (4): login > menu > datos_contacto > menu
[contrato-sol] login hasta menú: 7417 ms
[contrato-sol] salir y cerrar contexto: 1211 ms salida=confirmada
[contrato-sol] resultado: OK (login, intermedias, menú y salida)
```

Si falla, la prueba imprime además líneas `[contrato-sol] diag …` (diagnóstico seguro: fase, tipo de evento, host de SUNAT o «externo», ruta enmascarada, nombres de parámetros sin valores, códigos y, si una intermedia no se pudo resolver, un inventario de botones con su texto solo si es un rótulo conocido; si no, `otro(len=N)`). Una línea que contuviera tu RUC, usuario o clave —o, en el buzón, un asunto, código, remitente o nombre de adjunto leído— se reemplaza por «línea omitida». Pégalas también.

Antes de pegar, revisa que no haya tu RUC, usuario, clave, URLs, asuntos ni textos de pantallas (la prueba no los imprime, pero confírmalo). Con esa salida se confirman o ajustan los selectores de `src/selectores.ts` (T11 de 045; T13 de 046).

### Si falla: NO reintentar

- `clase=ErrorCredencial`: SOL rechazó la clave. **No lo repitas**: varios intentos seguidos pueden bloquear la clave SOL. Verifica la clave entrando a mano al portal.
- `detalle=captcha`: SOL mostró un desafío. **No reintentes** en seguida; el robot no lo resuelve y repetir lo agrava. Espera, o entra a mano para despejarlo.
- `detalle=mfa_obligatorio`: SOL exige código de doble factor y no hay «continuar sin código». No es reintentable.
- `detalle=pantalla_desconocida` o `selector`: SOL mostró algo nuevo o cambió. Copia la línea `pantallas vistas` y avisa; no hay que volver a correrla hasta ajustar `selectores.ts`.
- `detalle=perfil_insuficiente` (buzón): el usuario SOL no tiene la opción «Buzón Electrónico» en su menú.
- `detalle=formato` (buzón): el JSON del visor no tiene la forma esperada; copia las líneas `forma …` y avisa.
- `detalle=no_leido` (buzón): se pidió abrir un mensaje que SOL da por no leído; no se pidió nada (abrirlo lo marcaría).
- `detalle=marcado_por_sunat` (buzón, **ALERTA**): el detalle de un mensaje que el listado daba por leído llegó con `updateLeido: true`. No abras producción y avisa.
- `ErrorTransitorioSol` (`timeout`, `red`, `retorno_oauth`, `navegador`): problema de red o del portal; si se repite, avisa antes de volver a intentar.

## Buzón en producción (046)

El worker usa `PlaywrightSolPortal` con `SOL_PORTAL=playwright`: una sesión SOL por trabajo (un login y un «Salir», `cerrarSesion` en `finally`), listado desde la respuesta JSON del visor (nunca del DOM) y lectura de un mensaje solo si SOL ya lo da por leído (contenido sí; adjuntos solo como metadatos, sin descarga, hasta decidir cómo descargarlos). Todo documento se entrega con una CSP `sandbox` sin descargas y la lectura propia corre en un mundo aislado del visor. En `NODE_ENV=production` el buzón queda cerrado (`no_disponible`) hasta que se fije `SOL_PUERTA_BUZON=AAAA-MM-DD` con la fecha del acta de una `puerta` favorable; `SolAuth` real no se ve afectado. La ventana de captura (por omisión 00:00 a 06:00, hora de Lima) vive en `buzon_programacion` (`ventana_inicio_min`, `ventana_duracion_min`), no en una variable de entorno. Ver `docs/03-arquitectura.md` §3 y `.env.example`.

## En el worker (P-7)

Con `SOL_PORTAL=playwright`, el pool abre Chromium **con ventana** por omisión (`SOL_NAVEGADOR=con_ventana`; `sin_ventana` = headless), porque SOL real corta la conexión al modo headless. En un servidor sin pantalla hace falta una pantalla virtual (Xvfb, con `DISPLAY` definido) en el proceso que consume la cola `sol`; sin ella el navegador no arranca y cada verificación termina en `ErrorTransitorioSol` `navegador`. No se cambia el user agent. Las pruebas contra el SOL falso corren sin ventana.

El diagnóstico (`OpcionesSol.diagnostico`) es solo para la prueba de contrato: el worker no lo activa.
