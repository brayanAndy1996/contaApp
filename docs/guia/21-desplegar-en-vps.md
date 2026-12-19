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
