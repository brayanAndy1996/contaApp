# 21 · Desplegar ContApp v0.1 en el VPS

> Anterior: [20 · Enviar a SUNAT](20-enviar-a-sunat.md) · Índice: [00-indice.md](00-indice.md)

Al terminar este módulo tendrás ContApp funcionando en `https://contapp.189-11-179-9.sslip.io`, en el mismo VPS donde ya corre AquaGestión, **sin interrumpirla**. Todo se hace con tres herramientas de Windows: tu navegador (GitHub), **WinSCP** (subir archivos) y **PuTTY** (escribir comandos en el servidor). Spec: `docs/specs/048-despliegue/`.

## Qué se instala y qué no se toca

| | AquaGestión (ya está) | ContApp (nuevo) |
|---|---|---|
| Cómo corre | systemd, Node 22 nativo | Docker Compose |
| Base de datos | PostgreSQL 16 nativo, puerto 5432 | PostgreSQL 17 **dentro de Docker** (nada en el 5432) |
| Puertos del servidor | 3000, 5432, 22, 80, 443 | solo `127.0.0.1:3100` (web) y `127.0.0.1:8025` (correo de prueba) |
| Carpeta | `/opt/aquagestion` | `/opt/contapp` |
| Respaldos | `/var/backups/aquagestion` | `/var/backups/contapp` |

Lo único compartido es **Caddy** (el que da el HTTPS): se le agrega una línea `import` y un archivo aparte, con validación y reversión automática. La v0.1 usa datos simulados: no se conecta a SUNAT.

> **No cargues claves SOL de clientes reales en esta prueba.** Hazlo recién cuando tengas HTTPS funcionando, copias de `secretos/` guardadas y el consentimiento del titular (Ley 29733).

## Antes de empezar

1. Avisa a Bryan: se instalará Docker y se recargará Caddy.
2. Si puedes, toma un respaldo desde el panel de Hostinger y corre el respaldo manual de AquaGestión.
3. En PuTTY, conéctate como `root` a `189.11.179.9` y mide el estado inicial (solo lectura):

```bash
free -h; df -h /; ss -tlnp; ufw status verbose; curl -i https://189-11-179-9.sslip.io/api/salud
```

Debes ver `200` con `{"estado":"ok","baseDatos":"ok"}`. **Repite esa última línea después de cada paso**: si deja de dar 200, detente.

## 1 · Construir las imágenes (GitHub)

1. En tu repositorio de GitHub: pestaña **Actions** → **Imágenes** → **Run workflow** (versión `0.1.0`).
2. Espera unos 15–25 minutos. El flujo compila ContApp, lo prueba levantando todo con valores de prueba y arma el paquete.
3. Entra a la corrida terminada y descarga el artefacto `contapp-imagenes-0.1.0` (un ZIP). Extráelo: te quedan `contapp-imagenes.tar.gz` y `contapp-imagenes.tar.gz.sha256`.

## 2 · Subir los archivos con WinSCP

1. **Modo binario (importante).** En WinSCP: *Opciones → Preferencias → Transferencia → Predeterminado → Modo de transferencia: **Binario**.* El modo «texto» cambia los saltos de línea y los scripts dejan de funcionar.
2. Descarga el repositorio (GitHub → **Code → Download ZIP**) y extrae solo la carpeta `despliegue`.
3. Conéctate como `root` y crea `/opt/contapp`. Sube ahí:
   - la carpeta `despliegue` → queda `/opt/contapp/despliegue/`,
   - `contapp-imagenes.tar.gz` y `contapp-imagenes.tar.gz.sha256` → `/opt/contapp/`.
4. Comprueba en PuTTY que no llegaron con saltos de línea de Windows (debe imprimir solo ceros):

```bash
cd /opt/contapp/despliegue && grep -c $'\r' scripts/*.sh compose.produccion.yml
```

Si algún número no es 0: `sed -i 's/\r$//' scripts/*.sh compose.produccion.yml caddy/*.caddy env/*.example` y vuelve a comprobar.

## 3 · Instalar Docker

```bash
cd /opt/contapp/despliegue
bash scripts/instalar-docker.sh
```

Pide confirmación, comprueba que AquaGestión responde, instala Docker (repositorio oficial o, si no existe para Ubuntu 26.04, el paquete de Ubuntu) y vuelve a comprobar. No reinicia ningún otro servicio.

## 4 · Cargar las imágenes y generar los secretos

```bash
bash scripts/cargar-imagenes.sh /opt/contapp/contapp-imagenes.tar.gz
bash scripts/generar-secretos.sh contapp.189-11-179-9.sslip.io
```

Crea `env/*.env` (contraseñas aleatorias, permisos 600) y el par de llaves en `secretos/`. **Descarga con WinSCP una copia de las carpetas `env` y `secretos` y guárdala fuera del servidor y fuera de la nube pública.** Sin la llave privada, las credenciales cifradas no se pueden recuperar.

## 5 · Base de datos y super-admin

```bash
bash scripts/migrar.sh
bash scripts/alta-superadmin.sh tucorreo@ejemplo.com "Tu nombre"
```

El segundo comando pide la contraseña sin mostrarla. **No se carga el seed** (trae una contraseña pública de desarrollo).

## 6 · Levantar ContApp

```bash
docker compose -f compose.produccion.yml up -d --wait
bash scripts/verificar.sh
```

`verificar.sh` confirma que los servicios están sanos, que nada de ContApp escucha fuera de `127.0.0.1` y que AquaGestión sigue en 200. El worker avisa en su log que los adaptadores están en `mock`: es lo esperado en la v0.1.

## 7 · Publicar con HTTPS (Caddy)

```bash
bash scripts/activar-caddy.sh
```

Hace una copia fechada del Caddyfile, agrega la línea `import` una sola vez, valida, **recarga** (no reinicia) y comprueba AquaGestión. Si algo falla, restaura el Caddyfile solo. Abre `https://contapp.189-11-179-9.sslip.io`; el certificado puede tardar unos segundos. Si falla el certificado: `journalctl -u caddy -n 30`.

> **Permisos del log de Caddy.** El script deja `/var/log/caddy/contapp.log` con dueño `caddy` y permisos 600, y valida con el usuario del servicio. Si lo corriste con una versión anterior y el recargado falló con `open /var/log/caddy/contapp.log: permission denied`, es que `caddy validate` (corrido como root) creó ese archivo con dueño root: `chown caddy:caddy /var/log/caddy/contapp.log` y vuelve a ejecutar `activar-caddy.sh` (el fallo no afectó a AquaGestión: el script restauró el Caddyfile). Nunca corras `caddy validate` a mano como root sobre esta configuración; si lo haces, repite ese `chown`.

> Si alguien vuelve a correr `primera-instalacion.sh` de AquaGestión, ese script **sobrescribe el Caddyfile** y ContApp deja de publicarse: vuelve a correr `activar-caddy.sh`.

## 8 · Entrar y activar la verificación en dos pasos

Entra a `/login` con el correo del paso 5. ContApp te pide activar la verificación en dos pasos con una app autenticadora ([módulo 17](17-seguridad-de-tu-cuenta.md)); desde entonces cada ingreso pide el código. El panel de plataforma está en `/admin`.

## 9 · Los correos de la prueba (Mailpit)

Con `NODE_ENV=production` ContApp no admite el correo «por consola»; la prueba usa **Mailpit**, que recibe los mensajes pero no los envía. Para leerlos, abre un túnel en PuTTY: *Connection → SSH → Tunnels → Source port `8025`, Destination `127.0.0.1:8025` → Add → Open*. Luego abre `http://localhost:8025` en tu PC.

Para que tu amigo pruebe: que entre a `/registro` con su correo; el enlace de confirmación aparece en Mailpit; tú se lo reenvías. Comparte la URL solo con él: el registro es público.

## 10 · Respaldos diarios

```bash
echo '30 9 * * * root /bin/bash /opt/contapp/despliegue/scripts/respaldar.sh >> /var/log/contapp-respaldo.log 2>&1' > /etc/cron.d/contapp-respaldo
bash scripts/respaldar.sh
bash scripts/restaurar-prueba.sh "$(ls -t /var/backups/contapp/pg-*.dump | head -1)"
```

Las 09:30 UTC son las 04:30 de Lima (AquaGestión respalda a las 08:00 UTC). Se guardan 14 días: base de datos, archivos y `secretos`/`env`. La prueba de restauración usa una base aparte y la borra. Descarga un respaldo con WinSCP de vez en cuando: el VPS solo tiene copias semanales de Hostinger.

## 11 · Actualizar a una versión nueva

Repite el paso 1 con otra versión, sube el nuevo `.tar.gz` y corre:

```bash
sudo CONTAPP_VERSION=0.1.1 bash /opt/contapp/despliegue/scripts/actualizar.sh /opt/contapp/contapp-imagenes.tar.gz
```

Carga las imágenes, respalda, migra y reinicia **solo** los contenedores de ContApp.

### Al actualizar: montos en soles (spec 072)

Esta versión cambia cómo se guardan las compras en dólares. Antes y después:

- **Antes:**
  - Comprueba que no haya descargas del SIRE ni generaciones de archivo en curso, de ningún cliente.
  - Backend y worker se actualizan juntos, con el mismo `actualizar.sh`.
  - Descarga un respaldo de la base con WinSCP (sección 10). El script también respalda, pero **no hay vuelta atrás simple**: la versión anterior volvería a multiplicar por el tipo de cambio los montos que ya están en soles, y lo que guarde perdería la marca, así que «Convertir a soles» los multiplicaría otra vez. Si algo sale mal, se corrige hacia adelante. Si volver atrás es inevitable, hay que restaurar también la base desde ese respaldo.
- **Durante:** `actualizar.sh` migra la base con la versión anterior en marcha y luego reinicia todo. Lo guardado en ese rato: solo las compras **agregadas** en dólares quedan «Por confirmar»; las que vienen del SIRE valen como soles. Revisa las agregadas después.
- **Después, en cada periodo con compras en dólares:**
  - Si había un previo abierto o una generación en cola y el periodo tiene compras en dólares, el previo cambió: la generación responde «El periodo cambió desde que viste el previo.». Revisa el previo y genera de nuevo.
  - Pulsa «Volver a evaluar» en Compras, con el periodo abierto (ver la sección siguiente). Las sugerencias guardadas no se aplican sin revisarlas: al aceptar una que ya no vale, ContApp no la aplica y lo dice.
  - Resuelve las «Por confirmar» con «Convertir a soles» o «Ya están en soles». Mientras quede alguna, no se puede generar el archivo.
  - Revisa las «Por revisar» del SIRE: comprueba sus montos en soles y marca «Ya están en soles», o edítalos.
  - Si ya enviaste a SUNAT un archivo con compras en dólares agregadas, el aviso dice «Si ya lo subiste a SUNAT, revisa ese periodo.»: revisa ese periodo antes de declarar.
- **El primer archivo real con compras en dólares:** revísalo en el SIRE antes de presentarlo.
- **Periodos sin compras en dólares:** no cambia nada.

### Al actualizar: lupa y sugerencias con XML en dólares (spec 072)

- En cada periodo **abierto** con compras en dólares, pulsa **«Volver a evaluar»** en Compras. El botón lo ve quien puede clasificar. Un periodo generado o revisado no lo tiene: reábrelo antes.
- Las sugerencias guardadas antes de la actualización piden ese paso: al aceptar una que ya no vale, verán «La sugerencia quedó desactualizada y no se aplicó.» y deben pulsar «Volver a evaluar» otra vez.
- Con la versión nueva, la lupa compara el XML en dólares en soles (ver [módulo 09](09-lupa-y-xml.md)). Un periodo sin compras en dólares no necesita nada.

### Al actualizar: ventas en dólares (spec 072)

Esta versión cambia cómo se guardan las ventas en dólares. La migración 0117 agrega una marca a cada venta: no cambia ningún monto ni convierte nada.

- **Antes:**
  - Comprueba que no haya descargas del SIRE ni generaciones de archivo en curso, de ningún cliente.
  - Confirma que la comparación de una venta en dólares real con su PDF dio «en soles» (tarea V0 de `docs/specs/072-montos-usd-soles/tasks-corte2.md`). Si dio «en dólares», no publiques esta versión.
  - Backend y worker se actualizan juntos, con el mismo `actualizar.sh`.
  - Descarga un respaldo de la base con WinSCP (sección 10). El script también respalda, pero **no hay vuelta atrás simple** (ver abajo).
- **Durante:** `actualizar.sh` migra la base con la versión anterior en marcha y luego reinicia todo. Lo guardado en ese rato: las ventas agregadas en dólares quedan «Por confirmar»; las del SIRE con tipo de cambio valen como soles. Revisa las agregadas después.
- **Después, en cada periodo con ventas en dólares:**
  - Si había un previo abierto o una generación en cola, el previo cambió: la generación responde «El periodo cambió desde que viste el previo.». Revisa el previo y genera de nuevo.
  - Resuelve las «Por confirmar» en Ventas, en el menú «Más»: «Convertir a soles» o «Ya están en soles». Mientras quede alguna, no se puede generar el archivo.
  - Revisa el coeficiente de prorrata de los meses con ventas en dólares ([módulo 15](15-prorrata-igv.md)). Sus ventas del SIRE ya no se convierten, así que el coeficiente puede cambiar: compáralo con tu declaración.
  - Si ya enviaste a SUNAT un archivo con ventas en dólares agregadas, el aviso dice «Si ya lo subiste a SUNAT, revisa ese periodo.»: revisa ese periodo antes de declarar.
- **No vuelvas a la versión anterior.** Convertiría otra vez las ventas que ya están en soles (las marcadas `PEN`) y los totales quedarían mal. Si algo sale mal, se corrige hacia adelante.
- **Periodos sin ventas en dólares:** no cambia nada. Los archivos ya generados no cambian: si pueden llevar ventas en dólares agregadas o un IGV mal calculado, la versión y su envío lo avisan.

### Al actualizar: exportaciones, IVAP y descuentos (spec 060)

Esta versión agrega columnas a las ventas (migración 0116). El orden importa: **la migración, después el backend junto con el frontend y el worker al final**. Con el worker primero, el backend anterior podría corregir una exportación y dejarla en 0.00.

- **Antes:** comprueba que no haya generaciones de archivo ni descargas del SIRE en curso, de ningún cliente.
- **Actualizar por pasos.** `actualizar.sh` reinicia todo junto y no garantiza ese orden, así que esta vez usa:

```bash
sudo -s                                         # consola de root
export CONTAPP_VERSION=0.1.1                    # la versión nueva
cd /opt/contapp/despliegue && source scripts/comun.sh

# 1 · la base de datos; 2 · backend y frontend juntos; 3 · el worker, al final
bash scripts/cargar-imagenes.sh /opt/contapp/contapp-imagenes.tar.gz &&
bash scripts/respaldar.sh &&
bash scripts/migrar.sh &&
"${COMPOSE[@]}" up -d --wait backend frontend &&
"${COMPOSE[@]}" up -d --wait &&
bash scripts/verificar.sh
```

  Los `&&` detienen todo si un paso falla: sin la migración, el backend nuevo no debe arrancar.

- **Si la migración falla con `40P01`** (interbloqueo), coincidió con una generación de archivo. No queda nada a medias: vuelve a correr desde `bash scripts/migrar.sh`.
- **Entre el paso 2 y el 3:** importar ventas ya funciona; descargar una propuesta con estas columnas sigue fallando con «Datos inválidos», y no se genera el archivo de un periodo con montos en ellas. Se resuelve con el paso 3.
- **Después:** pide que **recarguen las pestañas abiertas**. Una pestaña anterior envía menos montos al corregir una venta y recibe un error.
- **Versiones anteriores del archivo:** si antes de actualizar se reabrió un periodo para excluir algo y se volvió a generar, su versión puede decir «0 excluidas» y dejar usar «Aceptar propuesta». Reabre ese periodo y genera otra vez antes de aceptar.
- **Vuelta atrás:** solo es segura si ninguna venta usó las columnas nuevas y ningún trabajo terminó con `rango_no_soportado`. La versión anterior escribiría 0.00 en esas columnas. Detén antes el backend y el worker, para que nadie guarde nada entre el conteo y la vuelta atrás. Cuenta como superusuario:

```bash
cd /opt/contapp/despliegue && source scripts/comun.sh
"${COMPOSE[@]}" stop backend worker
"${COMPOSE[@]}" exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At' <<'SQL'
SELECT count(*) FROM venta         WHERE exportacion <> 0 OR descuento_base <> 0 OR descuento_igv <> 0 OR base_ivap <> 0 OR ivap <> 0;
SELECT count(*) FROM venta_version WHERE exportacion <> 0 OR descuento_base <> 0 OR descuento_igv <> 0 OR base_ivap <> 0 OR ivap <> 0;
SELECT count(*) FROM job_registro  WHERE motivo = 'rango_no_soportado';
SQL
```

  Solo con **tres ceros** se puede volver atrás. Las columnas se quedan en la base: no se deshace la migración. Si algún número no es cero, corrige hacia adelante.

## Si algo sale mal

| Situación | Qué hacer |
|---|---|
| AquaGestión deja de responder 200 | Detente. Si fue tras el paso 7, `activar-caddy.sh` ya restauró el Caddyfile; si no, `docker compose -f compose.produccion.yml down` libera todo lo de ContApp. |
| `activar-caddy.sh` falla con `permission denied` en `/var/log/caddy/contapp.log` | `chown caddy:caddy /var/log/caddy/contapp.log` y volver a ejecutarlo (ver la nota del paso 7). |
| Quitar ContApp del Caddy | Restaurar `/etc/caddy/Caddyfile.antes-de-contapp.*`, borrar `/etc/caddy/sitios/contapp.caddy` y `systemctl reload caddy`. |
| Apagar ContApp sin perder datos | `docker compose -f compose.produccion.yml down` (los datos viven en volúmenes). |
| Borrar TODO lo de ContApp | `docker compose -f compose.produccion.yml down -v` (**elimina la base de datos**). |
| El worker no arranca | `docker compose -f compose.produccion.yml logs worker`. |
| Un secreto se filtró | Cambia las contraseñas en `env/*.env` y reinicia; si fue la llave privada, hay que generar otra y volver a pedir las claves SOL (no hay datos reales en la v0.1). |

## 12 · Probar con casos reales: encender la lectura del SIRE (spec 049)

La v0.1 nace con todo simulado. Esto enciende **solo la lectura** del SIRE: ContApp descarga la propuesta real de compras y ventas de un cliente; **no envía nada a SUNAT**. No hace falta una imagen nueva, solo subir archivos.

**Sube en modo binario** a `/opt/contapp/despliegue/` (mismas rutas):
`compose.sire-real.yml`, `scripts/comun.sh`, `scripts/activar-sire-real.sh`, `scripts/probar-sunat.sh`, `scripts/probar-sunat.mjs`, y las versiones nuevas de `scripts/verificar.sh` y `scripts/activar-caddy.sh`.

**1 · Comprueba que el VPS llega a SUNAT** (no cambia nada, no usa credenciales):

```bash
cd /opt/contapp/despliegue
bash scripts/probar-sunat.sh
```

Debes ver `✔` en `api-seguridad.sunat.gob.pe` y `api-sire.sunat.gob.pe`. Si ves `POSIBLE BLOQUEO` o `SIN CONEXIÓN`, **detente**: la IP de este servidor no sirve para el SIRE y no se arregla con configuración (avísame y buscamos otra salida).

**2 · Enciéndelo:**

```bash
sudo bash scripts/activar-sire-real.sh
```

Repite la comprobación, guarda copia de los `env` en `env-copias/`, pone `SIRE_CLIENT=http` en el worker, apaga el XML simulado en las reglas y le da al worker una red con salida a internet (solo al worker). Si algo falla no deja cambios a medias. Para volver al simulador: `sudo bash scripts/activar-sire-real.sh --desactivar`.

**3 · Pruébalo en la app**, con tu RUC o uno que el titular te haya autorizado por escrito:

1. **Crea el cliente escribiendo la razón social a mano.** La consulta de RUC sigue simulada y, si la dejas vacía, ContApp la rellena con un nombre inventado («EMPRESA MOCK …»). La actividad (CIIU) también es inventada.
2. En la ficha del cliente guarda la **credencial SIRE** (`client_id` y `client_secret` de «Credenciales de API SUNAT») y la **credencial SOL** (usuario y clave). Los pasos y datos están en el [módulo 19](19-sire-real.md).
3. Pulsa **Verificar** en la SIRE: ahora sí consulta a SUNAT.
4. En **Compras** o **Ventas**, escribe un periodo **pasado** y pulsa **Descargar**. Deben aparecer las filas de SUNAT.
5. Revisa correcciones, prevalidación y **Generar archivo**. **No pulses «Enviar a SUNAT»:** sigue apagado, y es lo correcto en esta etapa.

**Qué sigue simulado y cómo se nota**

| Cosa | Qué verás |
|---|---|
| XML de la lupa | Marcado «XML simulado»; las reglas R-MIX y R-ISC no lo usan. Puedes «Subir XML» real para reemplazarlo. |
| Razón social, actividad (CIIU), estado del RUC | Inventados si no los escribes tú. |
| Clave SOL | No se verifica contra SOL (simulado); el primer rechazo real vendrá del SIRE. |
| Buzón | Datos de ejemplo. |

> **Una clave SOL equivocada puede bloquear el acceso SOL del contribuyente.** Verifica con calma y no repitas intentos.

## 13 · Dejar listos SOL (clave y buzón) y el envío a SUNAT (spec 050)

Los tres vienen **apagados** y cada uno se enciende con su script. Orden recomendado: SIRE (sección 12) → clave SOL → buzón → envío. Todo lo que sigue necesita el paquete de «Imágenes» **nuevo** (ahora trae también `contapp-app-sol`, la imagen con Chromium y Xvfb); súbelo y cárgalo como en los pasos 1, 2 y 4.

**Sube además** (binario) a `/opt/contapp/despliegue/`: `Dockerfile` no hace falta; sí `compose.sol-real.yml`, `env/worker-sol.env.example` y los scripts `activar-sol-real.sh`, `activar-envio.sh`, `probar-navegador.sh`, `probar-navegador.mjs`, `probar-sunat.sh` y `comun.sh`.

### A · La clave SOL real

```bash
cd /opt/contapp/despliegue
free -h                                   # el worker de SOL necesita ~1,3 GB libres más lo de AquaGestión
sudo bash scripts/activar-sol-real.sh
```

El script revisa la memoria (se niega con menos de 2500 MB disponibles; `--forzar` lo omite), prueba que el navegador arranca con ventana dentro de Xvfb, comprueba que el VPS llega a `e-menu.sunat.gob.pe` y solo entonces cambia `SOL_PORTAL=playwright` en backend y worker, saca la cola `sol` del worker principal y levanta `worker-sol` (un proceso aparte). Para volver al simulador: `sudo bash scripts/activar-sol-real.sh --desactivar`.

En la app: guarda la credencial SOL del cliente y pulsa **Verificar**. Ahora entra a SOL de verdad: «Verificando clave SOL» tarda varios segundos y termina «Verificada» o con el motivo que dé SOL (módulo 06). **Una clave equivocada puede bloquear el acceso SOL del contribuyente: no repitas intentos.**

### B · El buzón real: la «puerta» (acción tuya)

Con SOL real encendido, el buzón sigue respondiendo `no_disponible` hasta que exista la **puerta de producción** (spec 046). No se salta: protege de marcar mensajes como leídos en SUNAT por error. Para abrirla:

1. Con **autorización escrita del titular**, corre desde tu PC la prueba de contrato `puerta` (`SOL_CONTRATO_BUZON=puerta`; pasos y advertencias en `packages/sunat-sol/README.md`). Antes, `listar` una vez de día y otra de madrugada. Desde la spec 052 la prueba necesita que **al menos uno de los mensajes que el visor de SOL abre solo** (el primero de cada página de cada bandeja) esté no leído: en la práctica, córrela cuando llegue un mensaje nuevo y antes de que nadie lo abra. Detén el worker mientras corre.
2. Si da `PUERTA FAVORABLE`, anota el acta en `docs/specs/046-buzon-sol-real/resultados.md`. **No entres al buzón de SOL para confirmarlo**: al abrirlo, SOL abre solo el primer mensaje de la bandeja y lo marcaría leído; la prueba ya compara el estado que devuelve SUNAT (spec 052).
3. Solo entonces, en el VPS: en `env/worker-sol.env` quita el `#` de `SOL_PUERTA_BUZON=` y pon la fecha del acta (`AAAA-MM-DD`), y recrea el worker:

```bash
docker compose -f compose.produccion.yml -f compose.sire-real.yml -f compose.sol-real.yml up -d worker-sol
```

(si no encendiste la sección 12, usa solo `-f compose.produccion.yml -f compose.sol-real.yml`). La revisión nocturna (00:00 a 06:00 de Lima) y «Revisar buzón ahora» pasan a leer SOL real, sin abrir mensajes no leídos. Los adjuntos siguen visibles solo como metadatos.

### C · El envío a SUNAT

Es lo único que **escribe** en SUNAT: reemplaza lo presentado y no se deshace. Necesita la lectura real del SIRE (sección 12).

```bash
sudo bash scripts/activar-envio.sh        # pide escribir ENVIAR; pone SIRE_ESCRITURA=http en backend y worker
```

Faltan dos interruptores **dentro de la app**: el super-admin enciende «Envío a SUNAT» del estudio en `/admin`, y quien envía debe tener el permiso `sire.enviar` (Dueño y Administrador lo traen) y haber verificado el segundo factor. Pruébalo primero con un RUC propio y un periodo abierto (módulo 20). Para apagarlo: `sudo bash scripts/activar-envio.sh --desactivar`.

### D · Lo que sigue sin SUNAT real

La **consulta de RUC** (razón social y condición) y la **actividad (CIIU)** siguen simuladas: la spec 051 está en borrador y espera dos decisiones tuyas. Mientras tanto, escribe la razón social a mano al crear el cliente. Tampoco hay todavía XML real, PDT 621 ni emitidos de SOL.

## Ejercicios de calentamiento

1. ¿Por qué se sube todo en modo binario?
2. ¿Qué comando te dice, tras cada paso, que AquaGestión sigue bien?
3. ¿Por qué el backend y el worker tienen archivos `.env` distintos?

<details>
<summary>Soluciones</summary>

1. El modo texto convierte los saltos de línea de Windows y los scripts de Linux fallan.
2. `curl -i https://189-11-179-9.sslip.io/api/salud` debe dar 200.
3. El backend solo cifra (llave pública) y se niega a arrancar si ve la llave privada; solo el worker puede descifrar.

</details>
