# Spike SOL · buzón (solo lectura)

Script **desechable** para medir, antes de la spec 045 («SOL base + SolAuth real») y la 046 («Buzón SOL real»):

1. si el login de SOL presenta **captcha o desafío anti-bot**;
2. **cuánto tarda** el login y la apertura de la bandeja;
3. la **forma del HTML** de la bandeja y del detalle (frames, tablas, filas, controles) y su **paginación**;
4. sobre todo, **si listar el buzón marca mensajes como leídos**.

No es código de producción ni parte del monorepo (no está en `pnpm-workspace.yaml`). Contexto: `docs/investigacion/conexiones-sol.md` §3.2, §3.3, §4 y §7.

## Qué hace y qué NO hace
- Hace el **login** por ti (para medir su tiempo). Si no reconoce el formulario, te pide hacerlo a mano.
- En el buzón **tú navegas** y pulsas Enter en la terminal. El script **nunca hace clic dentro del buzón**: solo observa la página y la red.
- **Un login rechazado, sin confirmar o con captcha detiene todo.** Nunca reintenta (para no bloquear la clave).
- Entre login y login espera 30 s. Por defecto hace 3 logins.
- **No guarda** RUC, usuario ni clave: viven solo en memoria. La clave no se muestra al escribirla.
- La salida **no lleva texto** (ni asuntos, ni fechas, ni nombres), ni valores de campos, ni parámetros de URL, ni números de más de 4 dígitos. Las filas se identifican con un hash con sal aleatoria que no se guarda. **Sin capturas de pantalla.**
- **Bloquea la lectura mientras lista (versión 2).** El visor del buzón pide por su cuenta el detalle del primer mensaje (`obtenerDetalleNotiMen`), sin que nadie haga clic. El spike aborta ese pedido, el contenido (`gendoc`) y la descarga de adjuntos en todo momento, salvo durante el paso «abrir un mensaje ya leído».
- Del JSON del listado guarda solo la **forma**: nombres de campos, tipos y cuántas veces aparece cada código corto (por ejemplo, un indicador «0»/«1»). Así se compara el estado de leído entre sesiones sin guardar asuntos, fechas ni códigos de mensaje.
- Antes de escribir cada archivo lo revisa. Si encuentra 5+ dígitos seguidos o tus datos, lo nombra `NO-COMPARTIR-…`.

## Antes de correrlo
1. **Usuario secundario de perfil mínimo** (decisión P-2), en SOL › Administración de usuarios secundarios, solo con acceso al **Buzón Electrónico**. El script no corre si respondes que no lo es.
   Pasos oficiales ([orientación SUNAT](https://orientacion.sunat.gob.pe/07-creacion-de-usuario-secundarios-de-la-clave-sol)): SOL con la clave del titular › «Acceso Directo» › «Administración Usuarios» › «Crear Usuario» › documento y usuario/clave › «Asignar Perfiles» › marca **solo** el perfil u opción del buzón y desmarca el resto › «Siguiente» › «Grabar». Si no aparece una opción de buzón asignable, anótalo: es un resultado del spike.
2. Ten **al menos un mensaje ya leído** en el buzón si quieres medir el detalle (paso 3). Si no hay, responde `n` y el script no abre nada.
3. Anota cuántos mensajes **no leídos** ves en la web antes de empezar (te lo preguntará).
4. Node 22 o superior en tu máquina.

## Cómo correrlo
No necesita el backend, el frontend, la base ni Redis: es un script suelto.

**Recomendado (sin descargar navegador):** usa el Edge o el Chrome que ya tienes instalado.
```bash
cd tools/sol-spike
npm install                              # instala playwright 1.63.0 solo en esta carpeta
node prueba-local.mjs --canal msedge     # opcional: prueba con HTML sintético, sin red
node spike.mjs --canal msedge            # el spike real (o --canal chrome)
```

**Alternativa:** el Chromium de Playwright. Si `npx playwright install chromium` falla por tiempo de espera (red lenta, antivirus o proxy), sube el límite o usa la opción recomendada:
```powershell
$env:PLAYWRIGHT_DOWNLOAD_CONNECTION_TIMEOUT="300000"; npx playwright install chromium
node spike.mjs
```

Opciones:

| Opción | Para qué |
|---|---|
| `--repeticiones N` | Logins totales (mínimo 2, por defecto 3). Los dos primeros miden el buzón y los demás solo el tiempo de login |
| `--canal msedge` / `--canal chrome` | Usa tu Edge o Chrome instalado en vez del Chromium de Playwright (no descarga nada) |
| `--login-manual` | No pide la clave en la terminal: tú ingresas en el navegador. El tiempo de login no se mide |
| `--sin-detalle` | Salta el paso de abrir un mensaje ya leído |

## El recorrido (lo que te pedirá)
**Sesión 1**
1. Login automático.
2. «Abre Buzón Electrónico SIN hacer clic en ningún mensaje». Pulsa Enter → se mide la bandeja.
3. ¿Cuántos no leídos ves?
4. Si hay otra página, pásala con «Siguiente» y pulsa Enter (o escribe `n`).
5. Cierra con «Salir» y pulsa Enter.

**Sesión 2** (sesión nueva)
1. Abre otra vez el buzón sin hacer clic en mensajes → se compara fila por fila con la sesión 1.
2. ¿Cuántos no leídos ves?
3. (Opcional) Abre **solo un mensaje que ya figure como leído** → se mide el detalle.
4. Vuelve a la bandeja → se verifica que nada cambió.

**Sesión 3**: solo el login, para tener más muestras del tiempo.

> Córrelo **dos veces**: una de día y otra entre las 02:00 y las 03:00 de Lima (la ventana del robot será 00:00–06:00). Guarda ambos `resumen.json`.

**Prueba con mensajes no leídos** (la que decide si listar marca): con autorización escrita del titular si la empresa no es tuya, anota fuera del repo cuántos no leídos hay y córrelo sin abrir nada:
```powershell
node spike.mjs --canal msedge --repeticiones 2 --sin-detalle
```
Al terminar, revisa en la web que siga el mismo número de no leídos.

> ⚠️ **Nunca abras un mensaje no leído.** Si dudas, escribe `n`. Si SUNAT muestra un captcha o rechaza la clave, **no reintentes**.

## Qué compartir
- La salida queda en `salida/AAAA-MM-DD-HH-MM/` (ignorada por git):
  - `resumen.json`: tiempos, captcha, forma de la bandeja, paginación, red (método, ruta enmascarada, estado y tiempo) y las conclusiones.
  - `formas.json`: el esqueleto completo de cada página, sin texto. Es más grande; compártelo solo si te lo pido.
- **Ábrelos y revísalos** antes de pegarlos en el chat. No compartas capturas, HTML guardado desde el navegador ni nada con `NO-COMPARTIR` en el nombre.
- Pasa los datos a `docs/investigacion/spike-sol-resultados.md`. Sirven también tus observaciones («apareció un aviso de…», «el buzón abre en otra pestaña»), sin datos del contribuyente.

## Cómo leer las conclusiones
| Campo | Valor | Significa |
|---|---|---|
| `marca_al_listar.conclusion` | `listar_no_marca` | Las filas no cambiaron de forma entre sesiones y los no leídos coinciden. Lo esperado |
| | `REVISAR: …` | Algo cambió. Mira `tiposDeCambio` (qué clase o grosor cambió) y los conteos que diste |
| `tras_detalle.conclusion` | `abrir_un_leido_no_cambio_nada` | Abrir un leído no tocó la bandeja |
| `bandeja.lista.grupos_por_forma` | p. ej. 2 grupos | Suele separar leídos de no leídos; compara con el conteo que viste |
| `tiempos.estimado_por_cliente_ms` | < 30000 | Cumple el objetivo de 023 (720 clientes en 3 h con 3 navegadores) |

## Pruebas del propio script (sin SUNAT)
- `node prueba-local.mjs [--canal msedge]`: análisis sobre HTML sintético (bandeja en iframe, leídos/no leídos, captcha, sin filtraciones).
- `node prueba-flujo.mjs [--canal msedge]`: flujo completo contra un SOL falso en `127.0.0.1` (login ok, login rechazado sin reintento, detalle de un leído, sin usuario secundario). Usa `SOL_SPIKE_PRUEBA_URL`, que solo acepta `127.0.0.1`.
