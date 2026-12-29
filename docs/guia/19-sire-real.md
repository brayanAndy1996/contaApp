# 19 · Conectar con el SIRE real

> Anterior: [18 · Catálogo de proveedores](18-catalogo-de-proveedores.md) · Siguiente: [20 · Enviar a SUNAT](20-enviar-a-sunat.md) · Índice: [00-indice.md](00-indice.md)

Al terminar este módulo vas a poder decidir qué conexiones reales con SUNAT enciendes (la lectura del SIRE, la entrada a SOL y, aparte, el envío del archivo), saber qué necesitas y cómo se activa cada una, probar la conexión sin guardar ninguna clave en la base de datos, y reconocer cada error que puede salir con lo que significa.

> **Seguridad primero.** Con la configuración que trae ContApp (`KEY_PROVIDER=mock`), la llave que protege las credenciales está **dentro del repositorio** (`packages/crypto/fixtures/mock-kek/`). Quien tenga el código puede abrir lo que guardaste. **Nunca guardes una clave SOL ni un client_secret reales con esa llave.** Más abajo está el camino seguro.

## Para qué sirve

ContApp puede hablar con SUNAT por tres caminos distintos. Cada uno se enciende por separado, con una variable del worker, y todos vienen **apagados**:

| Conexión | Variable | Qué hace | Cuándo es real |
|---|---|---|---|
| SIRE, lectura | `SIRE_CLIENT=http` | Descarga propuestas y el registro presentado. Solo lee. | Hecha (spec 041). Es la primera parte de este módulo. |
| SOL | `SOL_PORTAL=playwright` | Un navegador entra al portal SOL: verifica la clave SOL y lee el buzón sin marcar nada como leído. | Verificación de la clave: hecha (spec 045). Buzón: hecho, pero con la «puerta de producción» cerrada (spec 046). |
| SIRE, envío | `SIRE_ESCRITURA=http` | Envía el archivo de reemplazo a SUNAT y sigue su ticket. Es la única que **escribe**. | Hecha (spec 032), con doble interruptor. Se explica en el [módulo 20](20-enviar-a-sunat.md); aquí solo está el resumen. |

Los tres usan la misma llave de cifrado: si vas a guardar claves reales, primero lee «Camino 2 · A». Lo que sigue en esta sección es la lectura del SIRE; la entrada a SOL tiene su propia sección más abajo.

### La lectura del SIRE

Hasta ahora, «Descargar» en [Ventas](07-ventas.md) y [Compras](08-compras.md) traía datos de prueba. La spec 041 agrega la conexión real, **de solo lectura**: ContApp puede pedir a SUNAT:

- La **propuesta de compras** (RCE) de un periodo.
- La **propuesta de ventas** (RVIE) de un periodo.
- El **registro de compras ya presentado**, que usa «Importar historial» ([módulo 13](13-reglas-aprendidas.md)).

Es como pasar de practicar con facturas de ejemplo a bajar el SIRE de un cliente de verdad. Lo haces el día que arrancas el cierre del mes, cuando necesitas la propuesta real de cada cliente.

**La lectura no escribe nada en SUNAT.** No acepta, no reemplaza, no registra ni elimina. Enviar el archivo corregido es otra conexión, la spec 032 (ver «Enviar el archivo a SUNAT», más abajo).

**La conexión viene apagada.** Por defecto ContApp usa el simulador (`mock`). La real se enciende con una variable del worker, y mientras no la enciendas nada sale a internet.

## Quién puede usarlo

La conexión real no es una pantalla nueva: es otra fuente de datos para las descargas que ya conoces. Quién puede hacer qué no cambia.

| Rol | Guardar y «Verificar» credenciales | «Descargar» propuesta e «Importar historial» | Activar la conexión real |
|---|---|---|---|
| Dueño, Administrador | Sí | Sí | No (lo hace quien administra el servidor) |
| Contador | Sí | Sí (compras y ventas); el historial pide `reglas.gestionar` | No |
| Asistente | No | Descargar sí; verificar no | No |
| Lectura | No | No | No |

- Guardar y verificar piden `credenciales.editar`; descargar pide `sire.descargar` ([módulo 06](06-credenciales-y-trabajos.md) y [07](07-ventas.md)).
- Activar la conexión real es un cambio de configuración del servidor (el `.env` del worker), no una opción dentro de ContApp.

## Antes de empezar

Necesitas, **por cada cliente**, estos datos (cuatro en total):

| Dato | De dónde sale | Dónde se guarda en ContApp |
|---|---|---|
| `client_id` y `client_secret` | SUNAT Operaciones en Línea → «Credenciales de API SUNAT». Crea una aplicación con la URI «MIGE RCE y RVIE – SIRE» y alcance Web. | «Credencial SIRE» del cliente |
| Usuario SOL y clave SOL | Los del contribuyente (o de su usuario secundario con permiso al SIRE). | «Credencial SOL» del cliente |

ContApp pide el token con las cuatro cosas juntas: `client_id`, `client_secret`, el RUC con el usuario SOL, y la clave SOL. Si cambia la clave SOL, hay que volver a guardar o verificar la credencial SIRE ([módulo 06](06-credenciales-y-trabajos.md)).

Además:

- El entorno de [módulo 01](01-preparar-entorno.md) funcionando (PostgreSQL, Redis, worker).
- Probar primero con **tu propio RUC** o con uno que el contribuyente te haya autorizado por escrito. Lo que descargues queda guardado en la base de tu computadora.
- Un periodo **pasado** (por ejemplo, el mes anterior), mejor si tiene notas de crédito, dólares y boletas.
- Una clave SOL equivocada puede **bloquear el acceso SOL** del contribuyente. Verifica con calma antes de repetir.

## Paso a paso

Hay dos caminos. Empieza por el primero: no guarda nada.

### Camino 1: probar la conexión sin guardar claves (prueba de contrato)

Es una prueba manual que el equipo usó para validar la conexión con SUNAT. Lee las credenciales de variables de entorno de tu terminal, **no las guarda en la base de datos** y solo muestra formas (cantidad de columnas, estados, tiempos), nunca montos, RUC, nombres ni tokens.

1. Pon las variables en la terminal (no en un archivo del repositorio). En PowerShell, por ejemplo:
   ```powershell
   $env:SIRE_CONTRATO="1"
   $env:SIRE_CONTRATO_CLIENT_ID="<tu client_id>"
   $env:SIRE_CONTRATO_CLIENT_SECRET="<tu client_secret>"
   $env:SIRE_CONTRATO_RUC="<tu RUC>"
   $env:SIRE_CONTRATO_USUARIO="<tu usuario SOL>"
   $env:SIRE_CONTRATO_CLAVE="<tu clave SOL>"
   $env:SIRE_CONTRATO_PERIODO="202510"
   ```
   En Linux, macOS o Git Bash usa `export NOMBRE=valor`. `SIRE_CONTRATO_PERIODO` acepta varios periodos separados por coma (por ejemplo `202510,202509,202508`).
2. Ejecuta:
   ```bash
   pnpm --filter @contapp/sunat test:contrato
   ```
3. Lee las líneas que empiezan con `[contrato-sire]`.
4. Cuando termines, borra las variables de la terminal (`Remove-Item Env:SIRE_CONTRATO_*` en PowerShell) o cierra la ventana.

**Resultado esperado:** corren cuatro casos (token, compras, ventas y registro presentado) y pasan si SUNAT respondió con la forma conocida. Si algo falla, la línea dice el código HTTP y el código de SUNAT (`cod`), nunca el cuerpo completo.

Reglas de este camino:

- Sin `SIRE_CONTRATO=1` no corre nada, y nunca corre en las pruebas normales ni en la integración continua.
- Solo hace el pedido del token y consultas de lectura, y solo habla con los dos servidores del SIRE de SUNAT.
- Las claves **no** pasan por el `.env` del proyecto ni por la base de datos.

**Para practicar sin credenciales.** Con `SIRE_CONTRATO_FALSO=1` la misma prueba corre contra un servidor falso en tu computadora y no lee ninguna clave:

```bash
SIRE_CONTRATO=1 SIRE_CONTRATO_FALSO=1 pnpm --filter @contapp/sunat test:contrato
```

Debes ver cuatro pruebas verdes y una omitida, con líneas como `token: … vida 3600 s`, `compras 202610: … 80 columnas · encabezado igual al sintético sí` y `ventas 202610: … 40 columnas`.

### Camino 2: usar la conexión real dentro de ContApp

Hazlo solo si de verdad necesitas descargar desde las pantallas. Guardar claves reales exige **dos cambios de seguridad antes del cambio de conexión**.

**A. Cambia la llave de cifrado (`KEY_PROVIDER=local`).**

1. Con el proyecto compilado (`pnpm build`), crea tu propia llave:
   ```bash
   pnpm kek:generar
   ```
   Crea la carpeta `secrets/` (ignorada por git) con `kek-public.pem` y `kek-private.pem`, y muestra la huella de la llave. Si ya hay una llave en esa carpeta, **no la sobrescribe**.
2. Respalda `secrets/kek-private.pem` en un lugar seguro, fuera del repositorio. **Si la pierdes, pierdes todas las credenciales guardadas con ella.**
3. En tu `.env`, cambia estas líneas:
   ```text
   KEY_PROVIDER=local
   KEK_ID=local-2026-12
   KEK_PUBLIC_KEY_PATH=./secrets/kek-public.pem
   KEK_PRIVATE_KEY_PATH=./secrets/kek-private.pem
   ```
   `KEK_ID` es un nombre tuyo: minúsculas, números y guiones. No puede ser `mock`.
4. Reinicia el backend y el worker (terminal 1 del [módulo 01](01-preparar-entorno.md)).

El backend usa solo la llave pública: puede **guardar** credenciales pero nunca abrirlas. La privada la usa solo el worker, en memoria, cuando va a llamar a SUNAT.

Lo que se guardó antes con la llave de pruebas **no se puede leer con la nueva**. Vuelve a guardar las credenciales de cada cliente.

**B. Enciende la conexión real.**

1. En el `.env`, cambia solo esta línea:
   ```text
   SIRE_CLIENT=http
   ```
2. Reinicia el worker. Los otros adaptadores (`SOL_PORTAL`, `RUC_CLIENT`, `XML_PROVIDER`) se quedan como estaban (`mock`, salvo que hayas encendido SOL en «Conectar con SOL»).
3. Guarda la credencial SOL y la credencial SIRE del cliente con los datos reales ([módulo 06](06-credenciales-y-trabajos.md)).
4. Pulsa «Verificar» en la SIRE. Ahora esa verificación **sí consulta a SUNAT**.
5. En «Ventas» o «Compras», escribe el periodo pasado y pulsa «Descargar».

**Resultado esperado:** igual que antes: el trabajo «Descargando propuesta del SIRE» pasa a «Completado» y la grilla muestra las filas, pero ahora son las de SUNAT. Para volver al simulador, pon `SIRE_CLIENT=mock` (o borra la línea) y reinicia el worker.

> **Probar la lectura real no obliga a guardar claves.** Si solo quieres confirmar que la conexión funciona, usa el Camino 1.

## Conectar con SOL (clave SOL y buzón)

La entrada a SOL es opcional y viene apagada (`SOL_PORTAL=mock`). Cuando se enciende, un **navegador real** controlado por el worker entra al portal con el RUC, el usuario y la clave SOL del cliente. Sirve para dos cosas:

- **Verificar la clave SOL** con «Verificar» ([módulo 06](06-credenciales-y-trabajos.md)).
- **Leer el buzón SOL** del cliente sin marcar nada como leído ([módulo 14](14-buzones-sol.md)).

Las pantallas de ContApp son las mismas. Cambia lo que hay detrás.

### Qué necesitas

- Todo lo de «Antes de empezar», con **la clave SOL real** del cliente y su permiso. Con SOL real, una clave equivocada puede bloquear el acceso del contribuyente.
- `KEY_PROVIDER=local` con tu propia llave («Camino 2 · A»). Con `mock`, la clave real queda al alcance de quien tenga el código.
- Un navegador en la máquina del worker: el Chromium de Playwright o Edge o Chrome ya instalados (`SOL_NAVEGADOR_CANAL`). <!-- VERIFICAR: comando exacto para instalar el Chromium de Playwright fuera de la prueba de contrato (el README de packages/sunat-sol lo muestra solo para esa prueba) -->
- El navegador corre **con ventana**, porque SOL corta el navegador sin ventana. En un servidor Linux eso exige una pantalla virtual (Xvfb, variable `DISPLAY`). Sin ella, el worker de SOL no arranca y lo dice.

### Cómo se activa (desarrollo)

1. En el `.env` del worker y del backend, pon la **misma** línea: `SOL_PORTAL=playwright`. El backend la lee para negarse a abrir mensajes no leídos.
2. En el `.env` del worker, pon `SOL_RUCS_PERMITIDOS=` con los RUC de 11 dígitos con los que puedes entrar a SOL, separados por comas. Es obligatoria en desarrollo. Con cualquier otro RUC (como los del seed) el worker no abre el navegador.
3. Opcional: `SOL_NAVEGADOR=sin_ventana` (SOL suele cortarlo), `SOL_NAVEGADOR_CANAL=msedge` o `chrome`.
4. Reinicia el backend y el worker.
5. Guarda la credencial SOL del RUC permitido y pulsa «Verificar».

**Resultado esperado:** «Verificando clave SOL» tarda varios segundos y termina «Completado» («Verificada el <fecha>») o con error según lo que responda SOL; ver los casos en el [módulo 06](06-credenciales-y-trabajos.md#verificar-la-clave-sol-de-verdad).

Para volver al simulador, pon `SOL_PORTAL=mock` en los dos y reinicia.

### Qué garantiza el navegador

- **Solo habla con SUNAT.** Bloquea todo pedido a otros sitios, y las imágenes, fuentes y medios.
- **Nunca marca un mensaje como leído.** Bloquea los pedidos que abren un mensaje, bajan un adjunto o validan datos de contacto.
- **Un intento de entrada.** Si la clave se rechaza, no insiste.
- **No pide ni escribe códigos de doble factor.** Si SOL lo exige sin opción de omitir, el trabajo termina con error y la clave no se marca «Inválida».
- **No deja rastros.** Sin capturas, trazas ni videos. La clave no aparece en avisos, trabajos ni registros.
- **Sale de la sesión** con «Salir» al terminar, también si falla.

> Antes de usar SOL real con clientes, revisa los términos de uso de SOL. Es una decisión pendiente del titular del producto (registrada en la spec 045).

### La puerta de producción del buzón

Con `NODE_ENV=production` y `SOL_PORTAL=playwright`, la verificación de la clave SOL funciona, pero **el buzón responde «no disponible»** hasta que exista `SOL_PUERTA_BUZON`. Esa variable lleva la fecha (`AAAA-MM-DD`) del acta de una prueba especial: con un mensaje no leído real y autorización escrita del titular, se listó el buzón dos veces y el mensaje siguió no leído.

- **Hoy está cerrada.** Falta esa prueba y la de listado entre 00:00 y 06:00. No la fijes sin el acta: un valor inválido cuenta como ausente.
- **Qué significa para el usuario:** en producción el buzón real todavía no revisa clientes. Con el simulador, o en desarrollo con RUC permitidos, sí se puede probar.
- Las pruebas manuales contra SOL real están descritas en [`packages/sunat-sol/README.md`](../../packages/sunat-sol/README.md). Las corre el titular del producto, nunca la integración continua.

### Qué hace el buzón real

Lee las bandejas de notificaciones y mensajes, hasta 200 mensajes por revisión, en la ventana de **00:00 a 06:00 de Lima**, repartida entre clientes. Detalle y errores en el [módulo 14](14-buzones-sol.md). Los adjuntos se ven como «No descargable desde ContApp: ábrelo en SOL» y un mensaje no leído en SUNAT no se abre desde ContApp.

### Qué sigue simulado en SOL

Aun con `SOL_PORTAL=playwright`:

- **Declaraciones del PDT 621** de la prorrata ([módulo 15](15-prorrata-igv.md)): responden «no disponible» en lugar de inventar datos.
- **Emitidos de SOL** para «Cruzar con SOL» ([módulo 07](07-ventas.md)): igual.

Con `playwright` esas dos funciones fallan a propósito, para que en producción nunca aparezcan datos inventados. Con `mock` siguen dando datos de prueba. <!-- VERIFICAR: cómo ve el usuario el error de «Obtener declaraciones» y «Cruzar con SOL» con SOL_PORTAL=playwright (el código responde `no_disponible`; no comprobé el texto en pantalla) -->

## Enviar el archivo a SUNAT

La tercera conexión es la única que **escribe** en SUNAT: envía el archivo de reemplazo ya generado y sigue su ticket hasta que SUNAT lo procesa (spec 032). Tiene un **doble interruptor**, apagado por defecto: la variable `SIRE_ESCRITURA` del worker (`off`, `mock` o `http`) y una bandera por estudio que solo cambia el superadministrador. Con `http` hace falta además `SIRE_CLIENT=http`. Cómo se confirma y se sigue cada envío está en el [módulo 20](20-enviar-a-sunat.md); cómo se genera el archivo, en el [módulo 10](10-generar-archivo.md). No lo enciendas sin leerlos.

## Qué ves en pantalla

**Nada cambia.** Los botones, las grillas, los resúmenes y el panel «Trabajos» son los mismos de los módulos [06](06-credenciales-y-trabajos.md), [07](07-ventas.md) y [08](08-compras.md). Lo único que cambia es de dónde vienen los datos.

| Pantalla | Con `SIRE_CLIENT=mock` | Con `SIRE_CLIENT=http` |
|---|---|---|
| «Descargar» en Compras y Ventas | Fixtures de prueba (RUC `20700000002`, periodo `202610`) | La propuesta real del cliente y el periodo que escribas |
| «Importar historial» ([13](13-reglas-aprendidas.md)) | Periodos simulados | El registro de compras ya presentado en SUNAT |
| «Verificar» en la credencial SIRE | Acepta cualquier valor salvo el centinela | Pide un token real a SUNAT |
| «Verificar» en la credencial SOL | Simulada | **Sigue simulada** con solo `SIRE_CLIENT=http`. Es real con `SOL_PORTAL=playwright` (ver «Conectar con SOL») |

### Qué trae SUNAT

- **Compras:** 80 columnas por fila. ContApp usa las que conoce, ubicándolas por el **nombre** del encabezado, no por su posición.
- **Ventas:** 40 columnas. La primera línea trae una marca invisible de codificación que ContApp ya maneja.
- **Fechas** `dd/mm/aaaa`. ContApp las muestra como siempre.
- **Montos:** se guardan con dos decimales, tal cual. ContApp nunca redondea un monto que SUNAT envíe con más decimales: lo rechaza.
- **Nombre del proveedor:** el SIRE repite la razón social del contribuyente en cada fila; ContApp usa la del proveedor.

### Tiempos

- SUNAT no entrega la propuesta al instante: primero da un **número de ticket** y hay que esperar a que lo termine.
- ContApp espera hasta unos 20 segundos por intento. Si el ticket no terminó, guarda el número durante 1 hora y reintenta solo **sin volver a pedirlo**.
- Cada operación tiene un tope total de 90 segundos.
- Mientras tanto, en «Trabajos» ves el trabajo «En cola» entre reintentos.

## Reglas y límites

- **Solo lectura.** Ninguna acción de este módulo cambia nada en SUNAT.
- **Un periodo a la vez.** Cada «Descargar» pide un periodo de un cliente.
- **Los montos que ContApp no sabe ubicar frenan la descarga, no se pierden en silencio.** En **ventas**, la exportación, los descuentos, el IVAP, el FOB y las gratuitas ya se guardan ([módulo 07](07-ventas.md#exportación-ivap-y-descuentos)); solo los comprobantes agrupados por rango («Nro Final (Rango)») frenan la descarga, con su propio motivo. En **compras**, un monto en `IMB` o un número en «Nro Final (Rango)» hace fallar la descarga con «Datos inválidos». Admitirlos pide ampliar el modelo en una spec aparte.
- **Notas de débito sin verificar.** Las notas de crédito (negativas), los dólares con tipo de cambio y las boletas sin documento se probaron con datos reales. Las notas de débito, no.
- ****Cada fila debe ser del cliente y del periodo.**** Si SUNAT devuelve una fila con otro RUC u otro periodo, ContApp descarta todo y falla con «Datos inválidos».
- **Archivos protegidos.** ContApp revisa el ZIP de SUNAT (tamaño, estructura, nombres) antes de leerlo. Si algo no es normal, falla con «El portal de SUNAT cambió».
- **Los secretos nunca salen.** El `client_secret`, la clave SOL y el token no aparecen en avisos, trabajos ni registros; el token solo viaja al servidor del SIRE y las claves solo al servidor de seguridad de SUNAT.
- **Registro presentado.** ContApp hace **una** solicitud por periodo y recibe los comprobantes de todas las monedas, cada uno con la suya. Un periodo sin registro se anota como «sin datos» y el historial sigue con los demás.

### Errores posibles

Cada fila de «Trabajos» muestra solo el motivo (por seguridad no se muestra el detalle fino). En «Ventas» o «Compras» lo ves como «La descarga falló: <motivo>» con «Reintentar».

| Motivo en pantalla | Qué pasó con SUNAT | Qué hacer |
|---|---|---|
| «Credencial inválida» | SUNAT rechazó el token (client_id, client_secret, usuario o clave SOL incorrectos), o el `client_id` no tiene el formato de SUNAT. La credencial SIRE pasa a «Inválida» y ContApp no insiste. | Corrige el dato, «Guardar» y «Verificar» ([06](06-credenciales-y-trabajos.md)). |
| «SUNAT no responde» | SUNAT tardó, cortó la conexión, dio un error de servidor o pidió esperar. ContApp reintentó varias veces. | Espera unos minutos y pulsa «Reintentar». |
| «Datos inválidos» | SUNAT rechazó el pedido (por ejemplo, periodo no válido), el proceso terminó con errores, o una fila no cumple lo esperado (monto con más de 2 decimales, fecha imposible o, en compras, columna sin equivalente con valor). | Revisa el periodo. Si pasa en un periodo concreto, anota qué comprobante y consulta al equipo técnico. |
| «La propuesta trae comprobantes agrupados por rango (columna «Nro Final (Rango)»), que ContApp aún no maneja. No se guardó nada.» | Solo ventas: alguna fila trae un número final de rango. No se reintenta. | Ese periodo hoy no se puede traer con ContApp; trabájalo en el portal. |
| «El portal de SUNAT cambió» | La respuesta no tiene la forma esperada: cambió el encabezado del archivo, el ZIP no es el habitual, o la respuesta vino incompleta. No se reintenta. | Avisa al equipo técnico: puede que SUNAT haya cambiado el formato. |
| «Primero guarda la credencial.» | Falta guardar la credencial SIRE o la SOL. | Guárdalas ([06](06-credenciales-y-trabajos.md)). |

Si cambiaste de llave de cifrado y no guardaste de nuevo las credenciales, el trabajo termina al primer intento con «No se pudo leer la credencial guardada. Vuelve a ingresarla en el cliente.». No es un rechazo de SUNAT: guarda la credencial otra vez ([módulo 06](06-credenciales-y-trabajos.md#credencial-ilegible-vuelve-a-guardarla)).

## Qué sigue simulado

Cada conexión real se enciende por separado. Con `SIRE_CLIENT=http` solo cambian las descargas del SIRE: lo demás sigue en `mock`. Estado de cada función:

| Función | Estado | Para cambiarlo |
|---|---|---|
| Propuesta de compras y ventas, registro presentado | **Real** con `SIRE_CLIENT=http` | — |
| Verificar la clave SOL | **Real** con `SOL_PORTAL=playwright`; simulada con `mock` | — |
| Buzón SOL ([módulo 14](14-buzones-sol.md)) | **Real** con `SOL_PORTAL=playwright`, pero en producción **cerrado** hasta fijar `SOL_PUERTA_BUZON`; simulado con `mock` | Prueba autorizada con un no leído real (ver «La puerta de producción del buzón») |
| Declaraciones PDT 621 de la prorrata y emitidos de «Cruzar con SOL» | **Siguen simulados** (`mock`); con `playwright` responden «no disponible» | Spec futura del portal SOL real |
| Consulta de RUC al crear un cliente | Simulada (`RUC_CLIENT=mock`) | Spec futura |
| XML de los comprobantes y la lupa ([módulo 09](09-lupa-y-xml.md)) | Simulados (`XML_PROVIDER=mock`) | Spec futura (la fuente XML real la entrega el equipo) |
| **Enviar el archivo a SUNAT** y seguir su ticket | **Existe** (spec 032), apagado por defecto con doble interruptor | `SIRE_ESCRITURA` y la bandera del estudio; ver [módulo 20](20-enviar-a-sunat.md) |

Dos consecuencias prácticas:

- Con propuestas reales y XML simulados, la lupa **no coincide** con el comprobante real. No te fíes de «Comparación SIRE y XML» ni de las reglas que usan el XML (R-MIX, R-ISC, R-GP).
- El archivo generado ya está en el formato oficial de SUNAT ([módulo 10](10-generar-archivo.md)). ContApp puede enviarlo solo si el administrador encendió el envío ([módulo 20](20-enviar-a-sunat.md)); si no, lo presentas tú.

Si pones `NODE_ENV=production` y algún adaptador sigue en `mock`, el worker no arranca, salvo con `PERMITIR_ADAPTADORES_MOCK=1` (solo registra un aviso). `SIRE_CLIENT=http` y `SOL_PORTAL=playwright` no cuentan como `mock`; la consulta RUC y los XML sí.

## Pruébalo con los datos de prueba

No necesitas credenciales reales para ver la diferencia entre los dos modos.

1. **Servidor falso.** Corre el comando de la sección «Para practicar sin credenciales». Debes ver cuatro pruebas verdes y una omitida, y la línea final de totales con filas de compras, ventas y registro.
2. **Sin activar.** Corre `pnpm --filter @contapp/sunat test:contrato` sin variables. Debe salir «No test files found»: la prueba real no corre sola.
3. **El simulador sigue igual.** Con `SIRE_CLIENT=mock` (o sin la línea), baja las compras de `202610` del cliente `20700000002`: «5 nuevas, 0 distintas», como en el [módulo 08](08-compras.md).
4. **Un valor mal escrito.** Pon `SIRE_CLIENT=real` y reinicia el worker: no arranca y el error nombra la variable `SIRE_CLIENT`, sin imprimir el valor. Corrígelo a `mock` o `http`. Con `SOL_PORTAL=chromium` pasa igual: solo valen `mock` y `playwright`.
5. **El seguro de SOL.** Con `SOL_PORTAL=playwright` en desarrollo y sin `SOL_RUCS_PERMITIDOS`, el worker no arranca y nombra esa variable. Es a propósito: evita que los clientes del seed intenten entrar a SOL con claves inventadas. No uses RUC reales sin permiso del titular.

Con `SIRE_CLIENT=http` los fixtures de `202610` **no se usan**: lo que baja es lo que SUNAT tenga del RUC y periodo que pidas.

## Problemas frecuentes

| Síntoma | Causa | Solución |
|---|---|---|
| El worker no arranca y el error nombra `SIRE_CLIENT`. | El valor no es `mock` ni `http`. | Corrígelo y reinicia. |
| «Verificar» en la SIRE da «Inválida: SUNAT rechazó las credenciales. Revísalas y guárdalas de nuevo.». | `client_id`, `client_secret`, usuario o clave SOL incorrectos, o la aplicación no tiene la URI «MIGE RCE y RVIE – SIRE». | Revisa la aplicación en SUNAT, guarda de nuevo y verifica. No reintentes sin cambiar nada. |
| El backend o el worker no arrancan tras pasar a `KEY_PROVIDER=local`. | Falta `KEK_ID`, `KEK_PUBLIC_KEY_PATH` o `KEK_PRIVATE_KEY_PATH`, o `KEK_ID` es `mock`. | Revisa las cuatro líneas de «Camino 2 · A». |
| `pnpm kek:generar` dice que ya existe una llave. | Ya generaste una; el comando nunca la sobrescribe. | Úsala. Si de verdad quieres otra, muévela primero (y conserva la vieja si hay credenciales con ella). |
| Las credenciales de antes ya no funcionan. | Se guardaron con la llave de pruebas. | Guárdalas de nuevo. |
| «Descargar» termina en «Datos inválidos» solo en un periodo. | Una fila trae un dato que ContApp no puede leer (en compras, también un monto en una columna sin equivalente), o el periodo no está disponible. | Prueba con otro periodo y avisa al equipo técnico con el periodo (sin montos ni RUC). |
| «El portal de SUNAT cambió». | SUNAT cambió el formato del archivo. | Corre el Camino 1 y avisa al equipo con las líneas `[contrato-sire]` (solo formas). |
| «Descargar» se queda «En cola» muchos minutos. | Ticket lento o el worker no está corriendo. | Mira «Trabajos» y que el worker diga `Worker iniciado` ([01](01-preparar-entorno.md)). |
| La lupa no coincide con la propuesta real. | El XML sigue simulado. | Es esperado: ver «Qué sigue simulado». |
| El worker no arranca y el error nombra `SOL_RUCS_PERMITIDOS` o `DISPLAY`. | Con `SOL_PORTAL=playwright` falta la lista de RUC permitidos (desarrollo) o, en Linux, la pantalla para el navegador con ventana. | Completa la variable, o usa Xvfb o `SOL_NAVEGADOR=sin_ventana`. Si no necesitas SOL real, vuelve a `mock`. |
| «Verificar» la clave SOL real termina en «El portal de SUNAT cambió». | SOL pidió captcha o un código de doble factor, o mostró una pantalla desconocida. La clave no se marca «Inválida». | Entra a SOL con el cliente y revisa. No repitas varias veces. |
| En producción, el buzón no trae mensajes aunque `SOL_PORTAL=playwright`. | La puerta de producción está cerrada (`SOL_PUERTA_BUZON` sin fijar). Es lo esperado hoy. | Ver «La puerta de producción del buzón». No la fijes sin el acta. |
| Un trabajo termina «No se pudo leer la credencial guardada. Vuelve a ingresarla en el cliente.». | Cambió la llave de cifrado. | Guarda de nuevo la credencial. |

## Comprueba lo aprendido

1. Quieres comprobar que tus credenciales de API SIRE funcionan, pero no quieres guardarlas en ContApp. ¿Qué haces?
2. Cambiaste `SIRE_CLIENT` a `http`, pero dejaste `KEY_PROVIDER=mock`. ¿Qué no debes hacer?
3. ¿Qué cambia en la pantalla «Compras» al pasar de `mock` a `http`?
4. Un periodo termina en «Datos inválidos» y ContApp no muestra más detalle. ¿Por qué, y qué haces?
5. Con `SIRE_CLIENT=http`, ¿«Verificar» la clave SOL consulta a SUNAT? ¿Qué hace falta para que sí lo haga?
6. En producción pusiste `SOL_PORTAL=playwright` y el buzón de los clientes no trae nada. ¿Es una falla?
7. ¿Cuál de las tres conexiones es la única que escribe en SUNAT?

<details>
<summary>Soluciones</summary>

1. Corres la prueba de contrato (`SIRE_CONTRATO=1`, variables en tu terminal, `pnpm --filter @contapp/sunat test:contrato`). No toca la base de datos y solo imprime formas.
2. Guardar claves reales: con `mock` la llave privada está en el repositorio y cualquiera con el código podría abrirlas. Cambia primero a `KEY_PROVIDER=local` con tu propia llave (`pnpm kek:generar`).
3. Nada: los botones y las grillas son los mismos. Cambian los datos: dejan de ser de prueba y pasan a ser los de SUNAT.
4. Por seguridad el panel muestra solo el motivo, nunca datos del contribuyente. Revisas el periodo y, si sigue, avisas al equipo con el periodo y el motivo, sin montos ni RUC.
5. No: con `SIRE_CLIENT=http` solo la SIRE es real. La clave SOL se verifica de verdad con `SOL_PORTAL=playwright` en el backend y el worker, y con los RUC permitidos en desarrollo.
6. No. La puerta de producción del buzón sigue cerrada: sin `SOL_PUERTA_BUZON` el buzón responde «no disponible». La verificación de la clave SOL sí funciona.
7. El envío del archivo (`SIRE_ESCRITURA`, spec 032). La lectura del SIRE y la entrada a SOL no escriben nada.

</details>

## Para saber más

- Spec: [`docs/specs/041-sire-real-lectura/spec.md`](../specs/041-sire-real-lectura/spec.md) (alcance, criterios y decisiones) · [`resultados.md`](../specs/041-sire-real-lectura/resultados.md) (evidencia) · [`cierre.md`](../specs/041-sire-real-lectura/cierre.md).
- Specs de SOL: [`045-sol-base`](../specs/045-sol-base/spec.md) (navegador, verificación de la clave) · [`046-buzon-sol-real`](../specs/046-buzon-sol-real/spec.md) y su [`cierre.md`](../specs/046-buzon-sol-real/cierre.md) (buzón y puerta) · [`047-credencial-ilegible`](../specs/047-credencial-ilegible/spec.md). Envío: [`032`](../specs/032-envio-sire-ticket/spec.md).
- Banco de pruebas manual con Postman (solo lectura): [`tools/sire-postman/README.md`](../../tools/sire-postman/README.md). Llena solo la columna «Current value» y no exportes el entorno con valores.
- Llave de cifrado: [`packages/crypto/fixtures/mock-kek/LEEME.md`](../../packages/crypto/fixtures/mock-kek/LEEME.md) · spec [`003-cifrado`](../specs/003-cifrado/spec.md).
- Requisitos: RNF-042, RNF-043 · base de RF-040 a RF-045.
