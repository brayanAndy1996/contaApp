# Piloto real 032 · Enviar a SUNAT y seguir el ticket (T22)

Guía para el **usuario**. La corres tú, en tu entorno y cuando lo decidas. Ningún agente la ejecuta, enciende interruptores ni habla con SUNAT. Base: `spec.md` (P-2, P-4, P-8, P-12), `plan.md` (D-11, D-12, D-21, D-30, D-32 y «Supuestos a confirmar en el piloto (T22)»), `resultados.md` (T21).

## 1. Qué hace y qué riesgo tiene

- **Es un envío de verdad.** «Enviar a SUNAT» **reemplaza la propuesta** del RCE (compras) o del RVIE (ventas) del RUC y periodo elegidos. No hay entorno de pruebas de SUNAT. Un archivo equivocado es una declaración equivocada, y ContApp no lo puede deshacer.
- **Qué elegir:**
  - **RUC:** el tuyo o uno de prueba que controles. Si es de un cliente, solo con su autorización escrita.
  - **Periodo:** uno **abierto** (sin registro generado en SUNAT) cuyo archivo generado sea **el que de todos modos subirías**, revisado fila por fila.
  - **Un solo libro:** compras **o** ventas, el que tenga menos filas y cambios. El otro libro queda para después.
- **Qué NO hacer:**
  - Usar periodos ya presentados o con registro generado.
  - Usar clientes reales sin su autorización.
  - Enviar un archivo generado con datos de prueba (fixtures, XML simulado).
  - Reintentar «a ver si pasa».
  - Probar otros valores si SUNAT rechaza los metadatos (P-2).

## 2. Requisitos

- **La app levantada en tu máquina** como en `docs/guia/01-preparar-entorno.md`: `pnpm servicios:up`, `pnpm build`, `pnpm db:migrate`, terminal 1 (backend y worker con el `.env` cargado) y terminal 2 (frontend). Rama `spec/032-envio-sire-ticket` o `main` con la 032 mergeada.
- **Llave propia de cifrado** (`KEY_PROVIDER=local`, `pnpm kek:generar`), tal como dice `docs/guia/19-sire-real.md` («Camino 2 · A»). Con `KEY_PROVIDER=mock` la llave privada está en el repo: **no guardes claves reales con ella**.
- **Lectura real del SIRE funcionando** (`SIRE_CLIENT=http`, módulo 19 «Camino 2 · B»). Es **obligatoria**: el token del envío lo pide el mismo `SireAuth` de la lectura. Por eso el worker **no arranca** con `SIRE_ESCRITURA=http` y `SIRE_CLIENT` distinto de `http` (T21b, D-32): el error nombra las dos variables, sin sus valores.
- **Credenciales del cliente cargadas SOLO en la app**, en la ficha del cliente, sección «Credenciales»: «Credencial SOL» (usuario y clave SOL) y «Credencial SIRE» (client_id y client_secret). La SIRE debe quedar «Verificada» con `SIRE_CLIENT=http`. Nunca las pegues en un chat, en el repo, en el `.env` ni en capturas.
- **Usuario Dueño o Administrador** del estudio (tienen `sire.enviar`), con la verificación en dos pasos activa.
- **Acceso al super-admin** de tu instalación, también con verificación en dos pasos. En local es `plataforma@seed.contapp.test`, o uno propio con `pnpm db:plataforma-alta`.
- **PVSIRE:** la 043 ya validó el formato (2026-12-06). Recomendado: antes de enviar, descarga la versión que vas a enviar («Versiones generadas» → «Descargar») y valídala también en el PVSIRE. Solo valida, no envíes nada desde el PVSIRE.

## 3. Pasos

### 3.1 Ajustar el `.env` (una vez, con la app detenida)

En el `.env` de la raíz (git lo ignora), además de lo del módulo 19:

```text
STORAGE=local
STORAGE_DIR=/ruta/completa/a/contaApp/storage
XML_SIMULADO_EN_REGLAS=0
SIRE_CLIENT=http
SIRE_ESCRITURA=http
```

- `STORAGE=local` con **ruta completa**: con `mock`, el ZIP generado vive en la memoria del worker. Se pierde al reiniciar, y el backend no lo ve.
- `XML_SIMULADO_EN_REGLAS=0`: los XML siguen simulados (`XML_PROVIDER=mock`). Así no influyen en las reglas R-MIX y R-ISC del archivo real.
- `SIRE_ESCRITURA=http` lo leen **los dos**: el worker (`apps/worker/src/adaptadores/adaptadores.module.ts`) y el backend (`apps/backend/src/config/entorno.ts`, D-30). Arrancan desde la misma terminal 1, así que basta una línea. Valores admitidos: `off|mock|http`. Cualquier otro impide arrancar y nombra la variable. Con `http`, el worker exige además `SIRE_CLIENT=http` (si no, no arranca y nombra `SIRE_ESCRITURA` y `SIRE_CLIENT`).

### 3.2 Arrancar y comprobar las variables

1. Terminal 1: carga el `.env` (`set -a; . ./.env; set +a` en bash; en PowerShell, la línea del módulo 01).
2. En esa misma terminal, antes de arrancar:
   - bash: `echo "$SIRE_CLIENT $SIRE_ESCRITURA $STORAGE $XML_SIMULADO_EN_REGLAS"`
   - PowerShell: `"$env:SIRE_CLIENT $env:SIRE_ESCRITURA $env:STORAGE $env:XML_SIMULADO_EN_REGLAS"`

   Debe decir `http http local 0`.
3. `pnpm dev --env-mode=loose --filter=@contapp/backend --filter=@contapp/worker`. Espera `Nest application successfully started` y `Worker iniciado`.
4. Terminal 2 (sin `.env`): `pnpm --filter @contapp/frontend dev` y abre `http://localhost:3000`.

### 3.3 Encender la bandera **solo de tu estudio** (super-admin)

Se enciende desde la pantalla «Administración de plataforma» (`/admin`, T22d, D-35). Solo la ve el super-admin, con sesión y segundo factor verificado; sin el factor el servidor responde 403 y la pantalla avisa «Verifica tu segundo factor para cambiar el envío a SUNAT».

1. Abre una **ventana privada**, para no pisar la sesión del Dueño, y entra con el super-admin. Pasa la verificación en dos pasos.
2. Entra a `/admin`. En la tabla «Estudios», columna «Envío a SUNAT», ubica la fila de **tu** estudio: dice «Envío a SUNAT: Apagado».
3. Pulsa el interruptor de esa fila. Confirma «¿Encender el envío real a SUNAT para {tu estudio}?» con «Encender». Debe salir «Envío a SUNAT encendido para {tu estudio}.» y la fila pasar a «Encendido». Debajo de la tabla, la nota recuerda que el envío real también necesita `SIRE_ESCRITURA=http` en el servidor (3.1).

   *Alternativa por consola* (si la pantalla no está disponible): es la ruta `PUT /plataforma/estudios/:tenantId/escritura-sire` (D-12), con la cabecera CSRF. En «Console» (F12; si Chrome bloquea el pegado, escribe `allow pasting`):
   ```js
   const s = await (await fetch("/api/auth/sesion")).json();
   const estudios = await (await fetch("/api/plataforma/estudios")).json();
   console.table(estudios.map((e) => ({ id: e.id, nombre: e.nombre, escrituraSire: e.escrituraSire })));
   const ESTUDIO = "<id de tu estudio>";
   const r = await fetch(`/api/plataforma/estudios/${ESTUDIO}/escritura-sire`, {
     method: "PUT",
     headers: { "Content-Type": "application/json", "X-CSRF-Token": s.csrf },
     body: JSON.stringify({ habilitada: true }),
   });
   console.log(r.status, await r.json());
   ```
   Debe responder `200 {habilitada: true}`. Si responde 403, falta el segundo factor o la cuenta no es super-admin. No imprimas `s` ni `s.csrf`.
4. Si el interruptor de otro estudio se enciende por error, apágalo de inmediato (3.9). Enciende solo el tuyo.
5. Deja esa ventana abierta: la usarás para apagar (3.9).
6. En la ventana del Dueño, comprueba los **dos** interruptores (D-11 + D-30). En la consola:
   ```js
   const s = await (await fetch("/api/auth/sesion")).json();
   const r = await fetch("/api/acceso/escritura-sire", { headers: { "X-Estudio": s.estudioActivo.id } });
   console.log(r.status, await r.json());
   ```
   `{habilitada: true}` aparece solo si el backend tiene `SIRE_ESCRITURA` distinto de `off` **y** la bandera está encendida. En «Auditoría» queda «Cambió el envío a SUNAT de un estudio».

### 3.4 Generar la versión oficial

1. Con el Dueño: cliente → «Compras» (o «Ventas») → periodo → «Descargar» la propuesta real.
2. Revisa y corrige como siempre. Luego «Generar archivo» → lee el previo y el «Resumen de cambios del archivo» → «Generar».
3. La versión debe usar el formato oficial (`RCE-ANEXO11` o `RVIE-ANEXO3`) y no puede ser provisional. Si es de antes de la 043, genera otra.
4. Opcional, recomendado: «Descargar» esa versión y validarla en el PVSIRE.

### 3.5 «Enviar a SUNAT» (doble confirmación)

1. En el panel «Generar archivo», sección «Envío a SUNAT», pulsa «Enviar a SUNAT».
2. El modal «Confirmar envío a SUNAT» muestra RUC, razón social, periodo, libro, versión, archivo, filas, cambios, impacto en el IGV y SHA-256 abreviado. **Compáralo todo** con lo que esperas.
3. Escribe el periodo (AAAAMM) y pulsa «Confirmar envío». La confirmación vence a los 5 minutos y sirve una sola vez.
4. Anota la **hora** (no el ticket).

### 3.6 Seguir el ticket

- La sección pasa por «Pendiente de envío» → «Subiendo el archivo a SUNAT…» → «En proceso en SUNAT», con «Ticket …», y termina en «Procesado por SUNAT» o «Procesado con errores». No hace falta recargar.
- Consultas automáticas a los 5 s, 15 s, 30 s y 60 s, y luego cada 5 minutos, hasta 24 h (R-6). **Deja el worker corriendo** y el equipo sin suspender.
- Para ver el **código SUNAT** (01, 02, 05…): F12 → «Network», filtra `envios`. Abre la respuesta del detalle y mira `estado` y `codEstadoSunat`. Se actualiza cada vez que la pantalla vuelve a pedir el detalle. Al terminar, `codEstadoSunat` queda con el **código final** (04 o 06 en «Procesado», 03 en «Procesado con errores», o el código que SUNAT dio si es desconocido; T21b, D-32).
- Para ver **dónde llegó el ticket y los códigos HTTP**: en la terminal 1 (worker), la línea con `"evento":"envio_forma_http"`. Trae solo `operacion`, `http_creacion` y `http_parche` (reemplazar), `http_aceptar` o `http_preliminar`, y `ticket_origen` (`cuerpo`, `cabecera` o `ninguno`). Un código `null` es «sin respuesta» (corte o tiempo agotado).
- Para ver **la forma de la respuesta 2xx** (dónde viene el ticket; T23, D-36): en la terminal 1, justo después de `envio_forma_http`, la línea con `"evento":"envio_exito_forma"`. Sale una por cada 2xx del `PATCH` de reemplazar o del `POST` de aceptar/preliminar, también si el envío quedó `incierto`. Trae solo `operacion`, `fase`, `content_type`, `bytes`, `json`, `claves` (nombres de primer nivel) y `cabeceras` (solo nombres). Si `ticket_origen` dice `ninguno`, copia esta línea entera.
- Al terminar llega el aviso de la campana (`envio_finalizado`).

### 3.7 Si sale «Procesado con errores»

1. Mira la lista «Errores de SUNAT»: `código · mensaje` y «Línea n».
2. Pulsa «Descargar reporte de errores». Ábrelo **solo en tu máquina** y anota su forma (sección 4), no su contenido.
3. **No reenvíes** en el piloto. Para y manda la plantilla: se decide con el equipo.

### 3.8 Opcional: «Registrar preliminar» y «Aceptar propuesta»

- **«Registrar preliminar en SUNAT»:** solo tras «Procesado por SUNAT» del mismo periodo y libro, y solo si de todos modos lo registrarías hoy. Tiene su propio modal («Confirmar registro»). Lo que se registra solo se elimina en el portal. Si responde «SUNAT pide completar los no domiciliados…», anótalo y complétalos en el portal.
- **«Aceptar propuesta en SUNAT»:** solo **si aplica**, es decir, si el resumen tiene 0 cambios y aceptarías la propuesta tal cual. Es una alternativa al reemplazo, no un paso posterior: tras un reemplazo sin errores el periodo queda `enviado` y ya no se ofrece. Si quieres probarlo, hazlo en **otro** libro o periodo que cumpla las mismas condiciones de la sección 1.

### 3.9 APAGAR (siempre, al terminar)

Espera a que el envío llegue a un estado final. Con `SIRE_ESCRITURA=off` el seguimiento deja de consultar a SUNAT (D-21): un envío `en_proceso` se queda esperando y, a las 24 h, pasa a `sin_respuesta`.

1. **Bandera del estudio:** en la ventana del super-admin, en `/admin`, pulsa el interruptor de tu estudio y confirma «¿Apagar el envío real a SUNAT para {tu estudio}?» con «Apagar»: debe salir «Envío a SUNAT apagado…» y la fila decir «Apagado». (Alternativa por consola: repite la llamada de 3.3 con `habilitada: false`; responde `200 {habilitada: false}`.)
2. **Variable:** en el `.env`, `SIRE_ESCRITURA=off` (escribe `off`: en PowerShell, borrar la línea no borra la variable ya cargada). Si no seguirás bajando datos reales, pon también `SIRE_CLIENT=mock`.
3. Ctrl+C en la terminal 1, recarga el `.env`, comprueba con el `echo` de 3.2 y vuelve a arrancar.
4. En la ventana del Dueño, el paso 6 de 3.3 debe dar `{habilitada: false}` y el botón «Enviar a SUNAT» ya no aparece.

## 4. Qué anotar (plantilla para copiar)

Solo **formas**. Nunca RUC, razón social, montos, nombres, números de ticket, SHA-256, tokens ni textos completos de SUNAT. Donde haya un dato, pon su forma: `{RUC}`, `{AAAAMM}`, «18 dígitos».

```text
PILOTO 032 · fecha (solo día) · libro: compras | ventas · operación: reemplazar [+ preliminar] [+ aceptar]

1. Arranque: SIRE_CLIENT=http, SIRE_ESCRITURA=http, STORAGE=local, XML_SIMULADO_EN_REGLAS=0 → ok | falla (mensaje de la app)
2. Bandera: PUT → código HTTP ___ · GET /acceso/escritura-sire → habilitada ___
3. PVSIRE de la versión a enviar: válido | error (código) | no lo hice
4. Envío (reemplazar):
   - estados vistos en pantalla, en orden: ___ → ___ → ___
   - tiempo aprox. de confirmar a «En proceso»: ___ s · de «En proceso» a final: ___ min
   - codEstadoSunat vistos (Network): ___ (ej.: 01, 02) · ¿apareció algún código fuera de 01..06?: ___
   - estado final: Procesado | Procesado con errores | Rechazado | Incierto | otro: ___
   - codEstadoSunat final (Network o BD): 04 | 06 | 03 | otro: ___
   - forma del ticket: largo ___, solo dígitos sí/no
   - log envio_forma_http (worker): http_creacion ___ · http_parche ___ · ticket_origen cuerpo | cabecera | ninguno
   - log envio_exito_forma (worker), línea entera (sobre todo si ticket_origen = ninguno): ___
5. Si hubo errores (03):
   - nombre del reporte con datos reemplazados: ___ (ej.: LE{RUC}{AAAAMM}…_err.zip)
   - extensión: ___ · ¿ZIP con un TXT dentro?: ___ · codificación aparente: ___
   - separador: | ; , tab otro: ___ · nº de columnas: ___ · ¿tiene encabezado?: ___ (nombres de columnas, sin valores)
   - orden de columnas: línea | código | mensaje | otro: ___
   - ¿la pantalla listó los errores?: sí, N filas | no (solo el botón de descarga)
   - códigos de error SUNAT (solo el código y cuántas veces): ___
6. Rechazo (422) si hubo: códigos ___ (¿1026/1139 de metadatos?, ¿1024/1044?)
   - log envio_rechazo_forma (worker), línea entera: ___
     (fase · content_type · bytes · json · claves · claves_item · codigos)
7. Registrar preliminar: no lo hice | estados ___ → final ___ · tiempo ___ · ¿«no domiciliados»?: ___
   - log envio_forma_http: http_preliminar ___ · ticket_origen ___ · codEstadoSunat final ___
8. Aceptar propuesta: no aplica | estados ___ → final ___ · tiempo ___
   - log envio_forma_http: http_aceptar ___ · ticket_origen ___ · codEstadoSunat final ___
   (respondió = llegó a «En proceso» con ticket; rechazado = 422 con código; incierto = respuesta no entendida o ruta distinta)
   - en la consulta de tickets del portal: proceso/código con que aparecen los tickets de aceptar y preliminar: ___
   - ¿el portal muestra más de un ticket con el mismo nombre de archivo?: ___
9. Mensajes de la app (texto exacto, sin datos): ___
10. Worker (terminal 1), solo nombres de evento y códigos: ___ (ej.: trabajo_completado; envio_incierto corte_tras_subir)
11. Auditoría (acciones envio.* en orden): ___
12. Apagado: bandera false ok | SIRE_ESCRITURA=off ok | botón ya no aparece ok
```

**De dónde sacar cada cosa:**

- **Pantalla:** estados, errores, mensajes, campana.
- **Detalle del envío** (F12 → Network → `envios/<id>`): `estado`, `codEstadoSunat` (en proceso: 01/02/05; al terminar, el código final), `hayReporte`, `erroresOmitidos`. No copies `numTicket` ni ids.
- **Auditoría** (`/configuracion/auditoria`): «SUNAT recibió el archivo y dio un ticket», «Terminó el seguimiento de un envío a SUNAT», «Un envío a SUNAT quedó incierto», etc., con su hora.
- **Logs del worker** (terminal 1): busca `evento` con `trabajo_iniciado`, `trabajo_completado`, `trabajo_reintento`, `trabajo_error` (y su `codigo`), `envio_incierto`, `envio_estado_desconocido`, `envio_cancelado`, `envio_verificacion_ambigua`, `envio_consulta_no_encolada`. Copia solo el nombre y el `codigo`, nunca `tenant_id`, `job_id` ni otra línea completa. La excepción es `envio_forma_http` (una por escritura: reemplazar, aceptar o preliminar): solo trae la operación, los códigos HTTP y `ticket_origen`, y se puede copiar entera. Lo mismo `envio_rechazo_forma` (T22b, una por cada 422 de una escritura, justo después de su `envio_forma_http`): solo trae la operación, la fase, el tipo de contenido sin parámetros, el tamaño, si es JSON, los NOMBRES de las claves (las que parecen datos salen como `?`) y los códigos de error; nunca mensajes ni textos. Igual `envio_exito_forma` (T23, una por cada 2xx del `PATCH` o de aceptar/preliminar, después de su `envio_forma_http`): tipo de contenido, tamaño, si es JSON, NOMBRES de claves de primer nivel y NOMBRES de cabeceras; nunca valores ni el ticket. ContApp no registra tokens ni claves; si ves algo parecido a un token, no lo copies y avísalo.
- **Opcional, solo lectura, en la BD local:**
  ```bash
  docker compose exec postgres psql -U postgres -d contapp -c "select operacion, libro, estado, cod_estado_sunat, creado_en, actualizado_en from envio_sire order by creado_en desc limit 5;"
  docker compose exec postgres psql -U postgres -d contapp -c "select cod, count(*) from envio_sire_error group by cod order by 2 desc;"
  ```

**Nota (dónde ver lo que antes no se veía; T21b, D-32):**

- **Ticket en el cuerpo o en la cabecera del `PATCH`** y **códigos HTTP** de la creación, el `PATCH`, aceptar y preliminar: línea `envio_forma_http` del worker (`ticket_origen`, `http_*`). No trae token, cuerpo, URL, RUC, ticket ni nombre de archivo.
- **Forma del cuerpo de un 422** (T22b, D-33; el primer piloto dio `http_parche: 422` con `errores: []`): línea `envio_rechazo_forma`, p. ej. `{"evento":"envio_rechazo_forma","operacion":"reemplazar","fase":"parche","content_type":"application/json","bytes":187,"json":true,"claves":["status","message","errors"],"claves_item":["code","message"],"codigos":["1070"]}`. Con ella se ajusta el lector si SUNAT usa otra forma. Si `json` es `false`, anota también `content_type` y `bytes`.
- **Forma de la respuesta 2xx** (T23, D-36; el intento 3 dio `PATCH` 200 con `ticket_origen: ninguno`): línea `envio_exito_forma`, p. ej. `{"evento":"envio_exito_forma","operacion":"reemplazar","fase":"parche","content_type":"application/json","bytes":58,"json":true,"claves":["data","mensaje"],"cabeceras":["content-type","date","tus-resumable","upload-offset"]}`. Desde T23 el ticket se lee también como número JSON, anidado un nivel (`{data:{numTicket}}`), con los nombres `numTicket`, `ticket`, `nroTicket` o `numeroTicket`, o de una cabecera con esos nombres. Si aun así sale `ninguno`, esta línea dice dónde buscarlo.
- **Código final (04 o 06)**: `codEstadoSunat` del detalle o `cod_estado_sunat` en la BD, una vez terminado el envío. Mientras está en proceso muestra el último 01/02/05. Si ves `null` o un 01/02/05 tras el final, anótalo: el adaptador no reconoció el código.

## 5. Si algo sale mal

| Situación | Qué hacer |
|---|---|
| «Envío incierto: no se sabe si SUNAT recibió el archivo» | **No reenvíes.** Pulsa «Verificar en SUNAT». Si encuentra el envío, sigue a «En proceso». Si dice «SUNAT no tiene ningún envío de este archivo: puedes reenviarlo», para y avisa: no reenvíes en el piloto sin decidirlo. Si dice «Hay varios envíos con este nombre en SUNAT…», revísalo en el portal. |
| «SUNAT no respondió en 24 horas» | Con `SIRE_ESCRITURA=http`, pulsa «Consultar de nuevo». Si ya lo apagaste, enciende solo la variable (no hace falta la bandera, D-21), consulta de nuevo y apágala otra vez. |
| «SUNAT devolvió un estado desconocido» | «Consultar de nuevo». Anota el `codEstadoSunat` (ahora es el código que dio SUNAT, si era legible) y el evento `envio_estado_desconocido` del worker. |
| «Rechazado por SUNAT» (422) | Anota los códigos. Si son de metadatos (1026, 1139): **detente**, no pruebes otros valores (P-2). |
| Credencial rechazada | La «Credencial SIRE» queda «Inválida» y ContApp no insiste. Si falló antes de subir, el envío queda «Envío cancelado»; si falló subiendo, queda incierto. Corrige el dato, «Guardar», «Verificar», y recién entonces «Verificar en SUNAT» si quedó incierto. **No repitas con la misma clave:** puede bloquear el acceso SOL. |
| «El envío a SUNAT está apagado para este estudio.» | Falta un interruptor: revisa 3.2 y 3.3. |
| El worker no arranca: «SIRE_ESCRITURA real requiere SIRE_CLIENT real…» | Pon `SIRE_CLIENT=http` (con la lectura real configurada) o baja `SIRE_ESCRITURA` a `off`. |
| Algo raro y quieres **parar ya** | (1) Bandera apagada en `/admin` (3.9 paso 1): corta toda escritura nueva sin reiniciar. (2) `SIRE_ESCRITURA=off` y reinicia la terminal 1. Si cortas el worker mientras está «Subiendo…», al volver queda incierto: luego «Verificar en SUNAT». |

## 6. Qué mandar de vuelta

- La **plantilla llena** de la sección 4, y nada más.
- **Sin** RUC, razón social, periodo exacto si no hace falta, montos, nombres, números de ticket, SHA-256, tokens, client_id, client_secret, usuario ni clave SOL, ni capturas con datos. Si una captura ayuda, que muestre solo estados, con todo lo demás tapado.
- Con eso, T22 confirma o corrige P-2 (metadatos), P-4 (dónde llega el ticket), P-8 (forma del reporte), las rutas de aceptar y preliminar (CA-9) y el `codProceso` de esos tickets (D-9, P-12), y cierra CA-4, CA-6 y CA-9.
